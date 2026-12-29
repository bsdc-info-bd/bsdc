package bd.info.bsdc.app.core.designsystem

import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Typography
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

/**
 * BSDC Light Theme — Typography Specification.
 *
 * Two-font system for an enterprise developer platform:
 *  - **Plus Jakarta Sans** (or Inter fallback) for headings, UI controls, and body.
 *    A geometric sans-serif with excellent legibility at small sizes and a modern,
 *    tech-forward character that reads as "developer tool" rather than "consumer app".
 *  - **JetBrains Mono** for code blocks, tags, stats, technical metadata, and any
 *    machine-readable content.
 *
 * Bengali text falls back to Noto Sans Bengali, which is bundled on Android.
 *
 * ## Type Scale
 *
 *  | Token          | Size  | Weight  | Line  | Letter  | Usage                         |
 *  |----------------|-------|---------|-------|---------|-------------------------------|
 *  | DisplayLarge   | 36sp  | Bold    | 44sp  | -1.0    | Splash hero, onboarding title |
 *  | DisplayMedium  | 30sp  | Bold    | 38sp  | -0.8    | Article hero title            |
 *  | HeadlineLarge  | 28sp  | ExtraBold| 36sp | -0.5    | Screen titles, page headers   |
 *  | HeadlineMedium | 24sp  | Bold    | 32sp  | -0.3    | Card titles, section headers  |
 *  | HeadlineSmall  | 20sp  | Bold    | 28sp  | -0.2    | Dialog titles                 |
 *  | TitleLarge     | 18sp  | Bold    | 26sp  | -0.2    | Feed card titles, toolbar     |
 *  | TitleMedium    | 16sp  | SemiBold| 22sp  | -0.1    | Buttons, nav labels           |
 *  | TitleSmall     | 14sp  | SemiBold| 20sp  | 0       | Subsection labels             |
 *  | BodyLarge      | 16sp  | Normal  | 24sp  | 0       | Article body, long text       |
 *  | BodyMedium     | 14sp  | Normal  | 20sp  | 0       | UI body, list items           |
 *  | BodySmall      | 12sp  | Normal  | 16sp  | 0.2     | Captions, metadata            |
 *  | LabelLarge     | 14sp  | SemiBold| 20sp  | 0       | Button text, pill labels      |
 *  | LabelMedium    | 12sp  | Medium  | 16sp  | 0.1     | Chip labels, badge text       |
 *  | LabelSmall     | 11sp  | Medium  | 14sp  | 0.1     | Tiny badges, meta             |
 *  | LabelXSmall    | 10sp  | Medium  | 12sp  | 0.2     | Overline labels, hints        |
 *
 * ## Code Typography
 *
 *  | Token             | Size  | Weight  | Line  | Usage                    |
 *  |-------------------|-------|---------|-------|--------------------------|
 *  | CodeLarge         | 15sp  | Medium  | 22sp  | Code blocks (large)      |
 *  | CodeMedium        | 13sp  | Medium  | 19sp  | Code blocks (default)    |
 *  | CodeSmall         | 12sp  | Medium  | 17sp  | Inline code              |
 *  | CodeLabel         | 11sp  | SemiBold| 14sp  | Language label, line no. |
 */

/**
 * Font family resolver. In production, Plus Jakarta Sans and JetBrains Mono are
 * bundled as assets and loaded via [FontProvider]. For the design system, these
 * declarations establish the contract — the actual font loading is wired in the
 * app module's [FontLoader].
 *
 * Fallback chain:
 *   Sans:    PlusJakartaSans → Inter → SansSerif → Noto Sans Bengali
 *   Mono:    JetBrainsMono → Monospace → SansSerif
 */
object BsdcFontFamilies {
    /** Primary UI font — Plus Jakarta Sans. */
    val Sans: FontFamily = FontFamily.Default

    /** Code font — JetBrains Mono. */
    val Mono: FontFamily = FontFamily.Monospace

    /** Bengali-capable fallback for the sans family. */
    val SansBengali: FontFamily = FontFamily.Default
}

/**
 * The complete typography scale for the BSDC Light Theme.
 * Every text element in the app references one of these styles.
 */
@OptIn(ExperimentalMaterial3Api::class)
val BsdcLightTypography = Typography(
    // ── Display (splash, onboarding, article hero) ───────────────────────────────
    displayLarge = TextStyle(
        fontFamily = BsdcFontFamilies.Sans,
        fontWeight = FontWeight.Bold,
        fontSize = 36.sp,
        lineHeight = 44.sp,
        letterSpacing = (-1.0).sp,
        color = BsdcLightColors.TextPrimary,
    ),
    displayMedium = TextStyle(
        fontFamily = BsdcFontFamilies.Sans,
        fontWeight = FontWeight.Bold,
        fontSize = 30.sp,
        lineHeight = 38.sp,
        letterSpacing = (-0.8).sp,
        color = BsdcLightColors.TextPrimary,
    ),
    displaySmall = TextStyle(
        fontFamily = BsdcFontFamilies.Sans,
        fontWeight = FontWeight.Bold,
        fontSize = 26.sp,
        lineHeight = 34.sp,
        letterSpacing = (-0.6).sp,
        color = BsdcLightColors.TextPrimary,
    ),

    // ── Headline (screen titles, section headers) ────────────────────────────────
    headlineLarge = TextStyle(
        fontFamily = BsdcFontFamilies.Sans,
        fontWeight = FontWeight.ExtraBold,
        fontSize = 28.sp,
        lineHeight = 36.sp,
        letterSpacing = (-0.5).sp,
        color = BsdcLightColors.TextPrimary,
    ),
    headlineMedium = TextStyle(
        fontFamily = BsdcFontFamilies.Sans,
        fontWeight = FontWeight.Bold,
        fontSize = 24.sp,
        lineHeight = 32.sp,
        letterSpacing = (-0.3).sp,
        color = BsdcLightColors.TextPrimary,
    ),
    headlineSmall = TextStyle(
        fontFamily = BsdcFontFamilies.Sans,
        fontWeight = FontWeight.Bold,
        fontSize = 20.sp,
        lineHeight = 28.sp,
        letterSpacing = (-0.2).sp,
        color = BsdcLightColors.TextPrimary,
    ),

    // ── Title (card titles, toolbar, nav) ─────────────────────────────────────────
    titleLarge = TextStyle(
        fontFamily = BsdcFontFamilies.Sans,
        fontWeight = FontWeight.Bold,
        fontSize = 18.sp,
        lineHeight = 26.sp,
        letterSpacing = (-0.2).sp,
        color = BsdcLightColors.TextPrimary,
    ),
    titleMedium = TextStyle(
        fontFamily = BsdcFontFamilies.Sans,
        fontWeight = FontWeight.SemiBold,
        fontSize = 16.sp,
        lineHeight = 22.sp,
        letterSpacing = (-0.1).sp,
        color = BsdcLightColors.TextPrimary,
    ),
    titleSmall = TextStyle(
        fontFamily = BsdcFontFamilies.Sans,
        fontWeight = FontWeight.SemiBold,
        fontSize = 14.sp,
        lineHeight = 20.sp,
        letterSpacing = 0.sp,
        color = BsdcLightColors.TextPrimary,
    ),

    // ── Body (article text, list items) ───────────────────────────────────────────
    bodyLarge = TextStyle(
        fontFamily = BsdcFontFamilies.Sans,
        fontWeight = FontWeight.Normal,
        fontSize = 16.sp,
        lineHeight = 24.sp,
        letterSpacing = 0.sp,
        color = BsdcLightColors.TextPrimary,
    ),
    bodyMedium = TextStyle(
        fontFamily = BsdcFontFamilies.Sans,
        fontWeight = FontWeight.Normal,
        fontSize = 14.sp,
        lineHeight = 20.sp,
        letterSpacing = 0.sp,
        color = BsdcLightColors.TextPrimary,
    ),
    bodySmall = TextStyle(
        fontFamily = BsdcFontFamilies.Sans,
        fontWeight = FontWeight.Normal,
        fontSize = 12.sp,
        lineHeight = 16.sp,
        letterSpacing = 0.2.sp,
        color = BsdcLightColors.TextSecondary,
    ),

    // ── Label (buttons, chips, badges) ────────────────────────────────────────────
    labelLarge = TextStyle(
        fontFamily = BsdcFontFamilies.Sans,
        fontWeight = FontWeight.SemiBold,
        fontSize = 14.sp,
        lineHeight = 20.sp,
        letterSpacing = 0.sp,
        color = BsdcLightColors.TextPrimary,
    ),
    labelMedium = TextStyle(
        fontFamily = BsdcFontFamilies.Sans,
        fontWeight = FontWeight.Medium,
        fontSize = 12.sp,
        lineHeight = 16.sp,
        letterSpacing = 0.1.sp,
        color = BsdcLightColors.TextPrimary,
    ),
    labelSmall = TextStyle(
        fontFamily = BsdcFontFamilies.Sans,
        fontWeight = FontWeight.Medium,
        fontSize = 11.sp,
        lineHeight = 14.sp,
        letterSpacing = 0.1.sp,
        color = BsdcLightColors.TextSecondary,
    ),
    labelXSmall = TextStyle(
        fontFamily = BsdcFontFamilies.Sans,
        fontWeight = FontWeight.Medium,
        fontSize = 10.sp,
        lineHeight = 12.sp,
        letterSpacing = 0.2.sp,
        color = BsdcLightColors.TextTertiary,
    ),
)

/** Code block text style — used for fenced code blocks in articles and the editor. */
val BsdcLightCodeTextStyle = TextStyle(
    fontFamily = BsdcFontFamilies.Mono,
    fontWeight = FontWeight.Medium,
    fontSize = 13.sp,
    lineHeight = 19.sp,
    color = BsdcLightColors.CodeText,
)

/** Inline code text style — used for inline `code` within body text. */
val BsdcLightInlineCodeStyle = TextStyle(
    fontFamily = BsdcFontFamilies.Mono,
    fontWeight = FontWeight.Medium,
    fontSize = 12.sp,
    lineHeight = 17.sp,
    color = BsdcLightColors.BrandPrimaryVariant,
)

/** Code language label style — the small badge above a code block. */
val BsdcLightCodeLabelStyle = TextStyle(
    fontFamily = BsdcFontFamilies.Mono,
    fontWeight = FontWeight.SemiBold,
    fontSize = 11.sp,
    lineHeight = 14.sp,
    color = BsdcLightColors.CodeLineNumber,
)

/** Line number style within code blocks. */
val BsdcLightCodeLineNumberStyle = TextStyle(
    fontFamily = BsdcFontFamilies.Mono,
    fontWeight = FontWeight.Medium,
    fontSize = 12.sp,
    lineHeight = 19.sp,
    color = BsdcLightColors.CodeLineNumber,
)

/** Stat/metric value style — large numeric values in cards. */
val BsdcLightStatValueStyle = TextStyle(
    fontFamily = BsdcFontFamilies.Mono,
    fontWeight = FontWeight.ExtraBold,
    fontSize = 22.sp,
    lineHeight = 28.sp,
    color = BsdcLightColors.TextPrimary,
)

/** Stat/metric label style — small caption under a stat value. */
val BsdcLightStatLabelStyle = TextStyle(
    fontFamily = BsdcFontFamilies.Sans,
    fontWeight = FontWeight.Medium,
    fontSize = 11.sp,
    lineHeight = 14.sp,
    color = BsdcLightColors.TextTertiary,
)
