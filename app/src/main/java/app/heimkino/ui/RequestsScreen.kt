package app.heimkino.ui

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.Headphones
import androidx.compose.material.icons.rounded.Movie
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Schedule
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.heimkino.LocalApp
import app.heimkino.data.Arr
import app.heimkino.data.ArrKind
import app.heimkino.data.BooksApi
import app.heimkino.data.Discover
import app.heimkino.data.DiscoverItem
import app.heimkino.data.Kind
import app.heimkino.data.LibraryIndex
import app.heimkino.data.Media
import app.heimkino.data.RequestItem
import app.heimkino.data.RequestLogEntry
import app.heimkino.data.RmabBook
import app.heimkino.data.RmabRequest
import app.heimkino.data.rmabStatusLabel
import app.heimkino.data.serverInfo
import app.heimkino.rememberConfig
import app.heimkino.rememberProgress
import coil3.compose.AsyncImage
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** A film or series shown in Anfragen: from a discover list, the request log or a Radarr/Sonarr search. */
data class ReqTarget(
    val kind: ArrKind,
    val title: String,
    val year: Int = 0,
    val overview: String = "",
    val poster: String? = null,
    val backdrop: String? = null,
    val rating: Double = 0.0,
    val tmdbId: Int = 0,
    val tvdbId: Int = 0,
    /** Original picture address for the shared request log. */
    val posterRemote: String? = null,
    /** Radarr/Sonarr data when already known. */
    val item: RequestItem? = null,
    val sub: String? = null,
)

internal fun DiscoverItem.toTarget() = ReqTarget(
    arrKind, title, year ?: 0, overview, poster, backdrop, rating, tmdbId, tvdbId, posterRemote = posterRemote,
)

private fun RequestItem.toTarget(sub: String? = null) = ReqTarget(
    kind, title, year, overview, poster, backdrop, rating, tmdbId, tvdbId,
    posterRemote = raw["remotePoster"]?.let { (it as? kotlinx.serialization.json.JsonPrimitive)?.content }, item = this, sub = sub,
)

private fun RequestLogEntry.toTarget(d: Discover) = ReqTarget(
    if (kind == "movie") ArrKind.Movie else ArrKind.Series, title, year ?: 0, poster = poster,
    tmdbId = tmdbId ?: 0, tvdbId = tvdbId ?: 0, sub = user?.name?.takeIf { it.isNotBlank() }?.let { "von $it" },
)

/** Titles handed to the detail page (navigation arguments stay short). */
object RequestTargets {
    private val map = mutableMapOf<Int, ReqTarget>()
    private var next = 1
    @Synchronized fun put(t: ReqTarget): Int { val id = next++; map[id] = t; return id }
    @Synchronized fun get(id: Int): ReqTarget? = map[id]
}

private enum class ReqFilter(val label: String) { All("Alles"), Movies("Filme"), Series("Serien"), Books("Hörbücher") }

// ---------------------------------------------------------------- Anfragen: discover, search, requests

@Composable
fun RequestsScreen(onSettings: () -> Unit, onOpen: (ReqTarget) -> Unit, onBook: (String) -> Unit) {
    val cfg = rememberConfig()
    val arr = remember(cfg) { Arr(cfg) }
    val discover = remember(cfg) { Discover(cfg) }
    val books = remember(cfg) { BooksApi(cfg) }
    val progress = rememberProgress()
    val tv = rememberIsTv()
    val bookMode = cfg.bookRequests
    if (!cfg.hasRadarr && !cfg.hasSonarr && bookMode.isBlank()) {
        CenterMessage(
            "Anfragen einrichten",
            "Trage Radarr (Filme), Sonarr (Serien) oder ReadMeABook (Hörbücher) auf dem Server ein. Anfragen gehen direkt dorthin, ganz ohne Seerr.",
            "Einstellungen öffnen",
            onSettings,
        )
        return
    }

    var filter by rememberSaveable { mutableStateOf(ReqFilter.All) }
    var query by rememberSaveable { mutableStateOf("") }
    var refresh by remember { mutableIntStateOf(0) }
    var movies by remember { mutableStateOf<List<RequestItem>>(emptyList()) }
    var series by remember { mutableStateOf<List<RequestItem>>(emptyList()) }
    var index by remember { mutableStateOf(LibraryIndex.Empty) }
    var tmdb by remember { mutableStateOf<Boolean?>(null) }
    var log by remember { mutableStateOf<List<RequestLogEntry>>(emptyList()) }
    var bookRequests by remember { mutableStateOf<List<RmabRequest>>(emptyList()) }

    LaunchedEffect(cfg.base, cfg.token, cfg.profileKey, refresh) {
        coroutineScope {
            val m = async { runCatching { arr.library(ArrKind.Movie) }.getOrDefault(emptyList()) }
            val s = async { runCatching { arr.library(ArrKind.Series) }.getOrDefault(emptyList()) }
            launch { tmdb = runCatching { serverInfo(cfg).tmdb }.getOrDefault(false) }
            launch { log = runCatching { discover.requestLog() }.getOrDefault(emptyList()) }
            if (bookMode == "rmab") launch { bookRequests = runCatching { books.rmabRequests() }.getOrDefault(emptyList()) }
            movies = m.await(); series = s.await()
            index = LibraryIndex(movies, series)
        }
    }

    // Search: films, series and audiobooks at once.
    var hitsMovies by remember { mutableStateOf<List<RequestItem>?>(null) }
    var hitsSeries by remember { mutableStateOf<List<RequestItem>?>(null) }
    var hitsBooks by remember { mutableStateOf<List<RmabBook>?>(null) }
    var searching by remember { mutableStateOf(false) }
    var searchError by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(query) {
        val q = query.trim()
        if (q.length < 2) { hitsMovies = null; hitsSeries = null; hitsBooks = null; searching = false; return@LaunchedEffect }
        delay(450)
        searching = true; searchError = null
        try {
            coroutineScope {
                if (cfg.hasRadarr) launch { hitsMovies = runCatching { arr.search(ArrKind.Movie, q) }.onFailure { searchError = it.message }.getOrDefault(emptyList()) }
                if (cfg.hasSonarr) launch { hitsSeries = runCatching { arr.search(ArrKind.Series, q) }.onFailure { searchError = it.message }.getOrDefault(emptyList()) }
                if (bookMode == "rmab") launch { hitsBooks = runCatching { books.rmabSearch(q) }.onFailure { searchError = it.message }.getOrDefault(emptyList()) }
            }
        } catch (e: CancellationException) { throw e }
        searching = false
    }

    val showMovies = cfg.hasRadarr && (filter == ReqFilter.All || filter == ReqFilter.Movies)
    val showSeries = cfg.hasSonarr && (filter == ReqFilter.All || filter == ReqFilter.Series)
    val showBooks = bookMode.isNotBlank() && (filter == ReqFilter.All || filter == ReqFilter.Books)
    val kindOk = { k: ArrKind -> if (k == ArrKind.Movie) showMovies else showSeries }
    var bookSheet by remember { mutableStateOf<RmabBook?>(null) }
    val bookDone = remember { mutableStateMapOf<String, String>() }

    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 32.dp)) {
        item {
            Column(Modifier.statusBarsPadding().padding(top = 12.dp)) {
                Text("Anfragen", style = MaterialTheme.typography.headlineMedium, modifier = Modifier.padding(horizontal = 16.dp))
                SearchField(
                    query, { query = it },
                    when (filter) {
                        ReqFilter.Movies -> "Film suchen …"
                        ReqFilter.Series -> "Serie suchen …"
                        ReqFilter.Books -> "Hörbuch, Autor oder Sprecher …"
                        ReqFilter.All -> if (bookMode.isNotBlank()) "Filme, Serien oder Hörbücher suchen …" else "Filme oder Serien suchen …"
                    },
                    Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp),
                )
                // On the TV the keyboard covers the lower half: say right below the field what was found.
                if (query.trim().length >= 2) {
                    val parts = listOfNotNull(
                        hitsMovies?.takeIf { showMovies }?.let { "${it.size} Filme" },
                        hitsSeries?.takeIf { showSeries }?.let { "${it.size} Serien" },
                        hitsBooks?.takeIf { showBooks }?.let { "${it.size} Hörbücher" },
                    )
                    Text(
                        when {
                            searching -> "Suche läuft …"
                            parts.isEmpty() -> ""
                            tv -> parts.joinToString(" · ") + " gefunden. Mit ✓ auf der Tastatur ansehen."
                            else -> parts.joinToString(" · ") + " gefunden"
                        },
                        color = HK.Accent, style = MaterialTheme.typography.labelLarge,
                        modifier = Modifier.padding(horizontal = 18.dp).padding(bottom = 6.dp),
                    )
                }
                Row(Modifier.padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    ReqFilter.entries.forEach { f ->
                        val ok = when (f) {
                            ReqFilter.All -> true
                            ReqFilter.Movies -> cfg.hasRadarr
                            ReqFilter.Series -> cfg.hasSonarr
                            ReqFilter.Books -> bookMode.isNotBlank()
                        }
                        if (ok) Pill(f.label, filter == f) { filter = f }
                    }
                }
            }
        }

        if (query.trim().length >= 2) {
            searchError?.let { e -> item { Text(e, color = HK.Danger, modifier = Modifier.padding(16.dp)) } }
            if (showMovies) hitsMovies?.let { list -> targetRow("Filme", list.map { it.toTarget() }, index, onOpen, empty = "Kein Film gefunden.") }
            if (showSeries) hitsSeries?.let { list -> targetRow("Serien", list.map { it.toTarget() }, index, onOpen, empty = "Keine Serie gefunden.") }
            if (showBooks && bookMode == "rmab") hitsBooks?.let { list ->
                item {
                    BookRow("Hörbücher", list, books, bookDone) { bookSheet = it }
                    if (list.isEmpty()) Text("Kein Hörbuch gefunden.", color = HK.Muted, modifier = Modifier.padding(horizontal = 16.dp))
                }
            }
            if (showBooks && bookMode == "prowlarr") item {
                Text(
                    "Hörbücher über Prowlarr suchst du im Tab Hörbücher unter „Suchen & anfragen“.",
                    color = HK.Muted, modifier = Modifier.padding(16.dp).clickable { onBook("") },
                )
            }
            return@LazyColumn
        }

        // 1. still missing
        val wanted = (movies.filter { !it.available && kindOk(it.kind) } + series.filter { !it.available && kindOk(it.kind) })
            .sortedByDescending { it.arrId }.take(40)
        targetRow("Angefragt, noch nicht da", wanted.map { it.toTarget(if (it.partial) "Teilweise da" else null) }, index, onOpen)
        // 2. what others asked for
        val logTargets = log.map { it.toTarget(discover) }.filter { kindOk(it.kind) }.distinctBy { "${it.kind}${it.tmdbId}${it.tvdbId}${it.title}" }.take(20)
        targetRow("Letzte Anfragen", logTargets, index, onOpen)
        // 3. audiobook requests
        if (showBooks && bookRequests.isNotEmpty()) item {
            BookRequestRow(bookRequests, books)
        }
        // 4. recommendations from what this profile watched
        val lastMovie = progress.values.filter { !it.isEpisode && (it.positionMs > 300_000 || it.watched) }
            .sortedByDescending { it.updated }.firstNotNullOfOrNull { p -> movies.firstOrNull { it.arrId == p.id && it.tmdbId > 0 } }
        val lastSeries = progress.values.filter { it.isEpisode && it.seriesId > 0 }
            .sortedByDescending { it.updated }.firstNotNullOfOrNull { p -> series.firstOrNull { it.arrId == p.seriesId && it.tmdbId > 0 } }
        if (showMovies && lastMovie != null) item(key = "sim-m-${lastMovie.tmdbId}") {
            LoadedRow("Weil du „${lastMovie.title}“ geschaut hast", lastMovie.tmdbId, index, onOpen) { discover.similar(ArrKind.Movie, lastMovie.tmdbId) }
        }
        if (showSeries && lastSeries != null && tmdb == true) item(key = "sim-s-${lastSeries.tmdbId}") {
            LoadedRow("Weil du „${lastSeries.title}“ geschaut hast", lastSeries.tmdbId, index, onOpen) { discover.similar(ArrKind.Series, lastSeries.tmdbId) }
        }
        if (showMovies) item(key = "reco") {
            LoadedRow("Passt zu deinen Filmen", refresh, index, onOpen) { discover.radarrRecommendations() }
        }
        // 5. trends and lists, like Seerr
        val rows = when (tmdb) {
            null -> emptyList()
            true -> listOf(
                "trending" to "Im Trend diese Woche", "movie-popular" to "Beliebte Filme", "tv-popular" to "Beliebte Serien",
                "movie-now" to "Jetzt im Kino", "movie-upcoming" to "Demnächst im Kino", "tv-airing" to "Serien mit neuen Folgen",
                "movie-top" to "Die besten Filme aller Zeiten", "tv-top" to "Die besten Serien aller Zeiten",
            )
            false -> listOf(
                "trending" to "Gerade angesagt", "movie-popular" to "Beliebte Filme (IMDb)",
                "tv-airing" to "Serien mit neuen Folgen", "movie-top" to "IMDb Top 250",
            )
        }
        rows.forEach { (name, title) ->
            item(key = "row-$name") {
                LoadedRow(title, name, index, onOpen, keep = { kindOk(it.kind) }) { discover.list(name) }
            }
        }
        if (tmdb == false) item {
            Text(
                "Mehr Listen (Neues, Kommendes, Serien-Trends) gibt es mit einem kostenlosen TMDB-Schlüssel in der Verwaltung des Servers.",
                color = HK.Muted, style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(16.dp),
            )
        }
    }

    bookSheet?.let { b ->
        BookRequestDialog(b, books, bookDone[b.asin], onDismiss = { bookSheet = null }) { state -> bookDone[b.asin] = state; refresh++ }
    }
}

private fun androidx.compose.foundation.lazy.LazyListScope.targetRow(
    title: String,
    list: List<ReqTarget>,
    index: LibraryIndex,
    onOpen: (ReqTarget) -> Unit,
    empty: String? = null,
) {
    if (list.isEmpty() && empty == null) return
    item(key = "t-$title") {
        if (list.isEmpty()) {
            Column(Modifier.padding(top = 18.dp)) {
                Text(title, style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp))
                Text(empty!!, color = HK.Muted, modifier = Modifier.padding(horizontal = 16.dp))
            }
        } else {
            Section(title) { items(list, key = { "${it.kind}-${it.tmdbId}-${it.tvdbId}-${it.title}" }) { t -> TargetTile(t, index, onOpen) } }
        }
    }
}

/** A row that loads itself and disappears when empty or failing. */
@Composable
private fun LoadedRow(
    title: String,
    key: Any,
    index: LibraryIndex,
    onOpen: (ReqTarget) -> Unit,
    keep: (ReqTarget) -> Boolean = { true },
    load: suspend () -> List<DiscoverItem>,
) {
    var list by remember(key) { mutableStateOf<List<ReqTarget>?>(null) }
    LaunchedEffect(key) { list = runCatching { load().map { it.toTarget() } }.getOrDefault(emptyList()) }
    val shown = list?.filter(keep).orEmpty()
    if (shown.isEmpty()) return
    Section(title) { items(shown, key = { "${it.kind}-${it.tmdbId}-${it.tvdbId}-${it.title}" }) { t -> TargetTile(t, index, onOpen) } }
}

@Composable
private fun TargetTile(t: ReqTarget, index: LibraryIndex, onOpen: (ReqTarget) -> Unit) {
    val known = t.item?.takeIf { it.added } ?: index.find(t.kind, t.tmdbId, t.tvdbId)
    Column(Modifier.width(120.dp)) {
        PosterCard(t.poster ?: known?.poster, t.title, width = 120.dp, badge = { StatusBadge(known) }) { onOpen(if (known != null && t.item == null) t.copy(item = known) else t) }
        Text(t.title, style = MaterialTheme.typography.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 4.dp))
        Text(
            t.sub ?: listOfNotNull(t.year.takeIf { it > 0 }?.toString(), if (t.kind == ArrKind.Movie) "Film" else "Serie").joinToString(" · "),
            style = MaterialTheme.typography.bodySmall, color = HK.Muted, maxLines = 1, overflow = TextOverflow.Ellipsis,
        )
    }
}

@Composable
private fun BoxScope.StatusBadge(r: RequestItem?) {
    val (icon, color) = when {
        r == null -> return
        r.available -> Icons.Rounded.Check to HK.Good
        r.added -> Icons.Rounded.Schedule to HK.Accent
        else -> return
    }
    Box(
        Modifier.align(Alignment.TopEnd).padding(5.dp).size(22.dp).background(color, RoundedCornerShape(50)),
        contentAlignment = Alignment.Center,
    ) {
        Icon(icon, null, tint = Color.Black, modifier = Modifier.width(15.dp))
    }
}

// ---------------------------------------------------------------- audiobooks

@Composable
private fun BookRow(title: String, list: List<RmabBook>, api: BooksApi, done: Map<String, String>, onOpen: (RmabBook) -> Unit) {
    if (list.isEmpty()) {
        Text(title, style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(start = 16.dp, top = 18.dp, bottom = 8.dp))
        return
    }
    Section(title) {
        items(list, key = { it.asin.ifBlank { it.title } }) { b ->
            val state = done[b.asin] ?: when {
                b.available -> "Vorhanden"
                b.requested -> rmabStatusLabel(b.status).ifBlank { "Angefragt" }
                else -> null
            }
            BookTileSquare(api.cover(b.cover), b.title, state ?: b.author) { onOpen(b) }
        }
    }
}

@Composable
private fun BookRequestRow(list: List<RmabRequest>, api: BooksApi) {
    Section("Hörbuch-Anfragen") {
        items(list.take(30), key = { it.id.ifBlank { it.title } }) { r ->
            val label = rmabStatusLabel(r.status) + if (r.status.lowercase() == "downloading" && r.progress > 0) " ${r.progress.toInt()} %" else ""
            BookTileSquare(api.cover(r.cover), r.title, listOf(label, r.by).filter { it.isNotBlank() }.joinToString(" · "), onClick = null)
        }
    }
}

@Composable
private fun BookTileSquare(cover: String?, title: String, sub: String, onClick: (() -> Unit)?) {
    Column(Modifier.width(132.dp)) {
        Box(
            Modifier
                .size(132.dp)
                .focusRing()
                .clip(RoundedCornerShape(6.dp))
                .background(HK.Surface)
                .clickable(enabled = true) { onClick?.invoke() },
            contentAlignment = Alignment.Center,
        ) {
            Icon(Icons.Rounded.Headphones, null, tint = HK.Muted)
            if (cover != null) AsyncImage(cover, title, contentScale = ContentScale.Crop, modifier = Modifier.matchParentSize())
        }
        Text(title, style = MaterialTheme.typography.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 4.dp))
        if (sub.isNotBlank()) Text(sub, style = MaterialTheme.typography.bodySmall, color = HK.Muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
private fun BookRequestDialog(b: RmabBook, api: BooksApi, state: String?, onDismiss: () -> Unit, onState: (String) -> Unit) {
    val scope = rememberCoroutineScope()
    var error by remember(b) { mutableStateOf<String?>(null) }
    val current = state ?: when {
        b.available -> "Schon in deinen Hörbüchern"
        b.requested -> rmabStatusLabel(b.status).ifBlank { "Angefragt" }
        else -> null
    }
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = HK.Surface2,
        title = { Text(b.title, maxLines = 2, overflow = TextOverflow.Ellipsis) },
        text = {
            Column(Modifier.heightIn(max = 420.dp).verticalScroll(rememberScrollState())) {
                Row {
                    Box(Modifier.size(110.dp).clip(RoundedCornerShape(6.dp)).background(HK.Surface), contentAlignment = Alignment.Center) {
                        Icon(Icons.Rounded.Headphones, null, tint = HK.Muted)
                        api.cover(b.cover)?.let { AsyncImage(it, null, contentScale = ContentScale.Crop, modifier = Modifier.matchParentSize()) }
                    }
                    Spacer(Modifier.width(14.dp))
                    Column {
                        if (b.subtitle.isNotBlank()) Text(b.subtitle, color = HK.Muted, style = MaterialTheme.typography.bodySmall)
                        if (b.author.isNotBlank()) Text("Von ${b.author}", style = MaterialTheme.typography.bodyMedium)
                        if (b.narrator.isNotBlank()) Text("Gelesen von ${b.narrator}", style = MaterialTheme.typography.bodySmall, color = HK.Muted)
                        val meta = listOfNotNull(
                            b.minutes.takeIf { it > 0 }?.let { "${it / 60} Std. ${it % 60} Min." },
                            b.released.take(4).takeIf { it.isNotBlank() },
                            b.series.takeIf { it.isNotBlank() },
                        )
                        if (meta.isNotEmpty()) Text(meta.joinToString(" · "), style = MaterialTheme.typography.bodySmall, color = HK.Muted)
                        current?.let { Text(it, color = HK.Accent, style = MaterialTheme.typography.labelLarge, modifier = Modifier.padding(top = 6.dp)) }
                    }
                }
                if (b.description.isNotBlank()) {
                    Spacer(Modifier.height(12.dp))
                    Text(b.description.replace(Regex("<[^>]+>"), " ").replace(Regex("\\s+"), " ").trim(), style = MaterialTheme.typography.bodyMedium)
                }
                error?.let { Text(it, color = HK.Danger, modifier = Modifier.padding(top = 8.dp)) }
            }
        },
        confirmButton = {
            PrimaryButton(
                if (current != null) current else "Anfragen", if (current != null) Icons.Rounded.Check else Icons.Rounded.Add,
                Modifier.tvInitialFocus(), enabled = current == null,
            ) {
                onState("…")
                scope.launch {
                    runCatching { api.rmabRequest(b) }
                        .onSuccess { onState("Angefragt") }
                        .onFailure { onState(""); error = it.message }
                }
            }
        },
        dismissButton = { SecondaryButton("Schliessen", null, onClick = onDismiss) },
    )
}

// ---------------------------------------------------------------- detail page (like Seerr)

@Composable
fun RequestDetailScreen(target: ReqTarget?, onBack: () -> Unit, onOpen: (ReqTarget) -> Unit, onLibrary: (String) -> Unit) {
    val cfg = rememberConfig()
    val app = LocalApp.current
    val arr = remember(cfg) { Arr(cfg) }
    val discover = remember(cfg) { Discover(cfg) }
    val context = LocalContext.current
    if (target == null) {
        CenterMessage("Nicht mehr da", "Öffne den Titel bitte noch einmal.", "Zurück", onBack)
        return
    }
    var item by remember(target) { mutableStateOf(target.item) }
    var loadError by remember(target) { mutableStateOf<String?>(null) }
    var index by remember { mutableStateOf(LibraryIndex.Empty) }
    var trailer by remember(target) { mutableStateOf<String?>(null) }
    var asking by remember(target) { mutableStateOf(false) }
    var done by remember(target) { mutableStateOf(false) }
    var message by remember(target) { mutableStateOf<String?>(null) }

    LaunchedEffect(target) {
        // Radarr/Sonarr describe the title in full (runtime, genres, studio, seasons) and know if it is there.
        try {
            val known = coroutineScope {
                val m = async { runCatching { arr.library(ArrKind.Movie) }.getOrDefault(emptyList()) }
                val s = async { runCatching { arr.library(ArrKind.Series) }.getOrDefault(emptyList()) }
                LibraryIndex(m.await(), s.await())
            }
            index = known
            val hit = known.find(target.kind, target.tmdbId.takeIf { it > 0 } ?: item?.tmdbId ?: 0, target.tvdbId.takeIf { it > 0 } ?: item?.tvdbId ?: 0)
            item = hit ?: item ?: when (target.kind) {
                ArrKind.Movie -> if (target.tmdbId > 0) arr.lookupTmdb(target.tmdbId) else arr.search(ArrKind.Movie, target.title).firstOrNull()
                ArrKind.Series -> {
                    val tvdb = target.tvdbId.takeIf { it > 0 } ?: target.tmdbId.takeIf { it > 0 }?.let { runCatching { discover.tvdbOf(it) }.getOrNull() }
                    if (tvdb != null && tvdb > 0) arr.lookupTvdb(tvdb) else arr.search(ArrKind.Series, target.title).firstOrNull()
                }
            }
            if (item == null) loadError = if (target.kind == ArrKind.Movie) "Radarr kennt diesen Film nicht." else "Sonarr kennt diese Serie nicht."
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            loadError = e.message
        }
    }
    val tmdbId = target.tmdbId.takeIf { it > 0 } ?: item?.tmdbId ?: 0
    // Ask once Radarr/Sonarr have answered: their trailer id is the fallback.
    val asked = item != null || loadError != null
    LaunchedEffect(target, tmdbId, asked) {
        if (!asked) return@LaunchedEffect
        val known = item?.raw?.get("youTubeTrailerId")?.let { (it as? kotlinx.serialization.json.JsonPrimitive)?.content }?.takeIf { it.length in 6..20 }
        trailer = discover.trailer(target.kind, tmdbId, item?.title?.takeIf { it.isNotBlank() && it != "?" } ?: target.title, target.year, known)
    }
    val tvdbId = target.tvdbId.takeIf { it > 0 } ?: item?.tvdbId ?: 0
    var ownText by remember(target) { mutableStateOf<String?>(null) }
    LaunchedEffect(target, tmdbId, tvdbId) {
        runCatching { discover.overview(target.kind, tmdbId, tvdbId) }.getOrNull()?.let { ownText = it }
    }

    val r = item
    val available = r?.available == true
    val requested = done || r?.added == true
    val title = r?.title?.takeIf { it.isNotBlank() && it != "?" }?.let { if (target.title.isNotBlank()) target.title else it } ?: target.title
    val backdrop = target.backdrop ?: r?.backdrop ?: target.poster ?: r?.poster
    val year = target.year.takeIf { it > 0 } ?: r?.year ?: 0
    val overview = ownText ?: target.overview.ifBlank { r?.overview.orEmpty() }
    val rating = target.rating.takeIf { it > 0 } ?: r?.rating ?: 0.0
    val status = when {
        available && r?.partial == true -> "Teilweise da"
        available -> "In deiner Bibliothek"
        done -> "Angefragt, wird gesucht"
        r?.partial == true -> "Teilweise da"
        requested -> "Angefragt, noch nicht da"
        else -> "Noch nicht angefragt"
    }

    if (asking && r != null) RequestDialog(r, arr, onDismiss = { asking = false }) {
        asking = false
        done = true
        message = if (cfg.hasSab) "Läuft. Sobald der Download startet, siehst du ihn unter Downloads." else "Läuft. Sobald es da ist, erscheint es in deiner Bibliothek."
        app.scope.launch { runCatching { discover.logRequest(r, target.posterRemote ?: r.raw["remotePoster"]?.let { p -> (p as? kotlinx.serialization.json.JsonPrimitive)?.content }) } }
    }

    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 32.dp)) {
        item {
            Box(Modifier.heroSize(16f / 10f)) {
                if (backdrop != null) WideArt(backdrop, HK.Bg, Modifier.matchParentSize())
                Box(Modifier.matchParentSize().background(Brush.verticalGradient(listOf(HK.Bg.copy(alpha = 0.35f), Color.Transparent, HK.Bg.copy(alpha = 0.85f), HK.Bg))))
                IconButton(onClick = onBack, modifier = Modifier.statusBarsPadding().padding(8.dp).focusRing(RoundedCornerShape(50))) {
                    Icon(Icons.AutoMirrored.Rounded.ArrowBack, "Zurück", tint = Color.White)
                }
                Row(Modifier.align(Alignment.BottomStart).padding(horizontal = 20.dp, vertical = 12.dp), verticalAlignment = Alignment.Bottom) {
                    PosterCard(target.poster ?: r?.poster, title, width = 118.dp) {}
                    Spacer(Modifier.width(18.dp))
                    Column(Modifier.weight(1f)) {
                        Text(
                            status, color = if (available) HK.Good else HK.Accent, style = MaterialTheme.typography.labelLarge,
                            modifier = Modifier.background(HK.Bg.copy(alpha = 0.7f), RoundedCornerShape(50)).padding(horizontal = 10.dp, vertical = 4.dp),
                        )
                        Spacer(Modifier.height(8.dp))
                        Text(title, style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold, maxLines = 2, overflow = TextOverflow.Ellipsis)
                        val meta = listOfNotNull(
                            year.takeIf { it > 0 }?.toString(),
                            if (target.kind == ArrKind.Movie) "Film" else "Serie",
                            r?.runtime?.takeIf { it > 0 && target.kind == ArrKind.Movie }?.let { runtimeLabel(it) },
                            r?.seasons?.takeIf { it > 0 }?.let { if (it == 1) "1 Staffel" else "$it Staffeln" },
                            r?.certification?.takeIf { it.isNotBlank() }?.let { if (it.all(Char::isDigit)) "FSK $it" else it },
                            rating.takeIf { it > 0 }?.let { "★ " + String.format(java.util.Locale.GERMAN, "%.1f", it) },
                        )
                        Text(meta.joinToString(" · "), color = HK.Muted, style = MaterialTheme.typography.bodyMedium)
                        r?.genres?.takeIf { it.isNotEmpty() }?.let {
                            Text(it.take(4).joinToString(" · "), color = HK.Muted, style = MaterialTheme.typography.bodySmall)
                        }
                    }
                }
            }
        }
        item {
            Row(
                Modifier.padding(horizontal = 20.dp, vertical = 12.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                if (available && r != null && r.arrId > 0) {
                    PrimaryButton("Ansehen", Icons.Rounded.PlayArrow, Modifier.tvInitialFocus()) {
                        onLibrary(Media.keyOf(if (target.kind == ArrKind.Movie) Kind.Movie else Kind.Series, r.arrId))
                    }
                } else {
                    PrimaryButton(
                        when {
                            done -> "Angefragt"
                            requested -> "Bereits angefragt"
                            r == null && loadError == null -> "Wird geladen …"
                            else -> "Anfragen"
                        },
                        if (requested) Icons.Rounded.Check else Icons.Rounded.Add,
                        Modifier.tvInitialFocus(),
                        enabled = r != null && !requested,
                    ) {
                        asking = true
                    }
                }
                trailer?.let { yt ->
                    SecondaryButton("Trailer", Icons.Rounded.Movie) {
                        try {
                            context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://www.youtube.com/watch?v=$yt")))
                        } catch (_: ActivityNotFoundException) {
                            android.widget.Toast.makeText(context, "Keine App für YouTube gefunden", android.widget.Toast.LENGTH_SHORT).show()
                        }
                    }
                }
            }
            (message ?: loadError)?.let {
                Text(it, color = if (done) HK.Good else HK.Danger, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(horizontal = 20.dp))
            }
        }
        if (overview.isNotBlank()) item {
            // Focusable, so the remote can scroll down to read it.
            Text(overview, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.padding(horizontal = 20.dp, vertical = 8.dp).focusRing(RoundedCornerShape(8.dp), 1f).focusable())
        }
        item {
            val rows = listOfNotNull(
                "Status" to status,
                r?.raw?.get("status")?.let { (it as? kotlinx.serialization.json.JsonPrimitive)?.content }?.let { s ->
                    "Veröffentlichung" to when (s.lowercase()) {
                        "released" -> "Erschienen"; "incinemas" -> "Im Kino"; "announced" -> "Angekündigt"
                        "continuing" -> "Läuft noch"; "ended" -> "Abgeschlossen"; "upcoming" -> "Demnächst"; else -> s
                    }
                },
                year.takeIf { it > 0 }?.let { "Jahr" to it.toString() },
                r?.network?.takeIf { it.isNotBlank() }?.let { (if (target.kind == ArrKind.Movie) "Studio" else "Sender") to it },
                r?.runtime?.takeIf { it > 0 }?.let { (if (target.kind == ArrKind.Movie) "Laufzeit" else "Folgenlänge") to runtimeLabel(it) },
                r?.genres?.takeIf { it.isNotEmpty() }?.let { "Genres" to it.joinToString(", ") },
                rating.takeIf { it > 0 }?.let { "Bewertung" to String.format(java.util.Locale.GERMAN, "%.1f / 10", it) },
            )
            InfoTable(rows, Modifier.padding(horizontal = 20.dp, vertical = 12.dp).focusRing(RoundedCornerShape(8.dp), 1f).focusable())
        }
        if (tmdbId > 0) item(key = "similar-$tmdbId") {
            LoadedRow("Mehr wie dieses", tmdbId, index, onOpen) { discover.similar(target.kind, tmdbId) }
        }
    }
}
