package app.heimkino.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.KeyboardArrowDown
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.heimkino.data.Arr
import app.heimkino.data.ArrKind
import app.heimkino.data.RequestChoice
import app.heimkino.data.RequestItem
import app.heimkino.data.RequestOptions
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import java.util.Locale

/** How to request a title, like Seerr: quality profile, folder and (series) the seasons. */
@Composable
fun RequestDialog(item: RequestItem, arr: Arr, onDismiss: () -> Unit, onRequested: () -> Unit) {
    val scope = rememberCoroutineScope()
    var options by remember(item) { mutableStateOf<RequestOptions?>(null) }
    var error by remember(item) { mutableStateOf<String?>(null) }
    var profile by remember(item) { mutableStateOf(0) }
    var root by remember(item) { mutableStateOf("") }
    val seasons = remember(item) { item.seasonNumbers }
    var chosen by remember(item) { mutableStateOf(seasons.toSet()) }
    var asDefault by remember(item) { mutableStateOf(false) }
    var busy by remember(item) { mutableStateOf(false) }

    LaunchedEffect(item) {
        try {
            val o = arr.options(item.kind)
            profile = o.default.profile
            root = o.default.root
            options = o
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            error = e.message ?: "Konnte nicht geladen werden"
        }
    }

    val o = options
    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        containerColor = HK.Surface2,
        title = {
            Column {
                Text(if (item.kind == ArrKind.Movie) "Film anfragen" else "Serie anfragen", style = MaterialTheme.typography.labelLarge, color = HK.Muted)
                Text(item.title + if (item.year > 0) " (${item.year})" else "", maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
        },
        text = {
            Column(Modifier.heightIn(max = 420.dp).verticalScroll(rememberScrollState())) {
                if (o == null) {
                    if (error == null) LoadingBox(Modifier.fillMaxWidth().height(120.dp))
                } else {
                    Label("Qualitätsprofil")
                    ChoiceField(o.profiles, o.profiles.firstOrNull { it.id == profile }, { it.name + if (it.id == o.default.profile) " (Standard)" else "" }) { profile = it.id }
                    if (o.roots.size > 1) {
                        Label("Ordner")
                        ChoiceField(o.roots, o.roots.firstOrNull { it.path == root }, { it.path + if (it.free > 0) " · ${free(it.free)} frei" else "" }) { root = it.path }
                    }
                    if (seasons.size > 1) {
                        Label("Staffeln")
                        val all = chosen.size == seasons.size
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            SeasonChip("Alle", all) { chosen = if (all) emptySet() else seasons.toSet() }
                            seasons.forEach { n ->
                                // From "Alle", the first tap picks just that season.
                                SeasonChip("$n", !all && n in chosen) { chosen = if (all) setOf(n) else if (n in chosen) chosen - n else chosen + n }
                            }
                        }
                    }
                    if (o.canSetDefault) {
                        Spacer(Modifier.height(12.dp))
                        Row(
                            Modifier.fillMaxWidth().focusRing(RoundedCornerShape(8.dp), 1f).clip(RoundedCornerShape(8.dp)).clickable { asDefault = !asDefault }.padding(vertical = 8.dp, horizontal = 2.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                        ) {
                            Checkbox(asDefault, onCheckedChange = null)
                            Text("Als Standard für alle merken", style = MaterialTheme.typography.bodyMedium, color = HK.Text)
                        }
                    }
                }
                error?.let { Text(it, color = HK.Danger, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(top = 10.dp)) }
            }
        },
        confirmButton = {
            // Only there once loaded, so the TV focus lands on it at the right moment.
            if (o != null) PrimaryButton(
                if (busy) "Wird angefragt …" else "Anfragen", Icons.Rounded.Add, Modifier.tvInitialFocus(),
                enabled = !busy && (seasons.isEmpty() || chosen.isNotEmpty()),
            ) {
                busy = true
                error = null
                scope.launch {
                    val choice = RequestChoice(profile, root)
                    try {
                        arr.add(item, choice, chosen.takeIf { seasons.isNotEmpty() && it.size < seasons.size })
                        if (asDefault) runCatching { arr.saveDefault(item.kind, choice) }
                        onRequested()
                    } catch (e: CancellationException) {
                        throw e
                    } catch (e: Exception) {
                        error = e.message ?: "Das hat nicht geklappt."
                        busy = false
                    }
                }
            }
        },
        dismissButton = { SecondaryButton("Abbrechen", null, enabled = !busy, onClick = onDismiss) },
    )
}

private fun free(bytes: Long): String =
    if (bytes >= 1_000_000_000_000) String.format(Locale.GERMAN, "%.1f TB", bytes / 1e12) else String.format(Locale.GERMAN, "%.0f GB", bytes / 1e9)

@Composable
private fun Label(text: String) =
    Text(text, style = MaterialTheme.typography.labelLarge, color = HK.Muted, modifier = Modifier.padding(top = 12.dp, bottom = 6.dp))

@Composable
private fun SeasonChip(text: String, selected: Boolean, onClick: () -> Unit) {
    Box(
        Modifier
            .focusRing(RoundedCornerShape(50), 1.06f)
            .clip(RoundedCornerShape(50))
            .background(if (selected) HK.Text else HK.Chip)
            .clickable(onClick = onClick)
            .padding(horizontal = 16.dp, vertical = 10.dp),
        contentAlignment = Alignment.Center,
    ) { Text(text, style = MaterialTheme.typography.labelLarge, color = if (selected) HK.Bg else HK.Text) }
}

/** A field that shows the choice and opens the list of all. */
@Composable
private fun <T> ChoiceField(options: List<T>, selected: T?, label: (T) -> String, onPick: (T) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box(Modifier.fillMaxWidth()) {
        Row(
            Modifier
                .fillMaxWidth()
                .focusRing(RoundedCornerShape(8.dp), 1f)
                .clip(RoundedCornerShape(8.dp))
                .background(HK.Surface)
                .border(1.dp, HK.Line, RoundedCornerShape(8.dp))
                .clickable { open = true }
                .padding(horizontal = 14.dp, vertical = 13.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(selected?.let(label).orEmpty(), Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge, color = HK.Text, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Icon(Icons.Rounded.KeyboardArrowDown, null, tint = HK.Muted)
        }
        DropdownMenu(open, { open = false }, containerColor = HK.Surface, shape = RoundedCornerShape(10.dp)) {
            options.forEach { x ->
                DropdownMenuItem(
                    text = { Text(label(x), fontWeight = if (x == selected) FontWeight.SemiBold else FontWeight.Normal) },
                    trailingIcon = { if (x == selected) Icon(Icons.Rounded.Check, null, tint = HK.Text, modifier = Modifier.size(18.dp)) },
                    onClick = { open = false; onPick(x) },
                )
            }
        }
    }
}
