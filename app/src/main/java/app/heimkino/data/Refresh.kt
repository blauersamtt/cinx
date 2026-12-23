package app.heimkino.data

import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.add
import kotlinx.serialization.json.putJsonArray

/** A folder on the NAS that Radarr/Sonarr do not know yet, with the title it probably is. */
@Serializable
data class FoundFolder(
    val key: String = "",
    val kind: String = "movie",
    val name: String = "",
    val title: String = "",
    val year: Int? = null,
    /** Name and year match exactly. */
    val sure: Boolean = false,
    val poster: String? = null,
)

@Serializable
data class RefreshAdded(val movies: Int = 0, val episodes: Int = 0)

@Serializable
data class RefreshStatus(
    val running: Boolean = false,
    val error: String = "",
    val added: RefreshAdded? = null,
    val folders: List<FoundFolder> = emptyList(),
)

@Serializable
private data class AdoptFailure(val title: String = "", val error: String = "")

@Serializable
private data class AdoptAnswer(val done: Int = 0, val failed: List<AdoptFailure> = emptyList())

/**
 * "Mediathek erneuern": the server lets Radarr/Sonarr look through their folders again. Runs in the app's scope,
 * so it goes on while the user browses.
 */
object LibraryRefresh {
    val running = MutableStateFlow(false)
    /** Folders to decide about, with the server they belong to (null: nothing to ask). */
    val found = MutableStateFlow<Pair<ServerConfig, List<FoundFolder>>?>(null)
    /** Goes up when the lists should be loaded again. */
    val version = MutableStateFlow(0)

    private fun reload() { Library.invalidate(); version.update { it + 1 } }
    private fun parse(text: String) = Net.json.decodeFromString(RefreshStatus.serializer(), text)

    /** Returns the sentence to show at the end. */
    suspend fun run(cfg: ServerConfig): String {
        if (!running.compareAndSet(expect = false, update = true)) return "Die Mediathek wird schon erneuert."
        try {
            val url = cfg.base + "/api/library/refresh"
            var s = try {
                parse(Net.post(url, "{}", cfg.auth))
            } catch (e: HttpException) {
                if (e.code == 404) error("Dafür braucht dein Server CINX 0.7.0 oder neuer.") else throw e
            }
            while (s.running) {
                delay(2_000)
                s = parse(Net.get(url, cfg.auth))
            }
            if (s.error.isNotBlank()) error(s.error)
            reload()
            if (s.folders.isNotEmpty()) found.value = cfg to s.folders
            val m = s.added?.movies ?: 0
            val e = s.added?.episodes ?: 0
            val news = listOfNotNull(
                if (m == 1) "1 neuer Film" else if (m > 1) "$m neue Filme" else null,
                if (e == 1) "1 neue Folge" else if (e > 1) "$e neue Folgen" else null,
            )
            return when {
                news.isNotEmpty() -> news.joinToString(" und ") + " gefunden"
                s.folders.isNotEmpty() -> "Neue Ordner gefunden"
                else -> "Alles aktuell, nichts Neues gefunden"
            }
        } finally {
            running.value = false
        }
    }

    /** Takes the chosen folders into Radarr/Sonarr; returns the sentence to show. */
    suspend fun adopt(cfg: ServerConfig, keys: Collection<String>): String {
        val body = buildJsonObject { putJsonArray("keys") { keys.forEach { add(it) } } }
        val r = Net.json.decodeFromString(AdoptAnswer.serializer(), Net.post(cfg.base + "/api/library/adopt", body.toString(), cfg.auth))
        r.failed.firstOrNull()?.let { return "${it.title}: ${it.error}" }
        return "${r.done} Titel übernommen, gleich in der Mediathek zu sehen."
    }

    /** Radarr/Sonarr read the files of a new title in the background: look again a little later. */
    suspend fun reloadLater() { delay(8_000); reload() }
}
