package app.heimkino.ui

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.content.pm.ActivityInfo
import android.view.View
import androidx.activity.compose.BackHandler
import androidx.annotation.OptIn
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.Tracks
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.PlayerView
import app.heimkino.LocalApp
import app.heimkino.data.Kind
import app.heimkino.data.Library
import app.heimkino.data.Media
import app.heimkino.rememberConfig
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.util.UUID

private tailrec fun Context.findActivity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.findActivity()
    else -> null
}

/**
 * Direct play first: the original file straight from the NAS, decoded on the phone. Audio formats Android
 * cannot decode itself (DTS, TrueHD, ...) are handled by the bundled FFmpeg audio decoder. Only if the phone
 * still cannot play the file, switch once to a live transcode by the Heimkino server (H.264/AAC over HLS).
 */
@OptIn(UnstableApi::class)
@Composable
fun PlayerScreen(id: String, onExit: () -> Unit, onPlayNext: (String) -> Unit) {
    val cfg = rememberConfig()
    val app = LocalApp.current
    val context = LocalContext.current
    val lib = remember(cfg) { Library(cfg) }
    val session = remember { UUID.randomUUID().toString().replace("-", "") }

    var item by remember { mutableStateOf<Media?>(null) }
    var errorText by remember { mutableStateOf<String?>(null) }
    var controlsVisible by remember { mutableStateOf(true) }
    var usingHls by remember { mutableStateOf(false) }
    var startMs by remember { mutableStateOf(0L) }

    val player = remember {
        val http = DefaultHttpDataSource.Factory()
            .setDefaultRequestProperties(cfg.auth)
            .setAllowCrossProtocolRedirects(true)
        val renderers = DefaultRenderersFactory(context)
            .setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_ON)
        ExoPlayer.Builder(context, renderers)
            .setMediaSourceFactory(DefaultMediaSourceFactory(http))
            .build()
            .apply {
                // Bei Direktwiedergabe die Tonspur in der Gerätesprache bevorzugen.
                trackSelectionParameters = trackSelectionParameters.buildUpon()
                    .setPreferredAudioLanguages(java.util.Locale.getDefault().language)
                    .build()
            }
    }

    // Landscape + immersive while the player is open.
    DisposableEffect(Unit) {
        val activity = context.findActivity()
        val window = activity?.window
        // When one episode hands over to the next, the new player starts before the old one is gone:
        // only the last player to leave restores the original orientation.
        if (PlayerOrientation.open++ == 0) PlayerOrientation.previous = activity?.requestedOrientation
        activity?.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
        val insets = window?.let { WindowCompat.getInsetsController(it, it.decorView) }
        insets?.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        insets?.hide(WindowInsetsCompat.Type.systemBars())
        onDispose {
            if (--PlayerOrientation.open == 0) {
                insets?.show(WindowInsetsCompat.Type.systemBars())
                activity?.requestedOrientation = PlayerOrientation.previous ?: ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
            }
        }
    }

    fun durationMs(m: Media?): Long =
        player.duration.takeIf { it != C.TIME_UNSET && it > 0 } ?: ((m?.runtimeMin ?: 0) * 60_000L)

    fun saveProgress() {
        val m = item ?: return
        val pos = player.currentPosition
        val dur = durationMs(m)
        if (pos < 5_000 && !player.isPlaying) return
        app.scope.launch { app.progressStore.update(m, pos, dur) }
    }

    fun switchToHls() {
        val m = item ?: return
        if (usingHls) return
        usingHls = true
        val pos = player.currentPosition.coerceAtLeast(startMs)
        // Release the decoders of the failed direct-play attempt before loading the HLS stream.
        player.stop()
        player.setMediaItem(
            MediaItem.Builder().setUri(lib.hlsUrl(m.kind, m.id, session)).setMimeType(MimeTypes.APPLICATION_M3U8).build(),
            pos,
        )
        player.prepare()
        player.play()
    }

    suspend fun playNext(m: Media) {
        if (m.kind != Kind.Episode) { onExit(); return }
        val next = runCatching {
            val eps = lib.episodes(m.seriesId)
            eps.drop(eps.indexOfFirst { it.id == m.id } + 1).firstOrNull { it.playable && it.season > 0 }
        }.getOrNull()
        if (next != null) onPlayNext(next.key) else onExit()
    }

    var ended by remember { mutableStateOf(false) }
    var hlsRetries by remember { mutableStateOf(0) }
    DisposableEffect(player) {
        val listener = object : Player.Listener {
            override fun onRenderedFirstFrame() {
                if (usingHls) hlsRetries = 0
            }

            override fun onPlayerError(error: PlaybackException) {
                if (!usingHls) { switchToHls(); return }
                // Decoder hiccups (e.g. right after switching) usually go away on a fresh prepare.
                if (hlsRetries < 2) {
                    hlsRetries++
                    val pos = player.currentPosition
                    player.stop()
                    player.seekTo(pos)
                    player.prepare()
                    player.play()
                    return
                }
                errorText = "Wiedergabe fehlgeschlagen: ${error.errorCodeName}\n${error.cause?.message.orEmpty()}"
            }

            override fun onTracksChanged(tracks: Tracks) {
                if (usingHls) return
                fun unsupported(type: Int): Boolean {
                    val groups = tracks.groups.filter { it.type == type }
                    return groups.isNotEmpty() && groups.none { it.isSupported }
                }
                if (unsupported(C.TRACK_TYPE_VIDEO) || unsupported(C.TRACK_TYPE_AUDIO)) switchToHls()
            }

            override fun onPlaybackStateChanged(state: Int) {
                if (state == Player.STATE_ENDED) ended = true
            }

            override fun onIsPlayingChanged(isPlaying: Boolean) {
                if (!isPlaying) saveProgress()
            }
        }
        player.addListener(listener)
        onDispose { player.removeListener(listener) }
    }

    LaunchedEffect(ended) {
        val m = item ?: return@LaunchedEffect
        if (!ended) return@LaunchedEffect
        app.progressStore.update(m, durationMs(m), durationMs(m))
        playNext(m)
    }

    LaunchedEffect(id, lib) {
        val loaded = runCatching { lib.byKey(id) }.getOrElse {
            errorText = "Titel konnte nicht geladen werden: ${it.message}"; return@LaunchedEffect
        }
        item = loaded
        val saved = app.progress.value[loaded.key]
        startMs = if (saved?.resumable == true) saved.positionMs else 0L
        player.setMediaItem(MediaItem.fromUri(lib.streamUrl(loaded.kind, loaded.id)), startMs)
        player.prepare()
        player.playWhenReady = true
        // Keep "continue watching" current (locally on this phone).
        while (true) {
            delay(10_000)
            if (player.isPlaying) saveProgress()
        }
    }

    DisposableEffect(Unit) {
        onDispose {
            if (!ended) saveProgress()
            if (usingHls) app.scope.launch { lib.stopTranscode(session) }
            player.release()
        }
    }

    BackHandler(onBack = onExit)

    // Remote control: route keys to the PlayerView if it does not hold the focus (Back stays with the app).
    var playerView by remember { mutableStateOf<PlayerView?>(null) }
    DisposableEffect(playerView) {
        val v = playerView
        val handler: (android.view.KeyEvent) -> Boolean = handler@{ e ->
            if (v == null || e.keyCode == android.view.KeyEvent.KEYCODE_BACK) return@handler false
            // Like other TV players: left/right with hidden controls jump 10 s right away.
            val jump = when (e.keyCode) {
                android.view.KeyEvent.KEYCODE_DPAD_LEFT -> -10_000L
                android.view.KeyEvent.KEYCODE_DPAD_RIGHT -> 10_000L
                else -> 0L
            }
            if (jump != 0L && !v.isControllerFullyVisible) {
                if (e.action == android.view.KeyEvent.ACTION_DOWN) {
                    player.seekTo((player.currentPosition + jump).coerceAtLeast(0))
                    v.showController()
                }
                return@handler true
            }
            if (v.hasFocus()) return@handler false
            v.requestFocus()
            v.dispatchKeyEvent(e)
        }
        PlayerKeys.handler = handler
        onDispose { if (PlayerKeys.handler === handler) PlayerKeys.handler = null }
    }

    Box(Modifier.fillMaxSize().background(Color.Black)) {
        AndroidView(
            factory = { ctx ->
                PlayerView(ctx).apply {
                    this.player = player
                    keepScreenOn = true
                    setShowSubtitleButton(true)
                    setShowNextButton(false)
                    setShowPreviousButton(false)
                    // TV remote / keyboard: the player view must hold focus to get arrow, OK and media keys.
                    isFocusable = true
                    post { requestFocus() }
                    playerView = this
                    setControllerVisibilityListener(
                        PlayerView.ControllerVisibilityListener { v -> controlsVisible = v == View.VISIBLE },
                    )
                }
            },
            modifier = Modifier.fillMaxSize(),
        )
        AnimatedVisibility(controlsVisible, enter = fadeIn(), exit = fadeOut()) {
            Row(
                Modifier
                    .fillMaxWidth()
                    .background(Brush.verticalGradient(listOf(Color.Black.copy(alpha = 0.7f), Color.Transparent)))
                    .padding(horizontal = 8.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                IconButton(onClick = onExit) { Icon(Icons.AutoMirrored.Rounded.ArrowBack, "Zurück", tint = Color.White) }
                val title = item?.let { i ->
                    if (i.kind == Kind.Episode) "${i.seriesTitle} · ${i.episodeLabel} ${i.title}" else i.title
                }.orEmpty()
                Text(title, style = MaterialTheme.typography.titleMedium, color = Color.White, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (usingHls) {
                    Text(
                        "  · vom Server umgewandelt",
                        style = MaterialTheme.typography.bodySmall,
                        color = HK.Muted,
                    )
                }
            }
        }
        errorText?.let {
            Text(
                it,
                color = Color.White,
                modifier = Modifier.align(Alignment.Center).background(Color.Black.copy(alpha = 0.7f)).padding(16.dp),
            )
        }
    }
}

/** Set while a player is on screen; MainActivity offers it every key first. */
object PlayerKeys {
    var handler: ((android.view.KeyEvent) -> Boolean)? = null
}

/** Shared across player instances so back-to-back episodes keep landscape. */
private object PlayerOrientation {
    var open = 0
    var previous: Int? = null
}
