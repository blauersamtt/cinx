package app.heimkino.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.CalendarMonth
import androidx.compose.material.icons.rounded.Event
import androidx.compose.material.icons.rounded.SortByAlpha
import androidx.compose.material.icons.rounded.Star
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import app.heimkino.LocalApp
import app.heimkino.data.Kind
import app.heimkino.data.Library
import app.heimkino.data.Media
import app.heimkino.rememberConfig
import app.heimkino.rememberProgress
import java.time.LocalDate
import java.time.format.TextStyle
import java.util.Locale

/** How the library grid is ordered; the grid gets headings to match (month, year, letter). */
private enum class LibSort(val label: String, val icon: ImageVector) {
    Added("Neu hinzugefügt", Icons.Rounded.CalendarMonth),
    Year("Erscheinungsjahr", Icons.Rounded.Event),
    Title("A–Z", Icons.Rounded.SortByAlpha),
    Rating("Bewertung", Icons.Rounded.Star),
}

private enum class LibSeen(val label: String) { All("Alle"), Unseen("Ungesehen"), Started("Angefangen"), Seen("Gesehen") }

/**
 * All movies or all series in one grid, with sorting (newly added by month, release year, A–Z, rating) and
 * filters (seen state, genre). On the TV it is a page of the side menu, on phones it opens from the start page.
 */
@Composable
fun LibraryScreen(kind: Kind, onOpen: (String) -> Unit, onBack: (() -> Unit)?) {
    val cfg = rememberConfig()
    val app = LocalApp.current
    val tv = app.isTv
    val progress = rememberProgress()
    val lib = remember(cfg.base, cfg.token, cfg.profileKey, cfg.radarr, cfg.sonarr) { Library(cfg) }
    var all by remember { mutableStateOf<List<Media>?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var sort by rememberSaveable(kind) { mutableStateOf(LibSort.Added) }
    var seen by rememberSaveable(kind) { mutableStateOf(LibSeen.All) }
    var genre by rememberSaveable(kind) { mutableStateOf<String?>(null) }

    LaunchedEffect(lib, kind) {
        error = null
        runCatching { if (kind == Kind.Movie) lib.movies() else lib.series() }
            .onSuccess { all = it }
            .onFailure { error = it.message ?: "Konnte nicht geladen werden" }
    }

    val list = all
    val genres = remember(list) {
        list.orEmpty().flatMap { it.genres }.groupingBy { it }.eachCount().entries.sortedByDescending { it.value }.map { it.key }
    }

    fun state(m: Media): LibSeen = if (m.kind == Kind.Series) {
        val n = progress.values.count { it.watched && it.seriesId == m.id }
        when {
            m.episodeFiles > 0 && n >= m.episodeFiles -> LibSeen.Seen
            n > 0 || progress.values.any { it.seriesId == m.id && it.resumable } -> LibSeen.Started
            else -> LibSeen.Unseen
        }
    } else {
        val p = progress[m.key]
        when {
            p?.watched == true -> LibSeen.Seen
            p?.resumable == true -> LibSeen.Started
            else -> LibSeen.Unseen
        }
    }

    // Filter, sort, then cut into groups with a heading each.
    val groups: List<Pair<String?, List<Media>>> = remember(list, sort, seen, genre, progress) {
        val shown = list.orEmpty()
            .filter { genre == null || genre in it.genres }
            .filter { seen == LibSeen.All || state(it) == seen }
        when (sort) {
            LibSort.Added -> shown.sortedByDescending { it.added }.groupBy { monthOf(it.added) }.toList()
            LibSort.Year -> shown.sortedWith(compareByDescending<Media> { it.year }.thenBy { it.title.lowercase() })
                .groupBy { if (it.year > 0) it.year.toString() else "Ohne Jahr" }.toList()
            LibSort.Title -> shown.sortedBy { sortTitle(it.title) }
                .groupBy { sortTitle(it.title).firstOrNull()?.uppercaseChar()?.let { c -> if (c.isLetter()) c.toString() else "#" } ?: "#" }.toList()
            LibSort.Rating -> listOf(null to shown.sortedByDescending { it.rating ?: 0.0 })
        }.map { (k, v) -> k to v }
    }
    val count = groups.sumOf { it.second.size }

    LazyVerticalGrid(
        columns = GridCells.Adaptive(if (tv) 112.dp else 108.dp),
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(start = 16.dp, end = 16.dp, bottom = 24.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item(span = { GridItemSpan(maxLineSpan) }, key = "head") {
            Column(Modifier.statusBarsPadding().padding(top = if (tv) 24.dp else 8.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    if (onBack != null && !tv) {
                        IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Rounded.ArrowBack, "Zurück") }
                    }
                    Text(
                        if (kind == Kind.Movie) "Filme" else "Serien",
                        style = if (tv) MaterialTheme.typography.displaySmall else MaterialTheme.typography.headlineMedium,
                        fontWeight = FontWeight.ExtraBold,
                    )
                    Spacer(Modifier.width(12.dp))
                    if (list != null) Text("$count", color = HK.Muted, style = MaterialTheme.typography.titleMedium)
                }
                Spacer(Modifier.height(14.dp))
                // Sorting: one segmented bar with icons.
                HkLazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    items(LibSort.entries.toList()) { s -> Chip(s.label, s.icon, sort == s) { sort = s } }
                }
                Spacer(Modifier.height(10.dp))
                // Filters: seen state, then genres.
                HkLazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    items(LibSeen.entries.toList()) { s -> Chip(s.label, null, seen == s, small = true) { seen = s } }
                    item { Box(Modifier.padding(horizontal = 4.dp).size(1.dp, 28.dp).background(HK.Text.copy(alpha = 0.15f))) }
                    item { Chip("Alle Genres", null, genre == null, small = true) { genre = null } }
                    items(genres) { g -> Chip(g, null, genre == g, small = true) { genre = if (genre == g) null else g } }
                }
                Spacer(Modifier.height(6.dp))
            }
        }
        when {
            error != null -> item(span = { GridItemSpan(maxLineSpan) }) { Text(error.orEmpty(), color = HK.Muted, modifier = Modifier.padding(vertical = 24.dp)) }
            list == null -> item(span = { GridItemSpan(maxLineSpan) }) {
                Box(Modifier.fillMaxWidth().padding(40.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator(color = HK.Accent) }
            }
            count == 0 -> item(span = { GridItemSpan(maxLineSpan) }) {
                Text("Nichts gefunden. Probier einen anderen Filter.", color = HK.Muted, modifier = Modifier.padding(vertical = 24.dp))
            }
            else -> groups.forEach { (heading, items) ->
                if (heading != null) {
                    item(span = { GridItemSpan(maxLineSpan) }, key = "h-$heading") {
                        Row(Modifier.padding(top = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                            Text(heading, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                            Spacer(Modifier.width(8.dp))
                            Text("${items.size}", color = HK.Muted, style = MaterialTheme.typography.bodySmall)
                        }
                    }
                }
                items(items, key = { it.key }) { m ->
                    Column {
                        PosterCard(m.poster, m.title, width = null, badge = { WatchedMark(m) }) { onOpen(m.key) }
                        Spacer(Modifier.height(4.dp))
                        Text(m.title, style = MaterialTheme.typography.bodySmall, maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis)
                        if (m.year > 0) Text(m.year.toString(), style = MaterialTheme.typography.labelSmall, color = HK.Muted)
                    }
                }
            }
        }
    }
}

/** Pill with an optional icon; filled orange when selected, so the choice is visible at a glance and from the sofa. */
@Composable
private fun Chip(text: String, icon: ImageVector?, selected: Boolean, small: Boolean = false, onClick: () -> Unit) {
    Row(
        Modifier
            .clip(CircleShape)
            .background(if (selected) HK.Accent else HK.Text.copy(alpha = 0.07f))
            .border(1.dp, if (selected) HK.Accent else HK.Text.copy(alpha = 0.12f), CircleShape)
            .focusRing(CircleShape, 1.05f)
            .clickable(onClick = onClick)
            .padding(horizontal = if (small) 12.dp else 14.dp, vertical = if (small) 6.dp else 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (icon != null) {
            Icon(icon, null, tint = if (selected) HK.OnAccent else HK.Text, modifier = Modifier.size(18.dp))
            Spacer(Modifier.width(6.dp))
        }
        Text(
            text,
            style = if (small) MaterialTheme.typography.labelMedium else MaterialTheme.typography.labelLarge,
            fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium,
            color = if (selected) HK.OnAccent else HK.Text,
        )
    }
}

/** "Dezember 2026" from an ISO date; "Früher" when there is none. */
private fun monthOf(iso: String): String {
    val d = runCatching { LocalDate.parse(iso.take(10)) }.getOrNull() ?: return "Früher"
    val month = d.month.getDisplayName(TextStyle.FULL_STANDALONE, Locale.GERMAN)
    return "$month ${d.year}"
}

/** Sort key without leading articles ("Der", "The" …). */
private fun sortTitle(t: String): String =
    t.trim().replace(Regex("^(der|die|das|the|a|an|ein|eine)\\s+", RegexOption.IGNORE_CASE), "").lowercase()
