package app.heimkino.ui

import androidx.compose.foundation.background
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import app.heimkino.LocalApp
import app.heimkino.data.Library
import app.heimkino.data.ServerConfig
import app.heimkino.data.isPairingCode
import app.heimkino.data.pairToken
import app.heimkino.data.serverInfo
import app.heimkino.rememberConfig
import kotlinx.coroutines.launch

@Composable
fun SettingsScreen(onBack: () -> Unit) {
    val app = LocalApp.current
    val saved = rememberConfig()
    val scope = rememberCoroutineScope()

    var draft by remember(saved.deviceId) { mutableStateOf(saved) }
    var status by remember { mutableStateOf<Pair<Boolean, String>?>(null) }

    fun connect(thenBack: Boolean) {
        scope.launch {
            status = true to "Verbinde …"
            runCatching {
                // A 6-digit pairing code is exchanged once for the real token.
                if (isPairingCode(draft.token)) draft = draft.copy(token = pairToken(draft.serverUrl, draft.token))
                serverInfo(draft.serverUrl, draft.token)
            }
                .onSuccess { info ->
                    val c = draft.copy(radarr = info.radarr, sonarr = info.sonarr, sab = info.sab)
                    draft = c
                    app.save(c)
                    Library.invalidate()
                    val parts = listOf("Radarr" to info.radarr, "Sonarr" to info.sonarr, "SABnzbd" to info.sab)
                        .joinToString("  ") { (n, ok) -> if (ok) "$n ✓" else "$n –" }
                    val hw = if (info.hwaccel == "none") "Software" else info.hwaccel.uppercase()
                    status = true to "Verbunden (Server ${info.version}). $parts · Umwandlung: $hw"
                    if (thenBack) onBack()
                }
                .onFailure { status = false to (it.message ?: "Fehler") }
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
            IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Rounded.ArrowBack, "Zurück") }
            Text("Einstellungen", style = MaterialTheme.typography.headlineSmall)
        }

        Card("Heimkino-Server", "Läuft als Container auf deinem NAS. Den Kopplungscode erzeugst du im Browser unter http://SERVER-IP:8787/admin") {
            Field("Server-Adresse", draft.serverUrl, "http://192.168.1.10:8787") { draft = draft.copy(serverUrl = it) }
            Field(
                "Kopplungscode oder Token",
                draft.token,
                "6-stelliger Code",
                secret = !isPairingCode(draft.token) && draft.token.length > 8,
                keyboard = KeyboardType.Number,
            ) { draft = draft.copy(token = it) }
            TextButton(onClick = { connect(thenBack = false) }) { Text("Verbindung testen", color = HK.Accent) }
            StatusLine(status)
        }

        Card("Profil", "Nur für die Begrüssung auf der Startseite") {
            Field("Name", draft.profileName, "z.B. Alex", keyboard = KeyboardType.Text) { draft = draft.copy(profileName = it) }
        }

        Text(
            "Keine Konten, keine Cloud, kein Tracking. Die App spricht nur mit deinem eigenen Server; " +
                "was du schaust, wird nur auf diesem Gerät gespeichert. Für unterwegs: Tailscale/WireGuard statt offener Ports.",
            style = MaterialTheme.typography.bodySmall,
            color = HK.Muted,
            modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
        )

        PrimaryButton(
            "Speichern",
            null,
            Modifier.fillMaxWidth().padding(horizontal = 16.dp).navigationBarsPadding(),
            enabled = draft.serverUrl.isNotBlank() && draft.token.isNotBlank(),
        ) { connect(thenBack = true) }
        if (saved.hasServer) {
            Spacer(Modifier.height(8.dp))
            SecondaryButton("Server trennen", null, Modifier.fillMaxWidth().padding(horizontal = 16.dp)) {
                val c = ServerConfig(deviceId = saved.deviceId, profileName = saved.profileName)
                draft = c
                status = null
                scope.launch { app.save(c); Library.invalidate() }
            }
        }
    }
}

@Composable
private fun Card(title: String, subtitle: String, content: @Composable () -> Unit) {
    Column(
        Modifier
            .padding(16.dp)
            .fillMaxWidth()
            .background(HK.Surface, RoundedCornerShape(12.dp))
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text(title, style = MaterialTheme.typography.titleLarge)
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
        modifier = Modifier.fillMaxWidth().tvField(tv),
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
