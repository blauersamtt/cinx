package app.heimkino.ui

import androidx.compose.animation.core.AnimationSpec
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.gestures.BringIntoViewSpec
import androidx.compose.foundation.gestures.LocalBringIntoViewSpec
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import kotlin.math.max

/** Width of the TV screen in dp the layout is made for. */
const val TV_WIDTH_DP = 1120f

/** Size steps for the TV, saved as AppState.tvScale (0 = automatic). */
val TV_SIZES = listOf(0f to "Automatisch", 0.85f to "Kleiner", 1.15f to "Grösser", 1.3f to "Sehr gross")

/**
 * TVs and TV boxes report very different densities for the same picture: 1080p at xhdpi gives 960 dp, at tvdpi
 * 1440 dp (everything tiny), some 4K boxes 640 dp (everything huge). The TV layout is made for a [TV_WIDTH_DP] wide
 * screen (a bit more than Android's 960 dp, which made phone-sized text and buttons look clumsy on a big screen), so it is scaled to that from the real resolution, whatever density the box claims. A 40-inch and a
 * 120-inch screen then show the same picture, just bigger; [factor] nudges it (more on screen or bigger text).
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun TvScaled(enabled: Boolean, factor: Float, content: @Composable () -> Unit) {
    if (!enabled) { content(); return }
    val conf = LocalConfiguration.current
    val ctx = LocalContext.current
    val cur = LocalDensity.current
    val density = remember(conf, factor, cur) {
        val dm = ctx.resources.displayMetrics
        val longPx = max(dm.widthPixels, dm.heightPixels).toFloat()
        if (longPx <= 0f) cur.density else longPx / TV_WIDTH_DP * (if (factor > 0f) factor else 1f)
    }
    CompositionLocalProvider(
        LocalDensity provides Density(density, cur.fontScale),
        LocalBringIntoViewSpec provides TvColumnSpec,
    ) { content() }
}

/** Screen size in the dp the UI uses right now (also when [TvScaled] changed the density). */
@Composable
fun rememberScreenDp(): DpSize {
    val conf = LocalConfiguration.current
    val ctx = LocalContext.current
    val d = LocalDensity.current.density
    return remember(conf, d) {
        val ratio = ctx.resources.displayMetrics.density / d
        DpSize((conf.screenWidthDp * ratio).dp, (conf.screenHeightDp * ratio).dp)
    }
}

private val tvScroll: AnimationSpec<Float> = tween(durationMillis = 260, easing = FastOutSlowInEasing)

/**
 * Vertical lists on the TV: the focused row moves to about a third from the top in one calm move, instead of
 * the list creeping along the bottom edge one press at a time. Rows already well in view do not move at all.
 */
@OptIn(ExperimentalFoundationApi::class)
@Suppress("DEPRECATION", "OVERRIDE_DEPRECATION")
val TvColumnSpec = object : BringIntoViewSpec {
    override val scrollAnimationSpec: AnimationSpec<Float> = tvScroll
    override fun calculateScrollDistance(offset: Float, size: Float, containerSize: Float): Float {
        if (offset >= containerSize * 0.1f && offset + size <= containerSize * 0.85f) return 0f
        if (size >= containerSize) return offset
        return offset - containerSize * 0.3f
    }
}

/**
 * Rows on the TV: cards that are well in view never move (so stepping down into a row does not shift it).
 * At the edges the row glides by one card and always keeps part of the next card visible, so it is clear
 * that there is more.
 */
@OptIn(ExperimentalFoundationApi::class)
@Suppress("DEPRECATION", "OVERRIDE_DEPRECATION")
val TvRowSpec = object : BringIntoViewSpec {
    override val scrollAnimationSpec: AnimationSpec<Float> = tvScroll
    override fun calculateScrollDistance(offset: Float, size: Float, containerSize: Float): Float {
        val start = containerSize * 0.04f
        val end = containerSize - minOf(size * 0.6f, containerSize * 0.15f)
        return when {
            size >= end - start -> offset - start
            offset < start -> offset - start
            offset + size > end -> offset + size - end
            else -> 0f
        }
    }
}

/** Gives a horizontal row the TV row behaviour (does nothing on phones). */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun TvRow(tv: Boolean, content: @Composable () -> Unit) {
    if (!tv) { content(); return }
    CompositionLocalProvider(LocalBringIntoViewSpec provides TvRowSpec) { content() }
}

/** A LazyRow that glides like a TV row on the TV (see [TvRowSpec]) and behaves normally on phones. */
@Composable
fun HkLazyRow(
    modifier: androidx.compose.ui.Modifier = androidx.compose.ui.Modifier,
    contentPadding: androidx.compose.foundation.layout.PaddingValues = androidx.compose.foundation.layout.PaddingValues(0.dp),
    horizontalArrangement: androidx.compose.foundation.layout.Arrangement.Horizontal = androidx.compose.foundation.layout.Arrangement.Start,
    content: androidx.compose.foundation.lazy.LazyListScope.() -> Unit,
) {
    TvRow(rememberIsTv()) {
        androidx.compose.foundation.lazy.LazyRow(
            modifier,
            contentPadding = contentPadding,
            horizontalArrangement = horizontalArrangement,
            content = content,
        )
    }
}
