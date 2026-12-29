package bd.info.bsdc.app.core.designsystem

import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color

/**
 * BSDC Light Theme — Spatial Emerald 2.0 (Material 3 Expressive).
 *
 * Exact color tokens for the redesigned BSDC Android application. The legacy
 * dense-green-on-white palette has been replaced with a crisp, airy, GitHub/Linear-
 * inspired light surface hierarchy. Emerald/Forest Green is retained strictly as a
 * refined brand accent on a Slate-tinted canvas.
 *
 * These values are the design contract: every screen, component, and test references
 * them by name — never by raw hex — so the entire app re-themes from this single file.
 *
 * ## Surface Hierarchy
 *  | Token          | Hex       | Usage                              |
 *  |----------------|-----------|-------------------------------------|
 *  | LightBg        | #F8FAFC   | Full-screen canvas (Slate 50)       |
 *  | LightSurface   | #FFFFFF   | Cards, sheets, dialogs             |
 *  | LightSurface2  | #F1F5F9   | Input fields, insets, chips (Slate 100) |
 *  | LightBorder    | #E2E8F0   | 1dp hairline borders (Slate 200)   |
 *  | LightText      | #0F172A   | Headings, body (Slate 900)         |
 *  | LightTextMuted | #475569   | Muted labels, captions (Slate 600) |
 *
 * ## Brand Accent (Emerald)
 *  | Token          | Hex       | Usage                              |
 *  |----------------|-----------|-------------------------------------|
 *  | LightGreen900  | #0B4A32   | Deep emerald text on containers    |
 *  | LightGreen800  | #0F6B43   | Primary CTA, active states         |
 *  | LightGreen700  | #0A5537   | Hover state                        |
 *  | LightGreen500  | #059669   | Interactive highlights, links      |
 *  | LightGreen300  | #B8DCC8   | Disabled primary                   |
 */
object BsdcPalette {
    // ── Surfaces ──────────────────────────────────────────────────────────────────
    val LightBg = Color(0xFFF8FAFC)
    val LightSurface = Color(0xFFFFFFFF)
    val LightSurface2 = Color(0xFFF1F5F9)
    val LightBorder = Color(0xFFE2E8F0)
    val LightText = Color(0xFF0F172A)
    val LightTextMuted = Color(0xFF475569)

    // ── Brand Accent (Emerald) ─────────────────────────────────────────────────────
    val LightGreen900 = Color(0xFF0B4A32)
    val LightGreen800 = Color(0xFF0F6B43)
    val LightGreen700 = Color(0xFF0A5537)
    val LightGreen500 = Color(0xFF059669)
    val LightGreen300 = Color(0xFFB8DCC8)
    val LightGreen200 = Color(0xFFE8F5EF)

    // ── Semantic ───────────────────────────────────────────────────────────────────
    val LightBlue = Color(0xFF2563EB)
    val LightBlueText = Color(0xFF2563EB)
    val LightBlueFill = Color(0xFF2563EB)
    val LightBlueSoft = Color(0xFFEFF6FF)
    val LightDanger = Color(0xFFC62626)
    val LightDangerText = Color(0xFFC62626)
    val LightDangerSoft = Color(0xFFFEF2F2)
    val LightWarn = Color(0xFFB45309)
    val LightWarnText = Color(0xFFB45309)
    val LightWarnSoft = Color(0xFFFEF3C7)
    val LightOnline = Color(0xFF059669)
    val ChatOutgoing = Color(0xFF0F6B43)

    // Tag chips, violet & teal - wash/ink pairs synced with base.css
    // (--bsdc-tag-violet-*, --bsdc-tag-teal-*). Every pair clears 4.5:1.
    val LightTagVioletSoft = Color(0xFFEDE9FE)
    val LightTagViolet = Color(0xFF5B21B6)
    val LightTagTealSoft = Color(0xFFD5F5EF)
    val LightTagTeal = Color(0xFF0F766E)
}

/**
 * Extended semantic color set consumed by every screen via [BsdcThemeTokens.colors].
 * Field names are stable — only the hex values have changed to the new light theme.
 */
@Immutable
data class BsdcExtendedColors(
    /** Slate 100 (#F1F5F9) — subtle inline backgrounds, input fields, nested containers.
     *  Cards use MaterialTheme.colorScheme.surface (#FFFFFF) directly. */
    val surfaceElevated: Color,
    /** Slate 200 — 1dp hairline borders on all cards and inputs. */
    val border: Color,
    /** Slate 600 — muted labels, captions, metadata. */
    val mutedText: Color,
    /** Emerald #0F6B43 — primary brand, CTAs, active states. */
    val brandStrong: Color,
    /** Emerald-tinted #E8F5EF — soft container background for chips, badges. */
    val brandSoft: Color,
    val accentBlue: Color,
    val accentBlueSoft: Color,
    val danger: Color,
    val dangerSoft: Color,
    val warn: Color,
    val warnSoft: Color,
    val online: Color,
    val chatOutgoing: Color,
    // Tag-chip violet/teal pairs
    val tagViolet: Color = BsdcPalette.LightTagViolet,
    val tagVioletSoft: Color = BsdcPalette.LightTagVioletSoft,
    val tagTeal: Color = BsdcPalette.LightTagTeal,
    val tagTealSoft: Color = BsdcPalette.LightTagTealSoft,
    // Extended depth, glass, specular, aurora & foil tokens — tuned for the
    // new airy light theme (subtle, not heavy).
    val glassBg: Color = Color(0xCCF8FAFC),
    val glassBorder: Color = Color(0x1E0F6B43),
    val specular: Color = Color(0x80FFFFFF),
    val aurora1: Color = Color(0x1852B788),
    val aurora2: Color = Color(0x101461C9),
    val aurora3: Color = Color(0x20B7E4C7),
    val foil1: Color = Color(0xFF0F6B43),
    val foil2: Color = Color(0xFF52B788),
    val foil3: Color = Color(0xFF2563EB),
)

/**
 * The single resolved extended color instance. Every screen reads from this via
 * [BsdcThemeTokens.colors]. Updating these values re-themes the entire app.
 */
val LightExtendedColors = BsdcExtendedColors(
    surfaceElevated = BsdcPalette.LightSurface2,
    border = BsdcPalette.LightBorder,
    mutedText = BsdcPalette.LightTextMuted,
    brandStrong = BsdcPalette.LightGreen800,
    brandSoft = BsdcPalette.LightGreen200,
    accentBlue = BsdcPalette.LightBlueText,
    accentBlueSoft = BsdcPalette.LightBlueSoft,
    danger = BsdcPalette.LightDangerText,
    dangerSoft = BsdcPalette.LightDangerSoft,
    warn = BsdcPalette.LightWarnText,
    warnSoft = BsdcPalette.LightWarnSoft,
    online = BsdcPalette.LightOnline,
    chatOutgoing = BsdcPalette.ChatOutgoing,
    glassBg = Color(0xCCF8FAFC),
    glassBorder = Color(0x1E0F6B43),
    specular = Color(0x80FFFFFF),
    aurora1 = Color(0x1852B788),
    aurora2 = Color(0x101461C9),
    aurora3 = Color(0x20B7E4C7),
    foil1 = Color(0xFF0F6B43),
    foil2 = Color(0xFF52B788),
    foil3 = Color(0xFF2563EB),
)

/**
 * Material 3 light color scheme for the BSDC Light Theme.
 * Maps every M3 role to the new light theme tokens — no raw hex in components.
 */
val BsdcLightColorScheme = lightColorScheme(
    primary = BsdcPalette.LightGreen800,
    onPrimary = Color.White,
    primaryContainer = BsdcPalette.LightGreen200,
    onPrimaryContainer = BsdcPalette.LightGreen900,
    secondary = BsdcPalette.LightGreen700,
    onSecondary = Color.White,
    secondaryContainer = BsdcPalette.LightGreen200,
    onSecondaryContainer = BsdcPalette.LightGreen900,
    tertiary = BsdcPalette.LightBlueFill,
    onTertiary = Color.White,
    tertiaryContainer = BsdcPalette.LightBlueSoft,
    onTertiaryContainer = BsdcPalette.LightGreen900,
    background = BsdcPalette.LightBg,
    onBackground = BsdcPalette.LightText,
    surface = BsdcPalette.LightSurface,
    onSurface = BsdcPalette.LightText,
    surfaceVariant = BsdcPalette.LightSurface2,
    onSurfaceVariant = BsdcPalette.LightTextMuted,
    outline = BsdcPalette.LightBorder,
    outlineVariant = BsdcPalette.LightSurface2,
    error = BsdcPalette.LightDangerText,
    onError = Color.White,
    errorContainer = BsdcPalette.LightDangerSoft,
    onErrorContainer = BsdcPalette.LightDangerText,
)

val LocalBsdcColors = staticCompositionLocalOf { LightExtendedColors }
