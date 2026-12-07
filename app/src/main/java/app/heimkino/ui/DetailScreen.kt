package app.heimkino.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.KeyboardArrowDown
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Star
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.material.icons.rounded.Check
import androidx.compose.ui.draw.alpha
import app.heimkino.LocalApp
import app.heimkino.data.Credits
import app.heimkino.data.Kind
import app.heimkino.data.Library
import app.heimkino.data.Media
import app.heimkino.data.Progress
import app.heimkino.rememberConfig
import app.heimkino.rememberProgress
import coil3.compose.AsyncImage
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import java.util.Locale

@Composable
fun DetailScreen(id: String, onBack: () -> Unit, onPlay: (String) -> Unit) {
    val cfg = rememberConfig()
    val app = LocalApp.current
    val lib = remember(cfg) { Library(cfg) }
    val progress = rememberProgress()
    var item by remember { mutableStateOf<Media?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var episodes by remember { mutableStateOf<List<Media>?>(null) }
    var credits by remember { mutableStateOf<Credits?>(null) }
    var season by rememberSaveable { mutableIntStateOf(-1) }

    LaunchedEffect(id, lib) {
        try {
            val loaded = lib.byKey(id)
            item = loaded
            if (loaded.kind == Kind.Series) episodes = lib.episodes(loaded.id)
            if (loaded.kind == Kind.Movie) credits = runCatching { lib.credits(loaded.id) }.getOrNull()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            error = e.message
        }
    }

    val it = item
    if (it == null) {
        if (error != null) CenterMessage("Konnte nicht laden", error!!, "Zurück", onBack) else LoadingBox()
        return
    }

    val eps = episodes
    val next = remember(eps, progress) { eps?.let { nextEpisode(it, progress) } }
    val seasons = remember(eps) { eps.orEmpty().map { e -> e.season }.distinct() }
    val shownSeason = if (season in seasons) season else (next?.season ?: seasons.firstOrNull() ?: 1)

    LazyColumn(Modifier.fillMaxSize().background(HK.Bg), contentPadding = PaddingValues(bottom = 32.dp)) {
        item {
            Box(Modifier.heroSize(16f / 9f)) {
                AsyncImage(it.backdrop ?: it.poster, it.title, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
                Box(
                    Modifier.fillMaxSize().background(
                        Brush.verticalGradient(0f to Color.Black.copy(alpha = 0.35f), 0.4f to Color.Transparent, 1f to HK.Bg),
                    ),
                )
                IconButton(
                    onClick = onBack,
                    modifier = Modifier
                        .statusBarsPadding()
                        .padding(8.dp)
                        .clip(CircleShape)
                        .background(Color.Black.copy(alpha = 0.45f)),
                ) { Icon(Icons.AutoMirrored.Rounded.ArrowBack, "Zurück") }
            }
        }
        item {
            Column(Modifier.padding(horizontal = 16.dp)) {
                Text(it.title, style = MaterialTheme.typography.headlineMedium)
                Spacer(Modifier.height(8.dp))
                val meta = buildList {
                    if (it.year > 0) add(it.year.toString())
                    if (it.kind == Kind.Series) {
                        val n = it.seasonNumbers.count { s -> s > 0 }
                        if (n > 0) add(if (n == 1) "1 Staffel" else "$n Staffeln")
                    } else if (it.runtimeMin > 0) add(runtimeLabel(it.runtimeMin))
                }
                MetaRow(meta, it.certification)
                if (it.scores.isNotEmpty()) {
                    Spacer(Modifier.height(8.dp))
                    ScoreRow(it.scores)
                }
                Spacer(Modifier.height(16.dp))

                if (it.kind == Kind.Series) {
                    val p = next?.let { e -> progress[e.key] }
                    val label = when {
                        next == null -> "Abspielen"
                        p?.resumable == true -> "${next.episodeLabel} fortsetzen"
                        else -> "${next.episodeLabel} abspielen"
                    }
                    PrimaryButton(label, Icons.Rounded.PlayArrow, Modifier.fillMaxWidth().tvInitialFocus(), enabled = next != null) {
                        next?.let { e -> onPlay(e.key) }
                    }
                    if (p?.resumable == true) {
                        Spacer(Modifier.height(8.dp))
                        ThinProgress(p.fraction, Modifier.fillMaxWidth())
                    }
                } else {
                    val p = progress[it.key]
                    val resuming = p?.resumable == true
                    PrimaryButton(if (resuming) "Fortsetzen" else "Abspielen", Icons.Rounded.PlayArrow, Modifier.fillMaxWidth().tvInitialFocus(), enabled = it.playable) {
                        onPlay(it.key)
                    }
                    if (resuming) {
                        Spacer(Modifier.height(8.dp))
                        ThinProgress(p.fraction, Modifier.fillMaxWidth())
                    }
                    Spacer(Modifier.height(8.dp))
                    val watched = p?.watched == true
                    SecondaryButton(
                        if (watched) "Gesehen" else "Als gesehen markieren",
                        if (watched) Icons.Rounded.Check else null,
                        Modifier.fillMaxWidth(),
                    ) { app.scope.launch { app.progressStore.setWatched(it, !watched) } }
                }

                if (it.overview.isNotBlank()) {
                    Spacer(Modifier.height(16.dp))
                    Text(it.overview, style = MaterialTheme.typography.bodyMedium)
                }
                if (it.genres.isNotEmpty()) {
                    Spacer(Modifier.height(10.dp))
                    Text("Genres: " + it.genres.joinToString(", "), style = MaterialTheme.typography.bodySmall, color = HK.Muted)
                }
                val c = credits
                val t = it.tech
                val facts = listOf(
                    "Regie" to c?.directors.orEmpty().joinToString(", "),
                    "Drehbuch" to c?.writers.orEmpty().joinToString(", "),
                    "Video" to t?.video.orEmpty(),
                    "Ton" to t?.audio.orEmpty(),
                    "Untertitel" to t?.subtitles.orEmpty(),
                    "Datei" to (t?.sizeBytes?.takeIf { s -> s > 0 }?.let { s -> String.format(Locale.GERMAN, "%.1f GB", s / 1e9) } ?: ""),
                )
                if (facts.any { f -> f.second.isNotBlank() }) {
                    Spacer(Modifier.height(16.dp))
                    InfoTable(facts)
                }
            }
        }
        credits?.cast?.takeIf { c -> c.isNotEmpty() }?.let { cast ->
            item {
                Text(
                    "Besetzung",
                    style = MaterialTheme.typography.titleMedium,
                    modifier = Modifier.padding(start = 16.dp, top = 24.dp, bottom = 10.dp),
                )
                CastRow(cast)
            }
        }

        if (it.kind == Kind.Series) {
            if (eps == null) {
                item { LoadingBox(Modifier.fillMaxWidth().height(120.dp)) }
            } else {
                item { SeasonPicker(seasons, shownSeason) { s -> season = s } }
                items(eps.filter { e -> e.season == shownSeason }, key = { e -> e.key }) { e ->
                    EpisodeRow(e, progress[e.key]) { onPlay(e.key) }
                }
            }
        }
    }
}

/** Resume a started episode, otherwise the one after the last watched, otherwise the first available. */
private fun nextEpisode(eps: List<Media>, progress: Map<String, Progress>): Media? {
    val playable = eps.filter { it.playable }
    val last = eps.mapNotNull { e -> progress[e.key]?.let { e to it } }.maxByOrNull { it.second.updated }
    if (last != null) {
        val (e, p) = last
        if (p.resumable && e.playable) return e
        val idx = eps.indexOf(e)
        eps.drop(idx + 1).firstOrNull { it.playable && it.season > 0 && progress[it.key]?.watched != true }?.let { return it }
    }
    return playable.firstOrNull { it.season > 0 && progress[it.key]?.watched != true } ?: playable.firstOrNull()
}

private fun seasonName(n: Int) = if (n == 0) "Specials" else "Staffel $n"

@Composable
private fun SeasonPicker(seasons: List<Int>, selected: Int, onSelect: (Int) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box(Modifier.padding(start = 16.dp, top = 24.dp, bottom = 8.dp)) {
        Row(
            Modifier
                .clip(RoundedCornerShape(6.dp))
                .background(HK.Surface2)
                .focusRing(zoom = 1.03f)
                .clickable(enabled = seasons.size > 1) { open = true }
                .padding(horizontal = 14.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(seasonName(selected), style = MaterialTheme.typography.labelLarge)
            if (seasons.size > 1) Icon(Icons.Rounded.KeyboardArrowDown, null)
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            seasons.forEach { s ->
                DropdownMenuItem(text = { Text(seasonName(s)) }, onClick = { onSelect(s); open = false })
            }
        }
    }
}

@Composable
private fun EpisodeRow(e: Media, p: Progress?, onClick: () -> Unit) {
    Column(
        Modifier
            .fillMaxWidth()
            .alpha(if (e.playable) 1f else 0.45f)
            .focusRing(zoom = 1.02f)
            .clickable(enabled = e.playable, onClick = onClick)
            .padding(horizontal = 16.dp, vertical = 10.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(
                Modifier
                    .width(140.dp)
                    .aspectRatio(16f / 9f)
                    .clip(RoundedCornerShape(5.dp))
                    .background(HK.Surface),
            ) {
                if (e.backdrop != null) AsyncImage(e.backdrop, e.title, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
                if (e.playable) PlayBadge(Modifier.align(Alignment.Center), 34.dp)
                if (p?.resumable == true) ThinProgress(p.fraction, Modifier.align(Alignment.BottomCenter).fillMaxWidth())
            }
            Column(Modifier.padding(start = 12.dp).weight(1f)) {
                Text(
                    "${e.episode}. ${e.title}",
                    style = MaterialTheme.typography.titleSmall,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
                if (e.runtimeMin > 0) Text(runtimeLabel(e.runtimeMin), style = MaterialTheme.typography.bodySmall, color = HK.Muted)
                when {
                    !e.playable -> Text("Noch nicht heruntergeladen", style = MaterialTheme.typography.bodySmall, color = HK.Muted)
                    p?.watched == true -> Text("Gesehen", style = MaterialTheme.typography.bodySmall, color = HK.Accent)
                }
            }
        }
        if (e.overview.isNotBlank()) {
            Spacer(Modifier.height(6.dp))
            Text(e.overview, style = MaterialTheme.typography.bodySmall, color = HK.Muted, maxLines = 3, overflow = TextOverflow.Ellipsis)
        }
    }
}
