package app.heimkino.ui

import androidx.compose.foundation.background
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
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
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
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.heimkino.data.Arr
import app.heimkino.data.ArrKind
import app.heimkino.data.Discover
import app.heimkino.data.DiscoverItem
import app.heimkino.data.Kind
import app.heimkino.data.Library
import app.heimkino.data.LibraryIndex
import app.heimkino.data.Media
import app.heimkino.data.PersonProfile
import app.heimkino.data.isUnreachable
import app.heimkino.rememberConfig
import coil3.compose.AsyncImage
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import java.time.LocalDate
import java.time.Period
import java.time.format.DateTimeFormatter

/** Profile of an actor or a director: life, titles of the library, and titles that can be requested. */
@Composable
fun PersonScreen(id: String, onBack: () -> Unit, onOpen: (String) -> Unit, onRequest: (ReqTarget) -> Unit) {
    val cfg = rememberConfig()
    val lib = remember(cfg.base, cfg.token, cfg.profileKey, cfg.radarr, cfg.sonarr) { Library(cfg) }
    val discover = remember(cfg) { Discover(cfg) }
    val wide = rememberWide()
    val tv = rememberIsTv()
    val hPad = if (wide) (if (tv) 48.dp else 28.dp) else 16.dp
    var person by remember(id) { mutableStateOf<PersonProfile?>(null) }
    var mine by remember(id) { mutableStateOf<List<Pair<Media, String>>>(emptyList()) }
    var more by remember(id) { mutableStateOf<List<DiscoverItem>>(emptyList()) }
    var index by remember { mutableStateOf(LibraryIndex.Empty) }
    var error by remember { mutableStateOf<String?>(null) }
    var reload by remember { mutableIntStateOf(0) }

    LaunchedEffect(id, lib, reload) {
        error = null
        try {
            coroutineScope {
                val movies = async { runCatching { lib.movies() }.getOrDefault(emptyList()) }
                val series = async { runCatching { lib.series() }.getOrDefault(emptyList()) }
                val p = lib.person(id)
                mine = p.library.mapNotNull { c ->
                    (if (c.kind == "movie") movies.await() else series.await()).firstOrNull { it.id == c.id }?.let { it to c.role }
                }
                more = if (cfg.canRequest) p.more.map(discover::shown) else emptyList()
                person = p
                if (more.isNotEmpty()) {
                    val arr = Arr(cfg)
                    index = LibraryIndex(
                        runCatching { arr.library(ArrKind.Movie) }.getOrDefault(emptyList()),
                        runCatching { arr.library(ArrKind.Series) }.getOrDefault(emptyList()),
                    )
                }
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            error = e.message ?: "Fehler"
        }
    }

    val p = person
    if (p == null) {
        val err = error
        if (err != null) CenterMessage(if (isUnreachable(err)) "Keine Verbindung" else "Konnte nicht laden", err, "Erneut versuchen") { reload++ }
        else LoadingBox()
        return
    }

    LazyColumn(Modifier.fillMaxSize().background(HK.Bg), contentPadding = PaddingValues(bottom = 40.dp)) {
        item {
            // On a TV the focus starts up here: on a poster further down, the page would open scrolled past the name.
            IconButton(onClick = onBack, modifier = Modifier.statusBarsPadding().padding(start = hPad - 8.dp, top = 8.dp).tvInitialFocus().focusRing(CircleShape, 1.1f)) {
                Icon(Icons.AutoMirrored.Rounded.ArrowBack, "Zurück")
            }
        }
        item {
            val photo = @Composable {
                Box(
                    Modifier.size(width = if (wide) 180.dp else 140.dp, height = if (wide) 240.dp else 186.dp).clip(RoundedCornerShape(12.dp)).background(HK.Surface2),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(p.name.split(' ').mapNotNull { it.firstOrNull()?.toString() }.take(2).joinToString(""), color = HK.Muted, style = MaterialTheme.typography.headlineLarge)
                    if (p.photo.isNotBlank()) AsyncImage(lib.proxied(p.photo), p.name, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
                }
            }
            if (wide) Row(Modifier.padding(horizontal = hPad, vertical = 12.dp), horizontalArrangement = Arrangement.spacedBy(32.dp)) {
                photo()
                Box(Modifier.weight(1f)) { PersonInfo(p) }
            } else Column(Modifier.padding(horizontal = hPad, vertical = 8.dp)) {
                photo()
                Spacer(Modifier.height(16.dp))
                PersonInfo(p)
            }
        }
        if (mine.isNotEmpty()) item {
            Heading("In deiner Mediathek", hPad)
            HkLazyRow(contentPadding = PaddingValues(horizontal = hPad), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                items(mine.size) { i ->
                    val (m, role) = mine[i]
                    Credit(m.poster, m.title, role.ifBlank { m.year.takeIf { it > 0 }?.toString().orEmpty() }, tv, Modifier, badge = { WatchedMark(m) }) {
                        onOpen(Media.keyOf(m.kind, m.id))
                    }
                }
            }
        }
        if (more.isNotEmpty()) item {
            Heading("Vorschläge zum Anfragen", hPad)
            HkLazyRow(contentPadding = PaddingValues(horizontal = hPad), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                items(more.size) { i ->
                    val x = more[i]
                    val asked = index.find(x.arrKind, x.tmdbId, x.tvdbId) != null
                    val sub = listOfNotNull(if (asked) "Angefragt" else null, x.year?.toString(), x.role.takeIf { it.isNotBlank() }).joinToString(" · ")
                    Credit(x.poster, x.title, sub, tv, Modifier) { onRequest(x.toTarget()) }
                }
            }
        }
        if (mine.isEmpty() && more.isEmpty()) item {
            Text("Keine weiteren Titel gefunden.", color = HK.Muted, modifier = Modifier.padding(horizontal = hPad, vertical = 24.dp))
        }
    }
}

@Composable
private fun Heading(text: String, hPad: androidx.compose.ui.unit.Dp) {
    Text(text, style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(start = hPad, top = 28.dp, bottom = 12.dp))
}

@Composable
private fun Credit(
    poster: String?, title: String, sub: String, tv: Boolean, modifier: Modifier,
    badge: (@Composable androidx.compose.foundation.layout.BoxScope.() -> Unit)? = null, onClick: () -> Unit,
) {
    val w = if (tv) 130.dp else 112.dp
    Column(Modifier.width(w)) {
        PosterCard(poster, title, modifier, width = w, badge = badge, onClick = onClick)
        Spacer(Modifier.height(6.dp))
        Text(title, style = MaterialTheme.typography.labelMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
        if (sub.isNotBlank()) Text(sub, style = MaterialTheme.typography.labelSmall, color = HK.Muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
private fun PersonInfo(p: PersonProfile) {
    Column {
        Text(p.name, style = MaterialTheme.typography.headlineLarge, fontWeight = FontWeight.Bold)
        val born = parseDay(p.birthday)
        val died = parseDay(p.deathday)
        val age = born?.let { b -> if (p.deathday.isBlank()) Period.between(b, LocalDate.now()).years else died?.let { Period.between(b, it).years } }
        fun line(text: String, years: Int?) = listOfNotNull(text, years?.let { "$it Jahre" }).joinToString(" · ")
        Spacer(Modifier.height(6.dp))
        listOfNotNull(
            p.birthday.takeIf { it.isNotBlank() }?.let { "Geboren" to line(dayText(it), if (p.deathday.isBlank()) age else null) },
            p.place.takeIf { it.isNotBlank() }?.let { "Geburtsort" to it },
            p.deathday.takeIf { it.isNotBlank() }?.let { "Gestorben" to line(dayText(it), age) },
        ).forEach { (k, v) -> Text("$k: $v", style = MaterialTheme.typography.bodyMedium, color = HK.Muted) }
        Spacer(Modifier.height(12.dp))
        if (p.bio.isBlank()) {
            Text("Zu dieser Person gibt es noch keine Beschreibung.", color = HK.Muted, style = MaterialTheme.typography.bodyMedium)
        } else {
            var open by remember(p.name) { mutableStateOf(false) }
            var long by remember(p.name) { mutableStateOf(false) }
            Text(
                p.bio, style = MaterialTheme.typography.bodyLarge, maxLines = if (open) Int.MAX_VALUE else 5, overflow = TextOverflow.Ellipsis,
                onTextLayout = { r -> if (!open) long = r.hasVisualOverflow }, modifier = Modifier.widthIn(max = 900.dp),
            )
            if (long || open) Text(
                if (open) "Weniger" else "Mehr", style = MaterialTheme.typography.labelLarge,
                modifier = Modifier.padding(top = 4.dp).focusRing(RoundedCornerShape(4.dp), 1.04f).clip(RoundedCornerShape(4.dp)).clickable { open = !open }.padding(horizontal = 4.dp, vertical = 2.dp),
            )
        }
        if (p.source.isNotBlank()) Text(
            "Daten: ${p.source}" + if ("Wikipedia" in p.source) " (Text: CC BY-SA)" else "",
            style = MaterialTheme.typography.labelSmall, color = HK.Muted, modifier = Modifier.fillMaxWidth().padding(top = 8.dp),
        )
    }
}

private fun parseDay(iso: String): LocalDate? = runCatching { LocalDate.parse(iso) }.getOrNull()
/** "1964-09-02" -> "02.09.1964"; a bare year stays as it is. */
private fun dayText(iso: String): String = parseDay(iso)?.format(DateTimeFormatter.ofPattern("dd.MM.yyyy")) ?: iso
