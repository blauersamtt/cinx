package app.heimkino.data

import kotlinx.serialization.Serializable

@Serializable
data class SabSlot(
    val nzo_id: String = "",
    val filename: String = "",
    val status: String = "",
    val percentage: String = "0",
    val mb: String = "0",
    val mbleft: String = "0",
    val timeleft: String = "",
    val cat: String = "",
) {
    val isPaused get() = status.equals("Paused", ignoreCase = true)
    val fraction: Float get() = ((percentage.toFloatOrNull() ?: 0f) / 100f).coerceIn(0f, 1f)
    val cleanName: String get() = filename.replace('.', ' ').replace('_', ' ').trim()
}

@Serializable
data class SabQueue(
    val status: String = "",
    val paused: Boolean = false,
    val kbpersec: String = "0",
    val timeleft: String = "",
    val mb: String = "0",
    val mbleft: String = "0",
    val slots: List<SabSlot> = emptyList(),
) {
    val mbPerSec: Double get() = (kbpersec.toDoubleOrNull() ?: 0.0) / 1024.0
}

@Serializable
private data class SabQueueResponse(val queue: SabQueue = SabQueue())

@Serializable
data class SabHistorySlot(
    val nzo_id: String = "",
    val name: String = "",
    val status: String = "",
    val size: String = "",
    val completed: Long = 0,
    val fail_message: String = "",
) {
    val failed get() = status.equals("Failed", ignoreCase = true)
    val cleanName: String get() = name.replace('.', ' ').replace('_', ' ').trim()
}

@Serializable
private data class SabHistory(val slots: List<SabHistorySlot> = emptyList())

@Serializable
private data class SabHistoryResponse(val history: SabHistory = SabHistory())

/** SABnzbd API through the Heimkino server, which adds SAB's API key on the NAS. */
class Sab(private val cfg: ServerConfig) {
    private fun url(mode: String, extra: String = "") = "${cfg.base}/sab/api?mode=$mode&output=json$extra"
    private suspend fun call(url: String) = Net.get(url, cfg.auth)

    suspend fun queue(): SabQueue =
        Net.json.decodeFromString(SabQueueResponse.serializer(), call(url("queue"))).queue

    suspend fun history(limit: Int = 15): List<SabHistorySlot> =
        Net.json.decodeFromString(SabHistoryResponse.serializer(), call(url("history", "&limit=$limit"))).history.slots

    suspend fun pauseAll() { call(url("pause")) }
    suspend fun resumeAll() { call(url("resume")) }
    suspend fun pause(id: String) { call(url("queue", "&name=pause&value=${id.enc()}")) }
    suspend fun resume(id: String) { call(url("queue", "&name=resume&value=${id.enc()}")) }
    /** Cancels a download and throws away what was loaded so far. */
    suspend fun delete(id: String) { call(url("queue", "&name=delete&value=${id.enc()}&del_files=1")) }
}
