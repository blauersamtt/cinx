package app.heimkino.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

/** "system", "dark" or "light", as chosen in the settings. */
enum class ThemeMode(val label: String) { System("System"), Dark("Dunkel"), Light("Hell") }

/**
 * CINX palette, the same as the web app: graphite dark (not pure black) and a light theme.
 * The getters read [light], a Compose state, so every screen recolors when the theme changes.
 */
object HK {
    var light by mutableStateOf(false)

    val Bg get() = if (light) Color(0xFFF3F3F6) else Color(0xFF16171B)
    val Surface get() = if (light) Color(0xFFFFFFFF) else Color(0xFF1F2026)
    val Surface2 get() = if (light) Color(0xFFE6E6EC) else Color(0xFF2A2C33)
    val Line get() = if (light) Color(0x1A14141E) else Color(0x17FFFFFF)
    val Muted get() = if (light) Color(0xFF6A6D78) else Color(0xFF9497A3)
    val Text get() = if (light) Color(0xFF17181C) else Color(0xFFEEEEF1)
    /** Semi-transparent fill for chips and secondary buttons on plain backgrounds. */
    val Chip get() = if (light) Color(0x1414141E) else Color(0x24FFFFFF)
    /** Warm tint at the top of start and profile screens. */
    val Glow get() = if (light) Color(0xFFFBE6DA) else Color(0xFF2E1E16)
    /** Amber for small highlight text; darker on the light theme so it stays readable. */
    val Highlight get() = if (light) Color(0xFFB36A00) else Color(0xFFFFB238)
    val Glut = Color(0xFFFF3D2E)
    val Bernstein = Color(0xFFFFB238)
    val Accent get() = if (light) Color(0xFFE8571C) else Color(0xFFFF6A2B)
    val OnAccent get() = Color(0xFF16171B)
    val Good get() = if (light) Color(0xFF1E9E5A) else Color(0xFF34C77B)
    val Danger get() = if (light) Color(0xFFD93043) else Color(0xFFFF4D5E)
    val Brand get() = androidx.compose.ui.graphics.Brush.linearGradient(listOf(Glut, Bernstein))
}

private val base = Typography()

private val typography = Typography(
    headlineLarge = base.headlineLarge.copy(fontWeight = FontWeight.ExtraBold, letterSpacing = (-0.5).sp),
    headlineMedium = base.headlineMedium.copy(fontWeight = FontWeight.ExtraBold, letterSpacing = (-0.3).sp),
    headlineSmall = base.headlineSmall.copy(fontWeight = FontWeight.ExtraBold),
    titleLarge = base.titleLarge.copy(fontWeight = FontWeight.Bold),
    titleMedium = base.titleMedium.copy(fontWeight = FontWeight.SemiBold),
    labelLarge = base.labelLarge.copy(fontWeight = FontWeight.SemiBold, fontSize = 15.sp),
    bodySmall = TextStyle(fontSize = 12.sp, lineHeight = 16.sp),
)

@Composable
fun HeimkinoTheme(light: Boolean, content: @Composable () -> Unit) {
    if (HK.light != light) HK.light = light
    val colors = if (light) {
        lightColorScheme(
            primary = HK.Accent, onPrimary = HK.OnAccent, secondary = HK.Accent,
            background = HK.Bg, onBackground = HK.Text, surface = HK.Bg, onSurface = HK.Text,
            surfaceVariant = HK.Surface, onSurfaceVariant = HK.Muted,
            surfaceContainer = HK.Surface, surfaceContainerHigh = HK.Surface, surfaceContainerHighest = HK.Surface2,
            surfaceContainerLow = HK.Surface, outline = HK.Line, error = HK.Danger,
        )
    } else {
        darkColorScheme(
            primary = HK.Accent, onPrimary = HK.OnAccent, secondary = HK.Accent,
            background = HK.Bg, onBackground = HK.Text, surface = HK.Bg, onSurface = HK.Text,
            surfaceVariant = HK.Surface, onSurfaceVariant = HK.Muted,
            surfaceContainer = HK.Surface, surfaceContainerHigh = HK.Surface2, surfaceContainerHighest = HK.Surface2,
            surfaceContainerLow = HK.Surface, outline = HK.Line, error = HK.Danger,
        )
    }
    MaterialTheme(colorScheme = colors, typography = typography, content = content)
}
