package app.heimkino.audio

import android.app.PendingIntent
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.ProgressiveMediaSource
import androidx.media3.session.MediaController
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService
import androidx.media3.session.SessionToken
import app.heimkino.HeimkinoApp
import app.heimkino.MainActivity
import app.heimkino.data.Book
import app.heimkino.data.BookChapter
import app.heimkino.data.BooksApi
import app.heimkino.data.Net
import app.heimkino.data.ServerConfig
import com.google.common.util.concurrent.ListenableFuture
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import okhttp3.Request

/** What the audiobook screens show. Positions are seconds in the whole book. */
data class BookState(
    val book: Book? = null,
    val playing: Boolean = false,
    val buffering: Boolean = false,
    val position: Double = 0.0,
    val speed: Float = 1f,
    /** Wall-clock end of the sleep timer (ms), -1 = end of the current chapter, 0 = off. */
    val sleepAt: Long = 0,
    val error: String? = null,
) {
    val chapterIndex: Int
        get() = book?.chapters?.indexOfLast { it.start <= position + 0.25 }?.coerceAtLeast(0) ?: 0
    val chapter: BookChapter? get() = book?.chapters?.getOrNull(chapterIndex)
}

/**
 * The one audiobook player of the app. It lives as long as the process, so listening goes on while the user
 * browses movies, and [BookService] puts it into the notification and on the lock screen.
 */
class BookPlayer(private val context: Context, private val scope: CoroutineScope, private val onReport: (ServerConfig, Book, Double, Boolean?) -> Unit) {
    private val _state = MutableStateFlow(BookState())
    val state: StateFlow<BookState> = _state

    private var cfg: ServerConfig? = null
    private var controller: ListenableFuture<MediaController>? = null
    private var ticker: Job? = null
    private var sleepJob: Job? = null
    private var lastReport = 0L

    /** Request headers (token, profile) are set before every book. */
    private val http = DefaultHttpDataSource.Factory().setAllowCrossProtocolRedirects(true).setConnectTimeoutMs(10_000)

    val player: ExoPlayer by lazy {
        ExoPlayer.Builder(context)
            .setAudioAttributes(AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_SPEECH).build(), true)
            .setHandleAudioBecomingNoisy(true)
            .setSeekBackIncrementMs(30_000)
            .setSeekForwardIncrementMs(30_000)
            .build().also { p ->
                p.addListener(object : Player.Listener {
                    override fun onIsPlayingChanged(isPlaying: Boolean) {
                        update()
                        if (!isPlaying) report()
                    }
                    override fun onPlaybackStateChanged(playbackState: Int) {
                        update()
                        if (playbackState == Player.STATE_ENDED) {
                            _state.value.book?.let { b -> cfg?.let { c -> onReport(c, b, 0.0, true) } }
                        }
                    }
                    override fun onPlayerError(error: androidx.media3.common.PlaybackException) {
                        _state.value = _state.value.copy(error = "Wiedergabe fehlgeschlagen (${error.errorCodeName})", playing = false, buffering = false)
                    }
                })
            }
    }

    private val book get() = _state.value.book

    /** Global position from the playing track. */
    private fun position(): Double {
        val b = book ?: return 0.0
        if (player.mediaItemCount == 0) return _state.value.position
        val t = b.tracks.getOrNull(player.currentMediaItemIndex) ?: return 0.0
        return t.start + player.currentPosition / 1000.0
    }

    private fun update() {
        if (book == null) return
        _state.value = _state.value.copy(
            playing = player.isPlaying,
            buffering = player.playbackState == Player.STATE_BUFFERING,
            position = position(),
            speed = player.playbackParameters.speed,
        )
    }

    /** Starts [b] (with tracks and chapters loaded) at [startSec]. */
    fun play(config: ServerConfig, b: Book, startSec: Double, speed: Float) {
        if (b.tracks.isEmpty()) {
            _state.value = BookState(book = b, error = "Dieses Hörbuch hat keine abspielbaren Dateien.")
            return
        }
        report()
        cfg = config
        http.setDefaultRequestProperties(config.auth)
        val api = BooksApi(config)
        _state.value = BookState(book = b, position = startSec, speed = speed, buffering = true)
        scope.launch {
            val art = coverBytes(config, api.cover(b.cover, 600))
            val meta = MediaMetadata.Builder()
                .setTitle(b.title).setArtist(b.author).setAlbumTitle(b.series.ifBlank { b.title })
                .setIsPlayable(true).setMediaType(MediaMetadata.MEDIA_TYPE_AUDIO_BOOK)
                .apply { if (art != null) setArtworkData(art, MediaMetadata.PICTURE_TYPE_FRONT_COVER) }
                .build()
            val factory = ProgressiveMediaSource.Factory(http)
            val sources = b.tracks.mapIndexed { i, t ->
                factory.createMediaSource(
                    MediaItem.Builder().setUri(api.audioUrl(b.id, t.ino)).setMediaId("${b.id}/$i").setMediaMetadata(meta).build(),
                )
            }
            val start = startSec.coerceIn(0.0, (b.duration - 5).coerceAtLeast(0.0))
            val idx = b.tracks.indexOfLast { it.start <= start }.coerceAtLeast(0)
            player.setMediaSources(sources, idx, ((start - b.tracks[idx].start) * 1000).toLong())
            player.playbackParameters = PlaybackParameters(speed)
            player.prepare()
            player.play()
            connectSession()
            startTicker()
        }
    }

    fun toggle() {
        if (player.isPlaying) player.pause()
        else {
            if (player.playbackState == Player.STATE_ENDED) seekTo(0.0)
            if (player.playbackState == Player.STATE_IDLE) player.prepare()
            player.play()
        }
    }

    fun pause() { if (book != null) player.pause() }

    fun seekTo(sec: Double) {
        val b = book ?: return
        val s = sec.coerceIn(0.0, (b.duration - 1).coerceAtLeast(0.0))
        val idx = b.tracks.indexOfLast { it.start <= s }.coerceAtLeast(0)
        player.seekTo(idx, ((s - b.tracks[idx].start) * 1000).toLong())
        _state.value = _state.value.copy(position = s)
    }

    fun skip(seconds: Double) = seekTo(position() + seconds)

    fun chapter(delta: Int) {
        val b = book ?: return
        val ch = b.chapters
        if (ch.isEmpty()) return
        val st = _state.value.copy(position = position())
        val i = st.chapterIndex
        // "Back" a few seconds into a chapter restarts it, like music players.
        val target = if (delta < 0 && st.position - ch[i].start > 4) i else (i + delta).coerceIn(0, ch.lastIndex)
        seekTo(ch[target].start)
    }

    fun setSpeed(speed: Float) {
        player.playbackParameters = PlaybackParameters(speed)
        _state.value = _state.value.copy(speed = speed)
    }

    /** Sleep timer: minutes > 0, -1 = end of chapter, 0 = off. */
    fun sleep(minutes: Int) {
        sleepJob?.cancel()
        _state.value = _state.value.copy(sleepAt = when { minutes > 0 -> System.currentTimeMillis() + minutes * 60_000L; minutes < 0 -> -1; else -> 0 })
        if (minutes == 0) return
        val chapterEnd = if (minutes < 0) _state.value.chapter?.end ?: 0.0 else 0.0
        sleepJob = scope.launch {
            while (isActive) {
                delay(1000)
                val done = if (minutes > 0) System.currentTimeMillis() >= _state.value.sleepAt else position() >= chapterEnd - 0.5
                if (done) {
                    player.pause()
                    _state.value = _state.value.copy(sleepAt = 0)
                    break
                }
            }
        }
    }

    /** Ends playback and removes the notification. */
    fun stop() {
        report()
        sleepJob?.cancel(); ticker?.cancel()
        player.stop(); player.clearMediaItems()
        controller?.let { MediaController.releaseFuture(it) }
        controller = null
        _state.value = BookState()
    }

    /** Called when the server or profile changes: what plays belongs to someone else. */
    fun reset() { if (book != null) stop() }

    fun clearError() { _state.value = _state.value.copy(error = null) }

    private fun startTicker() {
        ticker?.cancel()
        ticker = scope.launch {
            while (isActive) {
                delay(500)
                update()
                if (player.isPlaying && System.currentTimeMillis() - lastReport > 20_000) report()
            }
        }
    }

    private fun report() {
        val b = book ?: return
        val c = cfg ?: return
        if (player.mediaItemCount == 0) return
        lastReport = System.currentTimeMillis()
        onReport(c, b, position(), null)
    }

    /** Binding a controller starts [BookService], which then shows the media notification while playing. */
    private fun connectSession() {
        if (controller != null) return
        controller = MediaController.Builder(context, SessionToken(context, ComponentName(context, BookService::class.java))).buildAsync()
    }

    private suspend fun coverBytes(config: ServerConfig, url: String?): ByteArray? {
        if (url == null) return null
        return withContext(Dispatchers.IO) {
            withTimeoutOrNull(4000) {
                runCatching {
                    val req = Request.Builder().url(url).apply { config.auth.forEach { (k, v) -> header(k, v) } }.build()
                    Net.client.newCall(req).execute().use { r -> if (r.isSuccessful) r.body.bytes() else null }
                }.getOrNull()
            }
        }
    }
}

/** Keeps audiobooks playing in the background, with notification, lock screen and headset buttons. */
class BookService : MediaSessionService() {
    private var session: MediaSession? = null

    override fun onCreate() {
        super.onCreate()
        val player = (application as HeimkinoApp).container.books.player
        val open = PendingIntent.getActivity(
            this, 0,
            Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        session = MediaSession.Builder(this, player).setSessionActivity(open).build()
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaSession? = session

    override fun onTaskRemoved(rootIntent: Intent?) {
        val p = session?.player
        if (p == null || !p.playWhenReady || p.mediaItemCount == 0) stopSelf()
    }

    override fun onDestroy() {
        // The player belongs to the app (BookPlayer); only the session ends here.
        session?.release()
        session = null
        super.onDestroy()
    }
}
