package app.heimkino.data

import android.content.Context
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.MapSerializer
import kotlinx.serialization.builtins.serializer

/** Watch state for one movie or episode. Lives only on this phone; no server ever sees it. */
@Serializable
data class Progress(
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
) {
    val fraction: Float get() = if (durationMs > 0) (positionMs.toFloat() / durationMs).coerceIn(0f, 1f) else 0f
    /** Worth offering "continue": started, not finished. */
    val resumable: Boolean get() = !watched && positionMs > 60_000
    val isEpisode: Boolean get() = key.startsWith("e")
    val id: Int get() = key.drop(1).toIntOrNull() ?: 0
}

private val Context.progressStore by preferencesDataStore(name = "progress")
private val ALL = stringPreferencesKey("all")
private val serializer = MapSerializer(String.serializer(), Progress.serializer())

class ProgressStore(private val context: Context) {
    val all: Flow<Map<String, Progress>> = context.progressStore.data.map { prefs ->
        prefs[ALL]?.let { runCatching { Net.json.decodeFromString(serializer, it) }.getOrNull() } ?: emptyMap()
    }

    suspend fun update(media: Media, positionMs: Long, durationMs: Long) {
        // Counts as watched once the credits roll (last ~7%).
        val watched = durationMs > 0 && positionMs >= durationMs * 0.93
        put(
            Progress(
                key = media.key,
                positionMs = if (watched) 0 else positionMs,
                durationMs = durationMs,
                updated = System.currentTimeMillis(),
                watched = watched,
                title = media.title,
                seriesId = media.seriesId,
                seriesTitle = media.seriesTitle,
                season = media.season,
                episode = media.episode,
            ),
        )
    }

    suspend fun setWatched(media: Media, watched: Boolean) {
        put(
            Progress(
                key = media.key, watched = watched, updated = System.currentTimeMillis(), title = media.title,
                seriesId = media.seriesId, seriesTitle = media.seriesTitle, season = media.season, episode = media.episode,
            ),
        )
    }

    private suspend fun put(p: Progress) {
        context.progressStore.edit { prefs ->
            val current = prefs[ALL]?.let { runCatching { Net.json.decodeFromString(serializer, it) }.getOrNull() } ?: emptyMap()
            // Keep the store small: most recent 2000 entries.
            val next = (current + (p.key to p)).entries.sortedByDescending { it.value.updated }.take(2000).associate { it.key to it.value }
            prefs[ALL] = Net.json.encodeToString(serializer, next)
        }
    }
}
