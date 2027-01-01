package app.heimkino.data

import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/** A title from the server's discover lists (TMDB, or IMDb/TVmaze without a TMDB key). */
@Serializable
data class DiscoverItem(
    val kind: String = "movie",
    val tmdbId: Int = 0,
    val tvdbId: Int = 0,
    val title: String = "",
    val year: Int? = null,
    val date: String = "",
    val overview: String = "",
    val poster: String? = null,
    val backdrop: String? = null,
    val rating: Double = 0.0,
    /** On a person's page: the part they play, or "Regie". */
    val role: String = "",
    /** The original picture address (the shown one goes through the server). */
    val posterRemote: String? = null,
) {
    val arrKind: ArrKind get() = if (kind == "movie") ArrKind.Movie else ArrKind.Series
}

@Serializable
private data class DiscoverPage(val results: List<DiscoverItem> = emptyList())

@Serializable
private data class TvdbAnswer(val tvdbId: Int? = null)

@Serializable
data class RequestLogUser(val name: String = "", val color: String = "")

/** One line of the server's request log ("Letzte Anfragen"). */
@Serializable
data class RequestLogEntry(
    val kind: String = "movie",
    val title: String = "",
    val year: Int? = null,
    val tmdbId: Int? = null,
    val tvdbId: Int? = null,
    val poster: String? = null,
    val at: Long = 0,
    val user: RequestLogUser? = null,
)

/**
 * Seerr-style discovery over the own server: trend lists, recommendations, "more like this" and the shared
 * request log. Remote pictures go through the server's /image proxy, so the device never talks to TMDB.
 */
class Discover(private val cfg: ServerConfig) {
    private val b = cfg.base

    fun img(url: String?): String? = when {
        url.isNullOrBlank() -> null
        url.startsWith(b) -> url
        url.startsWith("http") -> "$b/image?u=${url.enc()}"
        else -> b + url
    }

    private suspend fun page(path: String): List<DiscoverItem> =
        Net.json.decodeFromString(DiscoverPage.serializer(), Net.get(b + path, cfg.auth)).results
            .map(::shown)

    suspend fun list(name: String): List<DiscoverItem> = page("/discover/$name")
    suspend fun similar(kind: ArrKind, tmdbId: Int): List<DiscoverItem> =
        page("/discover/similar/${if (kind == ArrKind.Movie) "movie" else "tv"}/$tmdbId")
    suspend fun radarrRecommendations(): List<DiscoverItem> = page("/discover/radarr-empfehlungen")

    /** Description in the device's language, or null. */
    suspend fun overview(kind: ArrKind, tmdbId: Int, tvdbId: Int): String? {
        val path = when {
            kind == ArrKind.Movie -> if (tmdbId > 0) "tmdb-movie/$tmdbId" else return null
            tmdbId > 0 -> "tmdb-tv/$tmdbId"
            tvdbId > 0 -> "tvdb/$tvdbId"
            else -> return null
        }
        return Net.json.decodeFromString(LocalText.serializer(), Net.get("$b/text/$path", cfg.auth)).overview.takeIf { it.isNotBlank() }
    }

    /** Pictures through the own server, as in the lists. */
    fun shown(x: DiscoverItem) = x.copy(posterRemote = x.poster, poster = img(x.poster), backdrop = img(x.backdrop))

    suspend fun tvdbOf(tmdbId: Int): Int? =
        Net.json.decodeFromString(TvdbAnswer.serializer(), Net.get("$b/discover/tv/$tmdbId/tvdb", cfg.auth)).tvdbId

    suspend fun requestLog(): List<RequestLogEntry> =
        Net.json.decodeFromString(ListSerializer(RequestLogEntry.serializer()), Net.get("$b/api/requests", cfg.auth))
            .map { it.copy(poster = img(it.poster)) }

    /** Notes a request in the shared log, so everyone sees "Letzte Anfragen". */
    suspend fun logRequest(r: RequestItem, poster: String?) {
        val body = buildJsonObject {
            put("kind", if (r.kind == ArrKind.Movie) "movie" else "series")
            put("title", r.title)
            if (r.year > 0) put("year", r.year)
            if (r.tmdbId > 0) put("tmdbId", r.tmdbId)
            if (r.tvdbId > 0) put("tvdbId", r.tvdbId)
            if (!poster.isNullOrBlank()) put("poster", poster)
        }
        Net.post("$b/api/requests", body.toString(), cfg.auth)
    }

    /**
     * YouTube key of a trailer for a title that is not in the library yet, in the device's language if there is one.
     * [known] is Radarr's (mostly English) trailer id, used when nothing better turns up.
     */
    suspend fun trailer(kind: ArrKind, tmdbId: Int, title: String, year: Int, known: String?): String? {
        fun key(text: String): String? =
            Regex(""""key"\s*:\s*"([A-Za-z0-9_-]{6,20})"""").find(text)?.groupValues?.get(1)
        val kindParam = if (kind == ArrKind.Movie) "movie" else "series"
        return runCatching {
            key(Net.get("$b/trailer/search?kind=$kindParam&q=${title.enc()}&year=${if (year > 0) year.toString() else ""}" +
                (if (tmdbId > 0) "&tmdb=$tmdbId" else "") + (if (known != null) "&yt=${known.enc()}" else ""), cfg.auth))
        }.getOrNull() ?: known
    }
}

/** What Radarr/Sonarr already know, to mark discover titles as "da" or "angefragt". */
class LibraryIndex(movies: List<RequestItem>, series: List<RequestItem>) {
    private val movie = movies.filter { it.tmdbId > 0 }.associateBy { it.tmdbId }
    private val seriesTmdb = series.filter { it.tmdbId > 0 }.associateBy { it.tmdbId }
    private val seriesTvdb = series.filter { it.tvdbId > 0 }.associateBy { it.tvdbId }

    fun find(kind: ArrKind, tmdbId: Int, tvdbId: Int = 0): RequestItem? =
        if (kind == ArrKind.Movie) movie[tmdbId.takeIf { it > 0 } ?: -1]
        else seriesTmdb[tmdbId.takeIf { it > 0 } ?: -1] ?: seriesTvdb[tvdbId.takeIf { it > 0 } ?: -1]

    companion object {
        val Empty = LibraryIndex(emptyList(), emptyList())
    }
}
