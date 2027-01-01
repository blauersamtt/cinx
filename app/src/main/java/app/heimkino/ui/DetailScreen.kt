package app.heimkino.ui

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.ArrowDropDown
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.KeyboardArrowDown
import androidx.compose.material.icons.rounded.Movie
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.RadioButtonUnchecked
import androidx.compose.material.icons.rounded.Replay
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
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
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.blur
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.heimkino.LocalApp
import app.heimkino.PlayChoice
import app.heimkino.data.Kind
import app.heimkino.data.Library
import app.heimkino.data.LocalText
import app.heimkino.data.Media
import app.heimkino.data.Meta
import app.heimkino.data.Probe
import app.heimkino.data.ProbeSub
import app.heimkino.data.Progress
import app.heimkino.data.Score
import app.heimkino.data.ScoreSource
import app.heimkino.data.isUnreachable
import app.heimkino.data.label
import app.heimkino.rememberConfig
import app.heimkino.rememberProgress
import coil3.compose.AsyncImage
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import java.util.Locale

/**
 * Detail page like Plex, for movies, series and episodes: artwork left, facts and actions right (stacked on a
 * phone in portrait), then cast & crew, the episodes of a series and similar titles. Fanart blurred behind it all.
 */
@Composable
fun DetailScreen(id: String, onBack: () -> Unit, onPlay: (String) -> Unit, onOpen: (String) -> Unit, onPerson: (String) -> Unit) {
    val cfg = rememberConfig()
    val app = LocalApp.current
    val lib = remember(cfg.base, cfg.token, cfg.profileKey, cfg.radarr, cfg.sonarr) { Library(cfg) }
    val progress = rememberProgress()
    val wide = rememberWide()
    val tv = rememberIsTv()
    var item by remember { mutableStateOf<Media?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var episodes by remember { mutableStateOf<List<Media>?>(null) }
    var meta by remember { mutableStateOf<Meta?>(null) }
    var probe by remember { mutableStateOf<Probe?>(null) }
    var similar by remember { mutableStateOf<List<Media>>(emptyList()) }
    var season by rememberSaveable { mutableIntStateOf(-1) }
    var reload by remember { mutableIntStateOf(0) }

    LaunchedEffect(id, lib, reload) {
        error = null
        try {
            coroutineScope {
                launch { app.refreshProgress() }
                val loaded = lib.byKey(id)
                item = loaded
                launch { runCatching { lib.localized(loaded) }.getOrNull()?.let { t -> if (item?.key == t.key) item = t } }
                launch { meta = runCatching { lib.meta(loaded.kind, loaded.id) }.getOrNull() }
                if (loaded.kind == Kind.Series) launch { episodes = lib.episodes(loaded.id, force = true) }
                if (loaded.kind != Kind.Series && loaded.playable) launch { probe = runCatching { lib.probe(loaded.kind, loaded.id) }.getOrNull() }
                launch { similar = runCatching { similarTitles(lib, loaded) }.getOrDefault(emptyList()) }
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            error = e.message ?: "Fehler"
        }
    }

    val it = item
    if (it == null) {
        val err = error
        if (err != null) {
            CenterMessage(if (isUnreachable(err)) "Keine Verbindung" else "Konnte nicht laden", err, "Erneut versuchen") { reload++ }
        } else {
            LoadingBox()
        }
        return
    }

    // Ton / Untertitel for movies and episodes; defaults: preferred audio of the server, subtitles off.
    val saved = app.playChoices[it.key]
    var audio by remember(it.key, probe) { mutableStateOf(saved?.audio ?: probe?.preferredAudio) }
    var sub by remember(it.key, probe) { mutableStateOf(saved?.subId?.let { s -> probe?.subtitles?.firstOrNull { x -> x.id == s } }) }

    fun play(key: String, fromStart: Boolean, withChoice: Boolean) {
        if (withChoice) {
            val p = probe
            val a = p?.audio?.firstOrNull { a -> a.index == audio }
            app.playChoices[key] = PlayChoice(
                audio = audio, audioLang = a?.language.orEmpty(), subId = sub?.id, subLang = sub?.language.orEmpty(),
                subLabel = sub?.label().orEmpty(), fromStart = fromStart,
            )
        } else {
            app.playChoices[key] = (app.playChoices[key] ?: PlayChoice()).copy(fromStart = fromStart)
        }
        onPlay(key)
    }

    val eps = episodes
    val next = remember(eps, progress) { eps?.let { nextEpisode(it, progress) } }
    val seasons = remember(eps) { eps.orEmpty().map { e -> e.season }.distinct() }
    val shownSeason = if (season in seasons) season else (next?.season ?: seasons.firstOrNull() ?: 1)
    val hPad = if (wide) (if (tv) 48.dp else 28.dp) else 16.dp

    // Episodes of the shown season in the device's language.
    var texts by remember(it.key) { mutableStateOf<Map<Int, LocalText>>(emptyMap()) }
    LaunchedEffect(it.key, shownSeason, eps == null) {
        texts = emptyMap()
        if (it.kind == Kind.Series && eps != null) texts = runCatching { lib.seasonTexts(it.id, shownSeason) }.getOrDefault(emptyMap())
    }

    Box(Modifier.fillMaxSize().background(HK.Bg)) {
        Backdrop(it.backdrop ?: it.poster)
        val listState = rememberLazyListState()
        // Focusing the play button on a TV may scroll the page a bit; the top belongs in view at first.
        LaunchedEffect(it.key) {
            kotlinx.coroutines.delay(900)
            if (listState.firstVisibleItemIndex <= 1) listState.animateScrollToItem(0)
        }
        LazyColumn(Modifier.fillMaxSize(), state = listState, contentPadding = PaddingValues(bottom = 40.dp)) {
            item {
                Row(Modifier.statusBarsPadding().padding(start = hPad - 8.dp, top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    IconButton(
                        onClick = onBack,
                        modifier = Modifier.focusRing(CircleShape, 1.1f).clip(CircleShape).background(HK.Surface.copy(alpha = 0.7f)),
                    ) { Icon(Icons.AutoMirrored.Rounded.ArrowBack, "Zurück") }
                }
            }
            item {
                val header = @Composable {
                    HeaderInfo(
                        it, progress, meta, probe, audio, sub, next, eps, wide,
                        onAudio = { a -> audio = a },
                        onSub = { s -> sub = s },
                        onPlay = { fromStart -> if (it.kind == Kind.Series) next?.let { e -> play(e.key, fromStart, false) } else play(it.key, fromStart, true) },
                        onWatched = { watched ->
                            if (it.kind == Kind.Series) {
                                val list = eps.orEmpty().filter { e -> e.playable }
                                app.scope.launch { runCatching { app.progressRepo.setWatchedBulk(cfg, list, watched) } }
                            } else {
                                val p = progress[it.key]
                                app.report(it, if (watched) 0 else (p?.positionMs ?: 0), p?.durationMs?.takeIf { d -> d > 0 } ?: (it.runtimeMin * 60_000L), watched)
                            }
                        },
                        onSeries = { onOpen(Media.keyOf(Kind.Series, it.seriesId)) },
                    )
                }
                if (wide) {
                    Row(Modifier.padding(horizontal = hPad, vertical = 12.dp), horizontalArrangement = Arrangement.spacedBy(32.dp)) {
                        val screenW = rememberScreenDp().width.value
                        val artW = if (it.kind == Kind.Episode) (screenW * 0.34f).coerceAtMost(420f) else (screenW * 0.24f).coerceIn(200f, 260f)
                        Artwork(it, progress[it.key], Modifier.width(artW.dp))
                        Box(Modifier.weight(1f)) { header() }
                    }
                } else {
                    Column(Modifier.padding(horizontal = hPad, vertical = 8.dp)) {
                        Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                            Artwork(it, progress[it.key], if (it.kind == Kind.Episode) Modifier.fillMaxWidth() else Modifier.width(190.dp))
                        }
                        Spacer(Modifier.height(18.dp))
                        header()
                    }
                }
            }

            val cast = meta?.let { m -> lib.castOf(m) }.orEmpty()
            if (cast.isNotEmpty()) item {
                SectionTitle("Besetzung & Crew", hPad)
                CastRow(cast, hPad, onPerson)
            }

            if (it.kind == Kind.Series) {
                if (eps == null) {
                    item { LoadingBox(Modifier.fillMaxWidth().height(120.dp)) }
                } else if (eps.isNotEmpty()) {
                    item { SeasonPicker(seasons, shownSeason, hPad) { s -> season = s } }
                    items(eps.filter { e -> e.season == shownSeason }, key = { e -> e.key }) { e ->
                        val t = texts[e.episode]
                        val shown = if (t == null) e else e.copy(title = t.title.ifBlank { e.title }, overview = t.overview.ifBlank { e.overview })
                        EpisodeRow(shown, progress[e.key], hPad, wide) { onOpen(e.key) }
                    }
                }
            }

            if (similar.isNotEmpty()) item {
                SectionTitle("Mehr wie dieses", hPad)
                HkLazyRow(contentPadding = PaddingValues(horizontal = hPad), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    items(similar, key = { s -> s.key }) { s -> PosterCard(s.poster, s.title, width = if (tv) 130.dp else 112.dp, badge = { WatchedMark(s) }) { onOpen(s.key) } }
                }
            }
        }
    }
}

/** The fanart, blurred and darkened, fixed behind the scrolling page. */
@Composable
private fun Backdrop(url: String?) {
    if (url != null) {
        AsyncImage(
            url, null,
            contentScale = ContentScale.Crop,
            modifier = Modifier.fillMaxSize().blur(18.dp).alpha(0.55f),
        )
    }
    Box(
        Modifier.fillMaxSize().background(
            Brush.horizontalGradient(0f to HK.Bg.copy(alpha = 0.92f), 0.6f to HK.Bg.copy(alpha = 0.6f), 1f to HK.Bg.copy(alpha = 0.45f)),
        ),
    )
    Box(Modifier.fillMaxSize().background(Brush.verticalGradient(0f to Color.Transparent, 0.55f to HK.Bg.copy(alpha = 0.6f), 1f to HK.Bg)))
}

/** Poster (movie, series) or episode still, with progress bar and "noch 20 Min". */
@Composable
private fun Artwork(it: Media, p: Progress?, modifier: Modifier) {
    Column(modifier) {
        val episode = it.kind == Kind.Episode
        Box(
            Modifier
                .fillMaxWidth()
                .aspectRatio(if (episode) 16f / 9f else 2f / 3f)
                .clip(RoundedCornerShape(10.dp))
                .background(HK.Surface),
        ) {
            Text(it.title, Modifier.align(Alignment.Center).padding(12.dp), color = HK.Muted)
            val url = if (episode) it.still ?: it.backdrop else it.poster
            if (url != null) AsyncImage(url, it.title, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
            if (p?.resumable == true) {
                ThinProgress(p.fraction, Modifier.align(Alignment.BottomCenter).fillMaxWidth(), height = 5.dp)
            }
            if (p?.watched == true) {
                Icon(
                    Icons.Rounded.CheckCircle, "Gesehen", tint = HK.Good,
                    modifier = Modifier.align(Alignment.TopEnd).padding(8.dp).size(28.dp).background(HK.Bg, CircleShape),
                )
            }
        }
        if (p?.resumable == true) {
            Text(
                "noch ${p.remainingMin} Min",
                style = MaterialTheme.typography.bodySmall,
                color = HK.Muted,
                modifier = Modifier.padding(top = 6.dp),
            )
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun HeaderInfo(
    it: Media,
    progress: Map<String, Progress>,
    meta: Meta?,
    probe: Probe?,
    audio: Int?,
    sub: ProbeSub?,
    next: Media?,
    eps: List<Media>?,
    wide: Boolean,
    onAudio: (Int) -> Unit,
    onSub: (ProbeSub?) -> Unit,
    onPlay: (fromStart: Boolean) -> Unit,
    onWatched: (Boolean) -> Unit,
    onSeries: () -> Unit,
) {
    val context = LocalContext.current
    val p = progress[it.key]
    val cfgT = app.heimkino.rememberConfig()
    var trailerKey by remember(it.key) { mutableStateOf(it.trailer) }
    LaunchedEffect(it.key, cfgT.base) {
        if (it.kind != Kind.Episode) runCatching { Library(cfgT).trailer(it.kind, it.id) }.getOrNull()?.let { k -> trailerKey = k }
    }
    Column {
        // Titles
        if (it.kind == Kind.Episode) {
            Text(
                it.seriesTitle,
                style = MaterialTheme.typography.headlineMedium,
                modifier = Modifier.focusRing(RoundedCornerShape(6.dp), 1.02f).clickable(onClick = onSeries),
            )
            Text(it.title, style = MaterialTheme.typography.titleLarge, color = HK.Text.copy(alpha = 0.85f))
        } else {
            Text(it.title, style = MaterialTheme.typography.headlineLarge)
        }
        Spacer(Modifier.height(8.dp))

        // "Staffel 4 · Folge 15 · 20 Min übrig"
        val line1 = buildList {
            when (it.kind) {
                Kind.Episode -> { add(if (it.season == 0) "Special" else "Staffel ${it.season}"); add("Folge ${it.episode}") }
                Kind.Series -> {
                    val n = it.seasonNumbers.count { s -> s > 0 }
                    if (n > 0) add(if (n == 1) "1 Staffel" else "$n Staffeln")
                    if (it.episodeFiles > 0) add("${it.episodeFiles} Folgen")
                    statusLabel(it.status ?: meta?.status)?.let { s -> add(s) }
                }
                Kind.Movie -> {}
            }
            if (p?.resumable == true) add("${p.remainingMin} Min übrig")
            if (p?.watched == true) add("Gesehen")
        }
        if (line1.isNotEmpty()) {
            Text(line1.joinToString(" · "), style = MaterialTheme.typography.titleSmall, color = HK.Highlight)
            Spacer(Modifier.height(6.dp))
        }

        // Age badge · date · runtime
        val line2 = buildList {
            val date = if (it.kind == Kind.Series) (it.year.takeIf { y -> y > 0 }?.toString() ?: yearOf(it.date)) else germanDate(it.date) ?: it.year.takeIf { y -> y > 0 }?.toString()
            date?.let { d -> add(d) }
            if (it.runtimeMin > 0) add(runtimeLabel(it.runtimeMin))
            if (it.genres.isNotEmpty()) add(it.genres.take(3).joinToString(", "))
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            it.certification?.let { c ->
                Text(
                    c, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.Bold,
                    modifier = Modifier.background(Color.Transparent).then(Modifier.background(HK.Surface2, RoundedCornerShape(4.dp))).padding(horizontal = 6.dp, vertical = 2.dp),
                )
            }
            Text(line2.joinToString("  ·  "), style = MaterialTheme.typography.bodyMedium, color = HK.Muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }

        // Ratings: Radarr/Sonarr plus TVmaze for series and episodes.
        val scores = buildList {
            addAll(if (it.kind == Kind.Episode) emptyList() else it.scores.filter { s -> it.kind == Kind.Movie || s.source != ScoreSource.Rating || meta?.rating == null })
            meta?.rating?.takeIf { r -> r > 0 && it.kind != Kind.Movie }?.let { r -> add(Score(ScoreSource.TvMaze, String.format(Locale.GERMAN, "%.1f", r))) }
        }
        if (scores.isNotEmpty()) {
            Spacer(Modifier.height(10.dp))
            ScoreRow(scores)
        }

        // Actions
        Spacer(Modifier.height(18.dp))
        FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            val (label, enabled, resumable) = when (it.kind) {
                Kind.Series -> {
                    val np = next?.let { e -> progress[e.key] }
                    Triple(
                        when {
                            next == null -> "Abspielen"
                            np?.resumable == true -> "${next.episodeLabel} fortsetzen"
                            else -> "${next.episodeLabel} abspielen"
                        },
                        next != null, np?.resumable == true,
                    )
                }
                else -> Triple(if (p?.resumable == true) "Fortsetzen" else "Abspielen", it.playable, p?.resumable == true)
            }
            PrimaryButton(label, Icons.Rounded.PlayArrow, Modifier.tvInitialFocus(), enabled = enabled) { onPlay(false) }
            if (resumable) SecondaryButton("Von vorne", Icons.Rounded.Replay) { onPlay(true) }
            val watched = when (it.kind) {
                Kind.Series -> eps.orEmpty().filter { e -> e.playable }.let { l -> l.isNotEmpty() && l.all { e -> progress[e.key]?.watched == true } }
                else -> p?.watched == true
            }
            if (it.kind != Kind.Series || eps.orEmpty().any { e -> e.playable }) {
                SecondaryButton("Gesehen", if (watched) Icons.Rounded.CheckCircle else Icons.Rounded.RadioButtonUnchecked) { onWatched(!watched) }
            }
            trailerKey?.let { yt ->
                SecondaryButton("Trailer", Icons.Rounded.Movie) {
                    try {
                        context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://www.youtube.com/watch?v=$yt")))
                    } catch (_: ActivityNotFoundException) {
                        android.widget.Toast.makeText(context, "Keine App für YouTube gefunden", android.widget.Toast.LENGTH_SHORT).show()
                    }
                }
            }
        }

        // Overview, clamped to 3 lines
        if (it.overview.isNotBlank()) {
            Spacer(Modifier.height(18.dp))
            var expanded by remember(it.key) { mutableStateOf(false) }
            var overflows by remember(it.key) { mutableStateOf(false) }
            Text(
                it.overview,
                style = MaterialTheme.typography.bodyLarge,
                maxLines = if (expanded) Int.MAX_VALUE else 3,
                overflow = TextOverflow.Ellipsis,
                onTextLayout = { r -> if (!expanded) overflows = r.hasVisualOverflow },
                modifier = Modifier.widthIn(max = 900.dp),
            )
            if (overflows || expanded) {
                Text(
                    if (expanded) "Weniger" else "Mehr",
                    style = MaterialTheme.typography.labelLarge,
                    color = HK.Text,
                    modifier = Modifier
                        .padding(top = 4.dp)
                        .focusRing(RoundedCornerShape(4.dp), 1.04f)
                        .clip(RoundedCornerShape(4.dp))
                        .clickable { expanded = !expanded }
                        .padding(horizontal = 4.dp, vertical = 2.dp),
                )
            }
        }

        // Two-column info grid
        Spacer(Modifier.height(18.dp))
        val left = buildList {
            val m = meta
            if (m != null) {
                if (m.directors.isNotEmpty()) add("Regie" to m.directors.joinToString(", "))
                if (m.writers.isNotEmpty()) add("Drehbuch" to m.writers.take(4).joinToString(", "))
                if (m.creators.isNotEmpty() && it.kind != Kind.Movie) add("Idee" to m.creators.joinToString(", "))
            }
            (meta?.network?.takeIf { n -> n.isNotBlank() } ?: it.network)?.let { n -> if (it.kind != Kind.Movie) add("Sender" to n) }
            it.studio?.let { s -> add("Studio" to s) }
        }
        val t = it.tech
        val playableFile = it.kind != Kind.Series
        val leftCol = @Composable { Column(verticalArrangement = Arrangement.spacedBy(8.dp)) { left.forEach { (k, v) -> InfoLine(k, v) } } }
        val rightCol = @Composable {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                if (playableFile) {
                    val video = t?.video?.takeIf { v -> v.isNotBlank() } ?: probe?.video?.let { v -> "${v.height}p · ${v.codec.uppercase()}" }
                    video?.let { v -> InfoLine("Video", v) }
                    val pr = probe
                    if (pr != null && pr.audio.isNotEmpty()) {
                        val selected = pr.audio.firstOrNull { a -> a.index == audio } ?: pr.audio.first()
                        ChoiceLine("Ton", selected.label(), pr.audio.map { a -> a.label() to { onAudio(a.index) } }, enabled = pr.audio.size > 1)
                    } else {
                        t?.audio?.takeIf { a -> a.isNotBlank() }?.let { a -> InfoLine("Ton", a) }
                    }
                    if (pr != null) {
                        val subs = pr.subtitles.filter { s -> s.text }
                        val options = listOf("Aus" to { onSub(null) }) + subs.map { s -> s.label() to { onSub(s) } }
                        ChoiceLine("Untertitel", sub?.label() ?: "Aus", options, enabled = subs.isNotEmpty())
                    } else {
                        t?.subtitles?.takeIf { s -> s.isNotBlank() }?.let { s -> InfoLine("Untertitel", s) }
                    }
                    t?.sizeBytes?.takeIf { s -> s > 0 }?.let { s -> InfoLine("Datei", String.format(Locale.GERMAN, "%.1f GB", s / 1e9)) }
                } else if (it.genres.isNotEmpty()) {
                    InfoLine("Genres", it.genres.joinToString(", "))
                }
            }
        }
        if (wide) {
            Row(horizontalArrangement = Arrangement.spacedBy(32.dp)) {
                Box(Modifier.weight(1f)) { leftCol() }
                Box(Modifier.weight(1f)) { rightCol() }
            }
        } else {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) { leftCol(); rightCol() }
        }
    }
}

@Composable
private fun InfoLine(label: String, value: String) {
    Row {
        Text(label, style = MaterialTheme.typography.bodyMedium, color = HK.Muted, modifier = Modifier.width(100.dp))
        Text(value, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1f, fill = false))
    }
}

/** "Ton ▾": a dropdown in the info grid; the choice is used when playing. */
@Composable
private fun ChoiceLine(label: String, value: String, options: List<Pair<String, () -> Unit>>, enabled: Boolean) {
    var open by remember { mutableStateOf(false) }
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(label, style = MaterialTheme.typography.bodyMedium, color = HK.Muted, modifier = Modifier.width(100.dp))
        Box {
            Row(
                Modifier
                    .focusRing(RoundedCornerShape(6.dp), 1.03f)
                    .clip(RoundedCornerShape(6.dp))
                    .background(if (enabled) HK.Surface2.copy(alpha = 0.8f) else Color.Transparent)
                    .clickable(enabled = enabled) { open = true }
                    .padding(start = if (enabled) 10.dp else 0.dp, end = 4.dp, top = 4.dp, bottom = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(value, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (enabled) Icon(Icons.Rounded.ArrowDropDown, null)
            }
            DropdownMenu(expanded = open, onDismissRequest = { open = false }, containerColor = HK.Surface2) {
                options.forEach { (text, action) ->
                    DropdownMenuItem(
                        text = { Text(text) },
                        trailingIcon = { if (text == value) Icon(Icons.Rounded.Check, null, tint = HK.Accent) },
                        onClick = { action(); open = false },
                    )
                }
            }
        }
    }
}

@Composable
private fun SectionTitle(title: String, hPad: Dp) {
    Text(title, style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(start = hPad, top = 28.dp, bottom = 12.dp))
}

private fun statusLabel(s: String?): String? = when (s?.lowercase()) {
    "continuing", "running" -> "Läuft noch"
    "ended" -> "Beendet"
    "upcoming", "in development" -> "Demnächst"
    else -> null
}

private fun yearOf(iso: String): String? = iso.take(4).takeIf { it.length == 4 && it.all(Char::isDigit) }

/** "2017-03-01T00:00:00Z" -> "01.03.2017" */
private fun germanDate(iso: String): String? {
    val d = iso.take(10).split('-')
    if (d.size != 3 || d.any { it.isEmpty() || !it.all(Char::isDigit) }) return null
    return "${d[2]}.${d[1]}.${d[0]}"
}

/** Titles from the library that share the most genres. */
private suspend fun similarTitles(lib: Library, item: Media): List<Media> = coroutineScope {
    val pool = if (item.kind == Kind.Movie) async { lib.movies() } else async { lib.series() }
    val genres = item.genres.toSet()
    if (genres.isEmpty()) return@coroutineScope emptyList()
    val selfKey = if (item.kind == Kind.Episode) Media.keyOf(Kind.Series, item.seriesId) else item.key
    pool.await()
        .filter { m -> m.key != selfKey }
        .map { m -> m to m.genres.count { g -> g in genres } }
        .filter { (_, n) -> n > 0 }
        .sortedWith(compareByDescending<Pair<Media, Int>> { it.second }.thenByDescending { it.first.rating ?: 0.0 })
        .take(15)
        .map { it.first }
}

/** Resume a started episode, otherwise the one after the last watched, otherwise the first available. */
private fun nextEpisode(eps: List<Media>, progress: Map<String, Progress>): Media? {
    val playable = eps.filter { it.playable }
    val last = eps.mapNotNull { e -> progress[e.key]?.let { e to it } }.maxByOrNull { it.second.updated }
    if (last != null) {
        val (e, p) = last
        if (!p.watched && e.playable) return e
        val idx = eps.indexOf(e)
        eps.drop(idx + 1).firstOrNull { it.playable && it.season > 0 && progress[it.key]?.watched != true }?.let { return it }
    }
    return playable.firstOrNull { it.season > 0 && progress[it.key]?.watched != true } ?: playable.firstOrNull()
}

private fun seasonName(n: Int) = if (n == 0) "Specials" else "Staffel $n"

@Composable
private fun SeasonPicker(seasons: List<Int>, selected: Int, hPad: Dp, onSelect: (Int) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box(Modifier.padding(start = hPad, top = 28.dp, bottom = 8.dp)) {
        Row(
            Modifier
                .focusRing(zoom = 1.03f)
                .clip(RoundedCornerShape(6.dp))
                .background(HK.Surface2)
                .clickable(enabled = seasons.size > 1) { open = true }
                .padding(horizontal = 14.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(seasonName(selected), style = MaterialTheme.typography.titleMedium)
            if (seasons.size > 1) Icon(Icons.Rounded.KeyboardArrowDown, null)
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }, containerColor = HK.Surface2) {
            seasons.forEach { s ->
                DropdownMenuItem(text = { Text(seasonName(s)) }, onClick = { onSelect(s); open = false })
            }
        }
    }
}

@Composable
private fun EpisodeRow(e: Media, p: Progress?, hPad: Dp, wide: Boolean, onClick: () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = hPad - 8.dp, vertical = 4.dp)
            .focusRing(RoundedCornerShape(10.dp), zoom = 1.01f)
            .clip(RoundedCornerShape(10.dp))
            .clickable(onClick = onClick)
            .alpha(if (e.playable) 1f else 0.5f)
            .padding(8.dp),
        verticalAlignment = Alignment.Top,
    ) {
        Box(
            Modifier
                .width(if (wide) 220.dp else 140.dp)
                .aspectRatio(16f / 9f)
                .clip(RoundedCornerShape(6.dp))
                .background(HK.Surface),
        ) {
            val url = e.still ?: e.backdrop
            if (url != null) AsyncImage(url, e.title, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
            if (p?.resumable == true) ThinProgress(p.fraction, Modifier.align(Alignment.BottomCenter).fillMaxWidth(), height = 4.dp)
            if (p?.watched == true) {
                Icon(Icons.Rounded.CheckCircle, "Gesehen", tint = HK.Good, modifier = Modifier.align(Alignment.TopEnd).padding(4.dp).size(20.dp).background(HK.Bg, CircleShape))
            }
        }
        Column(Modifier.padding(start = 14.dp).weight(1f)) {
            Text(
                "${e.episode}. ${e.title}",
                style = MaterialTheme.typography.titleMedium,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
            val meta = buildList {
                if (e.runtimeMin > 0) add(runtimeLabel(e.runtimeMin))
                germanDate(e.date)?.let { add(it) }
                when {
                    !e.playable -> add("Noch nicht heruntergeladen")
                    p?.resumable == true -> add("noch ${p.remainingMin} Min")
                    p?.watched == true -> add("Gesehen")
                }
            }
            if (meta.isNotEmpty()) Text(meta.joinToString(" · "), style = MaterialTheme.typography.bodySmall, color = HK.Muted)
            if (e.overview.isNotBlank()) {
                Spacer(Modifier.height(4.dp))
                Text(e.overview, style = MaterialTheme.typography.bodySmall, color = HK.Text.copy(alpha = 0.8f), maxLines = if (wide) 2 else 3, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}
