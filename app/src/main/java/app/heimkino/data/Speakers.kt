package app.heimkino.data

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/** A network speaker the server found (Sonos group, DLNA/UPnP speaker). */
@Serializable
data class Speaker(
    val id: String = "",
    val name: String = "",
    val model: String = "",
    val sonos: Boolean = false,
    val members: Int = 1,
    /** Set while it plays an audiobook of CINX. */
    val playing: SpeakerBusy? = null,
)

@Serializable
data class SpeakerBusy(val bookId: String = "", val title: String = "", val user: String = "", val state: String = "")

@Serializable
private data class SpeakerList(val speakers: List<Speaker> = emptyList(), val scanning: Boolean = false)

@Serializable
data class SpeakerRef(val id: String = "", val name: String = "")

/** What a speaker plays right now; [speaker] is null when it stopped. Positions are seconds in the whole book. */
@Serializable
data class SpeakerSession(
    val speaker: SpeakerRef? = null,
    val bookId: String = "",
    val pos: Double = 0.0,
    val duration: Double = 0.0,
    /** playing, paused, loading or stopped */
    val state: String = "",
    val volume: Int? = null,
)

/**
 * Audiobooks on network speakers: the server tells the speaker what to fetch and follows it (position, next file,
 * progress). The app only sends play/pause/seek/volume, so it may close while the speaker keeps playing.
 */
class Speakers(private val cfg: ServerConfig) {
    private val b = cfg.base

    suspend fun list(refresh: Boolean = false): List<Speaker> =
        Net.json.decodeFromString(SpeakerList.serializer(), Net.get("$b/api/speakers${if (refresh) "?refresh=1" else ""}", cfg.auth)).speakers

    suspend fun play(speaker: String, bookId: String, posSec: Double): SpeakerSession {
        val body = buildJsonObject { put("speaker", speaker); put("bookId", bookId); put("pos", posSec) }
        return Net.json.decodeFromString(SpeakerSession.serializer(), Net.post("$b/api/speakers/play", body.toString(), cfg.auth))
    }

    suspend fun cmd(speaker: String, action: String, posSec: Double? = null, play: Boolean? = null, volume: Int? = null): SpeakerSession {
        val body = buildJsonObject {
            put("speaker", speaker); put("action", action)
            if (posSec != null) put("pos", posSec)
            if (play != null) put("play", play)
            if (volume != null) put("volume", volume)
        }
        return Net.json.decodeFromString(SpeakerSession.serializer(), Net.post("$b/api/speakers/cmd", body.toString(), cfg.auth))
    }

    suspend fun status(speaker: String): SpeakerSession =
        Net.json.decodeFromString(SpeakerSession.serializer(), Net.get("$b/api/speakers/status?speaker=${speaker.enc()}", cfg.auth))

    suspend fun mine(): SpeakerSession =
        Net.json.decodeFromString(SpeakerSession.serializer(), Net.get("$b/api/speakers/mine", cfg.auth))
}
