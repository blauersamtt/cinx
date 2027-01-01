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
data class SonarrEpisodeFile(val id: Int = 0, val size: Long = 0, val mediaInfo: ArrMediaInfo? = null)

/** GET /meta/<kind>/<id>: cast and crew (TMDB via Radarr for movies, TVmaze for series and episodes). */
@Serializable
data class MetaPerson(
    val name: String = "", val role: String = "", val photo: String? = null, val voice: Boolean = false, val guest: Boolean = false,
    /** "tmdb:6384" or "tvmaze:14245"; empty on servers before 0.8. */
    val id: String = "",
)

/** GET /text/…: title and description in the device's language; empty when there is none. */
@Serializable
data class LocalText(val title: String = "", val overview: String = "", val source: String = "")

@Serializable
private data class SeasonTexts(val episodes: Map<Int, LocalText> = emptyMap())

/** A title of the library someone took part in. */
@Serializable
data class PersonCredit(val kind: String = "movie", val id: Int = 0, val title: String = "", val role: String = "")

/** GET /person/<source>/<id>: profile, what the library has with this person, and what could be requested. */
@Serializable
data class PersonProfile(
    val name: String = "",
    val photo: String = "",
    val birthday: String = "",
    val deathday: String = "",
    val place: String = "",
    val bio: String = "",
    val source: String = "",
    val library: List<PersonCredit> = emptyList(),
    val more: List<DiscoverItem> = emptyList(),
)

@Serializable
data class Meta(
    val source: String = "",
    val rating: Double? = null,
    val directors: List<String> = emptyList(),
    val writers: List<String> = emptyList(),
    val creators: List<String> = emptyList(),
    val network: String? = null,
    val status: String? = null,
    val image: String? = null,
    val cast: List<MetaPerson> = emptyList(),
    val crew: List<MetaPerson> = emptyList(),
)

/** GET /probe/<kind>/<id>: the streams in the file. */
@Serializable
data class ProbeAudio(
    val index: Int = 0,
    val codec: String = "",
    val channels: Int = 0,
    val language: String = "",
    val languageName: String = "",
    val title: String = "",
    val default: Boolean = false,
)

@Serializable
data class ProbeSub(
    val id: String = "",
    val codec: String = "",
    val language: String = "",
    val languageName: String = "",
    val title: String = "",
    val forced: Boolean = false,
    val text: Boolean = false,
    val external: Boolean = false,
)

@Serializable
data class ProbeVideo(val codec: String = "", val width: Int = 0, val height: Int = 0)

@Serializable
data class Probe(
    val duration: Double = 0.0,
    val container: String = "",
    val video: ProbeVideo? = null,
    val audio: List<ProbeAudio> = emptyList(),
    val subtitles: List<ProbeSub> = emptyList(),
    val preferredAudio: Int = 0,
)

fun ProbeAudio.label(): String {
    val lang = languageName.ifBlank { language.takeIf { it.isNotBlank() && it != "und" }?.uppercase() ?: "Spur ${index + 1}" }
    val ch = when (channels) { 0 -> ""; 1 -> "Mono"; 2 -> "Stereo"; 6 -> "5.1"; 8 -> "7.1"; else -> "$channels Kanäle" }
    val codecName = when (codec.lowercase()) {
        "aac" -> "AAC"; "ac3" -> "Dolby Digital"; "eac3" -> "Dolby Digital+"; "dts" -> "DTS"; "truehd" -> "TrueHD"
        "mp3" -> "MP3"; "opus" -> "Opus"; "flac" -> "FLAC"; else -> codec.uppercase()
    }
    return listOf(lang, listOf(codecName, ch).filter { it.isNotBlank() }.joinToString(" "), title.takeIf { it.isNotBlank() && it != lang })
        .filterNotNull().filter { it.isNotBlank() }.joinToString(" · ")
}

fun ProbeSub.label(): String {
    val lang = languageName.ifBlank { language.takeIf { it.isNotBlank() && it != "und" }?.uppercase() ?: "Unbekannt" }
    val extra = buildList {
        if (forced) add("erzwungen")
        if (title.isNotBlank() && title != "Datei") add(title)
        if (external) add("Datei")
        if (!text) add("Bild")
    }
    return if (extra.isEmpty()) lang else "$lang (${extra.joinToString(", ")})"
}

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
    val youtubeTrailerId: String? = null,
    val studio: String? = null,
    val inCinemas: String? = null,
    val digitalRelease: String? = null,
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
    val firstAired: String? = null,
    val network: String? = null,
    val status: String? = null,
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
    val airDate: String? = null,
    val episodeFile: SonarrEpisodeFile? = null,
)

// ---------------------------------------------------------------- app model

enum class Kind { Movie, Series, Episode }

enum class ScoreSource { Imdb, RottenTomatoes, Tmdb, Metacritic, TvMaze, Rating }

data class Score(val source: ScoreSource, val text: String)

/** "1080p · HEVC · HDR10", "Englisch, Deutsch · AC3 5.1", "Deutsch, Englisch" */
data class Tech(val video: String, val audio: String, val subtitles: String, val sizeBytes: Long = 0)

data class CastMember(val name: String, val role: String, val photo: String?, val guest: Boolean = false, val id: String = "")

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
    /** Release / first air / air date (ISO). */
    val date: String = "",
    val trailer: String? = null,
    val studio: String? = null,
    val network: String? = null,
    val status: String? = null,
    /** Episodes: frame from the file (server thumbnail). */
    val still: String? = null,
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
 * Everything goes through the own CINX server; posters come from Radarr/Sonarr's local artwork cache.
 */
class Library(private val cfg: ServerConfig) {
    private val b = cfg.base

    private suspend fun <T> get(path: String, s: KSerializer<T>): T =
        Net.json.decodeFromString(s, Net.get(b + path, cfg.auth))

    // ---- images
    private fun cover(app: String, id: Int, name: String) = "$b/$app/api/v3/mediacover/$id/$name"
    private fun hasLogo(images: List<ArrImage>) = images.any { it.coverType == "clearlogo" }
    fun episodeThumb(id: Int, width: Int = 480) = "$b/thumb/episode/$id?w=$width"
    fun movieThumb(id: Int, width: Int = 480) = "$b/thumb/movie/$id?w=$width"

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
        date = inCinemas ?: digitalRelease ?: "", trailer = youtubeTrailerId?.takeIf { it.isNotBlank() },
        studio = studio?.takeIf { it.isNotBlank() },
    )

    private fun SonarrSeries.toMedia() = Media(
        kind = Kind.Series, id = id, title = title, year = year, overview = overview.orEmpty(),
        genres = genres.german(), rating = ratings?.best, scores = ratings?.scores().orEmpty(),
        certification = ageLabel(certification), runtimeMin = runtime,
        poster = cover("sonarr", id, "poster-500.jpg"),
        backdrop = if (images.any { it.coverType == "fanart" }) cover("sonarr", id, "fanart.jpg") else null,
        logo = if (hasLogo(images)) cover("sonarr", id, "clearlogo.png") else null,
        added = added.orEmpty(),
        playable = (statistics?.episodeFileCount ?: 0) > 0,
        // Seasons with files; specials (season 0) last.
        seasonNumbers = seasons.filter { (it.statistics?.episodeFileCount ?: 0) > 0 }.map { it.seasonNumber }
            .sortedWith(compareBy { if (it == 0) Int.MAX_VALUE else it }),
        episodeFiles = statistics?.episodeFileCount ?: 0,
        date = firstAired.orEmpty(), network = network?.takeIf { it.isNotBlank() }, status = status,
    )

    private fun SonarrEpisode.toMedia(series: Media?) = Media(
        kind = Kind.Episode, id = id, title = title?.takeIf { it.isNotBlank() } ?: "Folge $episodeNumber",
        overview = overview.orEmpty(), runtimeMin = runtime.takeIf { it > 0 } ?: (series?.runtimeMin ?: 0),
        poster = series?.poster, backdrop = series?.backdrop, still = if (hasFile) episodeThumb(id) else null,
        added = airDateUtc.orEmpty(), playable = hasFile, date = airDate ?: airDateUtc.orEmpty(),
        seriesId = seriesId, seriesTitle = series?.title.orEmpty(), season = seasonNumber, episode = episodeNumber,
        certification = series?.certification, genres = series?.genres.orEmpty(),
        tech = episodeFile?.let { f -> f.mediaInfo?.toTech(f.size) }, network = series?.network,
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
            // "Neu" = newest downloaded episode (Sonarr import history), not the air date.
            val lastImport = runCatching {
                get("/sonarr/api/v3/history?page=1&pageSize=500&sortKey=date&sortDirection=descending&eventType=3", SonarrHistoryPage.serializer())
                    .records.filter { it.seriesId > 0 }.groupBy { it.seriesId }.mapValues { (_, v) -> v.maxOf { it.date } }
            }.getOrDefault(emptyMap())
            get("/sonarr/api/v3/series", ListSerializer(SonarrSeries.serializer()))
                .filter { (it.statistics?.episodeFileCount ?: 0) > 0 }
                .map { s -> s.toMedia().let { m -> lastImport[s.id]?.let { m.copy(added = it) } ?: m } }
        }
    }

    suspend fun movie(id: Int): Media = movies().firstOrNull { it.id == id }
        ?: get("/radarr/api/v3/movie/$id", RadarrMovie.serializer()).toMedia()

    suspend fun seriesById(id: Int): Media = series().firstOrNull { it.id == id }
        ?: get("/sonarr/api/v3/series/$id", SonarrSeries.serializer()).toMedia()

    /** All episodes of a series (including ones not downloaded yet), sorted; specials last. */
    suspend fun episodes(seriesId: Int, force: Boolean = false): List<Media> = cached("episodes:$seriesId", force) {
        val s = runCatching { seriesById(seriesId) }.getOrNull()
        get("/sonarr/api/v3/episode?seriesId=$seriesId&includeEpisodeFile=true", ListSerializer(SonarrEpisode.serializer()))
            .map { it.toMedia(s) }
            .sortedWith(compareBy({ if (it.season == 0) Int.MAX_VALUE else it.season }, { it.episode }))
    }

    suspend fun episode(id: Int): Media {
        val e = get("/sonarr/api/v3/episode/$id?includeEpisodeFile=true", SonarrEpisode.serializer())
        val series = runCatching { seriesById(e.seriesId) }.getOrNull()
        // The single-episode endpoint may leave out the file details; the series list has them.
        val full = if (e.episodeFile?.mediaInfo == null) runCatching { episodes(e.seriesId).firstOrNull { it.id == id } }.getOrNull() else null
        return full ?: e.toMedia(series)
    }

    /** Cast and crew; photos are remote URLs and go through the own server. */
    suspend fun meta(kind: Kind, id: Int): Meta {
        val path = when (kind) { Kind.Movie -> "movie"; Kind.Series -> "series"; Kind.Episode -> "episode" }
        return get("/meta/$path/$id", Meta.serializer())
    }

    fun castOf(meta: Meta): List<CastMember> {
        fun member(c: MetaPerson) = CastMember(c.name, c.role, c.photo?.takeIf { it.isNotBlank() }?.let { proxied(it) }, c.guest, c.id)
        // Servers before 0.8 only send the names of the crew.
        val crew = meta.crew.map(::member).ifEmpty {
            meta.directors.map { CastMember(it, "Regie", null) } + meta.writers.take(3).map { CastMember(it, "Drehbuch", null) } +
                meta.creators.map { CastMember(it, "Idee", null) }
        }
        return meta.cast.map(::member) + crew
    }

    /** The title with its description in the device's language; unchanged when the server has none. */
    suspend fun localized(m: Media): Media {
        val k = when (m.kind) { Kind.Movie -> "movie"; Kind.Series -> "series"; Kind.Episode -> "episode" }
        val t = get("/text/$k/${m.id}", LocalText.serializer())
        return m.copy(
            overview = t.overview.ifBlank { m.overview },
            title = if (m.kind == Kind.Episode) t.title.ifBlank { m.title } else m.title,
        )
    }

    /** Translated titles and descriptions of a season, by episode number. */
    suspend fun seasonTexts(seriesId: Int, season: Int): Map<Int, LocalText> = get("/text/season/$seriesId/$season", SeasonTexts.serializer()).episodes

    /** [id] as in [CastMember.id]. */
    suspend fun person(id: String): PersonProfile = get("/person/${id.replace(':', '/')}", PersonProfile.serializer())

    fun proxied(remote: String) = "$b/image?u=${remote.enc()}"

    /** YouTube key of the trailer the server found (Radarr, else TMDB; series: per season when [season] > 0). */
    suspend fun trailer(kind: Kind, id: Int, season: Int = 0): String? {
        val k = when (kind) { Kind.Movie -> "movie"; Kind.Series -> "series"; Kind.Episode -> return null }
        val text = Net.get("$b/trailer/$k/$id" + (if (season > 0) "?season=$season" else ""), cfg.auth)
        val el = Net.json.parseToJsonElement(text) as? kotlinx.serialization.json.JsonObject ?: return null
        val t = el["trailer"] as? kotlinx.serialization.json.JsonObject ?: return null
        return (t["key"] as? kotlinx.serialization.json.JsonPrimitive)?.content?.takeIf { it.matches(Regex("[A-Za-z0-9_-]{6,20}")) }
    }

    suspend fun probe(kind: Kind, id: Int): Probe =
        get("/probe/${kindPath(kind)}/$id?lang=${java.util.Locale.getDefault().language}", Probe.serializer())

    fun subsUrl(kind: Kind, id: Int, subId: String) = "$b/subs/${kindPath(kind)}/$id/$subId.vtt"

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
    fun hlsUrl(kind: Kind, id: Int, session: String, audio: Int? = null) =
        "$b/hls/${kindPath(kind)}/$id/$session/main.m3u8?" +
            (if (audio != null && audio >= 0) "audio=$audio" else "lang=${java.util.Locale.getDefault().language}")
    suspend fun stopTranscode(session: String) {
        runCatching { Net.delete("$b/hls/$session", cfg.auth) }
    }

    private suspend fun cached(name: String, force: Boolean, load: suspend () -> List<Media>): List<Media> {
        val key = "$b|${cfg.profileKey}|$name"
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
    val user: ProfileInfo? = null,
    val shared: Boolean = true,
    val tmdb: Boolean = false,
    /** Audiobookshelf is set up. */
    val audiobooks: Boolean = false,
    /** false, "rmab" or "prowlarr": how new audiobooks can be requested. */
    val audiobookRequests: kotlinx.serialization.json.JsonElement? = null,
) {
    val bookRequests: String
        get() = (audiobookRequests as? kotlinx.serialization.json.JsonPrimitive)?.takeIf { it.isString }?.content.orEmpty()
}

@Serializable
data class ProfileInfo(
    val id: String = "",
    val name: String = "",
    val color: String = "",
    val pin: Boolean = false,
    val owner: Boolean = false,
    val kids: Boolean = false,
    val maxAge: Int = 0,
    val canRequest: Boolean = false,
)

@Serializable
data class DeviceInfo(val id: String = "", val name: String = "")

@Serializable
data class ProfilesResponse(
    val required: Boolean = false,
    val current: ProfileInfo? = null,
    val shared: Boolean = true,
    val device: DeviceInfo? = null,
    val profiles: List<ProfileInfo> = emptyList(),
)

@Serializable
data class ProfileChoice(val profile: String = "", val user: ProfileInfo? = null)

suspend fun loadProfiles(cfg: ServerConfig): ProfilesResponse =
    Net.json.decodeFromString(ProfilesResponse.serializer(), Net.get(cfg.base + "/api/profiles", cfg.auth))

suspend fun chooseProfile(cfg: ServerConfig, id: String, pin: String?): ProfileChoice {
    val body = kotlinx.serialization.json.buildJsonObject {
        put("id", kotlinx.serialization.json.JsonPrimitive(id))
        if (pin != null) put("pin", kotlinx.serialization.json.JsonPrimitive(pin))
    }
    return Net.json.decodeFromString(ProfileChoice.serializer(), Net.post(cfg.base + "/api/profile", body.toString(), cfg.auth))
}

@Serializable
private data class PairResponse(val token: String = "")

/** True if the user typed a 6-digit pairing code (from the server's /admin page) instead of a token. */
fun isPairingCode(input: String) = input.filter { !it.isWhitespace() }.let { it.length == 6 && it.all(Char::isDigit) }

/** Exchanges a one-time pairing code for the server's token. */
suspend fun pairToken(url: String, code: String, deviceName: String): String {
    val body = kotlinx.serialization.json.buildJsonObject {
        put("code", kotlinx.serialization.json.JsonPrimitive(code.filter(Char::isDigit)))
        put("name", kotlinx.serialization.json.JsonPrimitive(deviceName))
    }.toString()
    val r = Net.json.decodeFromString(PairResponse.serializer(), Net.post(url.base() + "/api/pair", body))
    return r.token.ifBlank { error("Server hat kein Token geliefert") }
}

suspend fun serverInfo(cfg: ServerConfig): ServerInfo =
    Net.json.decodeFromString(ServerInfo.serializer(), Net.get(cfg.base + "/api/info", cfg.auth))

@Serializable
data class SonarrHistoryPage(val records: List<SonarrHistoryRecord> = emptyList())

@Serializable
data class SonarrHistoryRecord(val seriesId: Int = 0, val date: String = "")
