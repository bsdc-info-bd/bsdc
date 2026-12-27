package bd.info.bsdc.app.core.designsystem

import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color

/**
 * Exact BSDC Spatial Emerald 2.0 light semantic brand palette synced 1:1 with
 * `main-site/src/styles/base.css`. BSDC Android intentionally has one light theme.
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
    // Tag-chip violet/teal pairs use the fixed light theme's values.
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

val LocalBsdcColors = staticCompositionLocalOf { LightExtendedColors }
