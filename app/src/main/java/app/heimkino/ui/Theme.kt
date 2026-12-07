package app.heimkino.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

/** CINX palette (brand/tokens.json): nacht, kohle, schiefer, linie, nebel, licht, glut→bernstein, akzent. */
object HK {
    val Bg = Color(0xFF0B0B10)        // nacht
    val Surface = Color(0xFF15151C)   // kohle
    val Surface2 = Color(0xFF22222C)  // schiefer
    val Line = Color(0x1FFFFFFF)      // linie (12 % Weiß)
    val Muted = Color(0xFF8E8E9C)     // nebel
    val Text = Color(0xFFF4F4F6)      // licht
    val Glut = Color(0xFFFF3D2E)
    val Bernstein = Color(0xFFFFB238)
    val Accent = Color(0xFFFF6A2B)    // akzent; text on it: nacht
    val OnAccent = Bg
    val Good = Color(0xFF34C77B)      // erfolg
    val Danger = Color(0xFFFF4D5E)    // fehler
    val Brand = androidx.compose.ui.graphics.Brush.linearGradient(listOf(Glut, Bernstein))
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
fun HeimkinoTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = darkColorScheme(
            primary = HK.Accent,
            onPrimary = HK.OnAccent,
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
