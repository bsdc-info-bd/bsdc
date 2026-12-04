package bd.info.undal.app.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

/**
 * The rider palette, transcribed from `docs/undal/07-ux-screenshot-analysis.md`.
 *
 * These four values are the brief's; every other colour is derived or neutral. They
 * are duplicated from `packages/shared-ui/src/tokens.css` **deliberately and with a
 * test**: an Android app cannot read a CSS file, and a build step that generated
 * Kotlin from CSS would be a second source that can silently stop being run. Instead
 * `ThemeTokensTest` parses the CSS at test time and fails if the two disagree — the
 * duplication is checked rather than trusted.
 */
object RiderPalette {
    /** The rider's role colour: 12.01:1 against white, recomputed by `ThemeTokensTest`. */
    val role = Color(0xFF1F3C31)
    val surface = Color(0xFFF7F6F3)
    val surfaceAlt = Color(0xFFFFFFFF)
    val ink = Color(0xFF14201B)
    val inkSoft = Color(0xFF4A5A53)
    val neutral = Color(0xFFD2D3CE)

    /** Amber is the *countdown* colour, never a brand colour: it means "act now". */
    val urgent = Color(0xFFB26A00)
    val danger = Color(0xFF9B2C2C)
    val ok = Color(0xFF1F6B45)
}

private val RiderColors = lightColorScheme(
    primary = RiderPalette.role,
    onPrimary = Color.White,
    secondary = RiderPalette.inkSoft,
    onSecondary = Color.White,
    background = RiderPalette.surface,
    onBackground = RiderPalette.ink,
    surface = RiderPalette.surfaceAlt,
    onSurface = RiderPalette.ink,
    surfaceVariant = RiderPalette.surface,
    onSurfaceVariant = RiderPalette.inkSoft,
    error = RiderPalette.danger,
    outline = RiderPalette.neutral,
)

/**
 * Numerals.
 *
 * `FontFamily.Monospace` for money and countdowns, not for prose: a fare that changes
 * width as its digits change is a fare a rider misreads (§6.5), and a countdown that
 * jitters is a countdown that looks broken. Tabular figures are the whole point.
 */
object RiderType {
    val money = TextStyle(
        fontFamily = FontFamily.Monospace,
        fontWeight = FontWeight.SemiBold,
        fontSize = 28.sp,
        letterSpacing = 0.sp,
    )
    val countdown = TextStyle(
        fontFamily = FontFamily.Monospace,
        fontWeight = FontWeight.Bold,
        fontSize = 32.sp,
        letterSpacing = 0.sp,
    )
}

@Composable
fun UndalRiderTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = RiderColors,
        typography = Typography(),
        content = content,
    )
}

/** Dark scheme exists so the app does not flash white in a rider's cab at night. */
internal val DarkRiderColors = darkColorScheme(
    primary = Color(0xFFC2D6CB),
    onPrimary = Color(0xFF14201B),
    background = Color(0xFF0E1714),
    onBackground = Color(0xFFE7EDE9),
    surface = Color(0xFF16211D),
    onSurface = Color(0xFFE7EDE9),
    surfaceVariant = Color(0xFF1D2A25),
    onSurfaceVariant = Color(0xFFB9C6BF),
    error = Color(0xFFF0A0A0),
    outline = Color(0xFF3A4A43),
)
