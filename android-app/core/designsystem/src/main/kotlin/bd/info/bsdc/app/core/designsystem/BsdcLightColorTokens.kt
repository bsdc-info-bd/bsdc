package bd.info.bsdc.app.core.designsystem

import androidx.compose.runtime.Immutable
import androidx.compose.ui.graphics.Color

/**
 * BSDC Light Theme — Material 3 Expressive Color System.
 *
 * This is the definitive color token specification for the redesigned BSDC Android
 * application. It replaces the legacy "Spatial Emerald 2.0" palette with a crisp,
 * airy, enterprise-grade light surface hierarchy where Emerald/Forest Green is
 * retained strictly as a refined brand accent.
 *
 * Every hex value here is a design contract: screens, components, and tests reference
 * these tokens by name — never by raw hex — so the whole app re-themes from one file.
 *
 * ## Surface Hierarchy
 *
 *  | Token              | Hex       | Usage                              |
 *  |--------------------|-----------|------------------------------------|
 *  | CanvasBackground   | #F8FAFC   | Full-screen page background        |
 *  | Surface            | #FFFFFF   | Elevated cards, sheets, dialogs    |
 *  | SurfaceVariant    | #F1F5F9   | Input fields, code blocks, insets |
 *  | SurfaceInverse    | #0F172A   | Code syntax highlighting (dark)    |
 *  | SurfaceContainer   | #F8FAFC   | Subtle grouped containers          |
 *
 * ## Brand Accent (Emerald)
 *
 *  | Token              | Hex       | Usage                              |
 *  |--------------------|-----------|------------------------------------|
 *  | BrandPrimary      | #0F6B43   | Primary CTA, active states         |
 *  | BrandPrimaryVariant| #059669  | Interactive highlights, links      |
 *  | BrandContainer     | #E8F5EF   | Soft container tint, chip backgrounds |
 *  | BrandOnContainer   | #0B4A32   | Text on BrandContainer             |
 *  | BrandHover        | #0A5537   | Hover state for primary buttons    |
 *  | BrandDisabled     | #B8DCC8   | Disabled primary button            |
 *
 * ## Semantic Colors
 *
 *  | Token              | Hex       | Usage                              |
 *  |--------------------|-----------|------------------------------------|
 *  | TextPrimary       | #0F172A   | Headings, body text                |
 *  | TextSecondary     | #475569   | Muted labels, captions             |
 *  | TextTertiary      | #94A3B8   | Metadata, placeholders             |
 *  | TextOnBrand       | #FFFFFF   | Text on BrandPrimary               |
 *  | BorderDefault     | #E2E8F0   | 1dp hairline borders on all cards  |
 *  | BorderStrong      | #CBD5E1   | Focused input borders              |
 *  | AccentBlue        | #2563EB   | Links, info actions                |
 *  | AccentBlueSoft    | #EFF6FF   | Soft blue container                |
 *  | Success           | #059669   | Success states, online dots        |
 *  | SuccessSoft       | #E8F5EF   | Soft success background            |
 *  | Warning           | #D97706   | Warnings, streak freezes           |
 *  | WarningSoft       | #FEF3C7   | Soft warning background            |
 *  | Error             | #DC2626   | Errors, destructive actions        |
 *  | ErrorSoft         | #FEF2F2   | Soft error background              |
 *  | CodeBackground    | #0F172A   | Syntax-highlighted code block bg  |
 *  | CodeText          | #E2E8F0   | Default code text                  |
 *
 * ## Tag / Tone Pairs
 *
 *  | Tone    | Soft      | Ink       |
 *  |---------|-----------|-----------|
 *  | Violet  | #EDE9FE   | #5B21B6   |
 *  | Teal    | #D5F5EF   | #0F766E   |
 *  | Amber   | #FEF3C7   | #92400E   |
 *  | Rose    | #FEE2E2   | #9F1239   |
 *  | Sky     | #E0F2FE   | #075985   |
 *  | Slate   | #F1F5F9   | #334155   |
 */
object BsdcLightColors {

    // ── Surface Hierarchy ──────────────────────────────────────────────────────────

    /** Full-screen page canvas — cool off-white (Slate 50). */
    val CanvasBackground = Color(0xFFF8FAFC)

    /** Pure white — elevated cards, sheets, dialogs, bottom nav. */
    val Surface = Color(0xFFFFFFFF)

    /** Slate 100 — input fields, code blocks, insets, disabled chips. */
    val SurfaceVariant = Color(0xFFF1F5F9)

    /** Dark slate — syntax-highlighted code block background. */
    val SurfaceInverse = Color(0xFF0F172A)

    /** Subtle grouped container — same as canvas for visual continuity. */
    val SurfaceContainer = Color(0xFFF8FAFC)

    /** Surface container at low emphasis for nested rows. */
    val SurfaceContainerLow = Color(0xFFF8FAFC)

    /** Surface container at medium emphasis for grouped lists. */
    val SurfaceContainerMedium = Color(0xFFF1F5F9)

    // ── Brand Accent (Emerald) ─────────────────────────────────────────────────────

    /** Primary brand — solid emerald for CTAs and active states. */
    val BrandPrimary = Color(0xFF0F6B43)

    /** Interactive highlight — slightly brighter emerald for links/hover. */
    val BrandPrimaryVariant = Color(0xFF059669)

    /** Soft container tint — emerald-tinted background for chips, badges. */
    val BrandContainer = Color(0xFFE8F5EF)

    /** Text on BrandContainer — deep emerald for contrast. */
    val BrandOnContainer = Color(0xFF0B4A32)

    /** Hover state for primary buttons. */
    val BrandHover = Color(0xFF0A5537)

    /** Disabled primary button background. */
    val BrandDisabled = Color(0xFFB8DCC8)

    /** Pressed state for primary buttons. */
    val BrandPressed = Color(0xFF084528)

    // ── Text ────────────────────────────────────────────────────────────────────────

    /** Primary text — near-black slate for headings and body. */
    val TextPrimary = Color(0xFF0F172A)

    /** Secondary text — slate for muted labels and captions. */
    val TextSecondary = Color(0xFF475569)

    /** Tertiary text — light slate for metadata and placeholders. */
    val TextTertiary = Color(0xFF94A3B8)

    /** Text on brand-colored surfaces. */
    val TextOnBrand = Color(0xFFFFFFFF)

    // ── Borders ─────────────────────────────────────────────────────────────────────

    /** Default 1dp hairline border for all cards and inputs. */
    val BorderDefault = Color(0xFFE2E8F0)

    /** Stronger border for focused/active inputs. */
    val BorderStrong = Color(0xFFCBD5E1)

    /** Subtle border for nested elements. */
    val BorderSubtle = Color(0xFFEEF2F7)

    // ── Semantic ───────────────────────────────────────────────────────────────────

    val AccentBlue = Color(0xFF2563EB)
    val AccentBlueSoft = Color(0xFFEFF6FF)
    val AccentBlueOnContainer = Color(0xFF1E40AF)

    val Success = Color(0xFF059669)
    val SuccessSoft = Color(0xFFE8F5EF)
    val SuccessOnContainer = Color(0xFF0B4A32)

    val Warning = Color(0xFFD97706)
    val WarningSoft = Color(0xFFFEF3C7)
    val WarningOnContainer = Color(0xFF92400E)

    val Error = Color(0xFFDC2626)
    val ErrorSoft = Color(0xFFFEF2F2)
    val ErrorOnContainer = Color(0xFF991B1B)

    // ── Code ────────────────────────────────────────────────────────────────────────

    /** Syntax-highlighted code block background. */
    val CodeBackground = Color(0xFF0F172A)

    /** Default code text on dark background. */
    val CodeText = Color(0xFFE2E8F0)

    /** Light code block background for inline code in light mode. */
    val CodeInlineBackground = Color(0xFFF1F5F9)

    /** Light code block border. */
    val CodeInlineBorder = Color(0xFFE2E8F0)

    /** Syntax highlight colors (GitHub Dark inspired). */
    val CodeKeyword = Color(0xFFC792EA)
    val CodeString = Color(0xFFC3E88D)
    val CodeNumber = Color(0xFFF78C6C)
    val CodeComment = Color(0xFF637777)
    val CodeFunction = Color(0xFF82AAFF)
    val CodeType = Color(0xFFFFCB6B)
    val CodeVariable = Color(0xFFE2E8F0)
    val CodeLineNumber = Color(0xFF475569)
    val CodePunctuation = Color(0xFF89DDFF)

    // ── Tag / Tone Pairs ───────────────────────────────────────────────────────────

    val TagVioletSoft = Color(0xFFEDE9FE)
    val TagViolet = Color(0xFF5B21B6)

    val TagTealSoft = Color(0xFFD5F5EF)
    val TagTeal = Color(0xFF0F766E)

    val TagAmberSoft = Color(0xFFFEF3C7)
    val TagAmber = Color(0xFF92400E)

    val TagRoseSoft = Color(0xFFFEE2E2)
    val TagRose = Color(0xFF9F1239)

    val TagSkySoft = Color(0xFFE0F2FE)
    val TagSky = Color(0xFF075985)

    val TagSlateSoft = Color(0xFFF1F5F9)
    val TagSlate = Color(0xFF334155)

    // ── Badge Rarity ────────────────────────────────────────────────────────────────

    val RarityCommon = Color(0xFF64748B)
    val RarityCommonSoft = Color(0xFFF1F5F9)

    val RarityRare = Color(0xFF3B82F6)
    val RarityRareSoft = Color(0xFFE0F2FE)

    val RarityEpic = Color(0xFF8B5CF6)
    val RarityEpicSoft = Color(0xFFEDE9FE)

    val RarityLegendary = Color(0xFFDAA65)
    val RarityLegendarySoft = Color(0xFFFEF3C7)

    val RarityMythic = Color(0xFFEF4444)
    val RarityMythicSoft = Color(0xFFFEE2E2)

    // ── Elevation / Tonal Elevation ────────────────────────────────────────────────

    /** Ambient shadow color for elevated surfaces. */
    val ElevationShadow = Color(0x140F172A)

    /** Tonal elevation overlay — subtle tint when surface is elevated. */
    val TonalElevationOverlay = Color(0x0A0F172A)

    /** Scrim color for dialogs and sheets. */
    val Scrim = Color(0x800F172A)
}

/**
 * Resolved extended color set for the light theme. Provides convenient semantic
 * aliases used throughout components, mirroring [BsdcExtendedColors] but with the
 * new light palette.
 */
@Immutable
data class BsdcLightExtendedColors(
    val canvasBackground: Color = BsdcLightColors.CanvasBackground,
    val surface: Color = BsdcLightColors.Surface,
    val surfaceVariant: Color = BsdcLightColors.SurfaceVariant,
    val surfaceInverse: Color = BsdcLightColors.SurfaceInverse,
    val surfaceContainer: Color = BsdcLightColors.SurfaceContainer,
    val textPrimary: Color = BsdcLightColors.TextPrimary,
    val textSecondary: Color = BsdcLightColors.TextSecondary,
    val textTertiary: Color = BsdcLightColors.TextTertiary,
    val textOnBrand: Color = BsdcLightColors.TextOnBrand,
    val borderDefault: Color = BsdcLightColors.BorderDefault,
    val borderStrong: Color = BsdcLightColors.BorderStrong,
    val borderSubtle: Color = BsdcLightColors.BorderSubtle,

    val brandPrimary: Color = BsdcLightColors.BrandPrimary,
    val brandPrimaryVariant: Color = BsdcLightColors.BrandPrimaryVariant,
    val brandContainer: Color = BsdcLightColors.BrandContainer,
    val brandOnContainer: Color = BsdcLightColors.BrandOnContainer,
    val brandHover: Color = BsdcLightColors.BrandHover,
    val brandDisabled: Color = BsdcLightColors.BrandDisabled,

    val accentBlue: Color = BsdcLightColors.AccentBlue,
    val accentBlueSoft: Color = BsdcLightColors.AccentBlueSoft,
    val success: Color = BsdcLightColors.Success,
    val successSoft: Color = BsdcLightColors.SuccessSoft,
    val warning: Color = BsdcLightColors.Warning,
    val warningSoft: Color = BsdcLightColors.WarningSoft,
    val error: Color = BsdcLightColors.Error,
    val errorSoft: Color = BsdcLightColors.ErrorSoft,

    val codeBackground: Color = BsdcLightColors.CodeBackground,
    val codeText: Color = BsdcLightColors.CodeText,
    val codeLineNumber: Color = BsdcLightColors.CodeLineNumber,
    val codeInlineBackground: Color = BsdcLightColors.CodeInlineBackground,
    val codeInlineBorder: Color = BsdcLightColors.CodeInlineBorder,

    val tagViolet: Color = BsdcLightColors.TagViolet,
    val tagVioletSoft: Color = BsdcLightColors.TagVioletSoft,
    val tagTeal: Color = BsdcLightColors.TagTeal,
    val tagTealSoft: Color = BsdcLightColors.TagTealSoft,
    val tagAmber: Color = BsdcLightColors.TagAmber,
    val tagAmberSoft: Color = BsdcLightColors.TagAmberSoft,
    val tagRose: Color = BsdcLightColors.TagRose,
    val tagRoseSoft: Color = BsdcLightColors.TagRoseSoft,
    val tagSky: Color = BsdcLightColors.TagSky,
    val tagSkySoft: Color = BsdcLightColors.TagSkySoft,

    val rarityCommon: Color = BsdcLightColors.RarityCommon,
    val rarityRare: Color = BsdcLightColors.RarityRare,
    val rarityEpic: Color = BsdcLightColors.RarityEpic,
    val rarityLegendary: Color = BsdcLightColors.RarityLegendary,
    val rarityMythic: Color = BsdcLightColors.RarityMythic,

    val elevationShadow: Color = BsdcLightColors.ElevationShadow,
    val scrim: Color = BsdcLightColors.Scrim,
)

/** The single resolved instance used by the theme. */
val BsdcLightExtendedColorsInstance = BsdcLightExtendedColors()

/**
 * Semantic tone categories for tag chips and content accents.
 * Each tone maps to a soft background + ink text pair for consistent
 * color-coding across the app (mirrors the web `tagTone()` system).
 */
enum class BsdcTone {
    OK,      // Emerald — success, primary tags
    INFO,    // Blue — informational, links
    WARN,    // Amber — warnings, streaks
    BAD,     // Rose — errors, destructive
    VIOLET,  // Purple — creative, design
    TEAL,    // Teal — technical, code
    NEUTRAL, // Slate — default, uncategorized
}
