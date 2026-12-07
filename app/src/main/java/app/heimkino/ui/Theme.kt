package app.heimkino.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

/** Heimkino palette: streaming-style near-black with a warm amber accent. */
object HK {
    val Bg = Color(0xFF0B0B0E)
    val Surface = Color(0xFF17171C)
    val Surface2 = Color(0xFF24242B)
    val Line = Color(0x29FFFFFF)
    val Accent = Color(0xFFF2A93B)
    val Text = Color(0xFFF4F4F5)
    val Muted = Color(0xFFA1A1AA)
    val Good = Color(0xFF4ADE80)
    val Danger = Color(0xFFF87171)
}

private val base = Typography()

private val typography = Typography(
    headlineLarge = base.headlineLarge.copy(fontWeight = FontWeight.Bold, letterSpacing = (-0.5).sp),
    headlineMedium = base.headlineMedium.copy(fontWeight = FontWeight.Bold, letterSpacing = (-0.3).sp),
    headlineSmall = base.headlineSmall.copy(fontWeight = FontWeight.Bold),
    titleLarge = base.titleLarge.copy(fontWeight = FontWeight.Bold),
    titleMedium = base.titleMedium.copy(fontWeight = FontWeight.SemiBold),
    labelLarge = base.labelLarge.copy(fontWeight = FontWeight.SemiBold, fontSize = 15.sp),
    bodySmall = TextStyle(fontSize = 12.sp, lineHeight = 16.sp),
)

@Composable
fun HeimkinoTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = darkColorScheme(
            primary = HK.Accent,
            onPrimary = Color.Black,
            secondary = HK.Accent,
            background = HK.Bg,
            onBackground = HK.Text,
            surface = HK.Bg,
            onSurface = HK.Text,
            surfaceVariant = HK.Surface,
            onSurfaceVariant = HK.Muted,
            surfaceContainer = HK.Surface,
            surfaceContainerHigh = HK.Surface2,
            surfaceContainerLow = HK.Surface,
            outline = HK.Line,
            error = HK.Danger,
        ),
        typography = typography,
        content = content,
    )
}
