package app.heimkino.data

import android.content.Context
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.MapSerializer
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject

/** Watch state for one movie or episode, as the app uses it (keys m12 / e345, times in ms). */
data class Progress(
    val key: String,
    val positionMs: Long = 0,
    val durationMs: Long = 0,
    val updated: Long = 0,
    val watched: Boolean = false,
    val title: String = "",
    val seriesId: Int = 0,
    val seriesTitle: String = "",
) {
    val fraction: Float get() = if (durationMs > 0) (positionMs.toFloat() / durationMs).coerceIn(0f, 1f) else 0f
    /** Worth offering "continue": started, not finished. */
    val resumable: Boolean get() = !watched && positionMs > 60_000
    val isEpisode: Boolean get() = key.startsWith("e")
    val id: Int get() = key.drop(1).toIntOrNull() ?: 0
    val remainingMin: Int get() = if (durationMs > 0) ((durationMs - positionMs) / 60_000).toInt().coerceAtLeast(1) else 0
}

/** Server entry of GET /api/progress (seconds). */
@Serializable
private data class ServerProgress(
    val pos: Double = 0.0,
    val dur: Double = 0.0,
    val watched: Boolean = false,
    val at: Long = 0,
    val title: String = "",
    val series: String = "",
    val seriesId: Int = 0,
)

private fun serverKey(appKey: String): String? {
    val (kind, id) = Media.parseKey(appKey) ?: return null
    return when (kind) {
        Kind.Movie -> "movie:$id"
        Kind.Episode -> "episode:$id"
        Kind.Series -> null
    }
}

private fun appKey(serverKey: String): String? {
    val id = serverKey.substringAfter(':').toIntOrNull() ?: return null
    return when (serverKey.substringBefore(':')) {
        "movie" -> "m$id"
        "episode" -> "e$id"
        else -> null
    }
}

private val progressMap = MapSerializer(String.serializer(), ServerProgress.serializer())

/**
 * Watch progress lives on the CINX server, per profile. This keeps an in-memory copy for the current
 * server+profile; screens call [refresh] when they open.
 */
class ProgressRepo {
    private val _all = MutableStateFlow<Map<String, Progress>>(emptyMap())
    val all: StateFlow<Map<String, Progress>> = _all
    private var owner = ""

    private fun ownerOf(cfg: ServerConfig) = "${cfg.id}|${cfg.profileKey}"

    /** Audiobook progress by book id (server keys "audiobook:<id>"). Title holds the book title, seriesTitle the author. */
    private val _books = MutableStateFlow<Map<String, Progress>>(emptyMap())
    val books: StateFlow<Map<String, Progress>> = _books

    fun clear() { _all.value = emptyMap(); _books.value = emptyMap(); owner = "" }

    suspend fun refresh(cfg: ServerConfig) {
        if (!cfg.hasServer) return
        val raw = Net.json.decodeFromString(progressMap, Net.get(cfg.base + "/api/progress", cfg.auth))
        owner = ownerOf(cfg)
        _all.value = raw.mapNotNull { (k, v) -> appKey(k)?.let { it to v.toProgress(it) } }.toMap()
        _books.value = raw.filterKeys { it.startsWith("audiobook:") }.map { (k, v) -> k.removePrefix("audiobook:") to v.toProgress(k) }.toMap()
    }

    /** Position of an audiobook (seconds); [watched] marks it as heard. */
    suspend fun reportBook(cfg: ServerConfig, book: Book, posSec: Double, watched: Boolean? = null) {
        val body = buildJsonObject {
            put("key", book.progressKey)
            put("pos", Math.round(posSec * 10) / 10.0)
            put("dur", book.duration)
            if (watched != null) put("watched", watched)
            put("title", book.title)
            put("series", book.author)
        }
        val mine = owner == ownerOf(cfg)
        if (mine) {
            val seen = watched ?: (book.duration > 0 && posSec >= book.duration * 0.98)
            _books.value = _books.value + (book.id to Progress(book.progressKey, if (watched == true) 0 else (posSec * 1000).toLong(), (book.duration * 1000).toLong(), System.currentTimeMillis(), seen, book.title, 0, book.author))
        }
        val answer = Net.json.decodeFromString(ServerProgress.serializer(), Net.post(cfg.base + "/api/progress", body.toString(), cfg.auth))
        if (owner == ownerOf(cfg)) _books.value = _books.value + (book.id to answer.toProgress(book.progressKey))
    }

    /** Reports the position; [watched] null lets the server decide (>= 92 % counts as seen). */
    suspend fun report(cfg: ServerConfig, media: Media, positionMs: Long, durationMs: Long, watched: Boolean? = null) {
        val key = serverKey(media.key) ?: return
        val body = buildJsonObject {
            put("key", key)
            put("pos", positionMs / 1000.0)
            put("dur", durationMs / 1000.0)
            if (watched != null) put("watched", watched)
            put("title", media.title)
            if (media.kind == Kind.Episode) {
                put("series", media.seriesTitle)
                put("seriesId", media.seriesId)
            }
        }
        // Optimistic local update, then the server's answer.
        local(media, positionMs, durationMs, watched)
        val answer = Net.json.decodeFromString(ServerProgress.serializer(), Net.post(cfg.base + "/api/progress", body.toString(), cfg.auth))
        if (owner == ownerOf(cfg)) _all.value = _all.value + (media.key to answer.toProgress(media.key))
    }

    private fun local(media: Media, positionMs: Long, durationMs: Long, watched: Boolean?) {
        val seen = watched ?: (durationMs > 0 && positionMs >= durationMs * 0.92)
        _all.value = _all.value + (
            media.key to Progress(
                media.key, if (seen) 0 else positionMs, durationMs, System.currentTimeMillis(), seen,
                media.title, media.seriesId, media.seriesTitle,
            )
            )
    }

    /** Marks many episodes at once (a whole series) via the bulk upload. */
    suspend fun setWatchedBulk(cfg: ServerConfig, items: List<Media>, watched: Boolean) {
        if (items.isEmpty()) return
        val now = System.currentTimeMillis()
        val body = buildJsonObject {
            putJsonObject("items") {
                items.forEach { m ->
                    val key = serverKey(m.key) ?: return@forEach
                    putJsonObject(key) {
                        put("pos", 0); put("dur", m.runtimeMin * 60); put("watched", watched); put("at", now)
                        put("title", m.title); put("series", m.seriesTitle); put("seriesId", m.seriesId)
                    }
                }
            }
        }
        items.forEach { local(it, 0, it.runtimeMin * 60_000L, watched) }
        Net.post(cfg.base + "/api/progress", body.toString(), cfg.auth)
        refresh(cfg)
    }

    /** One-time upload of what versions before 0.4 stored on the device. */
    suspend fun uploadLegacy(cfg: ServerConfig, legacy: Map<String, LegacyProgress>): Boolean {
        if (legacy.isEmpty()) return true
        val body: JsonObject = buildJsonObject {
            putJsonObject("items") {
                legacy.values.forEach { p ->
                    val key = serverKey(p.key) ?: return@forEach
                    putJsonObject(key) {
                        put("pos", p.positionMs / 1000.0); put("dur", p.durationMs / 1000.0); put("watched", p.watched)
                        put("at", p.updated); put("title", p.title)
                        if (p.seriesId > 0) { put("series", p.seriesTitle); put("seriesId", p.seriesId) }
                    }
                }
            }
        }
        Net.post(cfg.base + "/api/progress", body.toString(), cfg.auth)
        return true
    }

    private fun ServerProgress.toProgress(key: String) = Progress(
        key = key, positionMs = (pos * 1000).toLong(), durationMs = (dur * 1000).toLong(), updated = at,
        watched = watched, title = title, seriesId = seriesId, seriesTitle = series,
    )
}

// ---------------------------------------------------------------- old on-device store (read once for the upload)

@Serializable
data class LegacyProgress(
    val key: String,
    val positionMs: Long = 0,
    val durationMs: Long = 0,
    val updated: Long = 0,
    val watched: Boolean = false,
    val title: String = "",
    val seriesId: Int = 0,
    val seriesTitle: String = "",
    val season: Int = 0,
    val episode: Int = 0,
)

private val Context.progressStore by preferencesDataStore(name = "progress")
private val ALL = stringPreferencesKey("all")
private val legacySerializer = MapSerializer(String.serializer(), LegacyProgress.serializer())

class LegacyProgressStore(private val context: Context) {
    suspend fun load(): Map<String, LegacyProgress> = context.progressStore.data.map { prefs ->
        prefs[ALL]?.let { runCatching { Net.json.decodeFromString(legacySerializer, it) }.getOrNull() } ?: emptyMap()
    }.first()
}
