package app.heimkino.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.net.URLEncoder
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

class HttpException(val code: Int, message: String) : IOException(message)

/** Tiny HTTP helper. Everything goes only to the servers the user configured. */
object Net {
    val json = Json {
        ignoreUnknownKeys = true
        isLenient = true
        coerceInputValues = true
        explicitNulls = false
        encodeDefaults = true
    }

    val client: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(8, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .addInterceptor(Reach.interceptor)
        .build()

    private val jsonType = "application/json; charset=utf-8".toMediaType()

    suspend fun get(url: String, headers: Map<String, String> = emptyMap()): String =
        call(url, headers, null)

    suspend fun post(url: String, body: String, headers: Map<String, String> = emptyMap()): String =
        call(url, headers, body)

    suspend fun delete(url: String, headers: Map<String, String> = emptyMap()): String =
        call(url, headers, null, method = "DELETE")

    private suspend fun call(url: String, headers: Map<String, String>, body: String?, method: String? = null): String =
        withContext(Dispatchers.IO) {
            val builder = try {
                Request.Builder().url(url)
            } catch (e: IllegalArgumentException) {
                throw IOException("Ungültige Adresse: $url")
            }
            // The server answers with descriptions and trailers in this device's language.
            builder.header("Accept-Language", java.util.Locale.getDefault().toLanguageTag().headerSafe())
            headers.forEach { (k, v) -> builder.header(k, v) }
            if (body != null) builder.post(body.toRequestBody(jsonType))
            if (method != null) builder.method(method, null)
            val response = try {
                client.newCall(builder.build()).execute()
            } catch (e: IOException) {
                throw friendlyIo(e, url)
            }
            response.use { res ->
                val text = try { res.body.string() } catch (e: IOException) { throw friendlyIo(e, url) }
                if (!res.isSuccessful) {
                    if (res.code == 428) profileRequired?.invoke(headers["X-Profile"].orEmpty())
                    val server = errorText(text)
                    val hint = when {
                        res.code == 428 -> "Bitte wähle zuerst ein Profil."
                        res.code == 401 && server != null && !server.contains("Token") && !server.contains("angemeldet") -> server
                        res.code == 401 -> "Zugriff verweigert. Das Gerät ist nicht (mehr) gekoppelt: koppel es in den Einstellungen neu."
                        server != null -> server
                        res.code == 403 -> "Zugriff verweigert"
                        res.code == 404 -> "Nicht gefunden (Adresse prüfen)"
                        res.code == 503 -> "Dienst auf dem Server nicht eingerichtet"
                        else -> "HTTP ${res.code}: ${text.take(160)}"
                    }
                    throw HttpException(res.code, hint)
                }
                text
            }
        }

    /** Set by the app: called with the X-Profile the request carried when the server answers 428 ("Bitte Profil wählen"). */
    @Volatile var profileRequired: ((String) -> Unit)? = null
}

/**
 * Servers with two addresses (home network and Tailscale / outside): which one works right now. Every request,
 * picture and stream goes to the working one; when it stops answering, the same request is tried on the other
 * address and that one is kept. When the network changes, [probe] checks again (home address first).
 */
object Reach {
    /** primary base -> second base */
    private val pairs = ConcurrentHashMap<String, String>()
    /** primary base -> the base in use */
    private val active = ConcurrentHashMap<String, String>()

    /** Counts switches, so the UI can show which address is in use. */
    val changes = MutableStateFlow(0)

    fun register(primary: String, alt: String) {
        if (primary.isBlank() || alt.isBlank() || alt == primary) {
            pairs.remove(primary); active.remove(primary)
        } else if (pairs[primary] != alt) {
            pairs[primary] = alt; active.remove(primary)
        }
    }

    fun active(primary: String): String = active[primary] ?: primary

    /** True when the second address (e.g. Tailscale) is the one in use. */
    fun usingAlt(primary: String): Boolean = pairs.containsKey(primary) && active(primary) != primary

    private fun use(primary: String, base: String) {
        if (active(primary) != base) { active[primary] = base; changes.value++ }
    }

    private fun startsWithBase(url: String, base: String) =
        url.startsWith(base) && (url.length == base.length || url[base.length] == '/' || url[base.length] == '?')

    /** (primary, alt, the base this url uses) for a url on either address. */
    private fun find(url: String): Triple<String, String, String>? {
        for ((p, a) in pairs) {
            if (startsWithBase(url, p)) return Triple(p, a, p)
            if (startsWithBase(url, a)) return Triple(p, a, a)
        }
        return null
    }

    /** Only failures before anything was sent: then the same request may safely go to the other address. */
    private fun connectFailure(e: Throwable): Boolean {
        var c: Throwable? = e
        while (c != null) {
            if (c is java.net.ConnectException || c is java.net.UnknownHostException || c is java.net.NoRouteToHostException ||
                c is java.net.PortUnreachableException
            ) return true
            if (c is java.net.SocketTimeoutException && c.message?.contains("connect", ignoreCase = true) == true) return true
            c = c.cause
        }
        return false
    }

    val interceptor = Interceptor { chain ->
        val req = chain.request()
        val url = req.url.toString()
        val (primary, alt, used) = find(url) ?: return@Interceptor chain.proceed(req)
        val tail = url.substring(used.length)
        val first = active(primary)
        fun go(base: String) = chain.proceed(req.newBuilder().url(base + tail).build())
        try {
            go(first)
        } catch (e: IOException) {
            if (!connectFailure(e) || chain.call().isCanceled()) throw e
            val other = if (first == primary) alt else primary
            val res = try { go(other) } catch (e2: IOException) { throw e }
            use(primary, other)
            res
        }
    }

    private val prober: OkHttpClient by lazy {
        OkHttpClient.Builder().connectTimeout(3, TimeUnit.SECONDS).readTimeout(4, TimeUnit.SECONDS).build()
    }

    private fun alive(base: String): Boolean = runCatching {
        prober.newCall(Request.Builder().url("$base/health").build()).execute().use { it.isSuccessful }
    }.getOrDefault(false)

    /** Checks every server with two addresses: the home address when it answers, otherwise the second one. */
    suspend fun probe() = withContext(Dispatchers.IO) {
        for ((p, a) in pairs.toMap()) {
            when {
                alive(p) -> use(p, p)
                alive(a) -> use(p, a)
            }
        }
    }
}

/** The CINX server answers errors as {"error": "..."}; show just that text. */
private fun errorText(body: String): String? =
    Regex(""""error"\s*:\s*"([^"]*)"""").find(body)?.groupValues?.get(1)?.takeIf { it.isNotBlank() }

/** "Server nicht erreichbar …" for the usual network failures instead of raw exception text. */
fun friendlyIo(e: Throwable, url: String): IOException {
    // Android 17: no "local network" permission -> the system refuses the socket with EPERM.
    var p: Throwable? = e
    while (p != null) {
        if (p.message?.contains("EPERM") == true || p.message?.contains("Operation not permitted") == true) {
            return IOException(
                "Android blockiert den Zugriff aufs Heimnetz. Erlaube CINX unter Einstellungen → Apps → CINX → " +
                    "Berechtigungen → „Geräte in der Nähe / Lokales Netzwerk“ und versuche es erneut.", e,
            )
        }
        p = p.cause
    }
    var c: Throwable? = e
    while (c != null) {
        if (c is java.net.ConnectException || c is java.net.SocketTimeoutException || c is java.net.UnknownHostException ||
            c is java.net.NoRouteToHostException || c is java.net.PortUnreachableException
        ) return IOException(unreachableText(url), e)
        c = c.cause
    }
    return e as? IOException ?: IOException(e.message ?: "Netzwerkfehler", e)
}

fun unreachableText(url: String): String {
    val origin = url.substringBefore("://", "") .let { scheme ->
        val rest = url.substringAfter("://").substringBefore('/')
        if (scheme.isBlank()) rest else "$scheme://$rest"
    }
    return "Server nicht erreichbar. Ist das Gerät im selben WLAN wie der Server, oder Tailscale eingeschaltet? (Adresse: $origin)"
}

/** True for the message produced by [unreachableText]. */
fun isUnreachable(message: String?) = message?.startsWith("Server nicht erreichbar") == true

fun String.base(): String = normalizeServerUrl(this)

/**
 * What people type -> a usable address. "192.168.1.165:8787" gets "http://" in front, and
 * "https://…:8787" becomes "http://", because the CINX container itself never speaks HTTPS
 * (encryption comes from Tailscale or a reverse proxy on port 443).
 */
fun normalizeServerUrl(raw: String): String {
    var u = raw.trim().trimEnd('/')
    if (u.isEmpty()) return u
    if (!u.contains("://")) u = "http://$u"
    if (u.startsWith("https://", ignoreCase = true) && Regex(":8787(/|$)").containsMatchIn(u)) u = "http://" + u.substring(8)
    return u
}
fun String.enc(): String = URLEncoder.encode(this, "UTF-8")

/** Keeps only printable ASCII, because HTTP header values must not contain anything else. */
fun String.headerSafe(): String = filter { it.code in 0x20..0x7e && it != '"' }
