package app.heimkino.data

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject

enum class ArrKind { Movie, Series }

data class RequestItem(
    val kind: ArrKind,
    val title: String,
    val year: Int,
    val overview: String,
    val poster: String?,
    /** Already known to Radarr/Sonarr (requested). */
    val added: Boolean,
    /** Files are on disk. */
    val available: Boolean,
    val raw: JsonObject,
    /** Id in Radarr/Sonarr (0 = not added yet). */
    val arrId: Int = 0,
    val tmdbId: Int = 0,
    val tvdbId: Int = 0,
    val backdrop: String? = null,
    val rating: Double = 0.0,
    val genres: List<String> = emptyList(),
    val runtime: Int = 0,
    val network: String = "",
    val certification: String = "",
    val seasons: Int = 0,
    /** Partly there (series with some episodes). */
    val partial: Boolean = false,
)

/**
 * Requests without Seerr: search and add go straight to Radarr (movies) and Sonarr (series).
 * Their lookup endpoints proxy the metadata, so no extra TMDB account is needed. Posters of search
 * results are fetched by the Heimkino server, so the phone never contacts TMDB/TVDB itself.
 */
class Arr(private val cfg: ServerConfig) {

    // Goes through the own Heimkino server, which adds the Radarr/Sonarr API key on the NAS.
    private fun app(k: ArrKind) = if (k == ArrKind.Movie) "radarr" else "sonarr"
    private fun base(k: ArrKind) = "${cfg.base}/${app(k)}/api/v3"
    @Suppress("UNUSED_PARAMETER")
    private fun headers(k: ArrKind) = cfg.auth
    private fun name(k: ArrKind) = if (k == ArrKind.Movie) "Radarr" else "Sonarr"
    private fun resource(k: ArrKind) = if (k == ArrKind.Movie) "movie" else "series"

    fun isConfigured(k: ArrKind) = if (k == ArrKind.Movie) cfg.hasRadarr else cfg.hasSonarr

    private suspend fun getJson(k: ArrKind, path: String): JsonElement =
        Net.json.parseToJsonElement(Net.get(base(k) + path, headers(k)))

    suspend fun ping(k: ArrKind): String {
        val o = getJson(k, "/system/status").jsonObject
        return "${name(k)} ${o["version"]?.jsonPrimitive?.contentOrNull ?: ""}".trim()
    }

    suspend fun search(k: ArrKind, q: String): List<RequestItem> =
        getJson(k, "/${resource(k)}/lookup?term=${q.enc()}").jsonArray.map { toItem(k, it.jsonObject) }

    /** Everything Radarr/Sonarr know (for the "da" / "angefragt" marks). */
    suspend fun library(k: ArrKind): List<RequestItem> =
        if (!isConfigured(k)) emptyList() else getJson(k, "/${resource(k)}").jsonArray.map { toItem(k, it.jsonObject) }

    /** One title by its TMDB id (films) or TVDB id (series), as Radarr/Sonarr describe it. */
    suspend fun lookupTmdb(tmdbId: Int): RequestItem? = search(ArrKind.Movie, "tmdb:$tmdbId").firstOrNull()
    suspend fun lookupTvdb(tvdbId: Int): RequestItem? = search(ArrKind.Series, "tvdb:$tvdbId").firstOrNull()

    /** The TMDB id of a title in the library (for "Weil du ... geschaut hast"). */
    suspend fun byId(k: ArrKind, id: Int): RequestItem = toItem(k, getJson(k, "/${resource(k)}/$id").jsonObject)

    /** Requested but not (completely) downloaded yet. */
    suspend fun wanted(k: ArrKind): List<RequestItem> =
        getJson(k, "/${resource(k)}").jsonArray
            .map { toItem(k, it.jsonObject) }
            .filter { !it.available }
            .reversed()
            .take(60)

    suspend fun add(item: RequestItem) {
        val k = item.kind
        val profile = getJson(k, "/qualityprofile").jsonArray.firstOrNull()
            ?.jsonObject?.get("id")?.jsonPrimitive?.intOrNull
            ?: error("${name(k)} hat kein Qualitätsprofil")
        val root = getJson(k, "/rootfolder").jsonArray.firstOrNull()
            ?.jsonObject?.get("path")?.jsonPrimitive?.contentOrNull
            ?: error("${name(k)} hat keinen Root-Ordner")

        val body = buildJsonObject {
            item.raw.forEach { (key, value) -> put(key, value) }
            put("qualityProfileId", profile)
            put("rootFolderPath", root)
            put("monitored", true)
            if (k == ArrKind.Movie) {
                put("minimumAvailability", "released")
                putJsonObject("addOptions") { put("searchForMovie", true) }
            } else {
                put("seasonFolder", true)
                putJsonObject("addOptions") {
                    put("monitor", "all")
                    put("searchForMissingEpisodes", true)
                }
            }
        }
        Net.post(base(k) + "/${resource(k)}", body.toString(), headers(k))
    }

    private fun toItem(k: ArrKind, o: JsonObject): RequestItem {
        fun str(key: String) = o[key]?.jsonPrimitive?.contentOrNull
        val id = o["id"]?.jsonPrimitive?.intOrNull ?: 0
        val available = if (k == ArrKind.Movie) {
            o["hasFile"]?.jsonPrimitive?.booleanOrNull == true
        } else {
            val pct = o["statistics"]?.jsonObject?.get("percentOfEpisodes")?.jsonPrimitive?.doubleOrNull ?: 0.0
            pct >= 100.0
        }
        val remote = str("remotePoster") ?: o["images"]?.jsonArray
            ?.map { it.jsonObject }
            ?.firstOrNull { it["coverType"]?.jsonPrimitive?.contentOrNull == "poster" }
            ?.get("remoteUrl")?.jsonPrimitive?.contentOrNull
        val poster = when {
            id > 0 -> "${cfg.base}/${app(k)}/api/v3/mediacover/$id/poster-500.jpg"
            remote != null -> "${cfg.base}/image?u=${remote.enc()}"
            else -> null
        }
        val images = o["images"]?.jsonArray?.map { it.jsonObject }.orEmpty()
        val fan = images.firstOrNull { it["coverType"]?.jsonPrimitive?.contentOrNull == "fanart" }
            ?.get("remoteUrl")?.jsonPrimitive?.contentOrNull
        val backdrop = when {
            id > 0 && fan != null -> "${cfg.base}/${app(k)}/api/v3/mediacover/$id/fanart.jpg"
            fan != null -> "${cfg.base}/image?u=${fan.enc()}"
            else -> null
        }
        val ratings = o["ratings"]
        val rating = (ratings as? JsonObject)?.let { r ->
            listOf("imdb", "tmdb").firstNotNullOfOrNull { (r[it] as? JsonObject)?.get("value")?.jsonPrimitive?.doubleOrNull?.takeIf { v -> v > 0 } }
                ?: r["value"]?.jsonPrimitive?.doubleOrNull
        } ?: 0.0
        val pct = o["statistics"]?.jsonObject?.get("percentOfEpisodes")?.jsonPrimitive?.doubleOrNull ?: 0.0
        return RequestItem(
            kind = k,
            title = str("title") ?: "?",
            year = o["year"]?.jsonPrimitive?.intOrNull ?: 0,
            overview = str("overview") ?: "",
            poster = poster,
            added = id > 0,
            available = available,
            raw = o,
            arrId = id,
            tmdbId = o["tmdbId"]?.jsonPrimitive?.intOrNull ?: 0,
            tvdbId = o["tvdbId"]?.jsonPrimitive?.intOrNull ?: 0,
            backdrop = backdrop,
            rating = rating,
            genres = o["genres"]?.jsonArray?.mapNotNull { it.jsonPrimitive.contentOrNull }.orEmpty(),
            runtime = o["runtime"]?.jsonPrimitive?.intOrNull ?: 0,
            network = str("network") ?: str("studio") ?: "",
            certification = str("certification") ?: "",
            seasons = o["seasons"]?.jsonArray?.count { (it.jsonObject["seasonNumber"]?.jsonPrimitive?.intOrNull ?: 0) > 0 } ?: 0,
            partial = k == ArrKind.Series && pct > 0.0 && pct < 100.0,
        )
    }
}
