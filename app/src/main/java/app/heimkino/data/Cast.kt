package app.heimkino.data

import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/** A CINX TV that is open right now and can take a title ("Auf TV abspielen"). */
@Serializable
data class CastTarget(val id: String = "", val name: String = "")

/** A title handed over to this TV: what to play, from where, with which sound and subtitles, for which profile. */
@Serializable
data class CastCommand(
    val id: String = "",
    /** movie, episode or audiobook */
    val kind: String = "",
    /** Progress key, e.g. movie:12, episode:345, audiobook:li_abc */
    val key: String = "",
    val title: String = "",
    /** Seconds */
    val pos: Double = 0.0,
    val audio: Int? = null,
    val audioLang: String = "",
    val subId: String? = null,
    val subLang: String = "",
    /** Signed profile key of the sender ("id.signature"), sent as X-Profile. */
    val profile: String = "",
    val user: ProfileInfo? = null,
    /** Name of the device that sent it. */
    val from: String = "",
)

/**
 * Hand-over to a TV through the own server: the sender posts once and is free again, the TV plays on its own.
 * The TV keeps one long request open ([waitForCommand]); nothing else stays connected.
 */
class Cast(private val cfg: ServerConfig) {
    private val b = cfg.base

    suspend fun targets(): List<CastTarget> =
        Net.json.decodeFromString(ListSerializer(CastTarget.serializer()), Net.get("$b/api/cast/targets", cfg.auth))

    /** Returns the TV's name. */
    suspend fun send(
        target: String, kind: String, key: String, title: String, posSec: Double,
        audio: Int? = null, audioLang: String = "", subId: String? = null, subLang: String = "",
    ): String {
        val body = buildJsonObject {
            put("target", target); put("kind", kind); put("key", key); put("title", title); put("pos", posSec)
            if (audio != null) put("audio", audio)
            put("audioLang", audioLang)
            if (subId != null) put("subId", subId)
            put("subLang", subLang)
        }
        val res = Net.post("$b/api/cast/send", body.toString(), cfg.auth)
        return Regex(""""target"\s*:\s*"([^"]*)"""").find(res)?.groupValues?.get(1).orEmpty()
    }

    /** Waits up to about 25 s for a hand-over; null when none came. */
    suspend fun waitForCommand(): CastCommand? {
        val text = Net.get("$b/api/cast/wait", cfg.auth)
        return Net.json.decodeFromString(CastCommand.serializer(), text).takeIf { it.key.isNotBlank() }
    }
}
