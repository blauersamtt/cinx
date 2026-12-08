package app.heimkino.ui

import app.heimkino.data.Cast
import android.graphics.Bitmap
import androidx.activity.compose.BackHandler
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyGridScope
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.automirrored.rounded.FormatListBulleted
import androidx.compose.material.icons.rounded.Bedtime
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.CloudDownload
import androidx.compose.material.icons.rounded.Forward30
import androidx.compose.material.icons.rounded.Headphones
import androidx.compose.material.icons.rounded.KeyboardArrowDown
import androidx.compose.material.icons.rounded.Pause
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.RadioButtonUnchecked
import androidx.compose.material.icons.rounded.Replay
import androidx.compose.material.icons.rounded.Replay30
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material.icons.rounded.SkipNext
import androidx.compose.material.icons.rounded.SkipPrevious
import androidx.compose.material.icons.rounded.Speed
import androidx.compose.material.icons.rounded.Speaker
import androidx.compose.material.icons.rounded.PhoneAndroid
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.automirrored.rounded.VolumeUp
import androidx.compose.material.icons.automirrored.rounded.VolumeDown
import androidx.compose.material.icons.automirrored.rounded.VolumeOff
import androidx.compose.material.icons.rounded.Stop
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.derivedStateOf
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
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.blur
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.heimkino.AppContainer
import app.heimkino.LocalApp
import app.heimkino.audio.BookState
import app.heimkino.data.Book
import app.heimkino.data.BookSearch
import app.heimkino.data.BookSeries
import app.heimkino.data.BooksApi
import app.heimkino.data.Progress
import app.heimkino.data.ProwlarrHit
import app.heimkino.data.RmabBook
import app.heimkino.data.RmabRequest
import app.heimkino.data.ServerConfig
import app.heimkino.data.Speaker
import app.heimkino.data.Speakers
import app.heimkino.data.bookLength
import app.heimkino.data.clock
import app.heimkino.data.isUnreachable
import app.heimkino.data.rmabStatusLabel
import app.heimkino.rememberConfig
import coil3.SingletonImageLoader
import coil3.compose.AsyncImage
import coil3.request.ImageRequest
import coil3.request.SuccessResult
import coil3.request.allowHardware
import coil3.toBitmap
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.util.Locale

private val SORTS = listOf("title" to "Titel", "author" to "Autor", "added" to "Neu", "duration" to "Länge")

@Composable
private fun rememberBooksApi(): Pair<ServerConfig, BooksApi> {
    val cfg = rememberConfig()
    val api = remember(cfg.base, cfg.token, cfg.profileKey) { BooksApi(cfg) }
    return cfg to api
}

@Composable
private fun rememberBookProgress(): Map<String, Progress> {
    val p by LocalApp.current.bookProgress.collectAsState()
    return p
}

/** Starts a book (loading tracks and chapters first when [book] is only a list entry). */
private fun startBook(app: AppContainer, cfg: ServerConfig, api: BooksApi, book: Book, from: Double?, onStarted: () -> Unit) {
    app.scope.launch {
        val full = if (book.tracks.isEmpty()) runCatching { api.item(book.id) }.getOrNull() ?: book else book
        val saved = app.bookProgress.value[book.id]
        val start = from ?: saved?.takeIf { !it.watched }?.positionMs?.div(1000.0) ?: 0.0
        app.books.play(cfg, full, start, app.state.value?.bookSpeed ?: 1f)
        onStarted()
    }
}

// ---------------------------------------------------------------- library

@Composable
fun BooksScreen(
    onBook: (String) -> Unit,
    onList: (filter: String, title: String) -> Unit,
    onNowPlaying: () -> Unit,
    onSettings: () -> Unit,
    onProfiles: () -> Unit,
) {
    val (cfg, api) = rememberBooksApi()
    val app = LocalApp.current
    val tv = rememberIsTv()
    val progress = rememberBookProgress()
    var tab by rememberSaveable { mutableIntStateOf(0) }
    var newest by remember { mutableStateOf<List<Book>?>(null) }
    var series by remember { mutableStateOf<List<BookSeries>>(emptyList()) }
    var error by remember { mutableStateOf<String?>(null) }
    var reload by remember { mutableIntStateOf(0) }
    var sort by rememberSaveable { mutableStateOf("title") }
    var all by remember { mutableStateOf<List<Book>>(emptyList()) }
    var total by remember { mutableIntStateOf(0) }
    var page by remember { mutableIntStateOf(0) }
    var loadingMore by remember { mutableStateOf(false) }
    // Books with a position, for "Weiterhören" (the server stores only id, title and author).
    val known = remember(api) { mutableStateMapOf<String, Book>() }

    LaunchedEffect(api) { app.refreshProgress() }
    LaunchedEffect(api, reload) {
        error = null
        try {
            newest = api.items("added", true, 20).results
            newest?.forEach { known[it.id] = it }
            series = runCatching { api.series() }.getOrDefault(emptyList())
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            error = e.message ?: "Unbekannter Fehler"
        }
    }
    LaunchedEffect(api, sort, reload) {
        runCatching { api.items(sort, sort == "added" || sort == "duration", 60, 0) }.onSuccess { p ->
            all = p.results; total = p.total; page = 0
            p.results.forEach { known[it.id] = it }
        }
    }
    val resuming = remember(progress) {
        progress.entries.filter { it.value.resumable }.sortedByDescending { it.value.updated }.take(15).map { it.key }
    }
    LaunchedEffect(api, resuming) {
        val missing = resuming.filter { it !in known }
        coroutineScope { missing.map { id -> async { runCatching { api.item(id) }.getOrNull() } }.awaitAll() }
            .filterNotNull().forEach { known[it.id] = it }
    }

    val grid = rememberLazyGridState()
    val nearEnd by remember { derivedStateOf { (grid.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0) >= grid.layoutInfo.totalItemsCount - 6 } }
    LaunchedEffect(nearEnd, all.size, total) {
        if (!nearEnd || loadingMore || all.isEmpty() || all.size >= total || tab != 0) return@LaunchedEffect
        loadingMore = true
        runCatching { api.items(sort, sort == "added" || sort == "duration", 60, page + 1) }.onSuccess { p ->
            all = (all + p.results).distinctBy { it.id }; page = p.page
            p.results.forEach { known[it.id] = it }
        }
        loadingMore = false
    }

    val hPad = if (tv) 40.dp else 16.dp
    LazyVerticalGrid(
        columns = GridCells.Adaptive(if (tv) 150.dp else 104.dp),
        state = grid,
        modifier = Modifier.fillMaxSize().background(Brush.verticalGradient(0f to HK.Glow, 0.25f to HK.Bg)),
        contentPadding = PaddingValues(start = hPad, end = hPad, bottom = 24.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalArrangement = Arrangement.spacedBy(18.dp),
    ) {
        full {
            Column {
                Row(Modifier.statusBarsPadding().fillMaxWidth().padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Rounded.Headphones, null, tint = HK.Accent, modifier = Modifier.size(26.dp))
                    Spacer(Modifier.width(10.dp))
                    Text("Hörbücher", style = MaterialTheme.typography.headlineSmall, modifier = Modifier.weight(1f))
                    ProfileMenuButton(onProfiles, onSettings)
                }
                Row(Modifier.padding(top = 12.dp, bottom = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Pill("Bibliothek", tab == 0) { tab = 0 }
                    Pill(if (cfg.bookRequests.isNotBlank()) "Suchen & anfragen" else "Suchen", tab == 1) { tab = 1 }
                }
            }
        }
        if (tab == 1) {
            full { BookSearchPanel(cfg, api, onBook) }
            return@LazyVerticalGrid
        }
        val nw = newest
        when {
            nw == null && error != null -> full {
                Column(Modifier.padding(vertical = 40.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(if (isUnreachable(error)) "Keine Verbindung" else "Konnte nicht laden", style = MaterialTheme.typography.titleLarge)
                    Spacer(Modifier.height(8.dp))
                    Text(error!!, color = HK.Muted, textAlign = TextAlign.Center)
                    Spacer(Modifier.height(16.dp))
                    PrimaryButton("Erneut versuchen", null) { reload++ }
                }
            }
            nw == null -> full { LoadingBox(Modifier.fillMaxWidth().height(240.dp)) }
            nw.isEmpty() && all.isEmpty() -> full {
                Text(
                    "Noch keine Hörbücher in Audiobookshelf. Unter „Suchen“ kannst du welche finden oder anfragen.",
                    color = HK.Muted, modifier = Modifier.padding(vertical = 24.dp),
                )
            }
            else -> {
                val cont = resuming.mapNotNull { known[it] }
                if (cont.isNotEmpty()) full {
                    BookRow("Weiterhören", cont, api, progress, hPad, big = true) { b -> startBook(app, cfg, api, b, null, onNowPlaying) }
                }
                if (nw.isNotEmpty()) full { BookRow("Neu hinzugefügt", nw, api, progress, hPad) { onBook(it.id) } }
                if (series.isNotEmpty()) full {
                    Column {
                        RowTitle("Serien")
                        HkLazyRow(
                            Modifier.bleed(hPad),
                            contentPadding = PaddingValues(horizontal = hPad),
                            horizontalArrangement = Arrangement.spacedBy(14.dp),
                        ) {
                            items(series, key = { it.id }) { s -> SeriesCard(s, api) { onList("series.${s.id}", s.name) } }
                        }
                    }
                }
                full {
                    Column {
                        RowTitle(if (total > 0) "Alle Hörbücher ($total)" else "Alle Hörbücher")
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            SORTS.forEach { (k, label) -> Pill(label, sort == k) { sort = k } }
                        }
                    }
                }
                gridItems(all, api, progress, onBook)
                if (loadingMore) full { LoadingBox(Modifier.fillMaxWidth().height(80.dp)) }
            }
        }
    }
}

private fun LazyGridScope.full(content: @Composable () -> Unit) {
    item(span = { GridItemSpan(maxLineSpan) }) { content() }
}

private fun LazyGridScope.gridItems(list: List<Book>, api: BooksApi, progress: Map<String, Progress>, onBook: (String) -> Unit) {
    items(list.size, key = { list[it].id }) { i -> BookTile(list[i], api, progress[list[i].id], null) { onBook(list[i].id) } }
}

/** Horizontal rows reach the screen edges although the grid has side padding. */
private fun Modifier.bleed(hPad: Dp) = this.layout { m, c ->
    val extra = (hPad * 2).roundToPx()
    val p = m.measure(c.copy(maxWidth = c.maxWidth + extra, minWidth = (c.minWidth + extra).coerceAtMost(c.maxWidth + extra)))
    layout(c.maxWidth, p.height) { p.place(-hPad.roundToPx(), 0) }
}

@Composable
private fun RowTitle(text: String) {
    Text(text, style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = 6.dp, bottom = 10.dp))
}

@Composable
private fun BookRow(title: String, list: List<Book>, api: BooksApi, progress: Map<String, Progress>, hPad: Dp, big: Boolean = false, onClick: (Book) -> Unit) {
    Column {
        RowTitle(title)
        HkLazyRow(
            Modifier.bleed(hPad),
            contentPadding = PaddingValues(horizontal = hPad),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            items(list, key = { it.id }) { b -> BookTile(b, api, progress[b.id], if (big) 150.dp else 120.dp, play = big) { onClick(b) } }
        }
    }
}

/** Square cover, progress, title and author. */
@Composable
fun BookTile(b: Book, api: BooksApi, p: Progress?, width: Dp?, play: Boolean = false, onClick: () -> Unit) {
    val app = LocalApp.current
    val st by app.books.state.collectAsState()
    val now = st.book?.id == b.id
    Column((if (width != null) Modifier.width(width) else Modifier.fillMaxWidth()).focusRing(RoundedCornerShape(10.dp), 1.04f).clip(RoundedCornerShape(10.dp)).clickable(onClick = onClick)) {
        Box(Modifier.fillMaxWidth().aspectRatio(1f).clip(RoundedCornerShape(8.dp)).background(HK.Surface2)) {
            Column(Modifier.align(Alignment.Center).padding(8.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                Icon(Icons.Rounded.Headphones, null, tint = HK.Muted)
                Text(b.title, color = HK.Muted, style = MaterialTheme.typography.labelSmall, maxLines = 3, textAlign = TextAlign.Center, overflow = TextOverflow.Ellipsis)
            }
            api.cover(b.cover, 400)?.let { AsyncImage(it, b.title, contentScale = ContentScale.Crop, modifier = Modifier.matchParentSize()) }
            if (play) PlayBadge(Modifier.align(Alignment.Center), 44.dp)
            if (now) Equalizer(st.playing, Modifier.align(Alignment.TopStart).padding(6.dp))
            if (p?.watched == true) {
                Icon(Icons.Rounded.CheckCircle, "Gehört", tint = HK.Good, modifier = Modifier.align(Alignment.TopEnd).padding(6.dp).size(22.dp).background(HK.Bg, CircleShape))
            } else if (p != null && p.positionMs > 0 && p.durationMs > 0) {
                ThinProgress(p.fraction, Modifier.align(Alignment.BottomCenter).fillMaxWidth(), height = 4.dp, track = Color.Black.copy(alpha = 0.35f))
            }
        }
        Spacer(Modifier.height(8.dp))
        Text(b.title, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, maxLines = 2, overflow = TextOverflow.Ellipsis, lineHeight = 18.sp)
        Spacer(Modifier.height(2.dp))
        Text(
            if (p != null && p.positionMs > 0 && !p.watched && p.durationMs > 0) "noch ${bookLength((p.durationMs - p.positionMs) / 1000.0)}" else b.author,
            style = MaterialTheme.typography.bodySmall, color = HK.Muted, maxLines = 1, overflow = TextOverflow.Ellipsis,
        )
    }
}

/** Three bouncing bars on the cover of the book that is playing. */
@Composable
private fun Equalizer(on: Boolean, modifier: Modifier = Modifier) {
    val t = rememberInfiniteTransition(label = "eq")
    val bars = (0..2).map { i ->
        t.animateFloat(0.3f, 1f, infiniteRepeatable(tween(420 + i * 130), RepeatMode.Reverse), label = "bar$i")
    }
    Row(
        modifier.background(Color.Black.copy(alpha = 0.6f), RoundedCornerShape(6.dp)).padding(horizontal = 5.dp, vertical = 4.dp).height(14.dp),
        horizontalArrangement = Arrangement.spacedBy(2.dp),
        verticalAlignment = Alignment.Bottom,
    ) {
        bars.forEach { a ->
            Box(Modifier.width(3.dp).fillMaxHeight(if (on) a.value else 0.35f).background(HK.Accent, RoundedCornerShape(1.dp)))
        }
    }
}

@Composable
private fun SeriesCard(s: BookSeries, api: BooksApi, onClick: () -> Unit) {
    Column(Modifier.width(150.dp).focusRing(RoundedCornerShape(10.dp), 1.04f).clip(RoundedCornerShape(10.dp)).clickable(onClick = onClick)) {
        // Up to three covers fanned out.
        Box(Modifier.fillMaxWidth().aspectRatio(1.15f)) {
            val covers = s.covers.take(3)
            if (covers.isEmpty()) Box(Modifier.fillMaxSize().clip(RoundedCornerShape(8.dp)).background(HK.Surface2))
            covers.indices.reversed().forEach { i ->
                AsyncImage(
                    api.cover(covers[i], 300), null, contentScale = ContentScale.Crop,
                    modifier = Modifier
                        .offset(x = (i * 20).dp, y = (i * 6).dp)
                        .size(108.dp)
                        .shadow(6.dp, RoundedCornerShape(8.dp))
                        .clip(RoundedCornerShape(8.dp))
                        .background(HK.Surface2),
                )
            }
        }
        Spacer(Modifier.height(8.dp))
        Text(s.name, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, maxLines = 2, overflow = TextOverflow.Ellipsis)
        Text(if (s.count == 1) "1 Hörbuch" else "${s.count} Hörbücher", style = MaterialTheme.typography.bodySmall, color = HK.Muted)
    }
}

// ---------------------------------------------------------------- one series / author

@Composable
fun BookListScreen(filter: String, title: String, onBack: () -> Unit, onBook: (String) -> Unit) {
    val (_, api) = rememberBooksApi()
    val progress = rememberBookProgress()
    val tv = rememberIsTv()
    var list by remember { mutableStateOf<List<Book>?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(api, filter) {
        val bySeries = filter.startsWith("series.")
        runCatching { api.items(if (bySeries) "title" else "year", !bySeries, 200, 0, filter).results }
            .onSuccess { r -> list = if (bySeries) r.sortedWith(compareBy({ it.sequence.toDoubleOrNull() ?: 9999.0 }, { it.title })) else r }
            .onFailure { error = it.message }
    }
    val hPad = if (tv) 40.dp else 16.dp
    LazyVerticalGrid(
        columns = GridCells.Adaptive(if (tv) 150.dp else 104.dp),
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(start = hPad, end = hPad, bottom = 24.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalArrangement = Arrangement.spacedBy(18.dp),
    ) {
        full {
            Row(Modifier.statusBarsPadding().padding(top = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = onBack, modifier = Modifier.focusRing(CircleShape)) { Icon(Icons.AutoMirrored.Rounded.ArrowBack, "Zurück") }
                Column(Modifier.weight(1f).padding(start = 4.dp)) {
                    Text(if (filter.startsWith("series.")) "Serie" else "Autor", style = MaterialTheme.typography.labelMedium, color = HK.Muted)
                    Text(title, style = MaterialTheme.typography.titleLarge, maxLines = 2, overflow = TextOverflow.Ellipsis)
                }
            }
        }
        val l = list
        when {
            error != null -> full { Text(error!!, color = HK.Danger) }
            l == null -> full { LoadingBox(Modifier.fillMaxWidth().height(200.dp)) }
            l.isEmpty() -> full { Text("Keine Hörbücher.", color = HK.Muted) }
            else -> gridItems(l, api, progress, onBook)
        }
    }
}

// ---------------------------------------------------------------- book page

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun BookDetailScreen(id: String, onBack: () -> Unit, onNowPlaying: () -> Unit, onList: (String, String) -> Unit) {
    val (cfg, api) = rememberBooksApi()
    val app = LocalApp.current
    val progress = rememberBookProgress()
    val st by app.books.state.collectAsState()
    val wide = rememberWide()
    var book by remember { mutableStateOf<Book?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(api, id) { runCatching { api.item(id) }.onSuccess { book = it }.onFailure { error = it.message } }

    val b = book
    Box(Modifier.fillMaxSize().background(HK.Bg)) {
        if (b != null) {
            api.cover(b.cover, 300)?.let {
                AsyncImage(it, null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxWidth().height(440.dp).blur(40.dp).alpha(0.5f))
            }
            Box(Modifier.fillMaxWidth().height(441.dp).background(Brush.verticalGradient(listOf(HK.Bg.copy(alpha = 0.15f), HK.Bg))))
        }
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).statusBarsPadding().padding(bottom = 32.dp)) {
            IconButton(
                onClick = onBack,
                modifier = Modifier.padding(start = 8.dp, top = 4.dp).focusRing(CircleShape, 1.1f).clip(CircleShape).background(HK.Surface.copy(alpha = 0.7f)),
            ) { Icon(Icons.AutoMirrored.Rounded.ArrowBack, "Zurück") }
            when {
                error != null -> Text(error!!, color = HK.Danger, modifier = Modifier.padding(16.dp))
                b == null -> LoadingBox(Modifier.fillMaxWidth().height(300.dp))
                else -> {
                    val p = progress[b.id]
                    val playingThis = st.book?.id == b.id
                    val pos = if (playingThis) st.position else (p?.positionMs ?: 0) / 1000.0
                    val started = pos > 30 && p?.watched != true
                    val align = if (wide) Alignment.Start else Alignment.CenterHorizontally
                    val textAlign = if (wide) TextAlign.Start else TextAlign.Center
                    val head = @Composable {
                        Column(Modifier.fillMaxWidth(), horizontalAlignment = align) {
                            if (b.series.isNotBlank()) {
                                Text(
                                    b.series, style = MaterialTheme.typography.labelLarge, color = HK.Highlight, textAlign = textAlign,
                                    modifier = Modifier.clip(RoundedCornerShape(6.dp)).clickable(enabled = b.seriesList.isNotEmpty()) {
                                        b.seriesList.firstOrNull()?.let { s -> onList("series.${s.id}", s.name) }
                                    }.padding(horizontal = 4.dp, vertical = 2.dp),
                                )
                                Spacer(Modifier.height(6.dp))
                            }
                            Text(b.title, style = MaterialTheme.typography.headlineSmall, textAlign = textAlign)
                            if (b.subtitle.isNotBlank()) {
                                Spacer(Modifier.height(4.dp))
                                Text(b.subtitle, style = MaterialTheme.typography.bodyLarge, color = HK.Muted, textAlign = textAlign)
                            }
                            Spacer(Modifier.height(12.dp))
                            Text(
                                b.author, style = MaterialTheme.typography.titleMedium, color = HK.Accent, textAlign = textAlign,
                                modifier = Modifier.clip(RoundedCornerShape(6.dp)).clickable(enabled = b.authors.isNotEmpty()) {
                                    b.authors.firstOrNull()?.let { a -> onList("authors.${a.id}", a.name) }
                                }.padding(horizontal = 4.dp, vertical = 2.dp),
                            )
                            if (b.narrator.isNotBlank()) {
                                Spacer(Modifier.height(2.dp))
                                Text("Gelesen von ${b.narrator}", style = MaterialTheme.typography.bodyMedium, color = HK.Muted, textAlign = textAlign)
                            }
                            Spacer(Modifier.height(10.dp))
                            val facts = listOfNotNull(
                                bookLength(b.duration),
                                b.year?.toString(),
                                if (b.chapters.isNotEmpty()) "${b.chapters.size} Kapitel" else null,
                                b.genres.take(2).joinToString(", ").ifBlank { null },
                            )
                            Text(facts.joinToString("  ·  "), style = MaterialTheme.typography.bodyMedium, color = HK.Muted, textAlign = textAlign)
                            if (started && b.duration > 0) {
                                Spacer(Modifier.height(14.dp))
                                ThinProgress((pos / b.duration).toFloat(), Modifier.widthIn(max = 320.dp).fillMaxWidth(), height = 5.dp)
                                Spacer(Modifier.height(6.dp))
                                Text("noch ${bookLength(b.duration - pos)}", style = MaterialTheme.typography.bodySmall, color = HK.Muted)
                            }
                            Spacer(Modifier.height(20.dp))
                            FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp, if (wide) Alignment.Start else Alignment.CenterHorizontally), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                                if (playingThis) {
                                    PrimaryButton(if (st.playing) "Pause" else "Weiterhören", if (st.playing) Icons.Rounded.Pause else Icons.Rounded.PlayArrow, Modifier.tvInitialFocus()) { app.books.toggle() }
                                    SecondaryButton("Player", Icons.Rounded.Headphones, onClick = onNowPlaying)
                                } else {
                                    PrimaryButton(if (started) "Weiterhören" else "Abspielen", Icons.Rounded.PlayArrow, Modifier.tvInitialFocus()) {
                                        startBook(app, cfg, api, b, null, onNowPlaying)
                                    }
                                    if (started) SecondaryButton("Von vorne", Icons.Rounded.Replay) { startBook(app, cfg, api, b, 0.0, onNowPlaying) }
                                }
                                val heard = p?.watched == true
                                SecondaryButton("Gehört", if (heard) Icons.Rounded.CheckCircle else Icons.Rounded.RadioButtonUnchecked) {
                                    app.scope.launch { runCatching { app.progressRepo.reportBook(cfg, b, 0.0, !heard) } }
                                }
                            }
                        }
                    }
                    if (wide) {
                        Row(Modifier.padding(horizontal = 32.dp, vertical = 12.dp), horizontalArrangement = Arrangement.spacedBy(32.dp)) {
                            BigCover(b, api, 260.dp)
                            Box(Modifier.weight(1f)) { head() }
                        }
                    } else {
                        Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                            Spacer(Modifier.height(4.dp))
                            BigCover(b, api, 230.dp)
                            Spacer(Modifier.height(22.dp))
                            head()
                        }
                    }
                    val hp = if (wide) 32.dp else 20.dp
                    if (b.description.isNotBlank()) {
                        Spacer(Modifier.height(28.dp))
                        var expanded by remember(b.id) { mutableStateOf(false) }
                        var overflows by remember(b.id) { mutableStateOf(false) }
                        Text("Beschreibung", style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(horizontal = hp))
                        Spacer(Modifier.height(8.dp))
                        Text(
                            b.description, style = MaterialTheme.typography.bodyMedium, color = HK.Text.copy(alpha = 0.85f),
                            maxLines = if (expanded) Int.MAX_VALUE else 5, overflow = TextOverflow.Ellipsis,
                            onTextLayout = { r -> if (!expanded) overflows = r.hasVisualOverflow },
                            modifier = Modifier.padding(horizontal = hp).widthIn(max = 900.dp).clickable { expanded = !expanded },
                        )
                        if (overflows || expanded) Text(
                            if (expanded) "Weniger" else "Mehr", color = HK.Accent, style = MaterialTheme.typography.labelLarge,
                            modifier = Modifier.padding(horizontal = hp - 4.dp).focusRing().clip(RoundedCornerShape(6.dp)).clickable { expanded = !expanded }.padding(4.dp),
                        )
                    }
                    if (b.chapters.isNotEmpty()) {
                        Spacer(Modifier.height(22.dp))
                        Text("Kapitel", style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(horizontal = hp))
                        Spacer(Modifier.height(6.dp))
                        val current = if (playingThis) st.chapterIndex else -1
                        b.chapters.forEachIndexed { i, c ->
                            ChapterRow(i, c.title, c.end - c.start, i == current, Modifier.padding(horizontal = hp - 8.dp)) {
                                if (playingThis) app.books.seekTo(c.start) else startBook(app, cfg, api, b, c.start, onNowPlaying)
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun BigCover(b: Book, api: BooksApi, size: Dp) {
    Box(Modifier.size(size).shadow(18.dp, RoundedCornerShape(12.dp)).clip(RoundedCornerShape(12.dp)).background(HK.Surface2), contentAlignment = Alignment.Center) {
        Icon(Icons.Rounded.Headphones, null, tint = HK.Muted, modifier = Modifier.size(48.dp))
        api.cover(b.cover, 600)?.let { AsyncImage(it, b.title, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize()) }
    }
}

@Composable
private fun ChapterRow(i: Int, title: String, length: Double, current: Boolean, modifier: Modifier = Modifier, onDark: Boolean = false, onClick: () -> Unit) {
    val text = if (onDark) Color.White else HK.Text
    val muted = if (onDark) Color.White.copy(alpha = 0.6f) else HK.Muted
    Row(
        modifier
            .fillMaxWidth()
            .focusRing(RoundedCornerShape(8.dp), 1.01f)
            .clip(RoundedCornerShape(8.dp))
            .background(if (current) HK.Accent.copy(alpha = 0.14f) else Color.Transparent)
            .clickable(onClick = onClick)
            .padding(horizontal = 8.dp, vertical = 11.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text("${i + 1}", color = if (current) HK.Accent else muted, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.width(34.dp))
        Text(
            title.ifBlank { "Kapitel ${i + 1}" }, color = if (current) HK.Accent else text,
            fontWeight = if (current) FontWeight.SemiBold else FontWeight.Normal,
            style = MaterialTheme.typography.bodyMedium, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f),
        )
        Spacer(Modifier.width(12.dp))
        Text(clock(length), color = muted, style = MaterialTheme.typography.bodySmall)
    }
}

// ---------------------------------------------------------------- now playing (Spotify-like)

private val SPEEDS = listOf(0.75f, 0.9f, 1f, 1.1f, 1.25f, 1.5f, 1.75f, 2f)

private fun speedLabel(s: Float) = String.format(Locale.GERMAN, "%.2f", s).trimEnd('0').trimEnd(',') + "×"

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun NowPlayingScreen(onBack: () -> Unit, onBook: (String) -> Unit) {
    val (cfg, api) = rememberBooksApi()
    val app = LocalApp.current
    val st by app.books.state.collectAsState()
    val b = st.book
    if (b == null) {
        LaunchedEffect(Unit) { onBack() }
        return
    }
    val scope = rememberCoroutineScope()
    val base = rememberCoverColor(api.cover(b.cover, 120))
    val bg = lerp(base, Color.Black, 0.35f)
    var chapters by remember { mutableStateOf(false) }
    val ch = st.chapter
    val chStart = ch?.start ?: 0.0
    val chEnd = ch?.end?.takeIf { it > chStart } ?: b.duration
    var dragging by remember { mutableStateOf<Float?>(null) }
    val frac = dragging ?: ((st.position - chStart) / (chEnd - chStart).coerceAtLeast(1.0)).toFloat().coerceIn(0f, 1f)
    val shownPos = chStart + frac * (chEnd - chStart)

    Box(Modifier.fillMaxSize().background(Brush.verticalGradient(listOf(bg, lerp(bg, Color(0xFF0E0E11), 0.75f), Color(0xFF0E0E11))))) {
        BoxWithConstraints(Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding()) {
            val wide = maxWidth > maxHeight
            val coverSize = if (wide) (maxHeight * 0.62f).coerceAtMost(420.dp) else (maxWidth - 64.dp).coerceAtMost(420.dp)
            val cover = @Composable { CoverPulse(b, api, coverSize, st.playing, base) }
            val controls = @Composable {
                Column(Modifier.fillMaxWidth()) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(
                            b.title, color = Color.White, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.ExtraBold,
                            maxLines = 2, overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f).clickable { onBook(b.id) },
                        )
                        // Continue on a TV: this device stops, the TV plays on its own.
                        CastButton(
                            send = { t ->
                                Cast(cfg).send(
                                    target = t.id, kind = "audiobook", key = "audiobook:${b.id}", title = b.title,
                                    posSec = app.books.state.value.position,
                                )
                            },
                            onSent = { app.books.stop(); onBack() },
                        )
                    }
                    Spacer(Modifier.height(4.dp))
                    Text(
                        listOfNotNull(b.author.ifBlank { null }, ch?.title?.ifBlank { null }).joinToString("  ·  "),
                        color = Color.White.copy(alpha = 0.7f), style = MaterialTheme.typography.bodyLarge, maxLines = 1, overflow = TextOverflow.Ellipsis,
                    )
                    Spacer(Modifier.height(14.dp))
                    Slider(
                        value = frac,
                        onValueChange = { dragging = it },
                        onValueChangeFinished = { dragging?.let { f -> app.books.seekTo(chStart + f * (chEnd - chStart)) }; dragging = null },
                        colors = SliderDefaults.colors(thumbColor = Color.White, activeTrackColor = Color.White, inactiveTrackColor = Color.White.copy(alpha = 0.25f)),
                    )
                    Row {
                        Text(clock(shownPos - chStart), color = Color.White.copy(alpha = 0.7f), style = MaterialTheme.typography.bodySmall)
                        Spacer(Modifier.weight(1f))
                        Text("−" + clock(chEnd - shownPos), color = Color.White.copy(alpha = 0.7f), style = MaterialTheme.typography.bodySmall)
                    }
                    Spacer(Modifier.height(4.dp))
                    Text(
                        buildString {
                            if (b.chapters.size > 1) append("Kapitel ${st.chapterIndex + 1} von ${b.chapters.size}  ·  ")
                            append("noch ${bookLength((b.duration - st.position) / st.speed.coerceAtLeast(0.5f))}")
                        },
                        color = Color.White.copy(alpha = 0.55f), style = MaterialTheme.typography.bodySmall,
                        modifier = Modifier.fillMaxWidth(), textAlign = TextAlign.Center,
                    )
                    Spacer(Modifier.height(12.dp))
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceEvenly, verticalAlignment = Alignment.CenterVertically) {
                        RoundIcon(Icons.Rounded.SkipPrevious, "Kapitel zurück", 30.dp) { app.books.chapter(-1) }
                        RoundIcon(Icons.Rounded.Replay30, "30 Sekunden zurück", 34.dp) { app.books.skip(-30.0) }
                        Box(
                            Modifier.size(74.dp).focusRing(CircleShape, 1.08f).clip(CircleShape).background(Color.White).clickable { app.books.toggle() },
                            contentAlignment = Alignment.Center,
                        ) {
                            if (st.buffering && !st.playing) CircularProgressIndicator(color = Color.Black, strokeWidth = 3.dp, modifier = Modifier.size(34.dp))
                            else Icon(if (st.playing) Icons.Rounded.Pause else Icons.Rounded.PlayArrow, if (st.playing) "Pause" else "Abspielen", tint = Color.Black, modifier = Modifier.size(42.dp))
                        }
                        RoundIcon(Icons.Rounded.Forward30, "30 Sekunden vor", 34.dp) { app.books.skip(30.0) }
                        RoundIcon(Icons.Rounded.SkipNext, "Kapitel vor", 30.dp) { app.books.chapter(1) }
                    }
                    Spacer(Modifier.height(18.dp))
                    FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        if (st.speakerId == null) SpeedChip(st.speed) { s -> app.books.setSpeed(s); scope.launch { app.setBookSpeed(s) } }
                        SleepChip(st) { m -> app.books.sleep(m) }
                        GlassChip(Icons.AutoMirrored.Rounded.FormatListBulleted, "Kapitel") { chapters = true }
                        VolumeChip(st)
                        SpeakerChip(cfg, st)
                        GlassChip(Icons.Rounded.Stop, "Beenden") { app.books.stop(); onBack() }
                    }
                    st.error?.let { e ->
                        Spacer(Modifier.height(10.dp))
                        Text(e, color = Color(0xFFFF8A8A), style = MaterialTheme.typography.bodySmall, modifier = Modifier.clickable { app.books.clearError() })
                    }
                }
            }
            Column(Modifier.fillMaxSize().padding(horizontal = 24.dp)) {
                Row(Modifier.fillMaxWidth().padding(top = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                    IconButton(onClick = onBack, modifier = Modifier.focusRing(CircleShape)) { Icon(Icons.Rounded.KeyboardArrowDown, "Schliessen", tint = Color.White, modifier = Modifier.size(30.dp)) }
                    Column(Modifier.weight(1f).padding(horizontal = 8.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                        Text("HÖRBUCH", color = Color.White.copy(alpha = 0.7f), style = MaterialTheme.typography.labelSmall, letterSpacing = 1.5.sp)
                        Text(b.series.ifBlank { b.author }, color = Color.White, style = MaterialTheme.typography.labelLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                    IconButton(onClick = { app.books.stop() }, modifier = Modifier.focusRing(CircleShape)) { Icon(Icons.Rounded.Close, "Wiedergabe beenden", tint = Color.White) }
                }
                if (wide) {
                    Row(Modifier.weight(1f).fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(40.dp)) {
                        cover()
                        Box(Modifier.weight(1f)) { controls() }
                    }
                } else {
                    Box(Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.Center) { cover() }
                    controls()
                    Spacer(Modifier.height(16.dp))
                }
            }
        }
    }
    BackHandler(enabled = chapters) { chapters = false }
    if (chapters) {
        ModalBottomSheet(onDismissRequest = { chapters = false }, containerColor = Color(0xFF1C1D22)) {
            val list = rememberLazyListState(initialFirstVisibleItemIndex = (st.chapterIndex - 2).coerceAtLeast(0))
            Text("Kapitel", color = Color.White, style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(horizontal = 20.dp, vertical = 4.dp))
            LazyColumn(state = list, modifier = Modifier.padding(horizontal = 12.dp), contentPadding = PaddingValues(bottom = 24.dp)) {
                itemsIndexed(b.chapters) { i, c ->
                    ChapterRow(i, c.title, c.end - c.start, i == st.chapterIndex, onDark = true) { app.books.seekTo(c.start); chapters = false }
                }
            }
        }
    }
}

/** The cover with a soft glow that breathes while the book plays. */
@Composable
private fun CoverPulse(b: Book, api: BooksApi, size: Dp, playing: Boolean, glow: Color) {
    val t = rememberInfiniteTransition(label = "pulse")
    val pulse by t.animateFloat(0.96f, 1.06f, infiniteRepeatable(tween(1400), RepeatMode.Reverse), label = "p")
    Box(contentAlignment = Alignment.Center) {
        Box(
            Modifier.size(size).scale(if (playing) pulse else 0.94f)
                .background(Brush.radialGradient(listOf(glow.copy(alpha = 0.75f), Color.Transparent)), CircleShape),
        )
        Box(
            Modifier.size(size * 0.9f).scale(if (playing) 1f else 0.97f).shadow(24.dp, RoundedCornerShape(14.dp)).clip(RoundedCornerShape(14.dp)).background(Color(0xFF2A2C33)),
            contentAlignment = Alignment.Center,
        ) {
            Icon(Icons.Rounded.Headphones, null, tint = Color.White.copy(alpha = 0.5f), modifier = Modifier.size(64.dp))
            api.cover(b.cover, 800)?.let { AsyncImage(it, b.title, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize()) }
        }
    }
}

@Composable
private fun RoundIcon(icon: androidx.compose.ui.graphics.vector.ImageVector, label: String, size: Dp, onClick: () -> Unit) {
    IconButton(onClick = onClick, modifier = Modifier.size(size + 22.dp).focusRing(CircleShape, 1.1f)) {
        Icon(icon, label, tint = Color.White, modifier = Modifier.size(size))
    }
}

@Composable
private fun GlassChip(icon: androidx.compose.ui.graphics.vector.ImageVector, text: String, active: Boolean = false, onClick: () -> Unit) {
    Row(
        Modifier
            .focusRing(CircleShape, 1.05f)
            .clip(CircleShape)
            .background(if (active) Color.White else Color.White.copy(alpha = 0.14f))
            .clickable(onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 9.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(icon, null, tint = if (active) Color.Black else Color.White, modifier = Modifier.size(18.dp))
        Spacer(Modifier.width(6.dp))
        Text(text, color = if (active) Color.Black else Color.White, style = MaterialTheme.typography.labelLarge)
    }
}

@Composable
private fun SpeedChip(speed: Float, onSpeed: (Float) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box {
        GlassChip(Icons.Rounded.Speed, speedLabel(speed), active = speed != 1f) { open = true }
        DropdownMenu(open, { open = false }, containerColor = Color(0xFF26272D)) {
            SPEEDS.forEach { s ->
                DropdownMenuItem(
                    text = { Text(speedLabel(s), color = if (s == speed) HK.Accent else Color.White) },
                    onClick = { open = false; onSpeed(s) },
                )
            }
        }
    }
}

/**
 * Volume: on a network speaker its own volume (via the server), here the device's media volume
 * (the same one the volume keys change), so it also works with a TV remote that has no volume keys.
 */
@Composable
private fun VolumeChip(st: BookState) {
    val app = LocalApp.current
    val ctx = LocalContext.current
    val am = remember { ctx.getSystemService(android.content.Context.AUDIO_SERVICE) as android.media.AudioManager }
    val max = remember { am.getStreamMaxVolume(android.media.AudioManager.STREAM_MUSIC).coerceAtLeast(1) }
    var local by remember { mutableStateOf(0) }
    var open by remember { mutableStateOf(false) }
    val remote = st.speakerId != null
    fun readLocal() { local = am.getStreamVolume(android.media.AudioManager.STREAM_MUSIC) * 100 / max }
    LaunchedEffect(open) { readLocal() }
    val v = if (remote) st.volume ?: 0 else local
    fun change(d: Int) {
        if (remote) app.books.setVolume((v + d).coerceIn(0, 100))
        else {
            am.adjustStreamVolume(android.media.AudioManager.STREAM_MUSIC,
                if (d > 0) android.media.AudioManager.ADJUST_RAISE else android.media.AudioManager.ADJUST_LOWER, 0)
            readLocal()
        }
    }
    Box {
        GlassChip(if (v == 0) Icons.AutoMirrored.Rounded.VolumeOff else Icons.AutoMirrored.Rounded.VolumeUp, "Lautstärke $v") { open = true }
        DropdownMenu(open, { open = false }, containerColor = Color(0xFF26272D)) {
            Text(if (remote) "LAUTSTÄRKE · ${st.speakerName ?: ""}".uppercase() else "LAUTSTÄRKE", color = Color.White.copy(alpha = 0.6f),
                style = MaterialTheme.typography.labelSmall, letterSpacing = 1.2.sp, modifier = Modifier.padding(horizontal = 16.dp, vertical = 6.dp))
            DropdownMenuItem(text = { Text("Lauter  ($v)", color = Color.White) }, leadingIcon = { Icon(Icons.AutoMirrored.Rounded.VolumeUp, null, tint = Color.White) },
                onClick = { change(5) })
            DropdownMenuItem(text = { Text("Leiser", color = Color.White) }, leadingIcon = { Icon(Icons.AutoMirrored.Rounded.VolumeDown, null, tint = Color.White) },
                onClick = { change(-5) })
        }
    }
}

/** Where the book plays: this device or a network speaker (Sonos, DLNA). Bluetooth goes through the device itself. */
@Composable
private fun SpeakerChip(cfg: ServerConfig, st: BookState) {
    val app = LocalApp.current
    var open by remember { mutableStateOf(false) }
    var list by remember { mutableStateOf<List<Speaker>?>(null) }
    var refresh by remember { mutableStateOf(0) }
    LaunchedEffect(open, refresh) {
        if (!open) return@LaunchedEffect
        list = null
        list = runCatching { Speakers(cfg).list(refresh > 0) }.getOrElse { emptyList() }
    }
    Box {
        GlassChip(Icons.Rounded.Speaker, st.speakerName ?: "Lautsprecher", active = st.speakerId != null) { open = true }
        DropdownMenu(open, { open = false }, containerColor = Color(0xFF26272D)) {
            Text("ABSPIELEN AUF", color = Color.White.copy(alpha = 0.6f), style = MaterialTheme.typography.labelSmall, letterSpacing = 1.2.sp,
                modifier = Modifier.padding(horizontal = 16.dp, vertical = 6.dp))
            DropdownMenuItem(
                text = { Text(if (app.isTv) "Diesem Fernseher" else "Diesem Gerät", color = if (st.speakerId == null) HK.Accent else Color.White) },
                leadingIcon = { Icon(Icons.Rounded.PhoneAndroid, null, tint = Color.White) },
                onClick = { open = false; app.books.toDevice() },
            )
            val l = list
            when {
                l == null -> DropdownMenuItem(text = { Text("Suche Lautsprecher …", color = Color.White.copy(alpha = 0.6f)) }, onClick = {}, enabled = false)
                l.isEmpty() -> DropdownMenuItem(text = { Text("Keine Netzwerk-Lautsprecher gefunden", color = Color.White.copy(alpha = 0.6f)) }, onClick = {}, enabled = false)
                else -> l.forEach { sp ->
                    val on = st.speakerId == sp.id
                    DropdownMenuItem(
                        text = {
                            Column {
                                Text(sp.name, color = if (on) HK.Accent else Color.White)
                                if (sp.playing != null && !on) Text("spielt „${sp.playing.title}“", color = Color.White.copy(alpha = 0.55f), style = MaterialTheme.typography.bodySmall)
                            }
                        },
                        leadingIcon = { Icon(Icons.Rounded.Speaker, null, tint = Color.White) },
                        onClick = { open = false; if (!on) app.books.toSpeaker(sp) },
                    )
                }
            }
            if (l != null) DropdownMenuItem(text = { Text("Neu suchen", color = Color.White.copy(alpha = 0.7f)) }, leadingIcon = { Icon(Icons.Rounded.Refresh, null, tint = Color.White.copy(alpha = 0.7f)) },
                onClick = { refresh++ })
        }
    }
}

@Composable
private fun SleepChip(st: BookState, onSleep: (Int) -> Unit) {
    var open by remember { mutableStateOf(false) }
    // Ticks once a second while a timer runs, for the countdown.
    var now by remember { mutableStateOf(System.currentTimeMillis()) }
    LaunchedEffect(st.sleepAt) { while (st.sleepAt > 0) { now = System.currentTimeMillis(); delay(1000) } }
    val label = when {
        st.sleepAt > 0 -> "${((st.sleepAt - now) / 60_000 + 1).coerceAtLeast(1)} Min."
        st.sleepAt < 0 -> "Kapitelende"
        else -> "Schlafen"
    }
    Box {
        GlassChip(Icons.Rounded.Bedtime, label, active = st.sleepAt != 0L) { open = true }
        DropdownMenu(open, { open = false }, containerColor = Color(0xFF26272D)) {
            listOf(0 to "Aus", 10 to "10 Minuten", 15 to "15 Minuten", 30 to "30 Minuten", 45 to "45 Minuten", 60 to "1 Stunde", -1 to "Ende des Kapitels").forEach { (m, t) ->
                DropdownMenuItem(text = { Text(t, color = Color.White) }, onClick = { open = false; onSleep(m) })
            }
        }
    }
}

/** A strong, not too dark color from the cover, for the player background. */
@Composable
private fun rememberCoverColor(url: String?): Color {
    val ctx = LocalContext.current
    var c by remember(url) { mutableStateOf(Color(0xFF5A3A2A)) }
    LaunchedEffect(url) {
        if (url == null) return@LaunchedEffect
        val req = ImageRequest.Builder(ctx).data(url).size(64).allowHardware(false).build()
        val bmp = (SingletonImageLoader.get(ctx).execute(req) as? SuccessResult)?.image?.toBitmap() ?: return@LaunchedEffect
        c = withContext(Dispatchers.Default) { vividColor(bmp) }
    }
    return animateColorAsState(c, tween(600), label = "cover").value
}

private fun vividColor(bmp: Bitmap): Color {
    val w = bmp.width; val h = bmp.height
    val px = IntArray(w * h)
    bmp.getPixels(px, 0, w, 0, 0, w, h)
    val bins = Array(12) { DoubleArray(4) } // weight, r, g, b
    val hsv = FloatArray(3)
    for (p in px) {
        android.graphics.Color.colorToHSV(p, hsv)
        val wgt = (hsv[1] * hsv[2]).toDouble().let { it * it } + 0.002
        val bin = bins[((hsv[0] / 30f).toInt()).coerceIn(0, 11)]
        bin[0] += wgt
        bin[1] += wgt * android.graphics.Color.red(p); bin[2] += wgt * android.graphics.Color.green(p); bin[3] += wgt * android.graphics.Color.blue(p)
    }
    val best = bins.maxBy { it[0] }
    if (best[0] <= 0) return Color(0xFF5A3A2A)
    val rgb = android.graphics.Color.rgb((best[1] / best[0]).toInt(), (best[2] / best[0]).toInt(), (best[3] / best[0]).toInt())
    android.graphics.Color.colorToHSV(rgb, hsv)
    hsv[1] = hsv[1].coerceIn(0.25f, 0.85f)
    hsv[2] = hsv[2].coerceIn(0.45f, 0.75f)
    return Color(android.graphics.Color.HSVToColor(hsv))
}

// ---------------------------------------------------------------- mini player

/** Small bar above the tabs while a book is loaded: cover, title, chapter, play/pause. */
@Composable
fun MiniBookPlayer(onOpen: () -> Unit) {
    val app = LocalApp.current
    val (_, api) = rememberBooksApi()
    val st by app.books.state.collectAsState()
    val b = st.book ?: return
    val frac = if (b.duration > 0) (st.position / b.duration).toFloat() else 0f
    Column(
        Modifier
            .padding(horizontal = 8.dp, vertical = 6.dp)
            .shadow(8.dp, RoundedCornerShape(12.dp))
            .clip(RoundedCornerShape(12.dp))
            .background(HK.Surface2)
            .focusRing(RoundedCornerShape(12.dp), 1.02f)
            .clickable(onClick = onOpen),
    ) {
        Row(Modifier.padding(8.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(44.dp).clip(RoundedCornerShape(6.dp)).background(HK.Surface), contentAlignment = Alignment.Center) {
                Icon(Icons.Rounded.Headphones, null, tint = HK.Muted)
                api.cover(b.cover, 150)?.let { AsyncImage(it, null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize()) }
            }
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text(b.title, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text((st.chapter?.title?.ifBlank { null } ?: b.author) + (st.speakerName?.let { "  ·  auf $it" } ?: ""), style = MaterialTheme.typography.bodySmall, color = HK.Muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            IconButton(onClick = { app.books.skip(-30.0) }) { Icon(Icons.Rounded.Replay30, "30 Sekunden zurück") }
            IconButton(onClick = { app.books.toggle() }) {
                if (st.buffering && !st.playing) CircularProgressIndicator(color = HK.Accent, strokeWidth = 2.dp, modifier = Modifier.size(22.dp))
                else Icon(if (st.playing) Icons.Rounded.Pause else Icons.Rounded.PlayArrow, if (st.playing) "Pause" else "Abspielen", modifier = Modifier.size(30.dp))
            }
        }
        ThinProgress(frac, Modifier.fillMaxWidth(), height = 2.dp)
    }
}

// ---------------------------------------------------------------- search & requests

@Composable
private fun BookSearchPanel(cfg: ServerConfig, api: BooksApi, onBook: (String) -> Unit) {
    val scope = rememberCoroutineScope()
    var query by rememberSaveable { mutableStateOf("") }
    var local by remember { mutableStateOf<BookSearch?>(null) }
    var rmab by remember { mutableStateOf<List<RmabBook>?>(null) }
    var prow by remember { mutableStateOf<List<ProwlarrHit>?>(null) }
    var requests by remember { mutableStateOf<List<RmabRequest>>(emptyList()) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val done = remember { mutableStateMapOf<String, String>() }
    val mode = cfg.bookRequests

    LaunchedEffect(api, mode) { if (mode == "rmab") requests = runCatching { api.rmabRequests() }.getOrDefault(emptyList()) }
    LaunchedEffect(query) {
        val q = query.trim()
        if (q.length < 2) { local = null; rmab = null; prow = null; return@LaunchedEffect }
        delay(450)
        busy = true; error = null
        coroutineScope {
            launch { local = runCatching { api.search(q) }.getOrNull() }
            if (mode == "rmab") launch { rmab = runCatching { api.rmabSearch(q) }.onFailure { error = it.message }.getOrNull() }
        }
        busy = false
    }

    Column(Modifier.fillMaxWidth().padding(top = 6.dp)) {
        SearchField(query, { query = it }, if (mode.isNotBlank()) "Titel oder Autor" else "In deinen Hörbüchern suchen", Modifier.fillMaxWidth())
        if (mode == "prowlarr" && query.trim().length >= 2) {
            Spacer(Modifier.height(10.dp))
            SecondaryButton("Bei Prowlarr suchen", Icons.Rounded.Search) {
                scope.launch {
                    busy = true; error = null
                    prow = runCatching { api.prowlarrSearch(query.trim()) }.onFailure { error = it.message }.getOrNull()
                    busy = false
                }
            }
        }
        if (busy) LoadingBox(Modifier.fillMaxWidth().height(60.dp))
        error?.let { Text(it, color = HK.Danger, modifier = Modifier.padding(vertical = 8.dp)) }

        local?.books?.takeIf { it.isNotEmpty() }?.let { list ->
            SearchTitle("In deiner Bibliothek")
            list.forEach { b -> ResultRow(api.cover(b.cover, 150), b.title, listOf(b.author, bookLength(b.duration)).filter { it.isNotBlank() }.joinToString(" · "), onClick = { onBook(b.id) }) }
        }
        if (local != null && local?.books.isNullOrEmpty() && query.isNotBlank() && !busy) {
            Text("Nicht in deiner Bibliothek.", color = HK.Muted, modifier = Modifier.padding(vertical = 12.dp))
        }
        rmab?.let { list ->
            SearchTitle("Neu anfragen")
            if (list.isEmpty()) Text("Nichts gefunden.", color = HK.Muted)
            list.forEach { r ->
                val state = done[r.asin] ?: when {
                    r.available -> "Vorhanden"
                    r.requested -> rmabStatusLabel(r.status).ifBlank { "Angefragt" }
                    else -> null
                }
                ResultRow(
                    api.cover(r.cover), r.title,
                    listOf(r.author, if (r.minutes > 0) bookLength(r.minutes * 60.0) else "", r.released.take(4)).filter { it.isNotBlank() }.joinToString(" · "),
                    action = {
                        if (state != null) StatusTag(state)
                        else PrimaryButton("Anfragen", Icons.Rounded.CloudDownload) {
                            done[r.asin] = "…"
                            scope.launch {
                                runCatching { api.rmabRequest(r) }
                                    .onSuccess { done[r.asin] = "Angefragt"; requests = runCatching { api.rmabRequests() }.getOrDefault(requests) }
                                    .onFailure { done.remove(r.asin); error = it.message }
                            }
                        }
                    },
                )
            }
        }
        prow?.let { list ->
            SearchTitle("Bei Prowlarr gefunden")
            if (list.isEmpty()) Text("Nichts gefunden.", color = HK.Muted)
            list.take(40).forEach { h ->
                val state = done[h.guid]
                ResultRow(
                    null, h.title,
                    listOfNotNull(h.indexer.ifBlank { null }, if (h.size > 0) String.format(Locale.GERMAN, "%.1f GB", h.size / 1e9) else null, h.seeders?.let { "$it Seeder" }).joinToString(" · "),
                    action = {
                        if (state != null) StatusTag(state)
                        else SecondaryButton("Holen", Icons.Rounded.CloudDownload) {
                            done[h.guid] = "…"
                            scope.launch {
                                runCatching { api.prowlarrGrab(h) }.onSuccess { done[h.guid] = "Wird geladen" }.onFailure { done.remove(h.guid); error = it.message }
                            }
                        }
                    },
                )
            }
        }
        if (query.isBlank() && requests.isNotEmpty()) {
            SearchTitle("Anfragen")
            requests.take(30).forEach { r ->
                ResultRow(api.cover(r.cover), r.title, listOf(r.author, r.by).filter { it.isNotBlank() }.joinToString(" · "), action = {
                    StatusTag(rmabStatusLabel(r.status) + if (r.status.lowercase() == "downloading" && r.progress > 0) " ${r.progress.toInt()} %" else "")
                })
            }
        }
        if (query.isBlank() && mode.isBlank()) {
            Text(
                "Neue Hörbücher anfragen geht, sobald ReadMeABook oder Prowlarr auf dem Server eingerichtet ist.",
                color = HK.Muted, style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(vertical = 16.dp),
            )
        }
    }
}

@Composable
private fun SearchTitle(text: String) {
    Text(text, style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = 20.dp, bottom = 8.dp))
}

@Composable
private fun ResultRow(cover: String?, title: String, sub: String, onClick: (() -> Unit)? = null, action: (@Composable () -> Unit)? = null) {
    Row(
        Modifier
            .fillMaxWidth()
            .focusRing(RoundedCornerShape(10.dp), 1.01f)
            .clip(RoundedCornerShape(10.dp))
            .then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier)
            .padding(vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(56.dp).clip(RoundedCornerShape(6.dp)).background(HK.Surface2), contentAlignment = Alignment.Center) {
            Icon(Icons.Rounded.Headphones, null, tint = HK.Muted)
            if (cover != null) AsyncImage(cover, null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
        }
        Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.SemiBold, maxLines = 2, overflow = TextOverflow.Ellipsis)
            if (sub.isNotBlank()) {
                Spacer(Modifier.height(2.dp))
                Text(sub, style = MaterialTheme.typography.bodySmall, color = HK.Muted, maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
        }
        if (action != null) {
            Spacer(Modifier.width(12.dp))
            action()
        }
    }
    HorizontalDivider(color = HK.Line)
}

@Composable
private fun StatusTag(text: String) {
    Text(
        text, style = MaterialTheme.typography.labelMedium, color = HK.Text,
        modifier = Modifier.border(1.dp, HK.Line, CircleShape).background(HK.Chip, CircleShape).padding(horizontal = 10.dp, vertical = 5.dp),
    )
}
