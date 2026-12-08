package app.heimkino

import android.app.Application
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.staticCompositionLocalOf
import app.heimkino.data.AppState
import app.heimkino.data.ConfigStore
import app.heimkino.data.LegacyProgressStore
import app.heimkino.data.Library
import app.heimkino.data.Net
import app.heimkino.data.Reach
import app.heimkino.data.Progress
import app.heimkino.data.ProgressRepo
import app.heimkino.data.ProfileInfo
import app.heimkino.data.ServerConfig
import app.heimkino.data.loadProfiles
import app.heimkino.data.serverInfo
import coil3.ImageLoader
import coil3.PlatformContext
import coil3.SingletonImageLoader
import coil3.network.okhttp.OkHttpNetworkFetcherFactory
import coil3.request.crossfade
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.distinctUntilChangedBy
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import java.util.UUID

class HeimkinoApp : Application(), SingletonImageLoader.Factory {
    lateinit var container: AppContainer
        private set

    override fun onCreate() {
        super.onCreate()
        container = AppContainer(this)
    }

    /** Images (posters, artwork, thumbnails) come from the own server and need the token (and profile). */
    override fun newImageLoader(context: PlatformContext): ImageLoader {
        val client = Net.client.newBuilder()
            .addInterceptor { chain ->
                val req = chain.request()
                val cfg = container.config.value
                val authed = if (cfg != null && cfg.hasServer && cfg.owns(req.url.toString())) {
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

/** Audio track and subtitle picked on a detail page, used when that title is played. */
data class PlayChoice(val audio: Int? = null, val audioLang: String = "", val subId: String? = null, val subLang: String = "", val subLabel: String = "", val fromStart: Boolean = false, val startMs: Long? = null)

/**
 * App-wide state: the saved servers, the active one with its profile, the watch progress of that profile
 * (kept in memory, the server is the source of truth) and a scope that outlives single screens.
 */
class AppContainer(context: Context) {
    private val store = ConfigStore(context.applicationContext)
    private val legacyProgress = LegacyProgressStore(context.applicationContext)
    val progressRepo = ProgressRepo()
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    val isTv: Boolean = context.packageManager.hasSystemFeature(PackageManager.FEATURE_LEANBACK)

    val state: StateFlow<AppState?> = store.state.stateIn(scope, SharingStarted.Eagerly, null)
    val config: StateFlow<ServerConfig?> = state.map { it?.active ?: if (it == null) null else ServerConfig() }
        .stateIn(scope, SharingStarted.Eagerly, null)
    val progress: StateFlow<Map<String, Progress>> get() = progressRepo.all

    /** True while the active server needs a profile choice ("Wer schaut?"). */
    val needProfile = MutableStateFlow(false)
    /** The profiles of the active server as last loaded. */
    val profiles = MutableStateFlow<List<ProfileInfo>>(emptyList())

    val playChoices = mutableMapOf<String, PlayChoice>()

    /** Audiobook player; keeps playing across screens and in the background. */
    val books = app.heimkino.audio.BookPlayer(context.applicationContext, scope) { cfg, book, pos, watched ->
        scope.launch { runCatching { progressRepo.reportBook(cfg, book, pos, watched) } }
    }
    val bookProgress: StateFlow<Map<String, Progress>> get() = progressRepo.books

    val deviceName: String = run {
        val model = listOf(Build.MANUFACTURER, Build.MODEL).filter { !it.isNullOrBlank() }.distinct()
            .joinToString(" ").replaceFirstChar { it.uppercase() }.take(48)
        if (isTv) "$model (TV)" else model
    }

    /** Titles handed over from a phone or browser ("Auf TV abspielen"), for the UI to play. TV only. */
    val castRequests = kotlinx.coroutines.flow.MutableSharedFlow<app.heimkino.data.CastCommand>(extraBufferCapacity = 4)
    /** True while the app is on screen; the TV only takes hand-overs then. */
    val foreground = MutableStateFlow(false)

    private var checkJob: Job? = null
    /** True while a chosen profile is being saved; late 428 answers are ignored meanwhile. */
    @Volatile private var choosing = false

    init {
        // A 428 only means "pick a profile" when it came for the profile this device uses now. Answers to
        // requests sent before a profile was chosen (or with an older one) arrive late and must not bring
        // "Wer schaut?" back.
        Net.profileRequired = { sentKey ->
            val cur = config.value
            val fresh = cur != null && sentKey == cur.profileKey.trim()
            if (fresh && !choosing) needProfile.value = true
        }
        if (isTv) listenForCast()
        watchNetwork(context.applicationContext)
        scope.launch {
            // Persist the migrated list (stable ids) and a device id.
            store.update { s -> if (s.deviceId.isBlank()) s.copy(deviceId = UUID.randomUUID().toString()) else s }
            // Whenever the active server or its profile changes: check profiles, refresh info and progress.
            store.state.map { it.active }.distinctUntilChangedBy { it?.let { c -> "${c.id}|${c.token}|${c.profileKey}|${c.serverUrl}" } }
                .collect { cfg -> onActiveChanged(cfg) }
        }
    }

    private fun onActiveChanged(cfg: ServerConfig?) {
        checkJob?.cancel()
        books.reset()
        progressRepo.clear()
        Library.invalidate()
        needProfile.value = false
        if (cfg == null || !cfg.hasServer) return
        checkJob = scope.launch { connect(cfg) }
    }

    /** Asks the server which profile this device acts for; shows "Wer schaut?" when needed. */
    private suspend fun connect(cfg: ServerConfig) {
        val p = runCatching { loadProfiles(cfg) }.getOrNull() ?: return
        profiles.value = p.profiles
        val cur = p.current
        if (!p.shared && cur != null) {
            // Device fixed to one profile.
            updateServer(cfg.id) { it.copy(shared = false, profileKey = "", profileId = cur.id, profileName = cur.name, profileColor = cur.color, kids = cur.kids, canRequest = cur.canRequest) }
        } else if (p.required || cfg.profileKey.isBlank()) {
            if (cfg.shared != p.shared) updateServer(cfg.id) { it.copy(shared = p.shared) }
            needProfile.value = true
            return
        } else if (cur != null) {
            updateServer(cfg.id) { it.copy(shared = true, profileId = cur.id, profileName = cur.name, profileColor = cur.color, profilePin = cur.pin, kids = cur.kids, canRequest = cur.canRequest) }
        }
        afterProfile(config.value?.takeIf { it.id == cfg.id } ?: cfg)
    }

    /**
     * TV: while CINX is open, keep one long request to the server waiting for a hand-over. A hand-over switches
     * to the sender's profile (so the progress lands there) and is then played here on its own.
     */
    @OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)
    /**
     * Home network or on the way: whenever the phone changes network (WLAN, mobile data, Tailscale on/off),
     * check which address of the servers answers, so the next request goes to the right one straight away.
     */
    private fun watchNetwork(ctx: Context) {
        val probe = { scope.launch(Dispatchers.IO) { config.value?.base; runCatching { Reach.probe() } } }
        probe()
        val cm = ctx.getSystemService(android.net.ConnectivityManager::class.java) ?: return
        runCatching {
            cm.registerDefaultNetworkCallback(object : android.net.ConnectivityManager.NetworkCallback() {
                override fun onAvailable(network: android.net.Network) { probe() }
                override fun onLinkPropertiesChanged(network: android.net.Network, lp: android.net.LinkProperties) { probe() }
            })
        }
    }

    private fun listenForCast() {
        scope.launch {
            kotlinx.coroutines.flow.combine(foreground, store.state.map { it.active }) { fg, cfg -> if (fg) cfg else null }
                .distinctUntilChangedBy { it?.let { c -> "${c.id}|${c.token}|${c.serverUrl}" } }
                .collectLatest { cfg ->
                    if (cfg == null || !cfg.hasServer) return@collectLatest
                    val cast = app.heimkino.data.Cast(cfg)
                    while (true) {
                        val cmd = try {
                            cast.waitForCommand()
                        } catch (e: kotlinx.coroutines.CancellationException) {
                            throw e
                        } catch (e: Exception) {
                            delay(if (e is app.heimkino.data.HttpException && e.code in 401..403) 60_000 else 5_000)
                            null
                        }
                        if (cmd != null) scope.launch { takeCast(cmd) }
                    }
                }
        }
    }

    private suspend fun takeCast(cmd: app.heimkino.data.CastCommand) {
        val cfg = config.value ?: return
        val u = cmd.user
        if (cfg.shared && u != null && cmd.profile.isNotBlank() && cfg.profileKey != cmd.profile) {
            profileChosen(cfg, cmd.profile, u)
            // Wait until the new profile is active (the next requests must carry it).
            kotlinx.coroutines.withTimeoutOrNull(5_000) { config.first { it?.profileKey == cmd.profile } }
        }
        needProfile.value = false
        castRequests.emit(cmd)
    }

    /** Called once a profile is known: refresh server info, upload old local progress once, load progress. */
    suspend fun afterProfile(cfg: ServerConfig) {
        runCatching { serverInfo(cfg) }.onSuccess { info ->
            updateServer(cfg.id) {
                it.copy(radarr = info.radarr, sonarr = info.sonarr, sab = info.sab, audiobooks = info.audiobooks, bookRequests = info.bookRequests, canRequest = info.user?.canRequest ?: it.canRequest, kids = info.user?.kids ?: it.kids)
            }
        }
        val pair = "${cfg.id}|${cfg.profileId}"
        val st = store.state.first()
        if (pair !in st.progressUploaded && cfg.profileId.isNotBlank()) {
            val legacy = runCatching { legacyProgress.load() }.getOrDefault(emptyMap())
            if (runCatching { progressRepo.uploadLegacy(cfg, legacy) }.getOrDefault(false)) {
                store.update { it.copy(progressUploaded = (it.progressUploaded + pair).distinct()) }
            }
        }
        runCatching { progressRepo.refresh(cfg) }
    }

    suspend fun refreshProgress() {
        val cfg = config.value ?: return
        if (!cfg.hasServer || needProfile.value) return
        runCatching { progressRepo.refresh(cfg) }
    }

    fun report(media: app.heimkino.data.Media, positionMs: Long, durationMs: Long, watched: Boolean? = null) {
        val cfg = config.value ?: return
        scope.launch { runCatching { progressRepo.report(cfg, media, positionMs, durationMs, watched) } }
    }

    suspend fun updateServer(id: String, f: (ServerConfig) -> ServerConfig) {
        store.update { s -> s.copy(servers = s.servers.map { if (it.id == id) f(it) else it }) }
    }

    /** Adds or replaces a server and makes it the active one. */
    suspend fun saveServer(server: ServerConfig, activate: Boolean = true) {
        val s = if (server.id.isBlank()) server.copy(id = UUID.randomUUID().toString()) else server
        store.update { st ->
            val list = if (st.servers.any { it.id == s.id }) st.servers.map { if (it.id == s.id) s else it } else st.servers + s
            st.copy(servers = list, activeId = if (activate) s.id else st.activeId.ifBlank { s.id })
        }
    }

    suspend fun removeServer(id: String) {
        store.update { st ->
            val list = st.servers.filter { it.id != id }
            st.copy(servers = list, activeId = if (st.activeId == id) list.firstOrNull()?.id.orEmpty() else st.activeId)
        }
    }

    suspend fun setTheme(theme: String) {
        store.update { it.copy(theme = theme) }
    }

    suspend fun setTvScale(scale: Float) {
        store.update { it.copy(tvScale = scale) }
    }

    suspend fun setBookSpeed(speed: Float) {
        store.update { it.copy(bookSpeed = speed) }
    }

    suspend fun activate(id: String) {
        store.update { it.copy(activeId = id) }
    }

    /** Remembers the chosen profile for the active server. */
    suspend fun profileChosen(cfg: ServerConfig, key: String, user: ProfileInfo) {
        choosing = true
        try {
            needProfile.value = false
            updateServer(cfg.id) {
                it.copy(profileKey = key, profileId = user.id, profileName = user.name, profileColor = user.color, profilePin = user.pin, kids = user.kids, canRequest = user.canRequest, shared = true)
            }
        } finally {
            choosing = false
        }
        // onActiveChanged runs because the profile key changed and calls afterProfile.
    }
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
