package app.heimkino.ui

import app.heimkino.data.Cast
import app.heimkino.data.Net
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
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.foundation.layout.width
import androidx.compose.material3.TextButton
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.Stop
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
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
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
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.PlayerView
import android.net.Uri
import androidx.media3.common.TrackSelectionOverride
import app.heimkino.LocalApp
import app.heimkino.PlayChoice
import app.heimkino.data.label
import app.heimkino.data.unreachableText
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
 * still cannot play the file, switch once to a live transcode by the CINX server (H.264/AAC over HLS).
 * The audio track and subtitle chosen on the detail page are used for both; progress goes to the server.
 */
@OptIn(UnstableApi::class)
@Composable
fun PlayerScreen(id: String, onExit: () -> Unit, onPlayNext: (String) -> Unit) {
    val cfg = rememberConfig()
    val app = LocalApp.current
    val context = LocalContext.current
    val lib = remember { Library(cfg) }
    val session = remember { UUID.randomUUID().toString().replace("-", "") }
    // Picked on the detail page; "von vorne" is a one-shot flag.
    val initialChoice = remember(id) {
        val c = app.playChoices[id]
        // One-shot flags: "von vorne" and the start point of a title handed over from another device.
        if (c != null && (c.fromStart || c.startMs != null)) app.playChoices[id] = c.copy(fromStart = false, startMs = null)
        c
    }
    var choice by remember { mutableStateOf(initialChoice) }
    var audioApplied by remember { mutableStateOf(false) }
    var subApplied by remember { mutableStateOf(false) }

    var item by remember { mutableStateOf<Media?>(null) }
    var errorText by remember { mutableStateOf<String?>(null) }
    var controlsVisible by remember { mutableStateOf(true) }
    var usingHls by remember { mutableStateOf(false) }
    var startMs by remember { mutableStateOf(0L) }

    val player = remember {
        // Through the app's own client: when the home address stops answering mid-film, it continues over Tailscale.
        val http = OkHttpDataSource.Factory(Net.client)
            .setDefaultRequestProperties(cfg.auth)
        val renderers = DefaultRenderersFactory(context)
            .setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_ON)
        ExoPlayer.Builder(context, renderers)
            .setMediaSourceFactory(DefaultMediaSourceFactory(http))
            .build()
            .apply {
                // Bei Direktwiedergabe die gewählte Tonspur bzw. die Gerätesprache bevorzugen.
                val c = initialChoice
                trackSelectionParameters = trackSelectionParameters.buildUpon()
                    .setPreferredAudioLanguages(*listOf(c?.audioLang.orEmpty(), java.util.Locale.getDefault().language).filter { it.isNotBlank() && it != "und" }.toTypedArray())
                    .apply {
                        if (c?.subId != null || c?.subLang?.isNotBlank() == true) {
                            setPreferredTextLanguages(*listOf(c.subLang).filter { it.isNotBlank() && it != "und" }.toTypedArray())
                            setIgnoredTextSelectionFlags(0)
                        } else {
                            // Untertitel "Aus": only forced subtitles may show up by themselves.
                            setIgnoredTextSelectionFlags(C.SELECTION_FLAG_DEFAULT)
                        }
                    }
                    .build()
            }
    }

    fun mediaItem(uri: String, hls: Boolean): MediaItem {
        val m = item
        val c = choice
        val b = MediaItem.Builder().setUri(uri)
        if (hls) b.setMimeType(MimeTypes.APPLICATION_M3U8)
        if (m != null && c?.subId != null) {
            b.setSubtitleConfigurations(
                listOf(
                    MediaItem.SubtitleConfiguration.Builder(Uri.parse(lib.subsUrl(m.kind, m.id, c.subId)))
                        .setMimeType(MimeTypes.TEXT_VTT)
                        .setLanguage(c.subLang.takeIf { it.isNotBlank() && it != "und" })
                        .setLabel(c.subLabel.ifBlank { "Untertitel" })
                        .setId("cinx-${c.subId}")
                        .setSelectionFlags(C.SELECTION_FLAG_DEFAULT)
                        .build(),
                ),
            )
        }
        return b.build()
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

    var lastSaved by remember { mutableStateOf(-1L) }
    fun saveProgress() {
        val m = item ?: return
        val pos = player.currentPosition
        val dur = durationMs(m)
        if (pos < 5_000 && !player.isPlaying) return
        if (kotlin.math.abs(pos - lastSaved) < 2_000) return
        lastSaved = pos
        app.report(m, pos, dur)
    }

    fun switchToHls() {
        val m = item ?: return
        if (usingHls) return
        usingHls = true
        val pos = player.currentPosition.coerceAtLeast(startMs)
        // Release the decoders of the failed direct-play attempt before loading the HLS stream.
        player.stop()
        subApplied = false
        player.setMediaItem(mediaItem(lib.hlsUrl(m.kind, m.id, session, choice?.audio), hls = true), pos)
        player.prepare()
        player.play()
    }

    suspend fun playNext(m: Media) {
        if (m.kind != Kind.Episode) { onExit(); return }
        val next = runCatching {
            val eps = lib.episodes(m.seriesId)
            eps.drop(eps.indexOfFirst { it.id == m.id } + 1).firstOrNull { it.playable && it.season > 0 }
        }.getOrNull()
        if (next != null) {
            val c = choice
            if (c != null) app.playChoices[next.key] = PlayChoice(audioLang = c.audioLang, subLang = if (c.subId != null) c.subLang else "")
            onPlayNext(next.key)
        } else onExit()
    }

    /**
     * Direct play: select the audio stream picked on the detail page (n-th audio track of the file) and make sure
     * the side-loaded subtitle is the one shown. HLS already carries only the chosen audio (?audio=).
     */
    fun applyChoice(tracks: Tracks) {
        val c = choice ?: return
        var params = player.trackSelectionParameters
        var changed = false
        if (!audioApplied && !usingHls && c.audio != null) {
            val audioGroups = tracks.groups.filter { it.type == C.TRACK_TYPE_AUDIO }
            if (audioGroups.isNotEmpty()) {
                audioApplied = true
                val g = audioGroups.getOrNull(c.audio)
                    ?: audioGroups.firstOrNull { c.audioLang.isNotBlank() && it.getTrackFormat(0).language?.startsWith(c.audioLang.take(2)) == true }
                if (g != null && g.isSupported) {
                    params = params.buildUpon().setOverrideForType(TrackSelectionOverride(g.mediaTrackGroup, 0)).build()
                    changed = true
                }
            }
        }
        if (!subApplied && c.subId != null) {
            val textGroups = tracks.groups.filter { it.type == C.TRACK_TYPE_TEXT }
            val g = textGroups.firstOrNull { grp -> grp.getTrackFormat(0).id?.endsWith("cinx-${c.subId}") == true }
            if (g != null) {
                subApplied = true
                if (!g.isSelected) {
                    params = params.buildUpon().setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false)
                        .setOverrideForType(TrackSelectionOverride(g.mediaTrackGroup, 0)).build()
                    changed = true
                }
            }
        }
        if (changed) player.trackSelectionParameters = params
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
                errorText = if (isNetworkError(error)) unreachableText(cfg.base)
                else "Wiedergabe fehlgeschlagen: ${error.errorCodeName}\n${error.cause?.message.orEmpty()}"
            }

            override fun onTracksChanged(tracks: Tracks) {
                applyChoice(tracks)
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
        app.report(m, durationMs(m), durationMs(m), watched = true)
        playNext(m)
    }

    LaunchedEffect(id, lib) {
        val loaded = runCatching { lib.byKey(id) }.getOrElse {
            errorText = "Titel konnte nicht geladen werden: ${it.message}"; return@LaunchedEffect
        }
        item = loaded
        // Next episode: keep the subtitle language of the previous one.
        val c = choice
        if (c != null && c.subId == null && c.subLang.isNotBlank()) {
            val probe = runCatching { lib.probe(loaded.kind, loaded.id) }.getOrNull()
            val match = probe?.subtitles?.firstOrNull { s -> s.text && s.language == c.subLang && !s.forced }
            choice = c.copy(subId = match?.id, subLabel = match?.label().orEmpty())
        }
        app.refreshProgress()
        val saved = app.progress.value[loaded.key]
        startMs = initialChoice?.startMs
            ?: if (saved?.resumable == true && initialChoice?.fromStart != true) saved.positionMs else 0L
        player.setMediaItem(mediaItem(lib.streamUrl(loaded.kind, loaded.id), hls = false), startMs)
        player.prepare()
        player.playWhenReady = true
        // Keep "Weiterschauen" current on the server (throttled).
        while (true) {
            delay(12_000)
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

    // Remote control: route keys to the PlayerView unless the bar at the top holds the focus (Back stays with the app).
    var playerView by remember { mutableStateOf<PlayerView?>(null) }
    val stopFocus = remember { FocusRequester() }
    var topFocused by remember { mutableStateOf(false) }
    // The bar fades out with the controls: give the focus back, or the next key would go nowhere.
    LaunchedEffect(controlsVisible) { if (!controlsVisible) { topFocused = false; playerView?.requestFocus() } }
    DisposableEffect(playerView) {
        val v = playerView
        val handler: (android.view.KeyEvent) -> Boolean = handler@{ e ->
            if (v == null || e.keyCode == android.view.KeyEvent.KEYCODE_BACK) return@handler false
            if (topFocused) {
                // Left/right/OK belong to the buttons up there; down goes back to the player's own controls.
                v.showController() // keeps both bars on screen while someone is choosing
                if (e.keyCode == android.view.KeyEvent.KEYCODE_DPAD_UP) return@handler true
                if (e.keyCode != android.view.KeyEvent.KEYCODE_DPAD_DOWN) return@handler false
                if (e.action == android.view.KeyEvent.ACTION_DOWN) {
                    (v.findViewById<View>(androidx.media3.ui.R.id.exo_play_pause) ?: v).requestFocus()
                }
                return@handler true
            }
            // Up from the topmost control of the player: to "Beenden" (and from there left to the back arrow).
            if (e.keyCode == android.view.KeyEvent.KEYCODE_DPAD_UP && v.isControllerFullyVisible) {
                val from = v.findFocus()
                val above = if (from == null || from === v) null else android.view.FocusFinder.getInstance().findNextFocus(v, from, View.FOCUS_UP)
                if (above == null) {
                    if (e.action == android.view.KeyEvent.ACTION_DOWN) runCatching { stopFocus.requestFocus() }
                    return@handler true
                }
            }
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
                    styleTimeBar(this)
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
                    .onFocusChanged { topFocused = it.hasFocus }
                    .background(Brush.verticalGradient(listOf(Color.Black.copy(alpha = 0.7f), Color.Transparent)))
                    .padding(horizontal = 8.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                IconButton(onClick = onExit, modifier = Modifier.focusRing(CircleShape)) { Icon(Icons.AutoMirrored.Rounded.ArrowBack, "Zurück", tint = Color.White) }
                val title = item?.let { i ->
                    if (i.kind == Kind.Episode) "${i.seriesTitle} · ${i.episodeLabel} ${i.title}" else i.title
                }.orEmpty()
                Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically) {
                    Text(title, style = MaterialTheme.typography.titleMedium, color = Color.White, maxLines = 1, overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f, fill = false))
                    if (usingHls) {
                        Text(
                            "  · vom Server umgewandelt",
                            style = MaterialTheme.typography.bodySmall,
                            color = HK.Muted,
                            maxLines = 1,
                        )
                    }
                }
                // Hand the title to a TV: it continues there on its own, this device stops and is free again.
                item?.let { m ->
                    CastButton(
                        send = { t ->
                            val audioLang = player.currentTracks.groups
                                .firstOrNull { g -> g.type == C.TRACK_TYPE_AUDIO && g.isSelected }
                                ?.let { g -> (0 until g.length).firstOrNull { g.isTrackSelected(it) }?.let { i -> g.getTrackFormat(i).language } }
                                .orEmpty()
                            val c = choice
                            Cast(cfg).send(
                                target = t.id, kind = if (m.kind == Kind.Movie) "movie" else "episode",
                                key = "${if (m.kind == Kind.Movie) "movie" else "episode"}:${m.id}",
                                title = title, posSec = player.currentPosition.coerceAtLeast(0) / 1000.0,
                                audio = c?.audio, audioLang = audioLang.ifBlank { c?.audioLang.orEmpty() },
                                subId = c?.subId, subLang = c?.subLang.orEmpty(),
                            )
                        },
                        onSent = { saveProgress(); player.pause(); onExit() },
                    )
                }
                // Stop: ends the playback (the position is kept) and leaves the player.
                TextButton(onClick = { player.pause(); onExit() }, modifier = Modifier.focusRequester(stopFocus).focusRing(RoundedCornerShape(50))) {
                    Icon(Icons.Rounded.Stop, null, tint = Color.White)
                    Spacer(Modifier.width(6.dp))
                    Text("Beenden", color = Color.White)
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

/**
 * The time bar of the Media3 controls is all white by default and shows no focus, so on the TV nobody can tell
 * that it is selected. CINX orange for what was played, a dim track, and an orange frame while it has focus.
 */
private fun styleTimeBar(view: PlayerView) {
    val bar = view.findViewById<androidx.media3.ui.DefaultTimeBar>(androidx.media3.ui.R.id.exo_progress) ?: return
    val accent = 0xFFFF6A2B.toInt()
    bar.setPlayedColor(accent)
    bar.setScrubberColor(accent)
    bar.setBufferedColor(0x66FFFFFF)
    bar.setUnplayedColor(0x33FFFFFF)
    bar.background = view.context.getDrawable(app.heimkino.R.drawable.hk_bar_bg)
    bar.setOnFocusChangeListener { _, focused -> bar.setScrubberColor(if (focused) 0xFFFFFFFF.toInt() else accent) }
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

/** Connection problems (server off, other network) as opposed to decoder or format errors. */
private fun isNetworkError(e: Throwable): Boolean {
    var c: Throwable? = e
    while (c != null) {
        if (c is java.net.ConnectException || c is java.net.SocketTimeoutException || c is java.net.UnknownHostException ||
            c is java.net.NoRouteToHostException
        ) return true
        c = c.cause
    }
    return false
}
