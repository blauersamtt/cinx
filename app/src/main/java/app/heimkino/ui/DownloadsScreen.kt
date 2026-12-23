package app.heimkino.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Download
import androidx.compose.material.icons.rounded.ErrorOutline
import androidx.compose.material.icons.rounded.Movie
import androidx.compose.material.icons.rounded.Pause
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Tv
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.heimkino.data.Kind
import app.heimkino.data.Library
import app.heimkino.data.Media
import app.heimkino.data.Release
import app.heimkino.data.Sab
import app.heimkino.data.SabHistorySlot
import app.heimkino.data.SabQueue
import app.heimkino.data.SabSlot
import app.heimkino.data.titleKey
import app.heimkino.rememberConfig
import coil3.compose.AsyncImage
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

private fun size(mb: Double): String =
    if (mb >= 1024) String.format(Locale.GERMAN, "%.1f GB", mb / 1024) else String.format(Locale.GERMAN, "%.0f MB", mb)
private fun size(mbText: String): String = size(mbText.toDoubleOrNull() ?: 0.0)

private fun statusDe(status: String): String = when (status.lowercase()) {
    "downloading", "fetching", "grabbing" -> "Lädt"
    "queued", "propagating" -> "Wartet"
    "paused" -> "Pausiert"
    "extracting" -> "Entpackt"
    "verifying", "checking" -> "Prüft"
    "repairing" -> "Repariert"
    "moving" -> "Verschiebt"
    "running" -> "Nachbearbeitung"
    else -> status
}

private fun failDe(message: String): String = when {
    Regex("cannot be completed|not-complete|missing|retention", RegexOption.IGNORE_CASE).containsMatchIn(message) -> "Beim Anbieter nicht mehr vollständig vorhanden."
    Regex("repair|par2", RegexOption.IGNORE_CASE).containsMatchIn(message) -> "Reparatur nicht möglich, zu viele Teile fehlen."
    Regex("password|encrypted", RegexOption.IGNORE_CASE).containsMatchIn(message) -> "Das Archiv ist mit einem Passwort geschützt."
    Regex("unpack|crc", RegexOption.IGNORE_CASE).containsMatchIn(message) -> "Entpacken fehlgeschlagen."
    else -> message.ifBlank { "Fehlgeschlagen" }
}

/** What a download is: title, episode and poster instead of a release name. */
private data class Item(val title: String, val year: Int, val episode: String?, val tags: String, val poster: String?, val series: Boolean)

private enum class Show(val label: String) { All("Alle"), Movies("Filme"), Series("Serien"), Failed("Fehler") }

private fun describe(name: String, library: Map<String, List<Media>>): Item {
    val r = Release.parse(name)
    val series = r.season != null
    val hits = library[(if (series) "s:" else "m:") + titleKey(r.title)].orEmpty()
    val m = if (series || r.year == 0) hits.firstOrNull() else hits.firstOrNull { kotlin.math.abs(it.year - r.year) <= 1 }
    val ep = r.season?.let { s -> "Staffel $s" + (r.episode?.let { " · Folge $it" } ?: " · komplett") }
    return Item(m?.title ?: r.title, if (series) 0 else m?.year ?: r.year, ep, (listOf(if (series) "Serie" else "Film") + r.tags).joinToString(" · "), m?.poster, series)
}

private fun dayLabel(day: LocalDate): String {
    val ago = LocalDate.now().toEpochDay() - day.toEpochDay()
    return when {
        ago <= 0 -> "Heute"
        ago == 1L -> "Gestern"
        ago < 7 -> day.format(DateTimeFormatter.ofPattern("EEEE", Locale.GERMAN))
        else -> day.format(DateTimeFormatter.ofPattern("d. MMMM", Locale.GERMAN))
    }
}

@Composable
fun DownloadsScreen(onSettings: () -> Unit) {
    val cfg = rememberConfig()
    if (!cfg.hasSab) {
        CenterMessage("Downloads einrichten", "Trage Adresse und API-Key von SABnzbd ein, um den Fortschritt live zu sehen.", "Einstellungen öffnen", onSettings)
        return
    }
    val sab = remember(cfg) { Sab(cfg) }
    val lib = remember(cfg) { Library(cfg) }
    val scope = rememberCoroutineScope()
    var queue by remember { mutableStateOf<SabQueue?>(null) }
    var history by remember { mutableStateOf<List<SabHistorySlot>>(emptyList()) }
    var library by remember { mutableStateOf<Map<String, List<Media>>>(emptyMap()) }
    var error by remember { mutableStateOf<String?>(null) }
    var poke by remember { mutableIntStateOf(0) }
    var cancelling by remember { mutableStateOf<SabSlot?>(null) }
    var show by rememberSaveable { mutableStateOf(Show.All) }

    // Posters and proper titles come from the library.
    LaunchedEffect(lib) {
        val all = runCatching { lib.movies() }.getOrDefault(emptyList()) + runCatching { lib.series() }.getOrDefault(emptyList())
        library = all.groupBy { (if (it.kind == Kind.Series) "s:" else "m:") + titleKey(it.title) }
    }

    // Live polling while the screen is visible: queue every 2 s, history every 10 s.
    LaunchedEffect(sab, poke) {
        var tick = 0
        while (true) {
            try {
                queue = sab.queue()
                if (tick % 5 == 0) history = sab.history(60)
                error = null
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                error = e.message
            }
            tick++
            delay(2_000)
        }
    }

    fun act(block: suspend () -> Unit) {
        scope.launch { runCatching { block() }.onFailure { error = it.message }; poke++ }
    }

    cancelling?.let { slot ->
        AlertDialog(
            onDismissRequest = { cancelling = null },
            title = { Text("Download abbrechen?") },
            text = { Text("„${describe(slot.filename, library).title}“ wird gestoppt und was schon geladen ist, wird gelöscht.") },
            confirmButton = {
                TextButton(onClick = {
                    cancelling = null
                    queue = queue?.let { it.copy(slots = it.slots.filter { s -> s.nzo_id != slot.nzo_id }) }
                    act { sab.delete(slot.nzo_id) }
                }) { Text("Abbrechen", color = HK.Danger) }
            },
            dismissButton = { TextButton(onClick = { cancelling = null }) { Text("Weiterladen") } },
        )
    }

    val q = queue
    val post = remember(history) { history.filter { !it.finished } }
    val done = remember(history, library) { history.filter { it.finished }.map { it to describe(it.name, library) } }

    val now: LazyListScope.() -> Unit = {
        error?.let { item { Text(it, color = HK.Danger, modifier = Modifier.padding(bottom = 12.dp)) } }
        if (q == null) {
            if (error == null) item { LoadingBox(Modifier.fillMaxWidth().height(160.dp)) }
        } else {
            item { StateCard(q, post.size) { act { if (q.paused) sab.resumeAll() else sab.pauseAll() } } }
            items(q.slots, key = { it.nzo_id }) { slot ->
                QueueCard(slot, describe(slot.filename, library), queuePaused = q.paused, onCancel = { cancelling = slot }) {
                    act { if (slot.isPaused) sab.resume(slot.nzo_id) else sab.pause(slot.nzo_id) }
                }
            }
            items(post, key = { "p-" + it.nzo_id }) { PostCard(it, describe(it.name, library)) }
        }
    }
    val finished: LazyListScope.() -> Unit = {
        if (done.isNotEmpty()) {
            val failed = done.count { it.first.failed }
            item(key = "filter") {
                HkLazyRow(Modifier.padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    items(Show.entries.toList()) { s -> Pill(if (s == Show.Failed && failed > 0) "${s.label} ($failed)" else s.label, selected = show == s) { show = s } }
                }
            }
            val list = done.filter { (h, d) ->
                when (show) { Show.All -> true; Show.Movies -> !d.series; Show.Series -> d.series; Show.Failed -> h.failed }
            }
            if (list.isEmpty()) item { Text(if (show == Show.Failed) "Keine Fehler." else "Noch nichts fertig.", color = HK.Muted, modifier = Modifier.padding(vertical = 24.dp)) }
            list.groupBy { Instant.ofEpochSecond(it.first.completed).atZone(ZoneId.systemDefault()).toLocalDate() }.forEach { (day, rows) ->
                item(key = "d-$day") { DayHeading(dayLabel(day), rows.size) }
                items(rows, key = { "h-" + it.first.nzo_id }) { (h, d) -> HistoryRow(h, d) }
            }
        }
    }

    BoxWithConstraints(Modifier.fillMaxSize().statusBarsPadding()) {
        val title: @Composable () -> Unit = { Text("Downloads", style = MaterialTheme.typography.headlineMedium, modifier = Modifier.padding(bottom = 12.dp)) }
        if (maxWidth >= 760.dp) {
            // Tablet and TV: running on the left, finished on the right.
            Column(Modifier.fillMaxSize().padding(start = 24.dp, end = 24.dp, top = 20.dp)) {
                title()
                Row(Modifier.fillMaxSize(), horizontalArrangement = Arrangement.spacedBy(32.dp)) {
                    LazyColumn(Modifier.weight(0.42f).fillMaxHeight(), contentPadding = PaddingValues(4.dp), content = now)
                    LazyColumn(Modifier.weight(0.58f).fillMaxHeight(), contentPadding = PaddingValues(4.dp), content = finished)
                }
            }
        } else {
            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(16.dp)) {
                item { title() }
                now()
                item { Spacer(Modifier.height(10.dp)) }
                finished()
            }
        }
    }
}

@Composable
private fun StateCard(q: SabQueue, finishing: Int, onToggle: () -> Unit) {
    val count = q.slots.size + finishing
    val active = count > 0 && !q.paused
    Row(
        Modifier.fillMaxWidth().padding(bottom = 10.dp).background(HK.Surface, RoundedCornerShape(12.dp)).padding(14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(40.dp).background(if (active) HK.Accent.copy(alpha = 0.18f) else HK.Surface2, CircleShape), contentAlignment = Alignment.Center) {
            Icon(
                when { q.paused -> Icons.Rounded.Pause; count > 0 -> Icons.Rounded.Download; else -> Icons.Rounded.CheckCircle },
                null, tint = if (active) HK.Accent else HK.Text, modifier = Modifier.size(20.dp),
            )
        }
        Column(Modifier.weight(1f).padding(horizontal = 14.dp)) {
            Text(
                when {
                    q.paused -> "Pausiert"
                    q.slots.isNotEmpty() -> String.format(Locale.GERMAN, "%.1f MB/s", q.mbPerSec)
                    count > 0 -> "Wird fertiggestellt"
                    else -> "Alles erledigt"
                },
                style = MaterialTheme.typography.titleLarge,
            )
            Text(
                if (count == 0) "Neue Anfragen erscheinen hier von selbst."
                else listOfNotNull(
                    if (count == 1) "1 Download" else "$count Downloads",
                    if (q.slots.isNotEmpty()) "${size(q.mbleft)} offen" else null,
                    if (q.slots.isNotEmpty() && !q.paused && q.timeleft.isNotBlank() && q.timeleft != "0:00:00") "noch ${q.timeleft}" else null,
                ).joinToString(" · "),
                color = HK.Muted, style = MaterialTheme.typography.bodyMedium,
            )
        }
        if (count > 0 || q.paused) {
            IconButton(onClick = onToggle, modifier = Modifier.focusRing(CircleShape)) {
                Icon(if (q.paused) Icons.Rounded.PlayArrow else Icons.Rounded.Pause, if (q.paused) "Alle fortsetzen" else "Alle pausieren")
            }
        }
    }
}

@Composable
private fun Poster(d: Item, width: Int) {
    Box(Modifier.size(width.dp, (width * 3 / 2).dp).clip(RoundedCornerShape(6.dp)).background(HK.Surface2), contentAlignment = Alignment.Center) {
        Icon(if (d.series) Icons.Rounded.Tv else Icons.Rounded.Movie, null, tint = HK.Muted, modifier = Modifier.size(20.dp))
        if (d.poster != null) AsyncImage(d.poster, null, contentScale = ContentScale.Crop, modifier = Modifier.matchParentSize())
    }
}

@Composable
private fun Texts(d: Item, modifier: Modifier, fail: String? = null) {
    Column(modifier) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(d.title, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
            if (d.year > 0) Text("  ${d.year}", style = MaterialTheme.typography.bodySmall, color = HK.Muted)
        }
        d.episode?.let { Text(it, style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis) }
        fail?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = HK.Danger) }
        Text(d.tags, style = MaterialTheme.typography.bodySmall, color = HK.Muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
private fun QueueCard(slot: SabSlot, d: Item, queuePaused: Boolean, onCancel: () -> Unit, onToggle: () -> Unit) {
    val paused = slot.isPaused || queuePaused
    Column(Modifier.fillMaxWidth().padding(bottom = 10.dp).background(HK.Surface, RoundedCornerShape(12.dp)).padding(14.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Poster(d, 46)
            Texts(d, Modifier.weight(1f).padding(horizontal = 12.dp))
            IconButton(onClick = onToggle, modifier = Modifier.focusRing(CircleShape)) {
                Icon(if (slot.isPaused) Icons.Rounded.PlayArrow else Icons.Rounded.Pause, if (slot.isPaused) "Fortsetzen" else "Pausieren")
            }
            IconButton(onClick = onCancel, modifier = Modifier.focusRing(CircleShape)) { Icon(Icons.Rounded.Close, "Abbrechen", tint = HK.Muted) }
        }
        Spacer(Modifier.height(12.dp))
        ThinProgress(slot.fraction, Modifier.fillMaxWidth(), height = 5.dp, color = if (paused) HK.Muted else HK.Accent)
        Spacer(Modifier.height(7.dp))
        val doneMb = ((slot.mb.toDoubleOrNull() ?: 0.0) - (slot.mbleft.toDoubleOrNull() ?: 0.0)).coerceAtLeast(0.0)
        Row {
            Text("${statusDe(slot.status)} · ${slot.percentage} %", style = MaterialTheme.typography.bodySmall, color = HK.Text)
            Text("  ${size(doneMb)} von ${size(slot.mb)}", style = MaterialTheme.typography.bodySmall, color = HK.Muted, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
            if (!paused && slot.timeleft.isNotBlank() && slot.timeleft != "0:00:00") Text("noch ${slot.timeleft}", style = MaterialTheme.typography.bodySmall, color = HK.Muted)
        }
    }
}

/** Downloaded, now being checked or unpacked. */
@Composable
private fun PostCard(h: SabHistorySlot, d: Item) {
    Column(Modifier.fillMaxWidth().padding(bottom = 10.dp).background(HK.Surface, RoundedCornerShape(12.dp)).padding(14.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Poster(d, 46)
            Texts(d, Modifier.weight(1f).padding(start = 12.dp))
        }
        Spacer(Modifier.height(12.dp))
        ThinProgress(1f, Modifier.fillMaxWidth(), height = 5.dp, color = HK.Accent)
        Text("${statusDe(h.status)} …", style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(top = 7.dp))
    }
}

@Composable
private fun DayHeading(text: String, count: Int) {
    Row(Modifier.padding(top = 18.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(text.uppercase(Locale.GERMAN), style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold, color = HK.Text.copy(alpha = 0.8f))
        Text("  $count  ", style = MaterialTheme.typography.labelMedium, color = HK.Muted)
        Box(Modifier.weight(1f).height(1.dp).background(HK.Line))
    }
}

@Composable
private fun HistoryRow(h: SabHistorySlot, d: Item) {
    val tv = rememberIsTv()
    Row(
        // Focusable on the TV, so the remote can scroll through the list.
        (if (tv) Modifier.focusRing(RoundedCornerShape(8.dp), 1f).focusable() else Modifier).fillMaxWidth().padding(vertical = 7.dp, horizontal = if (tv) 8.dp else 0.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Poster(d, 38)
        Texts(d, Modifier.weight(1f).padding(horizontal = 12.dp), fail = if (h.failed) failDe(h.fail_message) else null)
        Column(horizontalAlignment = Alignment.End) {
            if (!h.failed) Text(h.size.replace('.', ','), style = MaterialTheme.typography.bodySmall, color = HK.Muted)
            Text(
                Instant.ofEpochSecond(h.completed).atZone(ZoneId.systemDefault()).format(DateTimeFormatter.ofPattern("HH:mm")),
                style = MaterialTheme.typography.bodySmall, color = HK.Muted,
            )
        }
        Spacer(Modifier.width(10.dp))
        Icon(
            if (h.failed) Icons.Rounded.ErrorOutline else Icons.Rounded.CheckCircle, if (h.failed) "Fehlgeschlagen" else "Fertig",
            tint = if (h.failed) HK.Danger else HK.Good, modifier = Modifier.size(18.dp),
        )
    }
}
