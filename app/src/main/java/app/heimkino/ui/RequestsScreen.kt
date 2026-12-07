package app.heimkino.ui

import androidx.compose.foundation.background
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
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.Schedule
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import app.heimkino.data.Arr
import app.heimkino.data.ArrKind
import app.heimkino.data.RequestItem
import app.heimkino.rememberConfig
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun RequestsScreen(onSettings: () -> Unit) {
    val cfg = rememberConfig()
    val arr = remember(cfg) { Arr(cfg) }
    if (!cfg.hasRadarr && !cfg.hasSonarr) {
        CenterMessage(
            "Anfragen einrichten",
            "Trage Radarr (Filme) und/oder Sonarr (Serien) ein. Anfragen gehen direkt dorthin, ganz ohne Seerr.",
            "Einstellungen öffnen",
            onSettings,
        )
        return
    }

    var kind by rememberSaveable { mutableStateOf(if (cfg.hasRadarr) ArrKind.Movie else ArrKind.Series) }
    var query by rememberSaveable { mutableStateOf("") }
    var items by remember { mutableStateOf<List<RequestItem>?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var selected by remember { mutableStateOf<RequestItem?>(null) }
    var refresh by remember { mutableIntStateOf(0) }

    LaunchedEffect(query, kind, arr, refresh) {
        if (!arr.isConfigured(kind)) { items = emptyList(); error = null; return@LaunchedEffect }
        if (query.isNotBlank()) delay(450)
        items = null
        try {
            items = if (query.isBlank()) arr.wanted(kind) else arr.search(kind, query.trim())
            error = null
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            items = emptyList()
            error = e.message
        }
    }

    Column(Modifier.fillMaxSize().statusBarsPadding()) {
        Text("Anfragen", style = MaterialTheme.typography.headlineMedium, modifier = Modifier.padding(start = 16.dp, top = 12.dp))
        SearchField(
            query, { query = it },
            if (kind == ArrKind.Movie) "Film suchen …" else "Serie suchen …",
            Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp),
        )
        Row(Modifier.padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (cfg.hasRadarr) Pill("Filme", kind == ArrKind.Movie) { kind = ArrKind.Movie }
            if (cfg.hasSonarr) Pill("Serien", kind == ArrKind.Series) { kind = ArrKind.Series }
        }

        val list = items
        LazyVerticalGrid(
            columns = GridCells.Adaptive(104.dp),
            contentPadding = PaddingValues(16.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
            modifier = Modifier.fillMaxSize(),
        ) {
            item(span = { GridItemSpan(maxLineSpan) }) {
                Text(
                    if (query.isBlank()) "Angefragt, noch nicht da" else "Ergebnisse",
                    style = MaterialTheme.typography.titleMedium,
                )
            }
            when {
                error != null -> item(span = { GridItemSpan(maxLineSpan) }) { Text(error!!, color = HK.Danger) }
                list == null -> item(span = { GridItemSpan(maxLineSpan) }) { LoadingBox(Modifier.fillMaxWidth().height(160.dp)) }
                list.isEmpty() -> item(span = { GridItemSpan(maxLineSpan) }) {
                    Text(
                        if (query.isBlank()) "Alles da. Such oben nach etwas Neuem." else "Nichts gefunden.",
                        color = HK.Muted,
                    )
                }
                else -> items(list, key = { "${it.kind}-${it.title}-${it.year}-${it.raw.hashCode()}" }) { r ->
                    Column {
                        PosterCard(r.poster, r.title, width = null, badge = { StatusBadge(r) }) { selected = r }
                        Text(
                            r.title, style = MaterialTheme.typography.bodySmall, maxLines = 1,
                            modifier = Modifier.padding(top = 4.dp),
                        )
                        if (r.year > 0) Text("${r.year}", style = MaterialTheme.typography.bodySmall, color = HK.Muted)
                    }
                }
            }
        }
    }

    selected?.let { r ->
        val scope = rememberCoroutineScope()
        val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true)
        var busy by remember(r) { mutableStateOf(false) }
        var message by remember(r) { mutableStateOf<String?>(null) }
        var done by remember(r) { mutableStateOf(false) }
        ModalBottomSheet(onDismissRequest = { selected = null }, sheetState = sheet, containerColor = HK.Surface2) {
            Column(Modifier.padding(horizontal = 20.dp).navigationBarsPadding().padding(bottom = 20.dp)) {
                Row {
                    PosterCard(r.poster, r.title, width = 96.dp) {}
                    Column(Modifier.padding(start = 14.dp)) {
                        Text(r.title, style = MaterialTheme.typography.titleLarge)
                        if (r.year > 0) Text("${r.year} · ${if (r.kind == ArrKind.Movie) "Film" else "Serie"}", color = HK.Muted)
                        Spacer(Modifier.height(8.dp))
                        Text(
                            when {
                                r.available -> "In deiner Bibliothek"
                                r.added || done -> "Angefragt, wird gesucht"
                                else -> "Noch nicht angefragt"
                            },
                            color = if (r.available) HK.Good else HK.Accent,
                            style = MaterialTheme.typography.labelLarge,
                        )
                    }
                }
                if (r.overview.isNotBlank()) {
                    Spacer(Modifier.height(14.dp))
                    Text(r.overview, style = MaterialTheme.typography.bodyMedium, maxLines = 8)
                }
                Spacer(Modifier.height(18.dp))
                PrimaryButton(
                    text = when {
                        done -> "Angefragt"
                        busy -> "Wird angefragt …"
                        else -> "Anfragen"
                    },
                    icon = if (done) Icons.Rounded.Check else Icons.Rounded.Add,
                    modifier = Modifier.fillMaxWidth(),
                    enabled = !r.added && !r.available && !busy && !done,
                ) {
                    busy = true
                    scope.launch {
                        runCatching { arr.add(r) }
                            .onSuccess { done = true; message = "Läuft. Der Download erscheint gleich unter Downloads."; refresh++ }
                            .onFailure { message = "Fehler: ${it.message}" }
                        busy = false
                    }
                }
                message?.let {
                    Spacer(Modifier.height(10.dp))
                    Text(it, style = MaterialTheme.typography.bodySmall, color = if (done) HK.Good else HK.Danger)
                }
            }
        }
    }
}

@Composable
private fun BoxScope.StatusBadge(r: RequestItem) {
    val (icon, color) = when {
        r.available -> Icons.Rounded.Check to HK.Good
        r.added -> Icons.Rounded.Schedule to HK.Accent
        else -> return
    }
    Box(
        Modifier
            .align(Alignment.TopEnd)
            .padding(5.dp)
            .size(22.dp)
            .background(color, RoundedCornerShape(50)),
        contentAlignment = Alignment.Center,
    ) {
        Icon(icon, null, tint = Color.Black, modifier = Modifier.width(15.dp))
    }
}
