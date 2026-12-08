package app.heimkino.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.ErrorOutline
import androidx.compose.material.icons.rounded.Pause
import androidx.compose.material.icons.rounded.PlayArrow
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
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.heimkino.data.Sab
import app.heimkino.data.SabHistorySlot
import app.heimkino.data.SabQueue
import app.heimkino.data.SabSlot
import app.heimkino.rememberConfig
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.util.Locale

private fun size(mbText: String): String {
    val mb = mbText.toDoubleOrNull() ?: 0.0
    return if (mb >= 1024) String.format(Locale.GERMAN, "%.1f GB", mb / 1024) else String.format(Locale.GERMAN, "%.0f MB", mb)
}

private fun statusDe(status: String): String = when (status.lowercase()) {
    "completed" -> "Fertig"
    "extracting" -> "Entpacken"
    "verifying" -> "Prüfen"
    "repairing" -> "Reparieren"
    "moving" -> "Verschieben"
    "queued" -> "Wartet"
    else -> status
}

@Composable
fun DownloadsScreen(onSettings: () -> Unit) {
    val cfg = rememberConfig()
    if (!cfg.hasSab) {
        CenterMessage("Downloads einrichten", "Trage Adresse und API-Key von SABnzbd ein, um den Fortschritt live zu sehen.", "Einstellungen öffnen", onSettings)
        return
    }
    val sab = remember(cfg) { Sab(cfg) }
    val scope = rememberCoroutineScope()
    var queue by remember { mutableStateOf<SabQueue?>(null) }
    var history by remember { mutableStateOf<List<SabHistorySlot>>(emptyList()) }
    var error by remember { mutableStateOf<String?>(null) }
    var poke by remember { mutableIntStateOf(0) }
    var cancelling by remember { mutableStateOf<SabSlot?>(null) }

    // Live polling while the screen is visible: queue every 2 s, history every 10 s.
    LaunchedEffect(sab, poke) {
        var tick = 0
        while (true) {
            try {
                queue = sab.queue()
                if (tick % 5 == 0) history = sab.history()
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
            text = { Text("„${slot.cleanName}“ wird gestoppt und was schon geladen ist, wird gelöscht.") },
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
    LazyColumn(Modifier.fillMaxSize().statusBarsPadding(), contentPadding = PaddingValues(16.dp)) {
        item {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("Downloads", style = MaterialTheme.typography.headlineMedium, modifier = Modifier.weight(1f))
                if (q != null) {
                    IconButton(onClick = { act { if (q.paused) sab.resumeAll() else sab.pauseAll() } }) {
                        Icon(if (q.paused) Icons.Rounded.PlayArrow else Icons.Rounded.Pause, if (q.paused) "Fortsetzen" else "Pausieren")
                    }
                }
            }
            Spacer(Modifier.height(12.dp))
        }
        error?.let { item { Text(it, color = HK.Danger, modifier = Modifier.padding(bottom = 12.dp)) } }

        if (q == null) {
            if (error == null) item { LoadingBox(Modifier.fillMaxWidth().height(160.dp)) }
        } else {
            item { SummaryCard(q) }
            if (q.slots.isEmpty()) {
                item {
                    Text("Gerade läuft nichts.", color = HK.Muted, modifier = Modifier.padding(vertical = 20.dp))
                }
            } else {
                items(q.slots, key = { it.nzo_id }) { slot ->
                    QueueRow(slot, queuePaused = q.paused, onCancel = { cancelling = slot }) {
                        act { if (slot.isPaused) sab.resume(slot.nzo_id) else sab.pause(slot.nzo_id) }
                    }
                }
            }
        }

        if (history.isNotEmpty()) {
            item {
                Text("Zuletzt fertig", style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = 24.dp, bottom = 8.dp))
            }
            items(history, key = { "h-" + it.nzo_id }) { HistoryRow(it) }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun SummaryCard(q: SabQueue) {
    Column(
        Modifier
            .fillMaxWidth()
            .background(HK.Surface, RoundedCornerShape(12.dp))
            .padding(18.dp),
    ) {
        val state = when {
            q.paused -> "Pausiert"
            q.slots.isEmpty() -> "Leerlauf"
            else -> "Lädt"
        }
        Text(state.uppercase(), style = MaterialTheme.typography.labelMedium, color = if (q.paused) HK.Muted else HK.Accent)
        Spacer(Modifier.height(4.dp))
        Text(
            String.format(Locale.GERMAN, "%.1f MB/s", q.mbPerSec),
            style = MaterialTheme.typography.headlineLarge,
        )
        Spacer(Modifier.height(6.dp))
        FlowRow(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text("${size(q.mbleft)} übrig", color = HK.Muted, style = MaterialTheme.typography.bodyMedium)
            if (q.slots.isNotEmpty()) Text("Restzeit ${q.timeleft}", color = HK.Muted, style = MaterialTheme.typography.bodyMedium)
            Text("${q.slots.size} in der Warteschlange", color = HK.Muted, style = MaterialTheme.typography.bodyMedium)
        }
    }
    Spacer(Modifier.height(16.dp))
}

@Composable
private fun QueueRow(slot: SabSlot, queuePaused: Boolean, onCancel: () -> Unit, onToggle: () -> Unit) {
    val paused = slot.isPaused || queuePaused
    Column(Modifier.fillMaxWidth().padding(vertical = 10.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(slot.cleanName, style = MaterialTheme.typography.bodyLarge, maxLines = 2, overflow = TextOverflow.Ellipsis)
                if (slot.cat.isNotBlank() && slot.cat != "*") {
                    Text(slot.cat, style = MaterialTheme.typography.bodySmall, color = HK.Muted)
                }
            }
            IconButton(onClick = onToggle) {
                Icon(if (slot.isPaused) Icons.Rounded.PlayArrow else Icons.Rounded.Pause, if (slot.isPaused) "Fortsetzen" else "Pausieren")
            }
            IconButton(onClick = onCancel) {
                Icon(Icons.Rounded.Close, "Abbrechen", tint = HK.Muted)
            }
        }
        Spacer(Modifier.height(6.dp))
        ThinProgress(slot.fraction, Modifier.fillMaxWidth(), height = 6.dp, color = if (paused) HK.Muted else HK.Accent)
        Spacer(Modifier.height(6.dp))
        val doneMb = ((slot.mb.toDoubleOrNull() ?: 0.0) - (slot.mbleft.toDoubleOrNull() ?: 0.0)).coerceAtLeast(0.0)
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Text("${slot.percentage} %", style = MaterialTheme.typography.bodySmall, color = HK.Text)
            Text("${size(doneMb.toString())} von ${size(slot.mb)}", style = MaterialTheme.typography.bodySmall, color = HK.Muted)
            Text(if (paused) "pausiert" else "noch ${slot.timeleft}", style = MaterialTheme.typography.bodySmall, color = HK.Muted)
        }
    }
}

@Composable
private fun HistoryRow(h: SabHistorySlot) {
    Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon(
            if (h.failed) Icons.Rounded.ErrorOutline else Icons.Rounded.CheckCircle,
            null,
            tint = if (h.failed) HK.Danger else HK.Good,
            modifier = Modifier.size(22.dp),
        )
        Column(Modifier.padding(start = 12.dp).weight(1f)) {
            Text(h.cleanName, style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(
                if (h.failed) h.fail_message.ifBlank { "Fehlgeschlagen" } else "${h.size} · ${statusDe(h.status)}",
                style = MaterialTheme.typography.bodySmall,
                color = HK.Muted,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}
