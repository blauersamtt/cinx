package app.heimkino.data

import android.content.Context
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import kotlinx.serialization.Serializable
import java.util.UUID

/**
 * One CINX server (usually a container on the NAS). That server holds the Radarr/Sonarr/SAB keys, so the app
 * only knows an address, its own device token and the chosen profile. Stored only in the app's private storage.
 */
@Serializable
data class ServerConfig(
    val id: String = "",
    val name: String = "",
    val serverUrl: String = "",
    /** Second address of the same server, e.g. its Tailscale name or IP for when the phone is not at home. */
    val altUrl: String = "",
    val token: String = "",
    /** Signed profile key from POST /api/profile, sent as X-Profile on shared devices. */
    val profileKey: String = "",
    val profileId: String = "",
    val profileName: String = "",
    val profileColor: String = "",
    val profilePin: Boolean = false,
    val kids: Boolean = false,
    val canRequest: Boolean = true,
    /** Shared device ("Wer schaut?") or fixed to one profile. */
    val shared: Boolean = true,
    // What the server reported on the last successful connection.
    val radarr: Boolean = false,
    val sonarr: Boolean = false,
    val sab: Boolean = false,
    val audiobooks: Boolean = false,
    /** "", "rmab" or "prowlarr". */
    val bookRequests: String = "",
) {
    val hasServer get() = serverUrl.isNotBlank() && token.isNotBlank()
    val hasRadarr get() = hasServer && radarr
    val hasSonarr get() = hasServer && sonarr
    val hasSab get() = hasServer && sab && canRequest
    val hasBooks get() = hasServer && audiobooks
    /** The address that works right now: home network, or [altUrl] when the home one does not answer. */
    val base: String
        get() {
            val p = serverUrl.base()
            Reach.register(p, altUrl.base())
            return Reach.active(p)
        }
    /** True for a URL on either address of this server. */
    fun owns(url: String): Boolean = listOf(serverUrl.base(), altUrl.base()).any { it.isNotBlank() && url.startsWith(it) }
    val auth: Map<String, String>
        get() = buildMap {
            put("Authorization", "Bearer ${token.trim().headerSafe()}")
            if (profileKey.isNotBlank()) put("X-Profile", profileKey.headerSafe())
        }
    val displayName get() = name.ifBlank { hostOf(serverUrl) }
}

@Serializable
data class AppState(
    val deviceId: String = "",
    val servers: List<ServerConfig> = emptyList(),
    val activeId: String = "",
    /** "serverId|profileId" pairs that already got the old on-device watch progress. */
    val progressUploaded: List<String> = emptyList(),
    /** "system", "dark" or "light". */
    val theme: String = "system",
    /** Playback speed for audiobooks. */
    val bookSpeed: Float = 1f,
    /** TV only: size of the UI, 0 = automatic (scaled from the resolution), else a factor like 1.15. */
    val tvScale: Float = 0f,
) {
    val active: ServerConfig? get() = servers.firstOrNull { it.id == activeId } ?: servers.firstOrNull()
}

/** Shape of the single-server config up to 0.3.x. */
@Serializable
private data class LegacyConfig(val serverUrl: String = "", val token: String = "", val radarr: Boolean = false, val sonarr: Boolean = false, val sab: Boolean = false)

fun hostOf(url: String): String =
    url.trim().substringAfter("://").substringBefore('/').substringBefore(':').ifBlank { url.trim() }

private val Context.store by preferencesDataStore(name = "heimkino")
private val CONFIG = stringPreferencesKey("config")
private val STATE = stringPreferencesKey("state")

class ConfigStore(private val context: Context) {
    val state: Flow<AppState> = context.store.data.map { decode(it) }

    private fun decode(prefs: androidx.datastore.preferences.core.Preferences): AppState =
        prefs[STATE]?.let { runCatching { Net.json.decodeFromString(AppState.serializer(), it) }.getOrNull() }
            ?: migrate(prefs[CONFIG])

    /** Turns the old single server into the first entry of the list. */
    private fun migrate(raw: String?): AppState {
        val old = raw?.let { runCatching { Net.json.decodeFromString(LegacyConfig.serializer(), it) }.getOrNull() }
        if (old == null || old.serverUrl.isBlank() || old.token.isBlank()) return AppState()
        val id = UUID.randomUUID().toString()
        val s = ServerConfig(
            id = id, name = hostOf(old.serverUrl), serverUrl = old.serverUrl, token = old.token,
            radarr = old.radarr, sonarr = old.sonarr, sab = old.sab,
        )
        return AppState(servers = listOf(s), activeId = id)
    }

    suspend fun update(f: (AppState) -> AppState) {
        context.store.edit { prefs -> prefs[STATE] = Net.json.encodeToString(AppState.serializer(), f(decode(prefs))) }
    }
}
