package app.heimkino.data

import android.content.Context
import android.net.ConnectivityManager
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import okhttp3.Request
import java.net.Inet4Address
import java.util.concurrent.TimeUnit

/** A CINX server found in the home network: its address, version and (if it has one) its Tailscale address. */
data class FoundServer(val url: String, val ip: String, val version: String, val tailscale: String?)

@Serializable
private data class Health(val ok: Boolean = false, val app: String = "", val version: String = "", val tailscale: List<String> = emptyList())

/**
 * "Server suchen": asks every address of the own home network (the /24 the device is in) on port 8787 whether
 * a CINX server answers. Works also when the server runs in a Docker bridge network, where announcements
 * (mDNS, broadcast) do not get out. Nothing leaves the home network.
 */
object Discovery {
    private const val PORT = 8787

    private val client by lazy {
        Net.client.newBuilder()
            .connectTimeout(600, TimeUnit.MILLISECONDS)
            .readTimeout(1500, TimeUnit.MILLISECONDS)
            .callTimeout(2500, TimeUnit.MILLISECONDS)
            .build()
    }

    /** The device's own IPv4 addresses in the current network. */
    @Suppress("DEPRECATION")
    private fun ownAddresses(ctx: Context): List<Inet4Address> {
        val cm = ctx.getSystemService(ConnectivityManager::class.java) ?: return emptyList()
        val nets = (listOfNotNull(cm.activeNetwork) + cm.allNetworks.toList()).distinct()
        return nets.flatMap { n -> cm.getLinkProperties(n)?.linkAddresses.orEmpty() }
            .mapNotNull { it.address as? Inet4Address }
            .filter { !it.isLoopbackAddress && !it.isLinkLocalAddress && it.isSiteLocalAddress }
            .distinct()
    }

    private suspend fun check(ip: String): FoundServer? = withContext(Dispatchers.IO) {
        runCatching {
            client.newCall(Request.Builder().url("http://$ip:$PORT/health").build()).execute().use { res ->
                if (!res.isSuccessful) return@use null
                val h = Net.json.decodeFromString(Health.serializer(), res.body.string())
                if (!h.ok || !h.app.equals("cinx", ignoreCase = true)) null
                else FoundServer("http://$ip:$PORT", ip, h.version, h.tailscale.firstOrNull()?.let { "http://$it:$PORT" })
            }
        }.getOrNull()
    }

    /** Searches the home network; takes a few seconds. The emulator also finds a server on the computer (10.0.2.2). */
    suspend fun scan(ctx: Context): List<FoundServer> = coroutineScope {
        val candidates = linkedSetOf<String>()
        for (a in ownAddresses(ctx)) {
            val b = a.address
            val prefix = "${b[0].toInt() and 255}.${b[1].toInt() and 255}.${b[2].toInt() and 255}."
            val self = b[3].toInt() and 255
            (1..254).filter { it != self }.forEach { candidates += prefix + it }
        }
        val gate = Semaphore(64)
        candidates.map { ip -> async { gate.withPermit { check(ip) } } }.awaitAll()
            .filterNotNull()
            .sortedBy { it.ip.substringAfterLast('.').toIntOrNull() ?: 0 }
    }
}
