package app.heimkino.data

import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import java.util.concurrent.ConcurrentHashMap
import kotlin.math.roundToInt

// ---------------------------------------------------------------- Radarr / Sonarr DTOs (only the fields we use)

@Serializable
data class ArrImage(val coverType: String = "", val remoteUrl: String? = null)

@Serializable
data class ArrRatingValue(val value: Double = 0.0, val votes: Int = 0)

/** Radarr v4+ nests ratings per source; Sonarr has a flat value. */
@Serializable
data class ArrRatings(
    val imdb: ArrRatingValue? = null,
    val tmdb: ArrRatingValue? = null,
    val metacritic: ArrRatingValue? = null,
    val rottenTomatoes: ArrRatingValue? = null,
    val value: Double? = null,
) {
    val best: Double? get() = (imdb?.value?.takeIf { it > 0 } ?: tmdb?.value?.takeIf { it > 0 } ?: value)?.takeIf { it > 0.0 }

    /** Badges like Plex: IMDb 8.3 · RT 84% · TMDB 79% · Metacritic 72 (only sources that have a value). */
    fun scores(): List<Score> = buildList {
        imdb?.value?.takeIf { it > 0 }?.let { add(Score(ScoreSource.Imdb, String.format(java.util.Locale.GERMAN, "%.1f", it))) }
        rottenTomatoes?.value?.takeIf { it > 0 }?.let { add(Score(ScoreSource.RottenTomatoes, "${it.roundToInt()}%")) }
        tmdb?.value?.takeIf { it > 0 }?.let { add(Score(ScoreSource.Tmdb, "${(it * 10).roundToInt()}%")) }
        metacritic?.value?.takeIf { it > 0 }?.let { add(Score(ScoreSource.Metacritic, "${it.roundToInt()}")) }
        if (isEmpty()) value?.takeIf { it > 0 }?.let { add(Score(ScoreSource.Rating, String.format(java.util.Locale.GERMAN, "%.1f", it))) }
    }
}

/** Technical details Radarr/Sonarr read from the file. */
@Serializable
data class ArrMediaInfo(
    val audioChannels: Double = 0.0,
    val audioCodec: String? = null,
    val audioLanguages: String? = null,
    val resolution: String? = null,
    val videoCodec: String? = null,
    val videoDynamicRangeType: String? = null,
    val subtitles: String? = null,
)

@Serializable
data class RadarrFile(val id: Int = 0, val dateAdded: String? = null, val mediaInfo: ArrMediaInfo? = null, val size: Long = 0)

@Serializable
data class RadarrCredit(
    val personName: String = "",
    val character: String? = null,
    val job: String? = null,
    val type: String = "",
    val order: Int = 0,
    val images: List<ArrImage> = emptyList(),
)

@Serializable
data class RadarrMovie(
    val id: Int = 0,
    val title: String = "",
    val year: Int = 0,
    val overview: String? = null,
    val runtime: Int = 0,
    val genres: List<String> = emptyList(),
    val certification: String? = null,
    val ratings: ArrRatings? = null,
    val hasFile: Boolean = false,
    val added: String? = null,
    val images: List<ArrImage> = emptyList(),
    val movieFile: RadarrFile? = null,
)

@Serializable
data class SonarrSeasonStats(val episodeFileCount: Int = 0, val episodeCount: Int = 0)

@Serializable
data class SonarrSeason(val seasonNumber: Int = 0, val statistics: SonarrSeasonStats? = null)

@Serializable
data class SonarrStats(val seasonCount: Int = 0, val episodeFileCount: Int = 0, val episodeCount: Int = 0)

@Serializable
data class SonarrSeries(
    val id: Int = 0,
    val title: String = "",
    val year: Int = 0,
    val overview: String? = null,
    val runtime: Int = 0,
    val genres: List<String> = emptyList(),
    val certification: String? = null,
    val ratings: ArrRatings? = null,
    val added: String? = null,
    val previousAiring: String? = null,
    val images: List<ArrImage> = emptyList(),
    val seasons: List<SonarrSeason> = emptyList(),
    val statistics: SonarrStats? = null,
)

@Serializable
data class SonarrEpisode(
    val id: Int = 0,
    val seriesId: Int = 0,
    val seasonNumber: Int = 0,
    val episodeNumber: Int = 0,
    val title: String? = null,
    val overview: String? = null,
    val hasFile: Boolean = false,
    val runtime: Int = 0,
    val airDateUtc: String? = null,
)

// ---------------------------------------------------------------- app model

enum class Kind { Movie, Series, Episode }

enum class ScoreSource { Imdb, RottenTomatoes, Tmdb, Metacritic, Rating }

data class Score(val source: ScoreSource, val text: String)

/** "1080p · HEVC · HDR10", "Englisch, Deutsch · AC3 5.1", "Deutsch, Englisch" */
data class Tech(val video: String, val audio: String, val subtitles: String, val sizeBytes: Long = 0)

data class CastMember(val name: String, val role: String, val photo: String?)

data class Credits(val directors: List<String>, val writers: List<String>, val cast: List<CastMember>)

/** One thing the UI shows: a movie, a series or an episode. */
data class Media(
    val kind: Kind,
    val id: Int,
    val title: String,
    val year: Int = 0,
    val overview: String = "",
    val genres: List<String> = emptyList(),
    val rating: Double? = null,
    val scores: List<Score> = emptyList(),
    val tech: Tech? = null,
    val certification: String? = null,
    val runtimeMin: Int = 0,
    val poster: String? = null,
    val backdrop: String? = null,
    val logo: String? = null,
    /** ISO date used for "newly added" sorting. */
    val added: String = "",
    val playable: Boolean = false,
    val seasonNumbers: List<Int> = emptyList(),
    val episodeFiles: Int = 0,
    // Episodes only
    val seriesId: Int = 0,
    val seriesTitle: String = "",
    val season: Int = 0,
    val episode: Int = 0,
) {
    /** Navigation key: m12, s3, e1101. */
    val key: String get() = keyOf(kind, id)
    val episodeLabel: String get() = "S$season:F$episode"

    companion object {
        fun keyOf(kind: Kind, id: Int) = when (kind) {
            Kind.Movie -> "m$id"
            Kind.Series -> "s$id"
            Kind.Episode -> "e$id"
        }

        fun parseKey(key: String): Pair<Kind, Int>? {
            val id = key.drop(1).toIntOrNull() ?: return null
            return when (key.firstOrNull()) {
                'm' -> Kind.Movie to id
                's' -> Kind.Series to id
                'e' -> Kind.Episode to id
                else -> null
            }
        }
    }
}

private val GENRES_DE = mapOf(
    "Adventure" to "Abenteuer", "Comedy" to "Komödie", "Crime" to "Krimi", "Documentary" to "Dokumentation",
    "Family" to "Familie", "History" to "Historie", "Music" to "Musik", "Romance" to "Romantik",
    "Science Fiction" to "Science-Fiction", "War" to "Krieg", "Kids" to "Kinder", "Talk" to "Talkshow",
    "Action & Adventure" to "Action & Abenteuer", "War & Politics" to "Krieg & Politik", "Mini-Series" to "Miniserie",
    "Biography" to "Biografie", "Suspense" to "Spannung", "Game Show" to "Spielshow", "Food" to "Kochen",
    "Home and Garden" to "Haus & Garten", "Children" to "Kinder", "Travel" to "Reisen", "Nature" to "Natur",
)

private fun List<String>.german() = map { GENRES_DE[it] ?: it }

private val LANG_DE = mapOf(
    "english" to "Englisch", "eng" to "Englisch", "en" to "Englisch",
    "german" to "Deutsch", "ger" to "Deutsch", "deu" to "Deutsch", "de" to "Deutsch",
    "french" to "Französisch", "fre" to "Französisch", "fra" to "Französisch",
    "spanish" to "Spanisch", "spa" to "Spanisch", "italian" to "Italienisch", "ita" to "Italienisch",
    "japanese" to "Japanisch", "jpn" to "Japanisch", "korean" to "Koreanisch", "kor" to "Koreanisch",
    "chinese" to "Chinesisch", "chi" to "Chinesisch", "zho" to "Chinesisch", "dutch" to "Niederländisch",
    "dut" to "Niederländisch", "nld" to "Niederländisch", "russian" to "Russisch", "rus" to "Russisch",
    "portuguese" to "Portugiesisch", "por" to "Portugiesisch", "swedish" to "Schwedisch", "swe" to "Schwedisch",
    "danish" to "Dänisch", "dan" to "Dänisch", "norwegian" to "Norwegisch", "nor" to "Norwegisch",
    "finnish" to "Finnisch", "fin" to "Finnisch", "polish" to "Polnisch", "pol" to "Polnisch",
    "turkish" to "Türkisch", "tur" to "Türkisch", "hindi" to "Hindi", "hin" to "Hindi",
)

/** "English/German" or "eng/ger" -> "Englisch, Deutsch" */
private fun languages(raw: String?): String =
    raw.orEmpty().split('/', ',').map { it.trim() }.filter { it.isNotEmpty() }
        .map { LANG_DE[it.lowercase()] ?: it }.distinct().joinToString(", ")

private fun videoCodec(c: String?): String = when (c?.lowercase()) {
    null, "" -> ""
    "x265", "h265", "hevc" -> "HEVC"
    "x264", "h264", "avc" -> "H.264"
    "av1" -> "AV1"
    "vp9" -> "VP9"
    "mpeg2", "mpeg2video" -> "MPEG-2"
    else -> c
}

private fun resolutionLabel(r: String?): String {
    val w = r?.substringBefore('x')?.trim()?.toIntOrNull() ?: return ""
    return when {
        w >= 3800 -> "4K"
        w >= 1900 -> "1080p"
        w >= 1260 -> "720p"
        w > 0 -> "SD"
        else -> ""
    }
}

private fun channels(c: Double): String = when {
    c <= 0 -> ""
    c == 1.0 -> "Mono"
    c == 2.0 -> "Stereo"
    else -> String.format(java.util.Locale.US, "%.1f", c)
}

fun ArrMediaInfo.toTech(size: Long = 0): Tech {
    val video = listOf(resolutionLabel(resolution), videoCodec(videoCodec), videoDynamicRangeType.orEmpty())
        .filter { it.isNotBlank() }.joinToString(" · ")
    val audioFormat = listOf(audioCodec.orEmpty(), channels(audioChannels)).filter { it.isNotBlank() }.joinToString(" ")
    val audio = listOf(languages(audioLanguages), audioFormat).filter { it.isNotBlank() }.joinToString(" · ")
    return Tech(video, audio, languages(subtitles).ifEmpty { "Keine" }, size)
}

/** Readable age rating: "12" -> "12+", others unchanged. */
fun ageLabel(cert: String?): String? =
    cert?.trim()?.takeIf { it.isNotEmpty() }?.let { if (it.all(Char::isDigit)) "$it+" else it }

/**
 * The library is what Radarr and Sonarr already know: every movie and episode with a file on the NAS.
 * Everything goes through the own Heimkino server; posters come from Radarr/Sonarr's local artwork cache.
 */
class Library(private val cfg: ServerConfig) {
    private val b = cfg.base

    private suspend fun <T> get(path: String, s: KSerializer<T>): T =
        Net.json.decodeFromString(s, Net.get(b + path, cfg.auth))

    // ---- images
    private fun cover(app: String, id: Int, name: String) = "$b/$app/api/v3/mediacover/$id/$name"
    private fun hasLogo(images: List<ArrImage>) = images.any { it.coverType == "clearlogo" }
    fun episodeThumb(id: Int, width: Int = 480) = "$b/thumb/episode/$id?w=$width"

    // ---- mapping
    private fun RadarrMovie.toMedia() = Media(
        kind = Kind.Movie, id = id, title = title, year = year, overview = overview.orEmpty(),
        genres = genres.german(), rating = ratings?.best, scores = ratings?.scores().orEmpty(),
        tech = movieFile?.let { f -> f.mediaInfo?.toTech(f.size) },
        certification = ageLabel(certification), runtimeMin = runtime,
        poster = cover("radarr", id, "poster-500.jpg"),
        backdrop = if (images.any { it.coverType == "fanart" }) cover("radarr", id, "fanart.jpg") else null,
        logo = if (hasLogo(images)) cover("radarr", id, "clearlogo.png") else null,
        added = movieFile?.dateAdded ?: added.orEmpty(), playable = hasFile,
    )

    private fun SonarrSeries.toMedia() = Media(
        kind = Kind.Series, id = id, title = title, year = year, overview = overview.orEmpty(),
        genres = genres.german(), rating = ratings?.best, scores = ratings?.scores().orEmpty(),
        certification = ageLabel(certification), runtimeMin = runtime,
        poster = cover("sonarr", id, "poster-500.jpg"),
        backdrop = if (images.any { it.coverType == "fanart" }) cover("sonarr", id, "fanart.jpg") else null,
        logo = if (hasLogo(images)) cover("sonarr", id, "clearlogo.png") else null,
        added = previousAiring ?: added.orEmpty(),
        playable = (statistics?.episodeFileCount ?: 0) > 0,
        // Seasons with files; specials (season 0) last.
        seasonNumbers = seasons.filter { (it.statistics?.episodeFileCount ?: 0) > 0 }.map { it.seasonNumber }
            .sortedWith(compareBy { if (it == 0) Int.MAX_VALUE else it }),
        episodeFiles = statistics?.episodeFileCount ?: 0,
    )

    private fun SonarrEpisode.toMedia(series: Media?) = Media(
        kind = Kind.Episode, id = id, title = title?.takeIf { it.isNotBlank() } ?: "Folge $episodeNumber",
        overview = overview.orEmpty(), runtimeMin = runtime.takeIf { it > 0 } ?: (series?.runtimeMin ?: 0),
        poster = series?.poster, backdrop = if (hasFile) episodeThumb(id) else series?.backdrop,
        added = airDateUtc.orEmpty(), playable = hasFile,
        seriesId = seriesId, seriesTitle = series?.title.orEmpty(), season = seasonNumber, episode = episodeNumber,
        certification = series?.certification, genres = series?.genres.orEmpty(),
    )

    // ---- queries (whole lists are cached briefly, since Radarr/Sonarr always return everything)
    suspend fun movies(force: Boolean = false): List<Media> {
        if (!cfg.hasRadarr) return emptyList()
        return cached("movies", force) {
            get("/radarr/api/v3/movie", ListSerializer(RadarrMovie.serializer())).filter { it.hasFile }.map { it.toMedia() }
        }
    }

    suspend fun series(force: Boolean = false): List<Media> {
        if (!cfg.hasSonarr) return emptyList()
        return cached("series", force) {
            get("/sonarr/api/v3/series", ListSerializer(SonarrSeries.serializer()))
                .filter { (it.statistics?.episodeFileCount ?: 0) > 0 }.map { it.toMedia() }
        }
    }

    suspend fun movie(id: Int): Media = movies().firstOrNull { it.id == id }
        ?: get("/radarr/api/v3/movie/$id", RadarrMovie.serializer()).toMedia()

    suspend fun seriesById(id: Int): Media = series().firstOrNull { it.id == id }
        ?: get("/sonarr/api/v3/series/$id", SonarrSeries.serializer()).toMedia()

    /** All episodes of a series (including ones not downloaded yet), sorted; specials last. */
    suspend fun episodes(seriesId: Int): List<Media> {
        val s = runCatching { seriesById(seriesId) }.getOrNull()
        return get("/sonarr/api/v3/episode?seriesId=$seriesId", ListSerializer(SonarrEpisode.serializer()))
            .map { it.toMedia(s) }
            .sortedWith(compareBy({ if (it.season == 0) Int.MAX_VALUE else it.season }, { it.episode }))
    }

    suspend fun episode(id: Int): Media {
        val e = get("/sonarr/api/v3/episode/$id", SonarrEpisode.serializer())
        return e.toMedia(runCatching { seriesById(e.seriesId) }.getOrNull())
    }

    /** Director, writers and the main cast (Radarr only; photos come through the own server). */
    suspend fun credits(movieId: Int): Credits {
        val all = get("/radarr/api/v3/credit?movieId=$movieId", ListSerializer(RadarrCredit.serializer()))
        val crew = all.filter { it.type == "crew" }
        fun jobs(vararg names: String) = crew.filter { c -> names.any { it.equals(c.job, ignoreCase = true) } }
            .map { it.personName }.distinct()
        val cast = all.filter { it.type == "cast" }.sortedBy { it.order }.take(20).map { c ->
            val photo = c.images.firstOrNull { it.coverType == "headshot" }?.remoteUrl
            CastMember(c.personName, c.character.orEmpty(), photo?.let { "$b/image?u=${it.enc()}" })
        }
        return Credits(jobs("Director"), jobs("Screenplay", "Writer", "Story", "Novel").take(4), cast)
    }

    suspend fun byKey(key: String): Media {
        val (kind, id) = Media.parseKey(key) ?: error("Unbekannter Titel")
        return when (kind) {
            Kind.Movie -> movie(id)
            Kind.Series -> seriesById(id)
            Kind.Episode -> episode(id)
        }
    }

    // ---- playback
    private fun kindPath(kind: Kind) = if (kind == Kind.Movie) "movie" else "episode"
    fun streamUrl(kind: Kind, id: Int) = "$b/stream/${kindPath(kind)}/$id"
    fun hlsUrl(kind: Kind, id: Int, session: String) =
        "$b/hls/${kindPath(kind)}/$id/$session/main.m3u8?lang=${java.util.Locale.getDefault().language}"
    suspend fun stopTranscode(session: String) {
        runCatching { Net.delete("$b/hls/$session", cfg.auth) }
    }

    private suspend fun cached(name: String, force: Boolean, load: suspend () -> List<Media>): List<Media> {
        val key = "$b|$name"
        val hit = cache[key]
        if (!force && hit != null && System.currentTimeMillis() - hit.first < 5 * 60_000) return hit.second
        return load().also { cache[key] = System.currentTimeMillis() to it }
    }

    companion object {
        private val cache = ConcurrentHashMap<String, Pair<Long, List<Media>>>()
        fun invalidate() = cache.clear()
    }
}

@Serializable
data class ServerInfo(
    val version: String = "",
    val radarr: Boolean = false,
    val sonarr: Boolean = false,
    val sab: Boolean = false,
    val hwaccel: String = "none",
)

@Serializable
private data class PairResponse(val token: String = "")

/** True if the user typed a 6-digit pairing code (from the server's /admin page) instead of a token. */
fun isPairingCode(input: String) = input.filter { !it.isWhitespace() }.let { it.length == 6 && it.all(Char::isDigit) }

/** Exchanges a one-time pairing code for the server's token. */
suspend fun pairToken(url: String, code: String): String {
    val body = "{\"code\":\"${code.filter(Char::isDigit)}\"}"
    val r = Net.json.decodeFromString(PairResponse.serializer(), Net.post(url.base() + "/api/pair", body))
    return r.token.ifBlank { error("Server hat kein Token geliefert") }
}

suspend fun serverInfo(url: String, token: String): ServerInfo {
    val cfg = ServerConfig(serverUrl = url, token = token)
    return Net.json.decodeFromString(ServerInfo.serializer(), Net.get(cfg.base + "/api/info", cfg.auth))
}
