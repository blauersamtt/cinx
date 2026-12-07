package app.heimkino.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material.icons.rounded.Settings
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import app.heimkino.data.Kind
import app.heimkino.data.Library
import app.heimkino.data.Media
import app.heimkino.data.Progress
import app.heimkino.rememberConfig
import app.heimkino.rememberProgress
import coil3.compose.AsyncImage
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope

private enum class Filter { All, Movies, Series }

private data class HomeData(val movies: List<Media>, val series: List<Media>)

/** A row entry for "Continue watching" / "Next episodes". */
private data class Tile(val key: String, val image: String?, val title: String, val subtitle: String?, val progress: Float?)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun HomeScreen(onOpen: (String) -> Unit, onPlay: (String) -> Unit, onSearch: () -> Unit, onSettings: () -> Unit) {
    val cfg = rememberConfig()
    if (!cfg.hasServer) {
        CenterMessage(
            "Willkommen bei Heimkino",
            "Verbinde deinen Heimkino-Server auf dem NAS. Filme und Serien kommen dann direkt aus deinem Ordner, ganz ohne Plex.",
            "Server einrichten",
            onSettings,
        )
        return
    }
    val lib = remember(cfg) { Library(cfg) }
    val progress = rememberProgress()
    var data by remember { mutableStateOf<HomeData?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var reload by remember { mutableIntStateOf(0) }
    var refreshing by remember { mutableStateOf(false) }
    var filter by rememberSaveable { mutableStateOf(Filter.All) }
    var nextUp by remember { mutableStateOf<List<Media>>(emptyList()) }

    LaunchedEffect(lib, reload) {
        error = null
        try {
            data = coroutineScope {
                val m = async { lib.movies(force = reload > 0) }
                val s = async { lib.series(force = reload > 0) }
                HomeData(m.await(), s.await())
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            error = e.message ?: "Unbekannter Fehler"
        }
        refreshing = false
    }

    // Next episodes: for every series whose latest watched episode is finished, the following episode.
    val finishedPerSeries = remember(progress) {
        progress.values.filter { it.isEpisode && it.seriesId > 0 }
            .groupBy { it.seriesId }
            .mapNotNull { (_, list) -> list.maxByOrNull { it.updated }?.takeIf { it.watched } }
            .sortedByDescending { it.updated }
            .take(10)
    }
    LaunchedEffect(lib, finishedPerSeries) {
        nextUp = coroutineScope {
            finishedPerSeries.map { last ->
                async {
                    runCatching {
                        lib.episodes(last.seriesId).firstOrNull { e ->
                            e.playable && e.season > 0 && (e.season > last.season || (e.season == last.season && e.episode > last.episode)) &&
                                progress[e.key]?.watched != true
                        }
                    }.getOrNull()
                }
            }.awaitAll().filterNotNull()
        }
    }

    val d = data
    when {
        d == null && error != null -> CenterMessage("Server nicht erreichbar", error!!, "Erneut versuchen") { reload++ }
        d == null -> LoadingBox()
        else -> PullToRefreshBox(isRefreshing = refreshing, onRefresh = { refreshing = true; reload++ }) {
            HomeContent(lib, cfg.profileName, d, progress, nextUp, filter, { filter = it }, onOpen, onPlay, onSearch, onSettings)
        }
    }
}

@Composable
private fun HomeContent(
    lib: Library,
    userName: String,
    d: HomeData,
    progress: Map<String, Progress>,
    nextUp: List<Media>,
    filter: Filter,
    setFilter: (Filter) -> Unit,
    onOpen: (String) -> Unit,
    onPlay: (String) -> Unit,
    onSearch: () -> Unit,
    onSettings: () -> Unit,
) {
    val movies = if (filter == Filter.Series) emptyList() else d.movies
    val series = if (filter == Filter.Movies) emptyList() else d.series
    val newMovies = remember(movies) { movies.sortedByDescending { it.added }.take(20) }
    val newSeries = remember(series) { series.sortedByDescending { it.added }.take(20) }
    val topMovies = remember(movies) { movies.filter { (it.rating ?: 0.0) >= 7.0 }.sortedByDescending { it.rating }.take(20) }
    val topSeries = remember(series) { series.filter { (it.rating ?: 0.0) >= 7.0 }.sortedByDescending { it.rating }.take(20) }
    val random = remember(movies) { movies.shuffled().take(20) }
    val genreRows = remember(movies, series) {
        val pool = movies + series
        pool.flatMap { it.genres }.groupingBy { it }.eachCount().entries
            .filter { it.value >= 4 }.sortedByDescending { it.value }.take(4)
            .map { (g, _) -> g to pool.filter { g in it.genres }.shuffled().take(20) }
    }
    val hero = remember(d, filter) {
        val pool = (newMovies.take(10) + newSeries.take(10))
        pool.filter { it.backdrop != null }.randomOrNull() ?: pool.firstOrNull()
    }
    val byKey = remember(d) { (d.movies + d.series).associateBy { it.key } }

    val continueTiles = progress.values
        .filter { it.resumable && (filter == Filter.All || (filter == Filter.Series) == it.isEpisode) }
        .sortedByDescending { it.updated }
        .take(15)
        .map { p ->
            if (p.isEpisode) {
                Tile(p.key, lib.episodeThumb(p.id), p.seriesTitle.ifBlank { p.title }, "S${p.season}:F${p.episode} · ${p.title}", p.fraction)
            } else {
                val m = byKey[p.key]
                Tile(p.key, m?.backdrop ?: m?.poster, p.title, remaining(p), p.fraction)
            }
        }

    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 24.dp)) {
        item {
            Column(
                Modifier.background(Brush.verticalGradient(listOf(Color(0xFF2A2620), HK.Bg))),
            ) {
                Row(
                    Modifier.statusBarsPadding().fillMaxWidth().padding(start = 16.dp, end = 4.dp, top = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        if (userName.isNotBlank()) "Für $userName" else "Heimkino",
                        style = MaterialTheme.typography.headlineSmall,
                        modifier = Modifier.weight(1f),
                    )
                    IconButton(onClick = onSearch) { Icon(Icons.Rounded.Search, "Suchen") }
                    IconButton(onClick = onSettings) { Icon(Icons.Rounded.Settings, "Einstellungen") }
                }
                Row(
                    Modifier.padding(horizontal = 16.dp, vertical = 10.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    if (filter != Filter.All) {
                        Box(
                            Modifier
                                .clip(RoundedCornerShape(50))
                                .border(1.dp, Color.White.copy(alpha = 0.4f), RoundedCornerShape(50))
                                .padding(2.dp),
                        ) {
                            IconButton(onClick = { setFilter(Filter.All) }, modifier = Modifier.heightIn(max = 30.dp)) {
                                Icon(Icons.Rounded.Close, "Filter entfernen")
                            }
                        }
                    }
                    if (filter != Filter.Movies && d.series.isNotEmpty()) Pill("Serien", filter == Filter.Series) { setFilter(Filter.Series) }
                    if (filter != Filter.Series && d.movies.isNotEmpty()) Pill("Filme", filter == Filter.Movies) { setFilter(Filter.Movies) }
                }
                if (hero != null) {
                    val heroProgress = progress[hero.key]
                    HeroCard(
                        hero,
                        playLabel = if (heroProgress?.resumable == true) "Fortsetzen" else "Abspielen",
                        onPlay = { if (hero.kind == Kind.Series) onOpen(hero.key) else onPlay(hero.key) },
                        onInfo = { onOpen(hero.key) },
                    )
                }
            }
        }

        if (d.movies.isEmpty() && d.series.isEmpty()) item {
            Text(
                "Noch nichts da. Sobald Radarr oder Sonarr Dateien heruntergeladen haben, erscheinen sie hier.",
                color = HK.Muted,
                modifier = Modifier.padding(24.dp),
            )
        }
        if (continueTiles.isNotEmpty()) item {
            Section("Weiterschauen") {
                items(continueTiles, key = { it.key }) { t -> LandscapeCard(t.image, t.title, t.subtitle, t.progress) { onPlay(t.key) } }
            }
        }
        if (filter != Filter.Movies && nextUp.isNotEmpty()) item {
            Section("Nächste Folgen") {
                items(nextUp, key = { it.key }) { e ->
                    LandscapeCard(e.backdrop, e.seriesTitle, "${e.episodeLabel} · ${e.title}", null) { onPlay(e.key) }
                }
            }
        }
        posterRow("Neu bei Filmen", newMovies, onOpen)
        posterRow("Neue Folgen", newSeries, onOpen)
        posterRow("Top bewertete Filme", topMovies, onOpen)
        posterRow("Top bewertete Serien", topSeries, onOpen)
        genreRows.forEach { (g, list) -> posterRow(g, list, onOpen) }
        posterRow("Zufällig für dich", random, onOpen)
    }
}

private fun remaining(p: Progress): String? {
    if (p.durationMs <= 0) return null
    val min = ((p.durationMs - p.positionMs) / 60_000).coerceAtLeast(1)
    return "Noch $min Min."
}

private fun androidx.compose.foundation.lazy.LazyListScope.posterRow(
    title: String,
    list: List<Media>,
    onOpen: (String) -> Unit,
) {
    if (list.isEmpty()) return
    item(key = title) {
        Section(title) {
            items(list, key = { it.key }) { PosterCard(it.poster, it.title) { onOpen(it.key) } }
        }
    }
}

@Composable
private fun HeroCard(item: Media, playLabel: String, onPlay: () -> Unit, onInfo: () -> Unit) {
    val shape = RoundedCornerShape(10.dp)
    Box(
        Modifier
            .padding(horizontal = 16.dp)
            .heroSize(0.78f)
            .clip(shape)
            .border(1.dp, Color.White.copy(alpha = 0.12f), shape)
            .background(HK.Surface),
    ) {
        AsyncImage(item.backdrop ?: item.poster, item.title, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
        Box(
            Modifier.fillMaxSize().background(
                Brush.verticalGradient(0f to Color.Transparent, 0.45f to Color.Transparent, 1f to Color.Black.copy(alpha = 0.92f)),
            ),
        )
        Column(
            Modifier.align(Alignment.BottomCenter).padding(16.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            val logo = item.logo
            if (logo != null) {
                AsyncImage(
                    logo, item.title,
                    contentScale = ContentScale.Fit,
                    modifier = Modifier.fillMaxWidth(0.75f).height(84.dp),
                )
            } else {
                Text(item.title, style = MaterialTheme.typography.headlineMedium, textAlign = TextAlign.Center)
            }
            if (item.genres.isNotEmpty()) {
                Spacer(Modifier.height(8.dp))
                Text(
                    item.genres.take(3).joinToString("  •  "),
                    style = MaterialTheme.typography.bodySmall,
                    color = Color.White.copy(alpha = 0.85f),
                )
            }
            Spacer(Modifier.height(14.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                PrimaryButton(playLabel, Icons.Rounded.PlayArrow, Modifier.weight(1f).tvInitialFocus(), onClick = onPlay)
                SecondaryButton("Info", Icons.Outlined.Info, Modifier.weight(1f), onClick = onInfo)
            }
        }
    }
}
