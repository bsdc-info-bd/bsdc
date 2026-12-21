package bd.info.bsdc.app.core.designsystem

import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color

/**
 * Exact BSDC Spatial Emerald 2.0 semantic brand palette synced 1:1 with
 * `main-site/src/styles/base.css` (Light, Dark, and WCAG AAA High-Contrast).
 */
object BsdcPalette {
    val LightBg = Color(0xFFFFFFFF)
    val LightSurface = Color(0xFFF2F7F5)
    val LightSurface2 = Color(0xFFE8F0EC)
    val LightBorder = Color(0xFFD7E3DC)
    val LightText = Color(0xFF10241B)
    val LightTextMuted = Color(0xFF5C6F66)

    val LightGreen900 = Color(0xFF081C15)
    val LightGreen800 = Color(0xFF1B4332)
    val LightGreen700 = Color(0xFF2D6A4F)
    val LightGreen500 = Color(0xFF40916C)
    val LightGreen300 = Color(0xFF74C69D)
    val LightGreen200 = Color(0xFF52B788)

    val LightBlue = Color(0xFF1877F2)
    val LightBlueText = Color(0xFF1461C9)
    val LightBlueFill = Color(0xFF1461C9)
    val LightBlueSoft = Color(0xFFE7F0FE)
    val LightDanger = Color(0xFFD9363E)
    val LightDangerText = Color(0xFFC22B33)
    val LightDangerSoft = Color(0xFFFBE9EA)
    val LightWarn = Color(0xFFE5A50A)
    val LightWarnText = Color(0xFF7A5600)
    val LightWarnSoft = Color(0xFFFDF3D9)
    val LightOnline = Color(0xFF31A24C)
    val ChatOutgoing = Color(0xFF245D44)

    // Tag chips, violet & teal - wash/ink pairs synced with base.css
    // (--bsdc-tag-violet-*, --bsdc-tag-teal-*). Every pair clears 4.5:1.
    val LightTagVioletSoft = Color(0xFFEDE9FE)
    val LightTagViolet = Color(0xFF5B21B6)
    val LightTagTealSoft = Color(0xFFD5F5EF)
    val LightTagTeal = Color(0xFF0F766E)

    val DarkBg = Color(0xFF0B1512)
    val DarkSurface = Color(0xFF101E19)
    val DarkSurface2 = Color(0xFF16281F)
    val DarkBorder = Color(0xFF1F3A2E)
    val DarkText = Color(0xFFE9F2ED)
    val DarkTextMuted = Color(0xFF9DB4A9)

    val DarkGreen900 = Color(0xFFD8F3E6)
    val DarkGreen800 = Color(0xFFB7E4C7)
    val DarkGreen700 = Color(0xFF74C69D)
    val DarkGreen500 = Color(0xFF52B788)
    val DarkGreen300 = Color(0xFF40916C)

    val DarkBlue = Color(0xFF4E9BFF)
    val DarkBlueText = Color(0xFF4E9BFF)
    val DarkBlueSoft = Color(0xFF15263C)
    val DarkDanger = Color(0xFFFF6B70)
    val DarkDangerText = Color(0xFFFF8A8E)
    val DarkDangerSoft = Color(0xFF2A1418)
    val DarkWarn = Color(0xFFF4C04B)
    val DarkWarnText = Color(0xFFF4C04B)
    val DarkWarnSoft = Color(0xFF2A2410)
    val DarkOnline = Color(0xFF42B72A)
    val DarkTagVioletSoft = Color(0xFF241A3F)
    val DarkTagViolet = Color(0xFFC4B5FD)
    val DarkTagTealSoft = Color(0xFF0D2B27)
    val DarkTagTeal = Color(0xFF5EEAD4)

    // WCAG AAA High-Contrast accessible palette (≥7:1 text contrast)
    val HighContrastBg = Color(0xFF020806)
    val HighContrastSurface = Color(0xFF07130F)
    val HighContrastSurface2 = Color(0xFF0F241C)
    val HighContrastBorder = Color(0xFF8BE0B5)
    val HighContrastText = Color(0xFFFFFFFF)
    val HighContrastTextMuted = Color(0xFFD8F3E6)
    val HighContrastPrimary = Color(0xFF8BE0B5)
    val HighContrastOnPrimary = Color(0xFF000F09)
    val HighContrastBlue = Color(0xFF8EC5FF)
    val HighContrastBlueText = Color(0xFFA8D2FF)
    val HighContrastBlueSoft = Color(0xFF0A1F3A)
    val HighContrastDanger = Color(0xFFFF9498)
    val HighContrastDangerText = Color(0xFFFFB3B6)
    val HighContrastDangerSoft = Color(0xFF33080C)
    val HighContrastWarn = Color(0xFFFFE066)
    val HighContrastWarnText = Color(0xFFFFE066)
    val HighContrastWarnSoft = Color(0xFF2E2400)
    val HighContrastOnline = Color(0xFF7AF27A)
    val HighContrastTagVioletSoft = Color(0xFF1C1233)
    val HighContrastTagViolet = Color(0xFFDDD0FF)
    val HighContrastTagTealSoft = Color(0xFF04211D)
    val HighContrastTagTeal = Color(0xFF99F6E4)
}

@Immutable
data class BsdcExtendedColors(
    val surfaceElevated: Color,
    val border: Color,
    val mutedText: Color,
    val brandStrong: Color,
    val brandSoft: Color,
    val accentBlue: Color,
    val accentBlueSoft: Color,
    val danger: Color,
    val dangerSoft: Color,
    val warn: Color,
    val warnSoft: Color,
    val online: Color,
    val chatOutgoing: Color,
    // Tag-chip violet/teal pairs. Defaults are the light theme's, overridden
    // by the dark and high-contrast constructors below.
    val tagViolet: Color = BsdcPalette.LightTagViolet,
    val tagVioletSoft: Color = BsdcPalette.LightTagVioletSoft,
    val tagTeal: Color = BsdcPalette.LightTagTeal,
    val tagTealSoft: Color = BsdcPalette.LightTagTealSoft,
    // Spatial Emerald 2.0 extended depth, glass, specular, aurora & foil tokens
    val glassBg: Color = Color(0xCCF8FCFA),
    val glassBorder: Color = Color(0x2E2D6A4F),
    val specular: Color = Color(0xADFFFFFF),
    val aurora1: Color = Color(0x3852B788),
    val aurora2: Color = Color(0x241461C9),
    val aurora3: Color = Color(0x47B7E4C7),
    val foil1: Color = Color(0xFF1B4332),
    val foil2: Color = Color(0xFF52B788),
    val foil3: Color = Color(0xFF1461C9),
    val isHighContrast: Boolean = false,
)

val LightExtendedColors = BsdcExtendedColors(
    surfaceElevated = BsdcPalette.LightSurface2,
    border = BsdcPalette.LightBorder,
    mutedText = BsdcPalette.LightTextMuted,
    brandStrong = BsdcPalette.LightGreen800,
    brandSoft = BsdcPalette.LightSurface2,
    accentBlue = BsdcPalette.LightBlueText,
    accentBlueSoft = BsdcPalette.LightBlueSoft,
    danger = BsdcPalette.LightDangerText,
    dangerSoft = BsdcPalette.LightDangerSoft,
    warn = BsdcPalette.LightWarnText,
    warnSoft = BsdcPalette.LightWarnSoft,
    online = BsdcPalette.LightOnline,
    chatOutgoing = BsdcPalette.ChatOutgoing,
    glassBg = Color(0xCCF8FCFA),
    glassBorder = Color(0x2E2D6A4F),
    specular = Color(0xADFFFFFF),
    aurora1 = Color(0x3852B788),
    aurora2 = Color(0x241461C9),
    aurora3 = Color(0x47B7E4C7),
    foil1 = Color(0xFF1B4332),
    foil2 = Color(0xFF52B788),
    foil3 = Color(0xFF1461C9),
    isHighContrast = false,
)

val DarkExtendedColors = BsdcExtendedColors(
    surfaceElevated = BsdcPalette.DarkSurface2,
    border = BsdcPalette.DarkBorder,
    mutedText = BsdcPalette.DarkTextMuted,
    brandStrong = BsdcPalette.DarkGreen800,
    brandSoft = BsdcPalette.DarkSurface2,
    accentBlue = BsdcPalette.DarkBlueText,
    accentBlueSoft = BsdcPalette.DarkBlueSoft,
    danger = BsdcPalette.DarkDangerText,
    dangerSoft = BsdcPalette.DarkDangerSoft,
    warn = BsdcPalette.DarkWarnText,
    warnSoft = BsdcPalette.DarkWarnSoft,
    online = BsdcPalette.DarkOnline,
    chatOutgoing = BsdcPalette.ChatOutgoing,
    glassBg = Color(0xCC0E1C17),
    glassBorder = Color(0x3874C69D),
    specular = Color(0x47B7E4C7),
    aurora1 = Color(0x2E52B788),
    aurora2 = Color(0x244E9BFF),
    aurora3 = Color(0x382D6A4F),
    foil1 = Color(0xFF52B788),
    foil2 = Color(0xFFD8F3E6),
    foil3 = Color(0xFF4E9BFF),
    tagViolet = BsdcPalette.DarkTagViolet,
    tagVioletSoft = BsdcPalette.DarkTagVioletSoft,
    tagTeal = BsdcPalette.DarkTagTeal,
    tagTealSoft = BsdcPalette.DarkTagTealSoft,
    isHighContrast = false,
)

val HighContrastExtendedColors = BsdcExtendedColors(
    surfaceElevated = BsdcPalette.HighContrastSurface2,
    border = BsdcPalette.HighContrastBorder,
    mutedText = BsdcPalette.HighContrastTextMuted,
    brandStrong = BsdcPalette.HighContrastPrimary,
    brandSoft = BsdcPalette.HighContrastSurface2,
    accentBlue = BsdcPalette.HighContrastBlueText,
    accentBlueSoft = BsdcPalette.HighContrastBlueSoft,
    danger = BsdcPalette.HighContrastDangerText,
    dangerSoft = BsdcPalette.HighContrastDangerSoft,
    warn = BsdcPalette.HighContrastWarnText,
    warnSoft = BsdcPalette.HighContrastWarnSoft,
    online = BsdcPalette.HighContrastOnline,
    chatOutgoing = Color(0xFF145238),
    glassBg = BsdcPalette.HighContrastSurface,
    glassBorder = BsdcPalette.HighContrastBorder,
    specular = Color(0x66FFFFFF),
    aurora1 = Color.Transparent,
    aurora2 = Color.Transparent,
    aurora3 = Color.Transparent,
    foil1 = BsdcPalette.HighContrastPrimary,
    foil2 = Color.White,
    foil3 = BsdcPalette.HighContrastBlue,
    tagViolet = BsdcPalette.HighContrastTagViolet,
    tagVioletSoft = BsdcPalette.HighContrastTagVioletSoft,
    tagTeal = BsdcPalette.HighContrastTagTeal,
    tagTealSoft = BsdcPalette.HighContrastTagTealSoft,
    isHighContrast = true,
)

val BsdcLightColorScheme = lightColorScheme(
    primary = BsdcPalette.LightGreen800,
    onPrimary = Color.White,
    primaryContainer = BsdcPalette.LightSurface2,
    onPrimaryContainer = BsdcPalette.LightGreen900,
    secondary = BsdcPalette.LightGreen700,
    onSecondary = Color.White,
    secondaryContainer = BsdcPalette.LightSurface,
    onSecondaryContainer = BsdcPalette.LightGreen900,
    tertiary = BsdcPalette.LightBlueFill,
    onTertiary = Color.White,
    tertiaryContainer = BsdcPalette.LightBlueSoft,
    onTertiaryContainer = BsdcPalette.LightGreen900,
    background = BsdcPalette.LightBg,
    onBackground = BsdcPalette.LightText,
    surface = BsdcPalette.LightBg,
    onSurface = BsdcPalette.LightText,
    surfaceVariant = BsdcPalette.LightSurface,
    onSurfaceVariant = BsdcPalette.LightTextMuted,
    outline = BsdcPalette.LightBorder,
    outlineVariant = BsdcPalette.LightSurface2,
    error = BsdcPalette.LightDangerText,
    onError = Color.White,
    errorContainer = BsdcPalette.LightDangerSoft,
    onErrorContainer = BsdcPalette.LightDangerText,
)

val BsdcDarkColorScheme = darkColorScheme(
    primary = BsdcPalette.DarkGreen500,
    onPrimary = Color(0xFF062116),
    primaryContainer = BsdcPalette.DarkSurface2,
    onPrimaryContainer = BsdcPalette.DarkGreen900,
    secondary = BsdcPalette.DarkGreen700,
    onSecondary = Color(0xFF062116),
    secondaryContainer = BsdcPalette.DarkSurface,
    onSecondaryContainer = BsdcPalette.DarkText,
    tertiary = BsdcPalette.DarkBlue,
    onTertiary = Color(0xFF061B36),
    tertiaryContainer = BsdcPalette.DarkBlueSoft,
    onTertiaryContainer = Color(0xFFD5E6FF),
    background = BsdcPalette.DarkBg,
    onBackground = BsdcPalette.DarkText,
    surface = BsdcPalette.DarkBg,
    onSurface = BsdcPalette.DarkText,
    surfaceVariant = BsdcPalette.DarkSurface,
    onSurfaceVariant = BsdcPalette.DarkTextMuted,
    outline = BsdcPalette.DarkBorder,
    outlineVariant = BsdcPalette.DarkSurface2,
    error = BsdcPalette.DarkDangerText,
    onError = Color(0xFF2B0508),
    errorContainer = BsdcPalette.DarkDangerSoft,
    onErrorContainer = BsdcPalette.DarkDangerText,
)

val BsdcHighContrastColorScheme = darkColorScheme(
    primary = BsdcPalette.HighContrastPrimary,
    onPrimary = BsdcPalette.HighContrastOnPrimary,
    primaryContainer = BsdcPalette.HighContrastSurface2,
    onPrimaryContainer = Color.White,
    secondary = Color(0xFF9EF0C5),
    onSecondary = BsdcPalette.HighContrastOnPrimary,
    secondaryContainer = BsdcPalette.HighContrastSurface,
    onSecondaryContainer = Color.White,
    tertiary = BsdcPalette.HighContrastBlue,
    onTertiary = Color(0xFF000B1A),
    tertiaryContainer = BsdcPalette.HighContrastBlueSoft,
    onTertiaryContainer = Color.White,
    background = BsdcPalette.HighContrastBg,
    onBackground = BsdcPalette.HighContrastText,
    surface = BsdcPalette.HighContrastBg,
    onSurface = BsdcPalette.HighContrastText,
    surfaceVariant = BsdcPalette.HighContrastSurface,
    onSurfaceVariant = BsdcPalette.HighContrastTextMuted,
    outline = BsdcPalette.HighContrastBorder,
    outlineVariant = BsdcPalette.HighContrastBorder,
    error = BsdcPalette.HighContrastDangerText,
    onError = Color(0xFF1A0002),
    errorContainer = BsdcPalette.HighContrastDangerSoft,
    onErrorContainer = BsdcPalette.HighContrastDangerText,
)

val LocalBsdcColors = staticCompositionLocalOf { LightExtendedColors }
