package app.heimkino.ui

import android.content.Context
import android.widget.Toast
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.Movie
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Tv
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.heimkino.AppContainer
import app.heimkino.LocalApp
import app.heimkino.data.FoundFolder
import app.heimkino.data.Library
import app.heimkino.data.LibraryRefresh
import app.heimkino.data.ServerConfig
import app.heimkino.rememberConfig
import coil3.compose.AsyncImage
import kotlinx.coroutines.launch

val ServerConfig.canRefresh: Boolean get() = canRequest && (hasRadarr || hasSonarr)

fun startRefresh(app: AppContainer, context: Context, cfg: ServerConfig) {
    val ctx = context.applicationContext
    if (LibraryRefresh.running.value) return
    Toast.makeText(ctx, "Mediathek wird erneuert …", Toast.LENGTH_SHORT).show()
    app.scope.launch {
        val text = runCatching { LibraryRefresh.run(cfg) }.getOrElse { it.message ?: "Das hat nicht geklappt." }
        Toast.makeText(ctx, text, Toast.LENGTH_LONG).show()
    }
}

/** "Erneuern": finds new films and episodes on the NAS. Shown to profiles that may request. */
@Composable
fun RefreshButton() {
    val cfg = rememberConfig()
    if (!cfg.canRefresh) return
    val app = LocalApp.current
    val context = LocalContext.current
    val running by LibraryRefresh.running.collectAsState()
    Row(
        Modifier
            .focusRing(RoundedCornerShape(8.dp), 1.04f)
            .clip(RoundedCornerShape(8.dp))
            .background(HK.Chip)
            .clickable(onClickLabel = "Mediathek erneuern") { startRefresh(app, context, cfg) }
            .padding(horizontal = 14.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (running) CircularProgressIndicator(Modifier.size(18.dp), color = HK.Accent, strokeWidth = 2.dp)
        else Icon(Icons.Rounded.Refresh, null, tint = HK.Text, modifier = Modifier.size(18.dp))
        Spacer(Modifier.width(8.dp))
        Text(if (running) "Läuft …" else "Erneuern", style = MaterialTheme.typography.labelLarge, color = HK.Text)
    }
}

/** Asks which of the new folders belong into the library. Sits at the root, so it shows on every page. */
@Composable
fun FoundFoldersDialog() {
    val found by LibraryRefresh.found.collectAsState()
    val (cfg, folders) = found ?: return
    val app = LocalApp.current
    val context = LocalContext.current.applicationContext
    var picked by remember(found) { mutableStateOf(folders.filter { it.sure }.map { it.key }.toSet()) }
    AlertDialog(
        onDismissRequest = { LibraryRefresh.found.value = null },
        containerColor = HK.Surface2,
        title = { Text("Neue Ordner gefunden") },
        text = {
            Column(Modifier.heightIn(max = 440.dp).verticalScroll(rememberScrollState())) {
                Text(
                    "Diese Ordner liegen auf deinem Server, fehlen aber noch in der Mediathek. Welche möchtest du aufnehmen?",
                    style = MaterialTheme.typography.bodyMedium, color = HK.Muted,
                )
                Spacer(Modifier.height(10.dp))
                folders.forEach { f ->
                    FolderRow(f, f.key in picked, remember(cfg) { Library(cfg) }) { picked = if (f.key in picked) picked - f.key else picked + f.key }
                }
            }
        },
        confirmButton = {
            PrimaryButton(if (picked.size == 1) "1 Titel übernehmen" else "${picked.size} Titel übernehmen", Icons.Rounded.Add, Modifier.tvInitialFocus(), enabled = picked.isNotEmpty()) {
                val keys = picked
                LibraryRefresh.found.value = null
                app.scope.launch {
                    val result = runCatching { LibraryRefresh.adopt(cfg, keys) }
                    Toast.makeText(context, result.getOrElse { it.message ?: "Das hat nicht geklappt." }, Toast.LENGTH_LONG).show()
                    if (result.isSuccess) LibraryRefresh.reloadLater()
                }
            }
        },
        dismissButton = { SecondaryButton("Später", null) { LibraryRefresh.found.value = null } },
    )
}

@Composable
private fun FolderRow(f: FoundFolder, checked: Boolean, lib: Library, onToggle: () -> Unit) {
    val known = f.title.isNotBlank()
    Row(
        Modifier
            .focusRing(RoundedCornerShape(8.dp), 1f)
            .clip(RoundedCornerShape(8.dp))
            .clickable(enabled = known, onClick = onToggle)
            .padding(vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Checkbox(checked, onCheckedChange = null, enabled = known, modifier = Modifier.padding(start = 6.dp))
        Box(Modifier.size(40.dp, 60.dp).clip(RoundedCornerShape(5.dp)).background(HK.Surface), contentAlignment = Alignment.Center) {
            Icon(if (f.kind == "movie") Icons.Rounded.Movie else Icons.Rounded.Tv, null, tint = HK.Muted, modifier = Modifier.size(20.dp))
            f.poster?.let { AsyncImage(lib.proxied(it), null, contentScale = ContentScale.Crop, modifier = Modifier.matchParentSize()) }
        }
        Column(Modifier.weight(1f)) {
            Text(
                if (known) f.title + (f.year?.let { " ($it)" } ?: "") else "Nicht erkannt",
                style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.SemiBold,
                color = if (known) HK.Text else HK.Muted, maxLines = 2, overflow = TextOverflow.Ellipsis,
            )
            Text("${if (f.kind == "movie") "Film" else "Serie"} · Ordner „${f.name}“", style = MaterialTheme.typography.bodySmall, color = HK.Muted)
            if (known && !f.sure) Text("Bitte prüfen, der Name passt nicht genau.", style = MaterialTheme.typography.bodySmall, color = HK.Highlight)
        }
    }
}
