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
object CustomerPalette {
    /**
     * The customer's role colour: `--u-customer` in `tokens.css`.
     *
     * The design note in `07` §1 is explicit that role identity may never rely on hue
     * alone — partner and rider are two units apart per channel — so this palette
     * carries the burgundy *accent* for money and urgency and uses the customer ink for
     * chrome. A total is burgundy; a button is ink.
     */
    val role = Color(0xFF23302E)

    /** Burgundy: `--u-accent`, 10.27:1 on paper. Money and urgency, never decoration. */
    val accent = Color(0xFF721A26)
    val surface = Color(0xFFF7F6F2)
    val surfaceAlt = Color(0xFFFFFFFF)
    val surfaceSunken = Color(0xFFEFEEE8)
    val ink = Color(0xFF23302E)
    val inkSoft = Color(0xFF5B6360)
    val inkFaint = Color(0xFF8A918E)
    val line = Color(0xFFE2E0D9)
    val lineStrong = Color(0xFFCFCEC6)
    val ok = Color(0xFF1F6B4F)
    val danger = Color(0xFFA32035)

    /**
     * A failed chat bubble's paper. The same pair `warningBg` uses, at the danger hue's
     * tint: the bubble has to read as "this did not send" from across a room, and a red
     * *outline* on white does not. Ink on it stays `danger` (8.9:1).
     */
    val dangerBg = Color(0xFFFBE9EC)
    val warningInk = Color(0xFF6B4A00)
    val warningBg = Color(0xFFFFF4D6)
}

object VendorPalette {
    /**
     * The vendor's role colour: `--u-partner` in `tokens.css`, not an invented one.
     *
     * The design system calls the vendor role *partner*, and a second name for the same
     * colour is how two palettes start. `ThemeTokensTest` compares this against the CSS
     * so the Kotlin copy cannot drift.
     */
    val role = Color(0xFF213D35)
    val surface = Color(0xFFF7F6F3)
    val surfaceAlt = Color(0xFFFFFFFF)
    val surfaceSunken = Color(0xFFEFEEE8)
    val ink = Color(0xFF14201B)
    val inkSoft = Color(0xFF4A5A53)
    val neutral = Color(0xFFCFCEC6)

    /** The accept window's own colours: §5.1's `--u-warning-*` pair, 7.36:1. */
    val warningInk = Color(0xFF6B4A00)
    val warningBg = Color(0xFFFFF4D6)

    val danger = Color(0xFFA32035)
    val ok = Color(0xFF1F6B4F)
}

object RiderPalette {
    /** The rider's role colour: 12.01:1 against white, recomputed by `ThemeTokensTest`. */
    val role = Color(0xFF1F3C31)
    val surface = Color(0xFFF7F6F3)
    val surfaceAlt = Color(0xFFFFFFFF)
    val surfaceSunken = Color(0xFFEFEEE8)
    val ink = Color(0xFF14201B)
    val inkSoft = Color(0xFF4A5A53)
    val neutral = Color(0xFFD2D3CE)

    /** Amber is the *countdown* colour, never a brand colour: it means "act now". */
    val urgent = Color(0xFFB26A00)

    /** The warning pair, same tokens as the other palettes: `--u-warning-*`, 7.36:1. */
    val warningInk = Color(0xFF6B4A00)
    val warningBg = Color(0xFFFFF4D6)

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

private val CustomerColors = lightColorScheme(
    primary = CustomerPalette.role,
    onPrimary = Color.White,
    secondary = CustomerPalette.accent,
    onSecondary = Color.White,
    background = CustomerPalette.surface,
    onBackground = CustomerPalette.ink,
    surface = CustomerPalette.surfaceAlt,
    onSurface = CustomerPalette.ink,
    surfaceVariant = CustomerPalette.surfaceSunken,
    onSurfaceVariant = CustomerPalette.inkSoft,
    error = CustomerPalette.danger,
    outline = CustomerPalette.lineStrong,
)

/**
 * The customer's type.
 *
 * `total` is the one number on the checkout screen that must never be misread, so it is
 * monospace, tabular and large; `price` is the same face at row size. The split exists
 * because a menu price and an order total are different promises.
 */
object CustomerType {
    val total = TextStyle(
        fontFamily = FontFamily.Monospace,
        fontWeight = FontWeight.Bold,
        fontSize = 30.sp,
        letterSpacing = 0.sp,
    )
    val price = TextStyle(
        fontFamily = FontFamily.Monospace,
        fontWeight = FontWeight.SemiBold,
        fontSize = 14.sp,
        letterSpacing = 0.sp,
    )
    val orderNumber = TextStyle(
        fontFamily = FontFamily.Monospace,
        fontWeight = FontWeight.Medium,
        fontSize = 13.sp,
        letterSpacing = 0.sp,
    )
}

@Composable
fun UndalCustomerTheme(content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = CustomerColors, typography = Typography(), content = content)
}

private val VendorColors = lightColorScheme(
    primary = VendorPalette.role,
    onPrimary = Color.White,
    secondary = VendorPalette.inkSoft,
    onSecondary = Color.White,
    background = VendorPalette.surface,
    onBackground = VendorPalette.ink,
    surface = VendorPalette.surfaceAlt,
    onSurface = VendorPalette.ink,
    surfaceVariant = VendorPalette.surface,
    onSurfaceVariant = VendorPalette.inkSoft,
    error = VendorPalette.danger,
    outline = VendorPalette.neutral,
)

/** The vendor's type: the same tabular numerals, for the same reason. */
object VendorType {
    val money = TextStyle(
        fontFamily = FontFamily.Monospace,
        fontWeight = FontWeight.Bold,
        fontSize = 26.sp,
        letterSpacing = 0.sp,
    )
    val countdown = TextStyle(
        fontFamily = FontFamily.Monospace,
        fontWeight = FontWeight.Bold,
        fontSize = 22.sp,
        letterSpacing = 0.sp,
    )

    /** A menu price: money, but read inside a row rather than as the row's headline. */
    val price = TextStyle(
        fontFamily = FontFamily.Monospace,
        fontWeight = FontWeight.SemiBold,
        fontSize = 14.sp,
        letterSpacing = 0.sp,
    )
}

@Composable
fun UndalVendorTheme(content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = VendorColors, typography = Typography(), content = content)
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
