package app.heimkino.ui

import android.app.Activity
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.automirrored.rounded.Backspace
import androidx.compose.material.icons.rounded.Lock
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.heimkino.LocalApp
import app.heimkino.data.ProfileInfo
import app.heimkino.data.ProfilesResponse
import app.heimkino.data.chooseProfile
import app.heimkino.data.loadProfiles
import app.heimkino.data.isUnreachable
import app.heimkino.rememberConfig
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** "Wer schaut?": pick the profile on a shared device, with a 4-digit PIN pad that works with the D-pad. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ProfileScreen(onDone: () -> Unit, onSettings: () -> Unit) {
    val app = LocalApp.current
    val cfg = rememberConfig()
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val tv = rememberIsTv()
    val needProfile by app.needProfile.collectAsState()

    var data by remember { mutableStateOf<ProfilesResponse?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var reload by remember { mutableIntStateOf(0) }
    var pinFor by remember { mutableStateOf<ProfileInfo?>(null) }
    var busy by remember { mutableStateOf(false) }

    LaunchedEffect(cfg.id, cfg.token, reload) {
        if (!cfg.hasServer) return@LaunchedEffect
        error = null
        try {
            data = loadProfiles(cfg)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            error = e.message ?: "Fehler"
        }
    }

    fun leave() {
        if (needProfile || cfg.profileKey.isBlank() && cfg.shared) (context as? Activity)?.finish() else onDone()
    }
    BackHandler { if (pinFor != null) pinFor = null else leave() }

    suspend fun pick(p: ProfileInfo, pin: String?): String? = try {
        busy = true
        val r = chooseProfile(cfg, p.id, pin)
        app.profileChosen(cfg, r.profile, r.user ?: p)
        onDone()
        null
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        e.message ?: "Fehler"
    } finally {
        busy = false
    }

    Box(
        Modifier
            .fillMaxSize()
            .background(Brush.radialGradient(listOf(Color(0xFF2A160F), HK.Bg), radius = 1400f))
            .systemBarsPadding(),
    ) {
        Wordmark(Modifier.padding(24.dp), height = 26.dp)
        val d = data
        when {
            !cfg.hasServer -> CenterMessage("Kein Server", "Richte zuerst einen CINX-Server ein.", "Einstellungen", onSettings)
            d == null && error != null -> CenterMessage(
                if (isUnreachable(error)) "Keine Verbindung" else "Konnte nicht laden", error!!, "Erneut versuchen",
            ) { reload++ }
            d == null -> LoadingBox()
            pinFor != null -> PinPad(pinFor!!, busy, onCancel = { pinFor = null }) { pin -> pick(pinFor!!, pin) }
            else -> Column(
                Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(top = 72.dp, bottom = 24.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Text("Wer schaut?", style = MaterialTheme.typography.headlineLarge, fontSize = if (tv) 40.sp else 32.sp)
                Spacer(Modifier.height(36.dp))
                var pickError by remember { mutableStateOf<String?>(null) }
                val size = if (tv) 132.dp else 96.dp
                FlowRow(
                    Modifier.padding(horizontal = 24.dp),
                    horizontalArrangement = Arrangement.spacedBy(if (tv) 36.dp else 20.dp, Alignment.CenterHorizontally),
                    verticalArrangement = Arrangement.spacedBy(24.dp),
                ) {
                    d.profiles.forEachIndexed { i, p ->
                        ProfileTile(
                            p, size, current = p.id == cfg.profileId && cfg.profileKey.isNotBlank(),
                            modifier = if (i == 0) Modifier.tvInitialFocus() else Modifier,
                        ) {
                            if (busy) return@ProfileTile
                            if (!d.shared) { onDone(); return@ProfileTile }
                            if (p.pin) pinFor = p else scope.launch { pickError = pick(p, null) }
                        }
                    }
                }
                pickError?.let { Text(it, color = HK.Danger, modifier = Modifier.padding(top = 16.dp)) }
                if (!d.shared) {
                    Text(
                        "Dieses Gerät gehört fest zu diesem Profil.",
                        color = HK.Muted, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(top = 20.dp),
                    )
                }
                Spacer(Modifier.height(40.dp))
                Pill("Server: ${cfg.displayName}  ·  wechseln", onClick = onSettings)
            }
        }
    }
}

@Composable
private fun ProfileTile(p: ProfileInfo, size: Dp, current: Boolean, modifier: Modifier = Modifier, onClick: () -> Unit) {
    Column(
        modifier
            .width(size + 28.dp)
            .focusRing(RoundedCornerShape(18.dp), zoom = 1.08f)
            .clip(RoundedCornerShape(18.dp))
            .clickable(onClick = onClick)
            .padding(vertical = 10.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Box {
            Avatar(
                p.name, p.color, size,
                Modifier.then(if (current) Modifier.border(3.dp, HK.Text, CircleShape) else Modifier),
            )
            if (p.pin) {
                Box(
                    Modifier.align(Alignment.BottomEnd).size(size * 0.3f).clip(CircleShape).background(HK.Surface2)
                        .border(2.dp, HK.Bg, CircleShape),
                    contentAlignment = Alignment.Center,
                ) { Icon(Icons.Rounded.Lock, "PIN", tint = HK.Text, modifier = Modifier.size(size * 0.16f)) }
            }
        }
        Spacer(Modifier.height(10.dp))
        Text(p.name, style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center)
        if (p.kids) {
            Spacer(Modifier.height(4.dp))
            Text(
                if (p.maxAge > 0) "Kinder · ab ${p.maxAge}" else "Kinder",
                style = MaterialTheme.typography.labelSmall,
                fontWeight = FontWeight.Bold,
                color = HK.OnAccent,
                modifier = Modifier.background(HK.Bernstein, RoundedCornerShape(50)).padding(horizontal = 8.dp, vertical = 2.dp),
            )
        }
    }
}

/** Four dots and a 3×4 keypad; also takes the number keys of a remote or keyboard. */
@Composable
private fun PinPad(p: ProfileInfo, busy: Boolean, onCancel: () -> Unit, onSubmit: suspend (String) -> String?) {
    var pin by remember(p.id) { mutableStateOf("") }
    var error by remember(p.id) { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    val first = remember { FocusRequester() }

    fun type(d: Char) {
        if (busy || pin.length >= 4) return
        error = null
        pin += d
        if (pin.length == 4) {
            val entered = pin
            scope.launch {
                val e = onSubmit(entered)
                if (e != null) { error = e; delay(250); pin = "" }
            }
        }
    }
    fun back() { if (pin.isNotEmpty()) pin = pin.dropLast(1) }

    LaunchedEffect(p.id) { delay(100); runCatching { first.requestFocus() } }

    Column(
        Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .onPreviewKeyEvent { e ->
                if (e.type != KeyEventType.KeyDown) return@onPreviewKeyEvent false
                val digit = when (e.key) {
                    Key.Zero, Key.NumPad0 -> '0'; Key.One, Key.NumPad1 -> '1'; Key.Two, Key.NumPad2 -> '2'
                    Key.Three, Key.NumPad3 -> '3'; Key.Four, Key.NumPad4 -> '4'; Key.Five, Key.NumPad5 -> '5'
                    Key.Six, Key.NumPad6 -> '6'; Key.Seven, Key.NumPad7 -> '7'; Key.Eight, Key.NumPad8 -> '8'
                    Key.Nine, Key.NumPad9 -> '9'; else -> null
                }
                when {
                    digit != null -> { type(digit); true }
                    e.key == Key.Backspace || e.key == Key.Delete -> { back(); true }
                    else -> false
                }
            }
            .padding(top = 56.dp, bottom = 24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Avatar(p.name, p.color, 72.dp)
        Spacer(Modifier.height(10.dp))
        Text(p.name, style = MaterialTheme.typography.titleLarge)
        Text("PIN eingeben", style = MaterialTheme.typography.bodyMedium, color = HK.Muted)
        Spacer(Modifier.height(18.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
            repeat(4) { i ->
                val filled = i < pin.length
                Box(
                    Modifier.size(16.dp).clip(CircleShape)
                        .background(if (filled) (if (error != null) HK.Danger else HK.Accent) else Color.Transparent)
                        .border(2.dp, if (error != null) HK.Danger else HK.Muted, CircleShape),
                )
            }
        }
        Box(Modifier.height(28.dp), contentAlignment = Alignment.Center) {
            error?.let { Text(it, color = HK.Danger, style = MaterialTheme.typography.bodyMedium) }
        }
        val rows = listOf("123", "456", "789")
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            rows.forEachIndexed { r, row ->
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    row.forEachIndexed { c, d ->
                        PadKey(Modifier.then(if (r == 0 && c == 0) Modifier.focusRequester(first) else Modifier), onClick = { type(d) }) {
                            Text(d.toString(), fontSize = 24.sp, fontWeight = FontWeight.SemiBold)
                        }
                    }
                }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                PadKey(onClick = onCancel) { Icon(Icons.AutoMirrored.Rounded.ArrowBack, "Abbrechen") }
                PadKey(onClick = { type('0') }) { Text("0", fontSize = 24.sp, fontWeight = FontWeight.SemiBold) }
                PadKey(onClick = { back() }) { Icon(Icons.AutoMirrored.Rounded.Backspace, "Löschen") }
            }
        }
    }
}

@Composable
private fun PadKey(modifier: Modifier = Modifier, onClick: () -> Unit, content: @Composable () -> Unit) {
    Box(
        modifier
            .size(width = 76.dp, height = 60.dp)
            .focusRing(RoundedCornerShape(12.dp), zoom = 1.06f)
            .clip(RoundedCornerShape(12.dp))
            .background(HK.Surface2)
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center,
    ) { content() }
}
