package app.heimkino.ui

import app.heimkino.data.Cast
import app.heimkino.data.CastTarget
import app.heimkino.rememberConfig
import app.heimkino.LocalApp
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.focusable
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Cast
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.Tv
import kotlinx.coroutines.launch
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.draw.blur
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.composed
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage

/**
 * Visible focus for TV remotes and keyboards: orange outline and a slight zoom.
 * Put it before the clickable/focusable modifier.
 */
fun Modifier.focusRing(shape: Shape = RoundedCornerShape(6.dp), zoom: Float = 1.06f): Modifier = composed {
    var focused by remember { mutableStateOf(false) }
    val scale by animateFloatAsState(if (focused) zoom else 1f, label = "focusZoom")
    this
        .onFocusChanged { focused = it.isFocused || it.hasFocus }
        .graphicsLayer { scaleX = scale; scaleY = scale }
        .border(if (focused) 3.dp else 0.dp, if (focused) HK.Accent else Color.Transparent, shape)
}

@Composable
fun PosterCard(
    url: String?,
    title: String,
    modifier: Modifier = Modifier,
    width: Dp? = 112.dp,
    badge: (@Composable BoxScope.() -> Unit)? = null,
    onClick: () -> Unit,
) {
    val sized = if (width != null) modifier.width(width) else modifier.fillMaxWidth()
    Box(
        sized
            .aspectRatio(2f / 3f)
            .focusRing()
            .clip(RoundedCornerShape(6.dp))
            .background(HK.Surface)
            .clickable(onClick = onClick),
    ) {
        Text(
            title,
            Modifier.align(Alignment.Center).padding(8.dp),
            color = HK.Muted,
            style = MaterialTheme.typography.labelMedium,
            textAlign = TextAlign.Center,
            maxLines = 4,
            overflow = TextOverflow.Ellipsis,
        )
        if (url != null) {
            AsyncImage(
                model = url,
                contentDescription = title,
                contentScale = ContentScale.Crop,
                modifier = Modifier.matchParentSize(),
            )
        }
        badge?.invoke(this)
    }
}

@Composable
fun LandscapeCard(
    url: String?,
    title: String,
    subtitle: String?,
    progress: Float?,
    width: Dp = 232.dp,
    onClick: () -> Unit,
) {
    Column(Modifier.width(width).focusRing(zoom = 1.04f).clickable(onClick = onClick).padding(2.dp)) {
        Box(
            Modifier
                .fillMaxWidth()
                .aspectRatio(16f / 9f)
                .clip(RoundedCornerShape(6.dp))
                .background(HK.Surface),
        ) {
            if (url != null) {
                AsyncImage(url, title, contentScale = ContentScale.Crop, modifier = Modifier.matchParentSize())
            }
            PlayBadge(Modifier.align(Alignment.Center))
            if (progress != null && progress > 0f) {
                ThinProgress(progress, Modifier.align(Alignment.BottomCenter).fillMaxWidth())
            }
        }
        Spacer(Modifier.height(6.dp))
        Text(title, style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
        if (subtitle != null) {
            Text(subtitle, style = MaterialTheme.typography.bodySmall, color = HK.Muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

@Composable
fun PlayBadge(modifier: Modifier = Modifier, size: Dp = 40.dp) {
    Box(
        modifier
            .size(size)
            .clip(CircleShape)
            .background(Color.Black.copy(alpha = 0.55f))
            .border(1.5.dp, Color.White.copy(alpha = 0.85f), CircleShape),
        contentAlignment = Alignment.Center,
    ) {
        Icon(Icons.Rounded.PlayArrow, null, tint = Color.White, modifier = Modifier.size(size * 0.6f))
    }
}

@Composable
fun ThinProgress(
    progress: Float,
    modifier: Modifier = Modifier,
    height: Dp = 3.dp,
    color: Color = HK.Accent,
    track: Color = HK.Text.copy(alpha = 0.2f),
) {
    Box(modifier.height(height).clip(RoundedCornerShape(height)).background(track)) {
        Box(Modifier.fillMaxHeight().fillMaxWidth(progress.coerceIn(0f, 1f)).background(color))
    }
}

@Composable
fun Section(title: String, content: LazyListScope.() -> Unit) {
    Column(Modifier.padding(top = 18.dp)) {
        Text(
            title,
            style = MaterialTheme.typography.titleMedium,
            modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
        )
        HkLazyRow(
            contentPadding = PaddingValues(horizontal = 16.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            content = content,
        )
    }
}

@Composable
fun Pill(text: String, selected: Boolean = false, onClick: () -> Unit) {
    Box(
        Modifier
            .clip(CircleShape)
            .background(if (selected) HK.Text.copy(alpha = 0.16f) else Color.Transparent)
            .border(1.dp, HK.Text.copy(alpha = if (selected) 0f else 0.35f), CircleShape)
            .focusRing(CircleShape, 1.04f)
            .clickable(onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 7.dp),
    ) {
        Text(text, style = MaterialTheme.typography.labelLarge, color = HK.Text)
    }
}

@Composable
fun PrimaryButton(text: String, icon: ImageVector?, modifier: Modifier = Modifier, enabled: Boolean = true, onClick: () -> Unit) {
    Button(
        onClick = onClick,
        enabled = enabled,
        modifier = modifier.focusRing(zoom = 1.04f).height(46.dp),
        shape = RoundedCornerShape(6.dp),
        colors = ButtonDefaults.buttonColors(
            containerColor = HK.Accent,
            contentColor = HK.OnAccent,
            disabledContainerColor = HK.Surface2,
            disabledContentColor = HK.Muted,
        ),
    ) {
        if (icon != null) Icon(icon, null, Modifier.size(24.dp))
        Spacer(Modifier.width(6.dp))
        Text(text, style = MaterialTheme.typography.labelLarge)
    }
}

@Composable
fun SecondaryButton(text: String, icon: ImageVector?, modifier: Modifier = Modifier, enabled: Boolean = true, onImage: Boolean = false, onClick: () -> Unit) {
    Button(
        onClick = onClick,
        enabled = enabled,
        modifier = modifier.focusRing(zoom = 1.04f).height(46.dp),
        shape = RoundedCornerShape(6.dp),
        colors = ButtonDefaults.buttonColors(
            containerColor = if (onImage) Color.White.copy(alpha = 0.18f) else HK.Chip,
            contentColor = if (onImage) Color.White else HK.Text,
            disabledContainerColor = HK.Surface2,
            disabledContentColor = HK.Muted,
        ),
    ) {
        if (icon != null) Icon(icon, null, Modifier.size(22.dp))
        Spacer(Modifier.width(6.dp))
        Text(text, style = MaterialTheme.typography.labelLarge)
    }
}

@Composable
fun LoadingBox(modifier: Modifier = Modifier.fillMaxSize()) {
    Box(modifier, contentAlignment = Alignment.Center) {
        CircularProgressIndicator(color = HK.Accent, strokeWidth = 3.dp)
    }
}

@Composable
fun CenterMessage(title: String, body: String, action: String? = null, onAction: () -> Unit = {}) {
    Box(Modifier.fillMaxSize().padding(32.dp), contentAlignment = Alignment.Center) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Text(title, style = MaterialTheme.typography.headlineSmall, textAlign = TextAlign.Center)
            Spacer(Modifier.height(8.dp))
            Text(body, style = MaterialTheme.typography.bodyMedium, color = HK.Muted, textAlign = TextAlign.Center)
            if (action != null) {
                Spacer(Modifier.height(20.dp))
                PrimaryButton(action, null, Modifier.tvInitialFocus(), onClick = onAction)
            }
        }
    }
}

@Composable
fun MetaRow(parts: List<String>, badge: String? = null) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        parts.forEach { Text(it, style = MaterialTheme.typography.bodyMedium, color = HK.Muted) }
        if (badge != null) {
            Text(
                badge,
                style = MaterialTheme.typography.labelSmall,
                color = HK.Text,
                modifier = Modifier
                    .background(HK.Surface2, RoundedCornerShape(3.dp))
                    .padding(horizontal = 5.dp, vertical = 1.dp),
            )
        }
    }
}

fun runtimeLabel(minutes: Int): String =
    if (minutes >= 60) "${minutes / 60} Std. ${minutes % 60} Min." else "$minutes Min."

/**
 * Text fields on a TV. Moving onto a field with the remote must neither pop up the on-screen keyboard (it would
 * grab the OK button) nor trap the focus (a text field eats the arrow keys). So on a TV a field stays read-only
 * until OK is pressed; up/down always move to the neighbouring element. Phones are unaffected.
 */
@androidx.compose.runtime.Stable
class TvField(val tv: Boolean) {
    var editing by mutableStateOf(false)
    val readOnly get() = tv && !editing
}

@Composable
fun rememberTvField(): TvField {
    val ctx = androidx.compose.ui.platform.LocalContext.current
    val field = remember { TvField(ctx.packageManager.hasSystemFeature(android.content.pm.PackageManager.FEATURE_LEANBACK)) }
    val keyboard = androidx.compose.ui.platform.LocalSoftwareKeyboardController.current
    androidx.compose.runtime.LaunchedEffect(field.editing) {
        if (field.editing) { kotlinx.coroutines.delay(60); keyboard?.show() }
    }
    return field
}

fun Modifier.tvField(field: TvField): Modifier = if (!field.tv) this else composed {
    val focus = androidx.compose.ui.platform.LocalFocusManager.current
    onFocusChanged { if (!it.isFocused) field.editing = false }
        .onPreviewKeyEvent { e ->
            val down = e.type == androidx.compose.ui.input.key.KeyEventType.KeyDown
            when (e.key) {
                androidx.compose.ui.input.key.Key.DirectionDown -> { if (down) focus.moveFocus(androidx.compose.ui.focus.FocusDirection.Down); true }
                androidx.compose.ui.input.key.Key.DirectionUp -> { if (down) focus.moveFocus(androidx.compose.ui.focus.FocusDirection.Up); true }
                androidx.compose.ui.input.key.Key.DirectionCenter, androidx.compose.ui.input.key.Key.Enter,
                androidx.compose.ui.input.key.Key.NumPadEnter -> {
                    if (field.editing) false else { if (!down) field.editing = true; true }
                }
                else -> false
            }
        }
}

/**
 * Big header images: on a phone in portrait they keep [ratio]; on wide screens (TV, landscape tablet) the same
 * ratio would fill the whole screen, so the height is capped to a bit over half the screen.
 */
fun Modifier.heroSize(ratio: Float): Modifier = composed {
    val screen = rememberScreenDp()
    if (screen.width > screen.height) fillMaxWidth().height(screen.height * 0.55f)
    else fillMaxWidth().aspectRatio(ratio)
}

/**
 * A 16:9 picture as a header. Where the header is much wider than the picture (TV, tablet), it stands whole on the
 * right and fades to the left into a blurred copy, so no heads are cut off. Otherwise it fills the box, upper part first.
 */
@Composable
fun WideArt(url: String, fade: Color, modifier: Modifier = Modifier, description: String? = null) {
    androidx.compose.foundation.layout.BoxWithConstraints(modifier.clip(androidx.compose.ui.graphics.RectangleShape)) {
        val upper = androidx.compose.ui.BiasAlignment(0f, -0.6f)
        if (maxWidth / maxHeight < 1.95f) {
            AsyncImage(url, description, contentScale = ContentScale.Crop, alignment = upper, modifier = Modifier.fillMaxSize())
        } else {
            AsyncImage(url, null, contentScale = ContentScale.Crop, alpha = 0.35f, modifier = Modifier.fillMaxSize().blur(40.dp))
            Box(Modifier.align(Alignment.CenterEnd).fillMaxHeight().aspectRatio(16f / 9f)) {
                AsyncImage(
                    url, description, contentScale = ContentScale.Crop, alignment = upper,
                    // Fade the picture itself, so the blurred copy shows through.
                    modifier = Modifier.fillMaxSize()
                        .graphicsLayer { compositingStrategy = androidx.compose.ui.graphics.CompositingStrategy.Offscreen }
                        .drawWithContent {
                            drawContent()
                            drawRect(Brush.horizontalGradient(0f to Color.Transparent, 0.35f to Color.Black), blendMode = androidx.compose.ui.graphics.BlendMode.DstIn)
                        },
                )
            }
            Box(Modifier.fillMaxSize().background(Brush.horizontalGradient(0f to fade.copy(alpha = 0.6f), 0.5f to Color.Transparent)))
        }
    }
}

/** On a TV the main button of a screen gets the focus right away, so the remote works without a first "wake" press. */
fun Modifier.tvInitialFocus(): Modifier = composed {
    val ctx = androidx.compose.ui.platform.LocalContext.current
    val tv = remember { ctx.packageManager.hasSystemFeature(android.content.pm.PackageManager.FEATURE_LEANBACK) }
    if (!tv) return@composed this
    val requester = remember { androidx.compose.ui.focus.FocusRequester() }
    var focused by remember { mutableStateOf(false) }
    var done by remember { mutableStateOf(false) }
    val windowFocused = androidx.compose.ui.platform.LocalWindowInfo.current.isWindowFocused
    androidx.compose.runtime.LaunchedEffect(windowFocused) {
        // On a cold start the window gets its focus late: wait for it, then ask until it sticks (once only,
        // so it never pulls the focus away after the user has moved on).
        if (!windowFocused || done) return@LaunchedEffect
        repeat(10) {
            kotlinx.coroutines.delay(150)
            if (focused) { done = true; return@LaunchedEffect }
            runCatching { requester.requestFocus() }
        }
        done = true
    }
    focusRequester(requester).onFocusChanged { if (it.isFocused) focused = true }
}

// ---------------------------------------------------------------- ratings, file details, cast

private fun scoreStyle(s: app.heimkino.data.ScoreSource): Triple<String, Color, Color> = when (s) {
    app.heimkino.data.ScoreSource.Imdb -> Triple("IMDb", Color(0xFFF5C518), Color.Black)
    app.heimkino.data.ScoreSource.RottenTomatoes -> Triple("RT", Color(0xFFFA320A), Color.White)
    app.heimkino.data.ScoreSource.Tmdb -> Triple("TMDB", Color(0xFF01B4E4), Color.Black)
    app.heimkino.data.ScoreSource.Metacritic -> Triple("MC", Color(0xFF66CC33), Color.Black)
    app.heimkino.data.ScoreSource.TvMaze -> Triple("TVmaze", Color(0xFF3C948B), Color.White)
    app.heimkino.data.ScoreSource.Rating -> Triple("★", HK.Accent, Color.Black)
}

/** Rating badges like Plex: [IMDb] 8,3  [RT] 84%  [TMDB] 79% */
@Composable
fun ScoreRow(scores: List<app.heimkino.data.Score>, modifier: Modifier = Modifier) {
    if (scores.isEmpty()) return
    Row(modifier, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
        scores.forEach { s ->
            val (label, bg, fg) = scoreStyle(s.source)
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    label,
                    style = MaterialTheme.typography.labelSmall,
                    fontWeight = androidx.compose.ui.text.font.FontWeight.Black,
                    color = fg,
                    modifier = Modifier.background(bg, RoundedCornerShape(3.dp)).padding(horizontal = 4.dp, vertical = 1.dp),
                )
                Spacer(Modifier.width(5.dp))
                Text(s.text, style = MaterialTheme.typography.bodyMedium, fontWeight = androidx.compose.ui.text.font.FontWeight.SemiBold)
            }
        }
    }
}

/** Two-column facts: "Video   1080p · HEVC". */
@Composable
fun InfoTable(rows: List<Pair<String, String>>, modifier: Modifier = Modifier) {
    val shown = rows.filter { it.second.isNotBlank() }
    if (shown.isEmpty()) return
    Column(modifier, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        shown.forEach { (k, v) ->
            Row {
                Text(k, style = MaterialTheme.typography.bodySmall, color = HK.Muted, modifier = Modifier.width(96.dp))
                Text(v, style = MaterialTheme.typography.bodySmall)
            }
        }
    }
}

/** Horizontal cast list with round photos; a tap (or OK on the remote) opens the person's profile. */
@Composable
fun CastRow(cast: List<app.heimkino.data.CastMember>, horizontalPadding: Dp = 16.dp, onPerson: (String) -> Unit) {
    if (cast.isEmpty()) return
    HkLazyRow(contentPadding = PaddingValues(horizontal = horizontalPadding), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
        items(cast.size) { i ->
            val c = cast[i]
            Column(
                Modifier.width(92.dp).focusRing(RoundedCornerShape(8.dp), zoom = 1.05f).clip(RoundedCornerShape(8.dp))
                    .then(if (c.id.isNotBlank()) Modifier.clickable { onPerson(c.id) } else Modifier.focusable()).padding(4.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Box(Modifier.size(76.dp).clip(CircleShape).background(HK.Surface2), contentAlignment = Alignment.Center) {
                    Text(c.name.split(' ').mapNotNull { it.firstOrNull()?.toString() }.take(2).joinToString(""), color = HK.Muted)
                    if (c.photo != null) {
                        coil3.compose.AsyncImage(c.photo, c.name, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
                    }
                }
                Spacer(Modifier.height(6.dp))
                Text(c.name, style = MaterialTheme.typography.labelMedium, maxLines = 2, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center)
                if (c.role.isNotBlank()) {
                    Text(c.role, style = MaterialTheme.typography.labelSmall, color = HK.Muted, maxLines = 2, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center)
                }
                if (c.guest) {
                    Text(
                        "Gast",
                        style = MaterialTheme.typography.labelSmall,
                        color = HK.Accent,
                        modifier = Modifier.padding(top = 2.dp).border(1.dp, HK.Accent.copy(alpha = 0.6f), RoundedCornerShape(3.dp)).padding(horizontal = 4.dp),
                    )
                }
            }
        }
    }
}

// ---------------------------------------------------------------- brand, avatars

/** "CINX": CIN in licht, the X as the gradient brand mark with the small play triangle cut into it. */
@Composable
fun Wordmark(modifier: Modifier = Modifier, height: Dp = 24.dp) {
    Row(modifier, verticalAlignment = Alignment.CenterVertically) {
        Text(
            "CIN",
            color = HK.Text,
            fontWeight = androidx.compose.ui.text.font.FontWeight.Black,
            fontSize = androidx.compose.ui.unit.TextUnit(height.value * 1.18f, androidx.compose.ui.unit.TextUnitType.Sp),
            letterSpacing = androidx.compose.ui.unit.TextUnit(0.04f, androidx.compose.ui.unit.TextUnitType.Em),
            style = androidx.compose.ui.text.TextStyle(
                platformStyle = androidx.compose.ui.text.PlatformTextStyle(includeFontPadding = false),
            ),
        )
        Spacer(Modifier.width(height * 0.1f))
        BrandMark(Modifier.size(height * 0.86f))
    }
}

/** The X of two round-capped gradient strokes with a dark play triangle in the middle (brand/cinx-mark.svg). */
@Composable
fun BrandMark(modifier: Modifier = Modifier, cut: Color = HK.Bg) {
    androidx.compose.foundation.Canvas(modifier) {
        val h = size.minDimension
        // Mark coordinates (512 box): strokes 140..372, width 92, so the visible extent is 94..418.
        fun u(v: Float) = (v - 94f) / 324f * h
        val stroke = 92f / 324f * h
        val brush = Brush.linearGradient(listOf(HK.Glut, HK.Bernstein), androidx.compose.ui.geometry.Offset.Zero, androidx.compose.ui.geometry.Offset(h, h))
        drawLine(brush, androidx.compose.ui.geometry.Offset(u(140f), u(140f)), androidx.compose.ui.geometry.Offset(u(372f), u(372f)), stroke, androidx.compose.ui.graphics.StrokeCap.Round)
        drawLine(brush, androidx.compose.ui.geometry.Offset(u(372f), u(140f)), androidx.compose.ui.geometry.Offset(u(140f), u(372f)), stroke, androidx.compose.ui.graphics.StrokeCap.Round)
        val tri = androidx.compose.ui.graphics.Path().apply {
            moveTo(u(226f), u(206f)); lineTo(u(314f), u(256f)); lineTo(u(226f), u(306f)); close()
        }
        drawPath(tri, cut)
        drawPath(tri, cut, style = androidx.compose.ui.graphics.drawscope.Stroke(width = 14f / 324f * h, join = androidx.compose.ui.graphics.StrokeJoin.Round))
    }
}

fun parseColor(hex: String?, fallback: Color = HK.Accent): Color = runCatching {
    val h = hex!!.trim().removePrefix("#")
    val v = h.toLong(16)
    when (h.length) {
        6 -> Color(0xFF000000 or v)
        8 -> Color(((v and 0xFF) shl 24) or (v ushr 8))
        else -> fallback
    }
}.getOrDefault(fallback)

fun initials(name: String): String =
    name.trim().split(' ').filter { it.isNotEmpty() }.take(2).joinToString("") { it.first().uppercase() }.ifEmpty { "?" }

/** Round colored avatar with initials (profiles). */
@Composable
fun Avatar(name: String, color: String?, size: Dp, modifier: Modifier = Modifier) {
    val c = parseColor(color)
    Box(
        modifier.size(size).clip(CircleShape).background(Brush.linearGradient(listOf(c, c.copy(alpha = 0.72f).compositeOver(Color.Black)))),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            initials(name),
            color = Color.White,
            fontWeight = androidx.compose.ui.text.font.FontWeight.ExtraBold,
            fontSize = androidx.compose.ui.unit.TextUnit(size.value * 0.36f, androidx.compose.ui.unit.TextUnitType.Sp),
        )
    }
}


@Composable
fun rememberIsTv(): Boolean {
    val ctx = androidx.compose.ui.platform.LocalContext.current
    return remember { ctx.packageManager.hasSystemFeature(android.content.pm.PackageManager.FEATURE_LEANBACK) }
}

/** Landscape / TV layout (wider than high). */
@Composable
fun rememberWide(): Boolean {
    val screen = rememberScreenDp()
    return screen.width > screen.height && screen.width >= 600.dp
}

/**
 * "Auf TV abspielen": lists the CINX TVs that are open right now and hands the title to the chosen one.
 * [send] posts the hand-over (it returns the TV's name); afterwards [onSent] lets the caller stop its own
 * playback, so this device is free again and the TV plays on its own.
 */
@Composable
fun CastButton(
    tint: Color = Color.White,
    send: suspend (CastTarget) -> String,
    onSent: (String) -> Unit,
) {
    val cfg = rememberConfig()
    val app = LocalApp.current
    if (app.isTv || !cfg.hasServer) return
    val ctx = androidx.compose.ui.platform.LocalContext.current
    val scope = androidx.compose.runtime.rememberCoroutineScope()
    var open by remember { mutableStateOf(false) }
    var loading by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var targets by remember { mutableStateOf<List<CastTarget>>(emptyList()) }
    var error by remember { mutableStateOf<String?>(null) }
    fun load() {
        loading = true; error = null
        scope.launch {
            runCatching { Cast(cfg).targets() }
                .onSuccess { targets = it }
                .onFailure { error = it.message ?: "Fernseher konnten nicht geladen werden" }
            loading = false
        }
    }
    androidx.compose.material3.IconButton(onClick = { open = true; load() }) {
        Icon(Icons.Rounded.Cast, "Auf TV abspielen", tint = tint)
    }
    if (!open) return
    androidx.compose.material3.AlertDialog(
        onDismissRequest = { if (!busy) open = false },
        icon = { Icon(Icons.Rounded.Cast, null) },
        title = { Text("Auf TV abspielen") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                when {
                    loading -> Row(verticalAlignment = Alignment.CenterVertically) {
                        CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp)
                        Spacer(Modifier.width(12.dp)); Text("Suche Fernseher …")
                    }
                    targets.isEmpty() && error == null -> Text(
                        "Kein CINX-Fernseher gefunden. Öffne CINX auf dem TV, dann erscheint er hier.",
                        color = HK.Muted,
                    )
                    else -> targets.forEach { t ->
                        Row(
                            Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(HK.Surface2)
                                .clickable(enabled = !busy) {
                                    busy = true; error = null
                                    scope.launch {
                                        runCatching { send(t) }
                                            .onSuccess { name ->
                                                open = false
                                                android.widget.Toast.makeText(ctx, "Läuft jetzt auf ${name.ifBlank { t.name }}", android.widget.Toast.LENGTH_SHORT).show()
                                                onSent(name.ifBlank { t.name })
                                            }
                                            .onFailure { error = it.message ?: "Senden hat nicht geklappt" }
                                        busy = false
                                    }
                                }
                                .padding(horizontal = 14.dp, vertical = 12.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Icon(Icons.Rounded.Tv, null, tint = HK.Accent)
                            Spacer(Modifier.width(12.dp))
                            Text(t.name, modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
                            if (busy) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
                        }
                    }
                }
                error?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall) }
            }
        },
        confirmButton = { androidx.compose.material3.TextButton(onClick = { load() }, enabled = !loading && !busy) { Text("Neu suchen") } },
        dismissButton = { androidx.compose.material3.TextButton(onClick = { open = false }, enabled = !busy) { Text("Abbrechen") } },
    )
}

/**
 * Seen marker on a poster: a check for a watched movie or episode and for a series whose episodes were all
 * watched; "3/10" for a series that is on its way. Nothing for titles not started.
 */
@Composable
fun BoxScope.WatchedMark(m: app.heimkino.data.Media) {
    val progress = app.heimkino.rememberProgress()
    val done: Boolean
    var label: String? = null
    if (m.kind == app.heimkino.data.Kind.Series) {
        val seen = remember(progress, m.id) { progress.values.count { it.watched && it.seriesId == m.id } }
        val total = m.episodeFiles
        done = total > 0 && seen >= total
        if (!done && seen > 0) label = if (total > 0) "$seen/$total" else "$seen"
    } else {
        done = progress[m.key]?.watched == true
    }
    if (done) {
        Box(
            Modifier.align(Alignment.TopEnd).padding(6.dp).size(24.dp).clip(CircleShape).background(HK.Accent),
            contentAlignment = Alignment.Center,
        ) { Icon(androidx.compose.material.icons.Icons.Rounded.Check, "Gesehen", tint = Color.White, modifier = Modifier.size(16.dp)) }
    } else if (label != null) {
        Text(
            label,
            color = Color.White,
            style = MaterialTheme.typography.labelSmall,
            modifier = Modifier.align(Alignment.TopEnd).padding(6.dp).clip(RoundedCornerShape(50)).background(Color.Black.copy(alpha = 0.7f))
                .padding(horizontal = 7.dp, vertical = 2.dp),
        )
    }
}
