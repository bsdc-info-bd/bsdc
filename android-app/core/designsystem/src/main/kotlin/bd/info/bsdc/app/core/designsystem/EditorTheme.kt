package bd.info.bsdc.app.core.designsystem

import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/**
 * Semantic colors for writing surfaces.
 *
 * BSDC deliberately ships one fixed light interface. This file has no dark or
 * system-theme branch: every color below is a light-surface token and can be
 * reviewed against the app's existing contrast contract.
 */
@Immutable
data class EditorColorTokens(
    val canvas: Color = Color(0xFFFAFAFA),
    val surface: Color = Color(0xFFFFFFFF),
    val surfaceSecondary: Color = Color(0xFFF3F4F6),
    val ink: Color = Color(0xFF111827),
    val inkSecondary: Color = Color(0xFF4B5563),
    val placeholder: Color = Color(0xFF6B7280),
    val accent: Color = Color(0xFF1D4ED8),
    val accentSoft: Color = Color(0xFFEFF6FF),
    val selection: Color = Color(0x331D4ED8),
    val inlineCodeInk: Color = Color(0xFF9D174D),
    val inlineCodeSurface: Color = Color(0xFFFDF2F8),
    val quoteBar: Color = Color(0xFF1D4ED8),
    val quoteSurface: Color = Color(0xFFF8FAFC),
    val border: Color = Color(0xFFD1D5DB),
    val error: Color = Color(0xFFB42318),
    val warning: Color = Color(0xFF92400E),
    val success: Color = Color(0xFF067647),
)

/** A 1.5x body line-height keeps long Bengali and English documents readable. */
@Immutable
data class EditorTypographyTokens(
    val display: TextStyle = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.Bold,
        fontSize = 32.sp,
        lineHeight = 48.sp,
    ),
    val headline: TextStyle = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.SemiBold,
        fontSize = 24.sp,
        lineHeight = 36.sp,
    ),
    val title: TextStyle = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.SemiBold,
        fontSize = 18.sp,
        lineHeight = 27.sp,
    ),
    val body: TextStyle = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.Normal,
        fontSize = 16.sp,
        lineHeight = 24.sp,
    ),
    val metadata: TextStyle = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.Medium,
        fontSize = 13.sp,
        lineHeight = 20.sp,
    ),
    val code: TextStyle = TextStyle(
        fontFamily = FontFamily.Monospace,
        fontWeight = FontWeight.Medium,
        fontSize = 14.sp,
        lineHeight = 21.sp,
    ),
)

@Immutable
data class EditorSpacingTokens(
    val unit4: Dp = 4.dp,
    val unit8: Dp = 8.dp,
    val unit12: Dp = 12.dp,
    val unit16: Dp = 16.dp,
    val unit20: Dp = 20.dp,
    val unit24: Dp = 24.dp,
    val unit32: Dp = 32.dp,
    val readingMargin: Dp = 24.dp,
    val touchTarget: Dp = 48.dp,
    val maxReadingWidth: Dp = 760.dp,
)

@Immutable
data class EditorShapeTokens(
    val small: Dp = 8.dp,
    val medium: Dp = 12.dp,
    val large: Dp = 16.dp,
    val editor: Dp = 20.dp,
    val pill: Dp = 999.dp,
)

@Immutable
data class EditorElevationTokens(
    val none: Dp = 0.dp,
    val toolbar: Dp = 2.dp,
    val floating: Dp = 8.dp,
)

@Immutable
data class EditorTokens(
    val colors: EditorColorTokens = EditorColorTokens(),
    val typography: EditorTypographyTokens = EditorTypographyTokens(),
    val spacing: EditorSpacingTokens = EditorSpacingTokens(),
    val shapes: EditorShapeTokens = EditorShapeTokens(),
    val elevation: EditorElevationTokens = EditorElevationTokens(),
)

/** The one editor palette used by every light-themed writing surface. */
val LightEditorTokens = EditorTokens()

val LocalEditorTokens = staticCompositionLocalOf { LightEditorTokens }
