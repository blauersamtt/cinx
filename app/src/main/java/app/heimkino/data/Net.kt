package app.heimkino.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.net.URLEncoder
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
            headers.forEach { (k, v) -> builder.header(k, v) }
            if (body != null) builder.post(body.toRequestBody(jsonType))
            if (method != null) builder.method(method, null)
            client.newCall(builder.build()).execute().use { res ->
                val text = res.body.string()
                if (!res.isSuccessful) {
                    val hint = when (res.code) {
                        401, 403 -> "Zugriff verweigert (Token prüfen)"
                        404 -> "Nicht gefunden (Adresse prüfen)"
                        503 -> "Dienst auf dem Server nicht eingerichtet"
                        else -> errorText(text)
                    }
                    throw HttpException(res.code, "HTTP ${res.code}: $hint")
                }
                text
            }
        }
}

/** The Heimkino server answers errors as {"error": "..."}; show just that text. */
private fun errorText(body: String): String =
    Regex(""""error"\s*:\s*"([^"]*)"""").find(body)?.groupValues?.get(1) ?: body.take(160)

fun String.base(): String = trim().trimEnd('/')
fun String.enc(): String = URLEncoder.encode(this, "UTF-8")

/** Keeps only printable ASCII, because HTTP header values must not contain anything else. */
fun String.headerSafe(): String = filter { it.code in 0x20..0x7e && it != '"' }
