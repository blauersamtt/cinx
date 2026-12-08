package app.heimkino.data

import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

// Audiobooks: the CINX server talks to Audiobookshelf (library, audio), ReadMeABook or Prowlarr (requests).
// Shapes as the server sends them (server.js: absBook, absDetail, rmabBook, ...).

@Serializable
data class BookAuthor(val id: String = "", val name: String = "")

@Serializable
data class BookSeriesRef(val id: String = "", val name: String = "", val sequence: String = "")

@Serializable
data class BookTrack(val ino: String = "", val start: Double = 0.0, val duration: Double = 0.0, val mime: String = "")

@Serializable
data class BookChapter(val start: Double = 0.0, val end: Double = 0.0, val title: String = "")

@Serializable
data class Book(
    val id: String = "",
    val title: String = "",
    val subtitle: String = "",
    val author: String = "",
    val authors: List<BookAuthor> = emptyList(),
    val narrator: String = "",
    val series: String = "",
    val seriesList: List<BookSeriesRef> = emptyList(),
    val sequence: String = "",
    val duration: Double = 0.0,
    val genres: List<String> = emptyList(),
    val year: Int? = null,
    val publisher: String = "",
    val language: String = "",
    val description: String = "",
    val addedAt: Long = 0,
    val numChapters: Int = 0,
    val cover: String? = null,
    val tracks: List<BookTrack> = emptyList(),
    val chapters: List<BookChapter> = emptyList(),
) {
    val progressKey get() = "audiobook:$id"
}

@Serializable
data class BookPage(val total: Int = 0, val page: Int = 0, val limit: Int = 0, val results: List<Book> = emptyList())

@Serializable
data class BookSeries(val id: String = "", val name: String = "", val count: Int = 0, val covers: List<String> = emptyList(), val duration: Double = 0.0)

@Serializable
data class BookAuthorEntry(val id: String = "", val name: String = "", val count: Int = 0, val image: String? = null)

@Serializable
data class BookSearch(
    val books: List<Book> = emptyList(),
    val series: List<BookSeries> = emptyList(),
    val authors: List<BookAuthorEntry> = emptyList(),
)

/** A search hit from ReadMeABook (Audible data). */
@Serializable
data class RmabBook(
    val asin: String = "",
    val title: String = "",
    val subtitle: String = "",
    val author: String = "",
    val narrator: String = "",
    val description: String = "",
    val cover: String? = null,
    val coverArtUrl: String = "",
    val minutes: Int = 0,
    val released: String = "",
    val series: String = "",
    val available: Boolean = false,
    val requested: Boolean = false,
    val status: String? = null,
)

@Serializable
private data class RmabSearch(val results: List<RmabBook> = emptyList(), val hasMore: Boolean = false)

@Serializable
data class RmabRequest(
    val id: String = "",
    val status: String = "",
    val progress: Double = 0.0,
    val error: String = "",
    val title: String = "",
    val author: String = "",
    val cover: String? = null,
    val by: String = "",
)

@Serializable
private data class RmabRequests(val requests: List<RmabRequest> = emptyList())

/** A release found by Prowlarr (used when ReadMeABook is not set up). */
@Serializable
data class ProwlarrHit(
    val guid: String = "",
    val indexerId: Int = 0,
    val indexer: String = "",
    val title: String = "",
    val size: Long = 0,
    val seeders: Int? = null,
    val protocol: String = "",
)

/** German label for a ReadMeABook request status. */
fun rmabStatusLabel(s: String?): String = when (s?.lowercase()) {
    null, "" -> ""
    "pending", "awaiting_approval", "awaiting_search" -> "Angefragt"
    "searching" -> "Wird gesucht"
    "downloading" -> "Lädt herunter"
    "processing", "awaiting_import" -> "Wird eingeordnet"
    "downloaded", "available", "completed" -> "Verfügbar"
    "failed", "warn", "error" -> "Fehlgeschlagen"
    "denied", "rejected" -> "Abgelehnt"
    "cancelled" -> "Abgebrochen"
    else -> s
}

class BooksApi(private val cfg: ServerConfig) {
    private val b = cfg.base

    private suspend fun <T> get(path: String, s: KSerializer<T>): T =
        Net.json.decodeFromString(s, Net.get(b + path, cfg.auth))

    /** Absolute cover address; [width] is passed on so phones do not load print-size covers. */
    fun cover(path: String?, width: Int = 500): String? = path?.let { p ->
        val abs = if (p.startsWith("http")) p else b + p
        if (p.startsWith("/abs/cover/")) abs + (if ('?' in abs) "&" else "?") + "w=$width" else abs
    }

    fun audioUrl(bookId: String, ino: String) = "$b/abs/audio/${bookId.enc()}/${ino.enc()}"

    suspend fun items(sort: String = "added", desc: Boolean = true, limit: Int = 60, page: Int = 0, filter: String? = null): BookPage {
        val q = buildString {
            append("/abs/items?sort=").append(sort).append("&desc=").append(if (desc) 1 else 0)
            append("&limit=").append(limit).append("&page=").append(page)
            if (!filter.isNullOrBlank()) append("&filter=").append(filter.enc())
        }
        return get(q, BookPage.serializer())
    }

    suspend fun item(id: String): Book = get("/abs/item/${id.enc()}", Book.serializer())
    suspend fun series(): List<BookSeries> = get("/abs/series", ListSerializer(BookSeries.serializer()))
    suspend fun authors(): List<BookAuthorEntry> = get("/abs/authors", ListSerializer(BookAuthorEntry.serializer()))
    suspend fun search(q: String): BookSearch = get("/abs/search?q=${q.enc()}", BookSearch.serializer())

    suspend fun rmabSearch(q: String): List<RmabBook> = get("/rmab/search?q=${q.enc()}", RmabSearch.serializer()).results
    suspend fun rmabRequests(): List<RmabRequest> = get("/rmab/requests", RmabRequests.serializer()).requests
    suspend fun rmabRequest(r: RmabBook) {
        val body = buildJsonObject {
            put("asin", r.asin); put("title", r.title); put("author", r.author)
            if (r.narrator.isNotBlank()) put("narrator", r.narrator)
            if (r.description.isNotBlank()) put("description", r.description.take(3000))
            if (r.coverArtUrl.isNotBlank()) put("coverArtUrl", r.coverArtUrl)
        }
        Net.post("$b/rmab/requests", body.toString(), cfg.auth)
    }

    suspend fun prowlarrSearch(q: String): List<ProwlarrHit> = get("/prowlarr/search?q=${q.enc()}", ListSerializer(ProwlarrHit.serializer()))
    suspend fun prowlarrGrab(h: ProwlarrHit) {
        val body = buildJsonObject { put("guid", h.guid); put("indexerId", h.indexerId); put("title", h.title) }
        Net.post("$b/prowlarr/grab", body.toString(), cfg.auth)
    }
}

/** "12 Std. 5 Min." / "45 Min." for a length in seconds. */
fun bookLength(seconds: Double): String {
    val m = (seconds / 60).toInt()
    return if (m >= 60) "${m / 60} Std. ${m % 60} Min." else "${m.coerceAtLeast(1)} Min."
}

/** "1:02:03" / "4:05" for a position in seconds. */
fun clock(seconds: Double): String {
    val s = seconds.toLong().coerceAtLeast(0)
    val h = s / 3600; val m = (s % 3600) / 60; val sec = s % 60
    return if (h > 0) "%d:%02d:%02d".format(h, m, sec) else "%d:%02d".format(m, sec)
}
