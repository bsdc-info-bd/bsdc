package bd.info.bsdc.app.core.designsystem

import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp

/**
 * BSDC Light Theme — Material 3 Expressive.
 *
 * The definitive theme entry point for the redesigned BSDC Android app. Wraps the
 * entire composition in a Material 3 [lightColorScheme] built from [BsdcLightColorTokens]
 * and [BsdcLightTypography], plus a [BsdcLightExtendedColors] CompositionLocal for
 * components that need semantic colors beyond the M3 role set.
 *
 * ## Elevation Rules
 *
 *  | Level  | Shadow   | Tonal     | Usage                              |
 *  |--------|----------|-----------|------------------------------------|
 *  | 0      | 0dp      | 0dp       | Flat surfaces, inline items        |
 *  | 1      | 1dp      | 0dp       | Input fields, chips (hairline only)|
 *  | 2      | 2dp      | 1dp       | Cards, sheets (default elevation)  |
 *  | 3      | 4dp      | 2dp       | Modal bottom sheets, dropdowns     |
 *  | 4      | 8dp      | 3dp       | Dialogs, expanded sheets           |
 *  | 5      | 12dp     | 4dp       | Full-screen modals, popups         |
 *
 * Shadows use [BsdcLightColors.ElevationShadow] (14% alpha of Slate 900) for a
 * soft, airy feel — never a hard black drop shadow.
 */

/** CompositionLocal for the resolved extended light color set. */
val LocalBsdcLightColors = staticCompositionLocalOf { BsdcLightExtendedColorsInstance }

/**
 * The Material 3 color scheme for the BSDC Light Theme.
 * Every M3 role is mapped to a BSDC light token — no raw hex in components.
 */
@OptIn(ExperimentalMaterial3Api::class)
val BsdcExpressiveColorScheme = lightColorScheme(
    // ── Primary (Emerald brand) ─────────────────────────────────────────────────
    primary = BsdcLightColors.BrandPrimary,
    onPrimary = BsdcLightColors.TextOnBrand,
    primaryContainer = BsdcLightColors.BrandContainer,
    onPrimaryContainer = BsdcLightColors.BrandOnContainer,

    // ── Secondary (refined, muted emerald for secondary actions) ───────────────
    secondary = BsdcLightColors.BrandPrimaryVariant,
    onSecondary = BsdcLightColors.TextOnBrand,
    secondaryContainer = BsdcLightColors.BrandContainer,
    onSecondaryContainer = BsdcLightColors.BrandOnContainer,

    // ── Tertiary (blue accent for links, info) ─────────────────────────────────
    tertiary = BsdcLightColors.AccentBlue,
    onTertiary = Color.White,
    tertiaryContainer = BsdcLightColors.AccentBlueSoft,
    onTertiaryContainer = BsdcLightColors.AccentBlueOnContainer,

    // ── Background & Surface ────────────────────────────────────────────────────
    background = BsdcLightColors.CanvasBackground,
    onBackground = BsdcLightColors.TextPrimary,

    surface = BsdcLightColors.Surface,
    onSurface = BsdcLightColors.TextPrimary,

    surfaceVariant = BsdcLightColors.SurfaceVariant,
    onSurfaceVariant = BsdcLightColors.TextSecondary,

    surfaceContainer = BsdcLightColors.SurfaceContainer,
    onSurfaceContainer = BsdcLightColors.TextPrimary,

    surfaceContainerLow = BsdcLightColors.SurfaceContainerLow,
    onSurfaceContainerLow = BsdcLightColors.TextPrimary,

    surfaceContainerMedium = BsdcLightColors.SurfaceContainerMedium,
    onSurfaceContainerMedium = BsdcLightColors.TextPrimary,

    surfaceContainerHigh = BsdcLightColors.SurfaceVariant,
    onSurfaceContainerHigh = BsdcLightColors.TextPrimary,

    surfaceTint = BsdcLightColors.BrandPrimary,
    onSurfaceTint = BsdcLightColors.TextOnBrand,

    // ── Outlines & Borders ───────────────────────────────────────────────────────
    outline = BsdcLightColors.BorderDefault,
    outlineVariant = BsdcLightColors.BorderSubtle,

    // ── Error ───────────────────────────────────────────────────────────────────
    error = BsdcLightColors.Error,
    onError = Color.White,
    errorContainer = BsdcLightColors.ErrorSoft,
    onErrorContainer = BsdcLightColors.ErrorOnContainer,

    // ── Scrim ───────────────────────────────────────────────────────────────────
    scrim = BsdcLightColors.Scrim,
)

/**
 * BSDC Light Theme wrapper.
 *
 * This is the single entry point every screen uses. It provides:
 *  - The Material 3 color scheme ([BsdcExpressiveColorScheme])
 *  - The Material 3 typography ([BsdcLightTypography])
 *  - The extended semantic color set via [LocalBsdcLightColors]
 *
 * Language and motion preferences are handled by the existing [BsdcTheme] wrapper
 * at the app-shell level; this theme is purely the visual contract.
 */
@Composable
fun BsdcLightTheme(
    content: @Composable () -> Unit,
) {
    CompositionLocalProvider(
        LocalBsdcLightColors provides BsdcLightExtendedColorsInstance,
    ) {
        MaterialTheme(
            colorScheme = BsdcLightColorScheme,
            typography = BsdcLightTypography,
            content = content,
        )
    }
}

/**
 * Access the resolved extended light colors from within a composable.
 * This is the preferred way for components to reference semantic colors
 * (brand container, tag pairs, code colors, rarity colors) that go beyond
 * the standard M3 role set.
 */
object BsdcLightThemeTokens {
    val colors: BsdcLightExtendedColors
        @Composable
        @ReadOnlyComposable
        get() = LocalBsdcLightColors.current

    val colorScheme: androidx.compose.material3.ColorScheme
        @Composable
        @ReadOnlyComposable
        get() = MaterialTheme.colorScheme

    val typography: androidx.compose.material3.Typography
        @Composable
        @ReadOnlyComposable
        get() = MaterialTheme.typography
}

/**
 * Elevation tokens for the light theme. Components reference these by name
 * so the entire elevation system can be tuned from one place.
 *
 * Each entry returns a pair of [dp] values: (shadowElevation, tonalElevation).
 */
object BsdcLightElevation {
    /** Flat — no shadow, no tonal elevation. Inline items, text. */
    val Flat: Pair<androidx.compose.ui.unit.Dp, androidx.compose.ui.unit.Dp> = 0.dp to 0.dp

    /** Hairline only — input fields, chips, small containers. */
    val Hairline: Pair<androidx.compose.ui.unit.Dp, androidx.compose.ui.unit.Dp> = 1.dp to 0.dp

    /** Default card elevation — 2dp ambient shadow + 1dp tonal. */
    val Card: Pair<androidx.compose.ui.unit.Dp, androidx.compose.ui.unit.Dp> = 2.dp to 1.dp

    /** Elevated card — 4dp ambient shadow + 2dp tonal. */
    val CardElevated: Pair<androidx.compose.ui.unit.Dp, androidx.compose.ui.unit.Dp> = 4.dp to 2.dp

    /** Bottom sheet / dropdown — 8dp ambient + 3dp tonal. */
    val Sheet: Pair<androidx.compose.ui.unit.Dp, androidx.compose.ui.unit.Dp> = 8.dp to 3.dp

    /** Dialog — 12dp ambient + 4dp tonal. */
    val Dialog: Pair<androidx.compose.ui.unit.Dp, androidx.compose.ui.unit.Dp> = 12.dp to 4.dp
}
