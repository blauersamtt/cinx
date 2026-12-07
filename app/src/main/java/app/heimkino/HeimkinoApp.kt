package app.heimkino

import android.app.Application
import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.staticCompositionLocalOf
import app.heimkino.data.ConfigStore
import app.heimkino.data.Net
import app.heimkino.data.Progress
import app.heimkino.data.ProgressStore
import app.heimkino.data.ServerConfig
import coil3.ImageLoader
import coil3.PlatformContext
import coil3.SingletonImageLoader
import coil3.network.okhttp.OkHttpNetworkFetcherFactory
import coil3.request.crossfade
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import java.util.UUID

class HeimkinoApp : Application(), SingletonImageLoader.Factory {
    lateinit var container: AppContainer
        private set

    override fun onCreate() {
        super.onCreate()
        container = AppContainer(this)
    }

    /** Images (posters, artwork, thumbnails) come from the own server and need the token. */
    override fun newImageLoader(context: PlatformContext): ImageLoader {
        val client = Net.client.newBuilder()
            .addInterceptor { chain ->
                val req = chain.request()
                val cfg = container.config.value
                val authed = if (cfg != null && cfg.hasServer && req.url.toString().startsWith(cfg.base)) {
                    req.newBuilder().apply { cfg.auth.forEach { (k, v) -> header(k, v) } }.build()
                } else {
                    req
                }
                chain.proceed(authed)
            }
            .build()
        return ImageLoader.Builder(context)
            .components { add(OkHttpNetworkFetcherFactory(callFactory = { client })) }
            .crossfade(true)
            .build()
    }
}

/** App-wide state: saved server config, local watch progress, and a scope that outlives single screens. */
class AppContainer(context: Context) {
    private val store = ConfigStore(context.applicationContext)
    val progressStore = ProgressStore(context.applicationContext)
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    val config: StateFlow<ServerConfig?> = store.config.stateIn(scope, SharingStarted.Eagerly, null)
    val progress: StateFlow<Map<String, Progress>> = progressStore.all.stateIn(scope, SharingStarted.Eagerly, emptyMap())

    init {
        scope.launch {
            val current = store.config.first()
            if (current.deviceId.isBlank()) store.save(current.copy(deviceId = UUID.randomUUID().toString()))
        }
    }

    suspend fun save(config: ServerConfig) = store.save(config)
}

val LocalApp = staticCompositionLocalOf<AppContainer> { error("AppContainer missing") }

@Composable
fun rememberConfig(): ServerConfig {
    val config by LocalApp.current.config.collectAsState()
    return config ?: ServerConfig()
}

@Composable
fun rememberProgress(): Map<String, Progress> {
    val progress by LocalApp.current.progress.collectAsState()
    return progress
}
