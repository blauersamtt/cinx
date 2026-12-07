package app.heimkino.data

import android.content.Context
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import kotlinx.serialization.Serializable

/**
 * Connection to the own Heimkino server on the NAS. That server holds the Radarr/Sonarr/SAB keys,
 * so the phone only knows one address and one token. Stored only in the app's private storage.
 */
@Serializable
data class ServerConfig(
    val deviceId: String = "",
    val profileName: String = "",
    val serverUrl: String = "",
    val token: String = "",
    // What the server reported on the last successful connection test.
    val radarr: Boolean = false,
    val sonarr: Boolean = false,
    val sab: Boolean = false,
) {
    val hasServer get() = serverUrl.isNotBlank() && token.isNotBlank()
    val hasRadarr get() = hasServer && radarr
    val hasSonarr get() = hasServer && sonarr
    val hasSab get() = hasServer && sab
    val base get() = serverUrl.base()
    val auth get() = mapOf("Authorization" to "Bearer ${token.trim().headerSafe()}")
}

private val Context.store by preferencesDataStore(name = "heimkino")
private val CONFIG = stringPreferencesKey("config")

class ConfigStore(private val context: Context) {
    val config: Flow<ServerConfig> = context.store.data.map { prefs ->
        prefs[CONFIG]
            ?.let { runCatching { Net.json.decodeFromString(ServerConfig.serializer(), it) }.getOrNull() }
            ?: ServerConfig()
    }

    suspend fun save(config: ServerConfig) {
        context.store.edit { it[CONFIG] = Net.json.encodeToString(ServerConfig.serializer(), config) }
    }
}
