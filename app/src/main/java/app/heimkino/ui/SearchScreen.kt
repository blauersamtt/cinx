package app.heimkino.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.material.icons.Icons
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.ui.graphics.Color
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.heimkino.data.Library
import app.heimkino.data.Media
import app.heimkino.rememberConfig
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import java.text.Normalizer

@Composable
fun SearchScreen(onBack: () -> Unit, onOpen: (String) -> Unit) {
    val cfg = rememberConfig()
    val lib = remember(cfg) { Library(cfg) }
    var query by rememberSaveable { mutableStateOf("") }
    var all by remember { mutableStateOf<List<Media>>(emptyList()) }
    var error by remember { mutableStateOf<String?>(null) }

    // The whole library is small enough to search on the phone; nothing about the query leaves it.
    LaunchedEffect(lib) {
        if (!cfg.hasServer) return@LaunchedEffect
        runCatching {
            coroutineScope {
                val m = async { lib.movies() }
                val s = async { lib.series() }
                m.await() + s.await()
            }
        }.onSuccess { all = it; error = null }.onFailure { error = it.message }
    }
    var results by remember { mutableStateOf<List<Media>>(emptyList()) }
    LaunchedEffect(query, all) {
        delay(150)
        val q = fold(query.trim())
        results = if (q.isEmpty()) emptyList() else all
            .filter { fold(it.title).contains(q) || it.genres.any { g -> fold(g) == q } }
            .sortedBy { if (fold(it.title).startsWith(q)) 0 else 1 }
    }

    Column(Modifier.fillMaxSize().statusBarsPadding()) {
        Row(Modifier.padding(end = 16.dp, top = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Rounded.ArrowBack, "Zurück") }
            SearchField(query, { query = it }, "In deiner Bibliothek suchen", Modifier.weight(1f).tvInitialFocus())
        }
        when {
            error != null -> Text(error!!, color = HK.Danger, modifier = Modifier.padding(16.dp))
            query.isNotBlank() && results.isEmpty() ->
                Text("Nichts gefunden. Unter Anfragen kannst du es bestellen.", color = HK.Muted, modifier = Modifier.padding(16.dp))
        }
        LazyVerticalGrid(
            columns = GridCells.Adaptive(104.dp),
            contentPadding = PaddingValues(16.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            items(results, key = { it.key }) { PosterCard(it.poster, it.title, width = null) { onOpen(it.key) } }
        }
    }
}

@Composable
fun SearchField(value: String, onChange: (String) -> Unit, placeholder: String, modifier: Modifier = Modifier) {
    val tv = rememberTvField()
    TextField(
        value = value,
        onValueChange = onChange,
        readOnly = tv.readOnly,
        modifier = modifier.tvField(tv),
        singleLine = true,
        placeholder = { Text(placeholder, color = HK.Muted) },
        leadingIcon = { Icon(Icons.Rounded.Search, null) },
        trailingIcon = {
            if (value.isNotEmpty()) {
                IconButton(onClick = { onChange("") }) { Icon(Icons.Rounded.Close, "Leeren") }
            }
        },
        shape = RoundedCornerShape(8.dp),
        textStyle = MaterialTheme.typography.bodyLarge,
        colors = TextFieldDefaults.colors(
            focusedContainerColor = HK.Surface2,
            unfocusedContainerColor = HK.Surface2,
            focusedIndicatorColor = Color.Transparent,
            unfocusedIndicatorColor = Color.Transparent,
            cursorColor = HK.Accent,
        ),
    )
}

/** Lowercase without accents, so "pokemon" finds "Pokémon". */
private fun fold(s: String): String =
    Normalizer.normalize(s.lowercase(), Normalizer.Form.NFD).replace(Regex("\\p{M}+"), "")
