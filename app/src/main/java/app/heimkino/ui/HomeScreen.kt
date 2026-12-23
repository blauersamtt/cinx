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
import androidx.compose.ui.unit.sp
import app.heimkino.data.Kind
import app.heimkino.data.Library
import app.heimkino.data.LibraryRefresh
import app.heimkino.data.Media
import app.heimkino.data.Progress
import app.heimkino.LocalApp
import app.heimkino.data.isUnreachable
import app.heimkino.rememberConfig
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.Dns
import androidx.compose.material.icons.rounded.Person
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.SwitchAccount
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.rememberCoroutineScope
import kotlinx.coroutines.launch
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
fun HomeScreen(onOpen: (String) -> Unit, onPlay: (String) -> Unit, onSearch: () -> Unit, onSettings: () -> Unit, onProfiles: () -> Unit, onLibrary: (Kind) -> Unit = {}) {
    val cfg = rememberConfig()
    val app = LocalApp.current
    if (!cfg.hasServer) {
        Box(Modifier.fillMaxSize()) {
            CenterMessage(
                "Willkommen bei CINX",
                "Verbinde deinen CINX-Server auf dem NAS. Filme und Serien kommen dann direkt aus deinem Ordner, ganz ohne Plex.",
                "Server einrichten",
                onSettings,
            )
            Wordmark(Modifier.statusBarsPadding().padding(20.dp), height = 26.dp)
        }
        return
    }
    val lib = remember(cfg.base, cfg.token, cfg.profileKey, cfg.radarr, cfg.sonarr) { Library(cfg) }
    val progress = rememberProgress()
    LaunchedEffect(lib) { app.refreshProgress() }
    var data by remember { mutableStateOf<HomeData?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var reload by remember { mutableIntStateOf(0) }
    var refreshing by remember { mutableStateOf(false) }
    var filter by rememberSaveable { mutableStateOf(Filter.All) }
    var nextUp by remember { mutableStateOf<List<Media>>(emptyList()) }

    val libVersion by LibraryRefresh.version.collectAsState()
    LaunchedEffect(lib, reload, libVersion) {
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
                        val eps = lib.episodes(last.seriesId)
                        val idx = eps.indexOfFirst { it.id == last.id }
                        eps.drop(idx + 1).firstOrNull { e -> e.playable && e.season > 0 && progress[e.key]?.watched != true }
                    }.getOrNull()
                }
            }.awaitAll().filterNotNull()
        }
    }
    // Episode labels (S1:F2) for "Weiterschauen": the server only stores titles.
    var episodeInfo by remember { mutableStateOf<Map<String, Media>>(emptyMap()) }
    val resumingSeries = remember(progress) { progress.values.filter { it.isEpisode && it.resumable && it.seriesId > 0 }.map { it.seriesId }.distinct() }
    LaunchedEffect(lib, resumingSeries) {
        episodeInfo = coroutineScope {
            resumingSeries.map { id -> async { runCatching { lib.episodes(id) }.getOrDefault(emptyList()) } }.awaitAll()
                .flatten().associateBy { it.key }
        }
    }

    val d = data
    when {
        d == null && error != null -> Box(Modifier.fillMaxSize()) {
            CenterMessage(if (isUnreachable(error)) "Keine Verbindung" else "Konnte nicht laden", error!!, "Erneut versuchen") { reload++ }
            Row(Modifier.statusBarsPadding().fillMaxWidth().padding(start = 16.dp, end = 8.dp, top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                Wordmark(Modifier.weight(1f), height = 22.dp)
                ProfileMenuButton(onProfiles, onSettings)
            }
        }
        d == null -> LoadingBox()
        // No pull-to-refresh on a TV: D-pad scrolling at the top would trigger its indicator.
        app.isTv -> HomeContent(lib, d, progress, episodeInfo, nextUp, filter, { filter = it }, onOpen, onPlay, onSearch, onSettings, onProfiles, onLibrary)
        else -> PullToRefreshBox(isRefreshing = refreshing, onRefresh = { refreshing = true; reload++; app.scope.launch { app.refreshProgress() } }) {
            HomeContent(lib, d, progress, episodeInfo, nextUp, filter, { filter = it }, onOpen, onPlay, onSearch, onSettings, onProfiles, onLibrary)
        }
    }
}

@Composable
private fun HomeContent(
    lib: Library,
    d: HomeData,
    progress: Map<String, Progress>,
    episodeInfo: Map<String, Media>,
    nextUp: List<Media>,
    filter: Filter,
    setFilter: (Filter) -> Unit,
    onOpen: (String) -> Unit,
    onPlay: (String) -> Unit,
    onSearch: () -> Unit,
    onSettings: () -> Unit,
    onProfiles: () -> Unit,
    onLibrary: (Kind) -> Unit,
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
                val e = episodeInfo[p.key]
                val label = e?.let { "${it.episodeLabel} · ${it.title}" } ?: p.title
                Tile(p.key, lib.episodeThumb(p.id), p.seriesTitle.ifBlank { e?.seriesTitle ?: p.title }, label, p.fraction)
            } else {
                val m = byKey[p.key]
                Tile(p.key, m?.backdrop ?: m?.poster ?: lib.movieThumb(p.id), p.title, remaining(p), p.fraction)
            }
        }

    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 24.dp)) {
        item {
            Column(
                Modifier.background(Brush.verticalGradient(listOf(HK.Glow, HK.Bg))),
            ) {
                Row(
                    Modifier.statusBarsPadding().fillMaxWidth().padding(start = 16.dp, end = 8.dp, top = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Wordmark(Modifier.weight(1f), height = 22.dp)
                    // On the TV, search, profile and settings sit in the side menu.
                    if (!rememberIsTv()) {
                        IconButton(onClick = onSearch, modifier = Modifier.focusRing(CircleShape)) { Icon(Icons.Rounded.Search, "Suchen") }
                        ProfileMenuButton(onProfiles, onSettings)
                    }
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
                                .border(1.dp, HK.Text.copy(alpha = 0.35f), RoundedCornerShape(50))
                                .padding(2.dp),
                        ) {
                            IconButton(onClick = { setFilter(Filter.All) }, modifier = Modifier.heightIn(max = 30.dp)) {
                                Icon(Icons.Rounded.Close, "Filter entfernen")
                            }
                        }
                    }
                    // All series / all movies: own page with sorting and filters.
                    if (filter != Filter.Movies && d.series.isNotEmpty()) Pill("Serien") { onLibrary(Kind.Series) }
                    if (filter != Filter.Series && d.movies.isNotEmpty()) Pill("Filme") { onLibrary(Kind.Movie) }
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
        // Mixed rows: a small FILM/SERIE tag on each poster, so nothing looks misfiled.
        genreRows.forEach { (g, list) -> posterRow(g, list, onOpen, kindTag = true) }
        posterRow("Zufällig für dich", random, onOpen)
    }
}

private fun remaining(p: Progress): String? {
    if (p.durationMs <= 0) return null
    return "Noch ${p.remainingMin} Min."
}

/**
 * The profile avatar in the top bar. Opens a menu: switch profile (shared devices), switch server, settings.
 * Long-press works too.
 */
@OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)
@Composable
fun ProfileMenuButton(onProfiles: () -> Unit, onSettings: () -> Unit) {
    val app = LocalApp.current
    val cfg = rememberConfig()
    val state by app.state.collectAsState()
    val scope = rememberCoroutineScope()
    val context = androidx.compose.ui.platform.LocalContext.current
    var open by remember { mutableStateOf(false) }
    Box {
        Box(
            Modifier
                .padding(4.dp)
                .focusRing(CircleShape, 1.1f)
                .clip(CircleShape)
                .combinedClickable(onClick = { open = true }, onLongClick = { open = true }, onClickLabel = "Profil und Server"),
        ) {
            if (cfg.profileName.isNotBlank()) {
                Avatar(cfg.profileName, cfg.profileColor, 36.dp)
            } else {
                Box(Modifier.size(36.dp).clip(CircleShape).background(HK.Surface2), contentAlignment = Alignment.Center) {
                    Icon(Icons.Rounded.Person, "Profil", tint = HK.Text)
                }
            }
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }, containerColor = HK.Surface2) {
            if (cfg.profileName.isNotBlank()) {
                Text(
                    cfg.profileName + if (cfg.kids) "  ·  Kinder" else "",
                    style = MaterialTheme.typography.titleSmall,
                    color = HK.Muted,
                    modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
                )
            }
            if (cfg.shared) {
                DropdownMenuItem(
                    text = { Text("Profil wechseln") },
                    leadingIcon = { Icon(Icons.Rounded.SwitchAccount, null) },
                    onClick = { open = false; onProfiles() },
                )
            }
            val servers = state?.servers.orEmpty()
            if (servers.size > 1) {
                HorizontalDivider(color = HK.Line)
                Text("Server", style = MaterialTheme.typography.labelMedium, color = HK.Muted, modifier = Modifier.padding(horizontal = 16.dp, vertical = 6.dp))
                servers.forEach { s ->
                    DropdownMenuItem(
                        text = { Text(s.displayName) },
                        leadingIcon = { Icon(if (s.id == cfg.id) Icons.Rounded.CheckCircle else Icons.Rounded.Dns, null, tint = if (s.id == cfg.id) HK.Accent else HK.Muted) },
                        onClick = { open = false; if (s.id != cfg.id) scope.launch { app.activate(s.id) } },
                    )
                }
            }
            HorizontalDivider(color = HK.Line)
            if (cfg.canRefresh) {
                val refreshing by LibraryRefresh.running.collectAsState()
                DropdownMenuItem(
                    text = { Text(if (refreshing) "Wird erneuert …" else "Mediathek erneuern") },
                    leadingIcon = { Icon(Icons.Rounded.Refresh, null) },
                    enabled = !refreshing,
                    onClick = { open = false; startRefresh(app, context, cfg) },
                )
            }
            DropdownMenuItem(
                text = { Text(if (servers.size > 1) "Server & Einstellungen" else "Einstellungen") },
                leadingIcon = { Icon(Icons.Rounded.Settings, null) },
                onClick = { open = false; onSettings() },
            )
        }
    }
}

private fun androidx.compose.foundation.lazy.LazyListScope.posterRow(
    title: String,
    list: List<Media>,
    onOpen: (String) -> Unit,
    kindTag: Boolean = false,
) {
    if (list.isEmpty()) return
    item(key = title) {
        Section(title) {
            items(list, key = { it.key }) { m ->
                PosterCard(m.poster, m.title, badge = { if (kindTag) KindTag(m.kind); WatchedMark(m) }) { onOpen(m.key) }
            }
        }
    }
}

@Composable
private fun androidx.compose.foundation.layout.BoxScope.KindTag(kind: app.heimkino.data.Kind) {
    val movie = kind == app.heimkino.data.Kind.Movie
    androidx.compose.material3.Text(
        if (movie) "FILM" else "SERIE",
        color = if (movie) androidx.compose.ui.graphics.Color.White else androidx.compose.ui.graphics.Color.Black,
        fontSize = 10.sp,
        fontWeight = androidx.compose.ui.text.font.FontWeight.Bold,
        modifier = Modifier
            .align(androidx.compose.ui.Alignment.TopStart)
            .padding(5.dp)
            .background(
                if (movie) androidx.compose.ui.graphics.Color(0xCC1B1B22) else HK.Accent,
                androidx.compose.foundation.shape.RoundedCornerShape(50),
            )
            .padding(horizontal = 6.dp, vertical = 1.dp),
    )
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
        (item.backdrop ?: item.poster)?.let { WideArt(it, HK.Surface, Modifier.fillMaxSize(), item.title) }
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
                Text(item.title, style = MaterialTheme.typography.headlineMedium, color = Color.White, textAlign = TextAlign.Center)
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
                SecondaryButton("Info", Icons.Outlined.Info, Modifier.weight(1f), onImage = true, onClick = onInfo)
            }
        }
    }
}
