package app.heimkino.ui

import androidx.compose.foundation.layout.size

import androidx.compose.runtime.LaunchedEffect

import androidx.compose.material3.CircularProgressIndicator

import androidx.compose.ui.platform.LocalContext

import app.heimkino.data.FoundServer

import app.heimkino.data.Discovery

import app.heimkino.data.Reach

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.Delete
import androidx.compose.material.icons.rounded.Dns
import androidx.compose.material.icons.rounded.Edit
import androidx.compose.material.icons.rounded.Favorite
import androidx.compose.material.icons.rounded.SwitchAccount
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.heimkino.LocalApp
import app.heimkino.data.Library
import app.heimkino.data.ServerConfig
import app.heimkino.data.hostOf
import app.heimkino.data.isPairingCode
import app.heimkino.data.loadProfiles
import app.heimkino.data.normalizeServerUrl
import app.heimkino.data.pairToken
import app.heimkino.data.serverInfo
import kotlinx.coroutines.launch

/** Servers (add, edit, remove, switch) and a few facts about the app. */
@Composable
fun SettingsScreen(onBack: () -> Unit, onProfiles: () -> Unit = {}) {
    val app = LocalApp.current
    val state by app.state.collectAsState()
    val scope = rememberCoroutineScope()
    val servers = state?.servers.orEmpty()
    val active = state?.active
    val context = androidx.compose.ui.platform.LocalContext.current
    val version = remember { runCatching { context.packageManager.getPackageInfo(context.packageName, 0).versionName }.getOrNull().orEmpty() }

    // null = list; a ServerConfig (id blank for a new one) = editor.
    var editing by remember { mutableStateOf<ServerConfig?>(if (servers.isEmpty() && state != null) ServerConfig() else null) }
    var confirmDelete by remember { mutableStateOf<String?>(null) }

    val edit = editing
    if (edit != null) {
        BackHandler { editing = null }
        val firstServer = remember(edit) { servers.isEmpty() }
        ServerEditor(edit, onCancel = { editing = null }) { saved ->
            editing = null
            when {
                // First server: back to the start screen, which asks "Wer schaut?" by itself when needed.
                firstServer -> onBack()
                // Another shared server: go straight to "Wer schaut?".
                saved.shared && saved.profileKey.isBlank() -> onProfiles()
            }
        }
        return
    }

    Column(
        Modifier
            .fillMaxSize()
            .statusBarsPadding()
            .verticalScroll(rememberScrollState())
            .padding(bottom = 32.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(4.dp)) {
            IconButton(onClick = onBack, modifier = Modifier.focusRing(CircleShape)) { Icon(Icons.AutoMirrored.Rounded.ArrowBack, "Zurück") }
            Text("Einstellungen", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
            Wordmark(Modifier.padding(end = 16.dp), height = 18.dp)
        }

        SettingsCard("Server", "Jeder Server hat eigene Profile, eigenen Fortschritt und eigene Bibliotheken. Tippe auf einen Server, um zu ihm zu wechseln.") {
            servers.forEachIndexed { i, s ->
                ServerRow(
                    s,
                    active = s.id == active?.id,
                    modifier = if (i == 0) Modifier.tvInitialFocus() else Modifier,
                    onSelect = { scope.launch { app.activate(s.id) } },
                    onEdit = { editing = s },
                    onDelete = { confirmDelete = s.id },
                )
                if (confirmDelete == s.id) {
                    Row(Modifier.fillMaxWidth().padding(start = 8.dp, bottom = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text("„${s.displayName}“ entfernen?", style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1f))
                        SecondaryButton("Abbrechen", null) { confirmDelete = null }
                        PrimaryButton("Entfernen", Icons.Rounded.Delete) {
                            confirmDelete = null
                            scope.launch { app.removeServer(s.id) }
                        }
                    }
                }
            }
            Spacer(Modifier.height(4.dp))
            SecondaryButton("Server hinzufügen", Icons.Rounded.Add, if (app.isTv) Modifier else Modifier.fillMaxWidth()) { editing = ServerConfig() }
        }

        if (active != null && active.shared && active.hasServer) {
            SettingsCard("Profil", if (active.profileName.isBlank()) "Noch kein Profil gewählt" else "Auf „${active.displayName}“ schaut gerade ${active.profileName}.") {
                SecondaryButton("Profil wechseln", Icons.Rounded.SwitchAccount, if (app.isTv) Modifier else Modifier.fillMaxWidth(), onClick = onProfiles)
            }
        }

        SettingsCard("Darstellung", "Hell, Dunkel (Graphit) oder wie das System eingestellt ist.") {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                ThemeMode.entries.forEach { m ->
                    val key = m.name.lowercase()
                    Pill(m.label, selected = (state?.theme ?: "system") == key) { scope.launch { app.setTheme(key) } }
                }
            }
        }

        if (app.isTv) {
            SettingsCard("Grösse auf dem TV", "Automatisch passt die Oberfläche an die Auflösung an, auf jedem Bildschirm bis 120 Zoll gleich. Weiter weg sitzen: grösser; mehr auf einmal sehen: kleiner.") {
                androidx.compose.foundation.layout.FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    TV_SIZES.forEach { (f, label) ->
                        Pill(label, selected = (state?.tvScale ?: 0f) == f) { scope.launch { app.setTvScale(f) } }
                    }
                }
            }
        }

        Text(
            "Keine Konten, keine Cloud, kein Tracking. Die App spricht nur mit deinen eigenen Servern; was du schaust, " +
                "speichert der Server pro Profil. Für unterwegs: Tailscale/WireGuard statt offener Ports.\n" +
                "CINX $version · Gerätename: ${app.deviceName}",
            style = MaterialTheme.typography.bodySmall,
            color = HK.Muted,
            modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
        )
        ZerokoolLine(Modifier.padding(start = 12.dp, end = 16.dp, bottom = 16.dp).navigationBarsPadding())
    }
}

/** "CINX ist freie Software (AGPL-3.0)" and "Made with ♥ by zerokool.ch"; opens zerokool.ch (where a browser exists). */
@Composable
fun ZerokoolLine(modifier: Modifier = Modifier) {
    val uri = androidx.compose.ui.platform.LocalUriHandler.current
    val small = MaterialTheme.typography.bodySmall
    Column(
        modifier
            .focusRing(RoundedCornerShape(8.dp), 1f)
            .clip(RoundedCornerShape(8.dp))
            .clickable { runCatching { uri.openUri("https://zerokool.ch") } }
            .padding(vertical = 6.dp, horizontal = 4.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Text("CINX ist freie Software (AGPL-3.0)", style = small, color = HK.Muted)
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("Made with ", style = small, color = HK.Muted)
            Icon(Icons.Rounded.Favorite, "Liebe", tint = androidx.compose.ui.graphics.Color(0xFFFF4D5E), modifier = Modifier.size(14.dp))
            Text(" by ", style = small, color = HK.Muted)
            androidx.compose.foundation.Image(
                androidx.compose.ui.res.painterResource(app.heimkino.R.drawable.ic_zerokool), null,
                modifier = Modifier.size(16.dp).clip(RoundedCornerShape(4.dp)),
            )
            Text(
                " zerokool.ch",
                style = small.copy(fontFamily = androidx.compose.ui.text.font.FontFamily.Monospace, fontWeight = FontWeight.SemiBold),
                color = MaterialTheme.colorScheme.onBackground,
            )
        }
    }
}

@Composable
private fun ServerRow(s: ServerConfig, active: Boolean, modifier: Modifier, onSelect: () -> Unit, onEdit: () -> Unit, onDelete: () -> Unit) {
    Row(
        Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Row(
            modifier
                .weight(1f)
                .focusRing(RoundedCornerShape(10.dp), zoom = 1.02f)
                .clip(RoundedCornerShape(10.dp))
                .background(HK.Surface2)
                .clickable(onClick = onSelect)
                .padding(horizontal = 12.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(if (active) Icons.Rounded.CheckCircle else Icons.Rounded.Dns, null, tint = if (active) HK.Accent else HK.Muted)
            Column(Modifier.padding(start = 12.dp).weight(1f)) {
                Text(s.displayName, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                // Which address is in use right now (home network or the second one, e.g. Tailscale).
                val switches by Reach.changes.collectAsState()
                val viaAlt = remember(switches, s.serverUrl, s.altUrl) { s.altUrl.isNotBlank() && Reach.usingAlt(normalizeServerUrl(s.serverUrl)) }
                val sub = listOfNotNull(
                    when {
                        s.altUrl.isBlank() -> s.serverUrl.trim()
                        viaAlt -> "Unterwegs: ${s.altUrl.trim()}"
                        else -> "Zuhause: ${s.serverUrl.trim()} (+ unterwegs)"
                    },
                    s.profileName.takeIf { it.isNotBlank() }?.let { "Profil: $it" + if (!s.shared) " (fest)" else "" },
                    if (active) "aktiv" else null,
                ).joinToString(" · ")
                Text(sub, style = MaterialTheme.typography.bodySmall, color = HK.Muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            if (s.profileName.isNotBlank()) Avatar(s.profileName, s.profileColor, 28.dp)
        }
        IconButton(onClick = onEdit, modifier = Modifier.focusRing(CircleShape)) { Icon(Icons.Rounded.Edit, "Bearbeiten") }
        IconButton(onClick = onDelete, modifier = Modifier.focusRing(CircleShape)) { Icon(Icons.Rounded.Delete, "Entfernen", tint = HK.Danger) }
    }
}

/** Add or edit a server: name, address, pairing code (or token). Pairs and tests before saving. */
@Composable
private fun ServerEditor(initial: ServerConfig, onCancel: () -> Unit, onSaved: (ServerConfig) -> Unit) {
    val app = LocalApp.current
    val scope = rememberCoroutineScope()
    val isNew = initial.id.isBlank()
    var name by remember { mutableStateOf(initial.name) }
    var url by remember { mutableStateOf(initial.serverUrl) }
    var alt by remember { mutableStateOf(initial.altUrl) }
    var code by remember { mutableStateOf("") }
    var status by remember { mutableStateOf<Pair<Boolean, String>?>(null) }
    var busy by remember { mutableStateOf(false) }
    // "Server suchen": a new server starts with a search of the home network, so nobody has to type the address.
    val ctx = LocalContext.current
    var found by remember { mutableStateOf<List<FoundServer>?>(null) }
    var searching by remember { mutableStateOf(false) }
    fun search() {
        if (searching) return
        scope.launch {
            searching = true
            found = runCatching { Discovery.scan(ctx) }.getOrDefault(emptyList())
            searching = false
        }
    }
    LaunchedEffect(Unit) { if (isNew) search() }

    fun save() {
        if (busy) return
        scope.launch {
            busy = true
            status = true to "Verbinde …"
            url = normalizeServerUrl(url)
            alt = normalizeServerUrl(alt)
            // Both addresses are known before the first request, so pairing works from home and from outside.
            Reach.register(url, alt)
            runCatching {
                var token = initial.token
                val sameServer = url == normalizeServerUrl(initial.serverUrl)
                when {
                    // A 6-digit pairing code is exchanged once for this device's own token.
                    isPairingCode(code) -> token = pairToken(url, code, app.deviceName)
                    code.isNotBlank() -> token = code.trim()
                    !sameServer || token.isBlank() -> error("Gib den Kopplungscode ein (im Browser unter http://SERVER-IP:8787/admin).")
                }
                val keepProfile = sameServer && token == initial.token
                val draft = initial.copy(
                    name = name.trim().ifBlank { hostOf(url) },
                    serverUrl = url,
                    altUrl = alt,
                    token = token,
                    profileKey = if (keepProfile) initial.profileKey else "",
                    profileId = if (keepProfile) initial.profileId else "",
                    profileName = if (keepProfile) initial.profileName else "",
                    profileColor = if (keepProfile) initial.profileColor else "",
                )
                // /api/profiles works before a profile is chosen and proves the token is valid.
                val profiles = loadProfiles(draft)
                val info = if (profiles.required && !keepProfile) null else runCatching { serverInfo(draft) }.getOrNull()
                Triple(draft, profiles, info)
            }.onSuccess { (draft, profiles, info) ->
                val c = draft.copy(
                    radarr = info?.radarr ?: draft.radarr, sonarr = info?.sonarr ?: draft.sonarr, sab = info?.sab ?: draft.sab,
                    shared = profiles.shared,
                )
                app.saveServer(c, activate = true)
                Library.invalidate()
                status = true to if (info != null) {
                    val parts = listOf("Radarr" to info.radarr, "Sonarr" to info.sonarr, "SABnzbd" to info.sab)
                        .joinToString("  ") { (n, ok) -> if (ok) "$n ✓" else "$n –" }
                    "Verbunden (Server ${info.version}). $parts"
                } else {
                    "Verbunden. Wähle jetzt, wer schaut."
                }
                busy = false
                onSaved(c)
            }.onFailure {
                busy = false
                status = false to (it.message ?: "Fehler")
            }
        }
    }

    Column(
        Modifier
            .fillMaxSize()
            .statusBarsPadding()
            .imePadding()
            .verticalScroll(rememberScrollState())
            .padding(bottom = 32.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(4.dp)) {
            IconButton(onClick = onCancel, modifier = Modifier.focusRing(CircleShape)) { Icon(Icons.AutoMirrored.Rounded.ArrowBack, "Zurück") }
            Text(if (isNew) "Server hinzufügen" else "Server bearbeiten", style = MaterialTheme.typography.headlineSmall)
        }
        SettingsCard(
            "Im Heimnetz gefunden",
            if (searching) "Suche CINX-Server im WLAN …" else "Tippe auf einen Server, dann fehlt nur noch der Kopplungscode.",
        ) {
            val list = found.orEmpty()
            if (searching) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    CircularProgressIndicator(Modifier.size(20.dp), color = HK.Accent, strokeWidth = 2.dp)
                    Text("Das dauert ein paar Sekunden.", style = MaterialTheme.typography.bodyMedium, color = HK.Muted)
                }
            } else if (found != null && list.isEmpty()) {
                Text(
                    "Kein Server gefunden. Ist das Gerät im selben WLAN wie der Server? Sonst die Adresse unten eintippen.",
                    style = MaterialTheme.typography.bodyMedium, color = HK.Muted,
                )
            }
            list.forEach { f ->
                val chosen = normalizeServerUrl(url) == f.url
                Row(
                    Modifier
                        .fillMaxWidth()
                        .focusRing(RoundedCornerShape(10.dp), zoom = 1.02f)
                        .clip(RoundedCornerShape(10.dp))
                        .background(if (chosen) HK.Accent.copy(alpha = 0.12f) else HK.Surface2)
                        .border(1.dp, if (chosen) HK.Accent.copy(alpha = 0.6f) else HK.Line, RoundedCornerShape(10.dp))
                        .clickable {
                            url = f.url
                            if (alt.isBlank() && f.tailscale != null) alt = f.tailscale
                            status = true to "Adresse übernommen. Jetzt den Kopplungscode eingeben."
                        }
                        .padding(horizontal = 12.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(if (chosen) Icons.Rounded.CheckCircle else Icons.Rounded.Dns, null, tint = if (chosen) HK.Accent else HK.Muted)
                    Column(Modifier.padding(start = 12.dp).weight(1f)) {
                        Text("CINX · ${f.ip}", style = MaterialTheme.typography.titleMedium)
                        val sub = listOfNotNull(
                            f.version.takeIf { it.isNotBlank() }?.let { "Version $it" },
                            f.tailscale?.let { "Tailscale: ${hostOf(it)}" },
                        ).joinToString(" · ")
                        if (sub.isNotBlank()) Text(sub, style = MaterialTheme.typography.bodySmall, color = HK.Muted)
                    }
                }
            }
            if (!searching) SecondaryButton(if (found == null) "Server suchen" else "Neu suchen", null, Modifier.fillMaxWidth()) { search() }
        }
        SettingsCard(
            "CINX-Server",
            "Läuft als Container auf deinem NAS. Den Kopplungscode erzeugst du im Browser unter http://SERVER-IP:8787/admin",
        ) {
            Field("Adresse zuhause (lokale IP)", url, "http://192.168.1.10:8787", initialFocus = true) { url = it }
            Field("Adresse unterwegs (Tailscale, optional)", alt, "http://nas.dein-tailnet.ts.net:8787 oder 100.x.y.z:8787") { alt = it }
            Text(
                "Mit beiden Adressen wechselt CINX selbst: zuhause die lokale, sonst die Tailscale-Adresse. Auch mitten im Film.",
                style = MaterialTheme.typography.bodySmall, color = HK.Muted,
            )
            Field("Name (optional)", name, if (url.isNotBlank()) hostOf(url) else "z.B. Wohnzimmer-NAS", keyboard = KeyboardType.Text) { name = it }
            Field(
                if (isNew) "Kopplungscode" else "Neuer Kopplungscode (optional)",
                code,
                "6-stelliger Code",
                secret = !isPairingCode(code) && code.length > 8,
                keyboard = KeyboardType.Number,
            ) { code = it }
            StatusLine(status)
        }
        Row(Modifier.padding(horizontal = 16.dp).navigationBarsPadding(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            SecondaryButton("Abbrechen", null, Modifier.weight(1f), onClick = onCancel)
            PrimaryButton(
                if (busy) "Verbinde …" else "Verbinden",
                null,
                Modifier.weight(1f),
                // Stays enabled while busy so the D-pad focus does not jump away.
                enabled = url.isNotBlank() && (code.isNotBlank() || !isNew),
            ) { if (!busy) save() }
        }
    }
}

@Composable
private fun SettingsCard(title: String, subtitle: String, content: @Composable () -> Unit) {
    Column(
        Modifier
            .padding(horizontal = 16.dp, vertical = 8.dp)
            .widthIn(max = 720.dp)
            .fillMaxWidth()
            .background(HK.Surface, RoundedCornerShape(10.dp))
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text(title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
        Text(subtitle, style = MaterialTheme.typography.bodySmall, color = HK.Muted)
        content()
    }
}

@Composable
private fun Field(
    label: String,
    value: String,
    hint: String,
    secret: Boolean = false,
    keyboard: KeyboardType = KeyboardType.Uri,
    initialFocus: Boolean = false,
    onChange: (String) -> Unit,
) {
    val tv = rememberTvField()
    OutlinedTextField(
        value = value,
        readOnly = tv.readOnly,
        onValueChange = onChange,
        label = { Text(label) },
        placeholder = { if (hint.isNotEmpty()) Text(hint, color = HK.Muted) },
        singleLine = true,
        visualTransformation = if (secret) PasswordVisualTransformation() else androidx.compose.ui.text.input.VisualTransformation.None,
        keyboardOptions = KeyboardOptions(keyboardType = if (secret) KeyboardType.Password else keyboard),
        modifier = Modifier.fillMaxWidth().then(if (initialFocus) Modifier.tvInitialFocus() else Modifier).tvField(tv),
        colors = OutlinedTextFieldDefaults.colors(
            focusedBorderColor = HK.Accent,
            unfocusedBorderColor = HK.Line,
            focusedLabelColor = HK.Accent,
            cursorColor = HK.Accent,
        ),
    )
}

@Composable
private fun StatusLine(s: Pair<Boolean, String>?) {
    if (s == null) return
    Text(s.second, color = if (s.first) HK.Good else HK.Danger, style = MaterialTheme.typography.bodySmall)
}
