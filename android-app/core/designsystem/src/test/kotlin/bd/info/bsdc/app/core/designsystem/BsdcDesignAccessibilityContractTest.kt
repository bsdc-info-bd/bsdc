package bd.info.bsdc.app.core.designsystem

import androidx.compose.material3.ColorScheme
import androidx.compose.ui.graphics.Color
import java.io.File
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import org.junit.Assert.assertTrue
import org.junit.Test

class BsdcDesignAccessibilityContractTest {
    @Test
    fun `light and dark Material text roles meet WCAG AA contrast`() {
        assertMaterialTextContrast("light", BsdcLightColorScheme, minimumRatio = 4.5)
        assertMaterialTextContrast("dark", BsdcDarkColorScheme, minimumRatio = 4.5)
    }

    @Test
    fun `high contrast Material text roles meet WCAG AAA contrast`() {
        assertMaterialTextContrast("high contrast", BsdcHighContrastColorScheme, minimumRatio = 7.0)
    }

    @Test
    fun `semantic brand status text meets AA on its paired surface`() {
        assertContrast("light brand", LightExtendedColors.brandStrong, LightExtendedColors.brandSoft)
        assertContrast("light blue", LightExtendedColors.accentBlue, LightExtendedColors.accentBlueSoft)
        assertContrast("light danger", LightExtendedColors.danger, LightExtendedColors.dangerSoft)
        assertContrast("light warning", LightExtendedColors.warn, LightExtendedColors.warnSoft)
        assertContrast("light tag violet", LightExtendedColors.tagViolet, LightExtendedColors.tagVioletSoft)
        assertContrast("light tag teal", LightExtendedColors.tagTeal, LightExtendedColors.tagTealSoft)

        assertContrast("dark brand", DarkExtendedColors.brandStrong, DarkExtendedColors.brandSoft)
        assertContrast("dark blue", DarkExtendedColors.accentBlue, DarkExtendedColors.accentBlueSoft)
        assertContrast("dark danger", DarkExtendedColors.danger, DarkExtendedColors.dangerSoft)
        assertContrast("dark warning", DarkExtendedColors.warn, DarkExtendedColors.warnSoft)
        assertContrast("dark tag violet", DarkExtendedColors.tagViolet, DarkExtendedColors.tagVioletSoft)
        assertContrast("dark tag teal", DarkExtendedColors.tagTeal, DarkExtendedColors.tagTealSoft)

        assertContrast(
            "high contrast brand",
            HighContrastExtendedColors.brandStrong,
            HighContrastExtendedColors.brandSoft,
            minimumRatio = 7.0,
        )
        assertContrast(
            "high contrast blue",
            HighContrastExtendedColors.accentBlue,
            HighContrastExtendedColors.accentBlueSoft,
            minimumRatio = 7.0,
        )
        assertContrast(
            "high contrast danger",
            HighContrastExtendedColors.danger,
            HighContrastExtendedColors.dangerSoft,
            minimumRatio = 7.0,
        )
        assertContrast(
            "high contrast warning",
            HighContrastExtendedColors.warn,
            HighContrastExtendedColors.warnSoft,
            minimumRatio = 7.0,
        )
        assertContrast(
            "high contrast tag violet",
            HighContrastExtendedColors.tagViolet,
            HighContrastExtendedColors.tagVioletSoft,
            minimumRatio = 7.0,
        )
        assertContrast(
            "high contrast tag teal",
            HighContrastExtendedColors.tagTeal,
            HighContrastExtendedColors.tagTealSoft,
            minimumRatio = 7.0,
        )
    }

    @Test
    fun `system animation scale zero enables reduced motion`() {
        assertTrue(systemUsesReducedMotion(0f))
        assertTrue(systemUsesReducedMotion(-0.1f))
        org.junit.Assert.assertFalse(systemUsesReducedMotion(0.5f))
        org.junit.Assert.assertFalse(systemUsesReducedMotion(1f))
    }

    @Test
    fun `icon controls use touch tokens labels and observe the OS motion setting`() {
        val components = File("src/main/kotlin/bd/info/bsdc/app/core/designsystem/BsdcComponents.kt").readText()
        val renderer = File("src/main/kotlin/bd/info/bsdc/app/core/designsystem/PostMarkdownRenderer.kt").readText()
        val theme = File("src/main/kotlin/bd/info/bsdc/app/core/designsystem/BsdcTheme.kt").readText()

        assertTrue(components.contains(".sizeIn(minWidth = BsdcMinimumTouchTargetSize, minHeight = BsdcMinimumTouchTargetSize)"))
        assertTrue(components.contains("contentDescription: String"))
        assertTrue(renderer.contains("IconToggleButton("))
        assertTrue(renderer.contains(".heightIn(min = BsdcMinimumTouchTargetSize)"))
        assertTrue(renderer.contains("copyActionLabel"))
        assertTrue(renderer.contains("lineNumberDescription"))
        assertTrue(theme.contains("registerContentObserver"))
        assertTrue(theme.contains("Settings.Global.ANIMATOR_DURATION_SCALE"))
    }

    @Test
    fun `shared minimum interactive target is at least 48 dp`() {
        assertTrue(
            "Touch target was ${BsdcMinimumTouchTargetSize.value}dp",
            BsdcMinimumTouchTargetSize.value >= 48f,
        )
    }

    private fun assertMaterialTextContrast(
        theme: String,
        scheme: ColorScheme,
        minimumRatio: Double,
    ) {
        val pairs = listOf(
            "primary" to (scheme.onPrimary to scheme.primary),
            "primary container" to (scheme.onPrimaryContainer to scheme.primaryContainer),
            "secondary" to (scheme.onSecondary to scheme.secondary),
            "secondary container" to (scheme.onSecondaryContainer to scheme.secondaryContainer),
            "tertiary" to (scheme.onTertiary to scheme.tertiary),
            "tertiary container" to (scheme.onTertiaryContainer to scheme.tertiaryContainer),
            "background" to (scheme.onBackground to scheme.background),
            "surface" to (scheme.onSurface to scheme.surface),
            "surface variant" to (scheme.onSurfaceVariant to scheme.surfaceVariant),
            "error" to (scheme.onError to scheme.error),
            "error container" to (scheme.onErrorContainer to scheme.errorContainer),
        )
        pairs.forEach { (role, colors) ->
            assertContrast("$theme $role", colors.first, colors.second, minimumRatio)
        }
    }

    private fun assertContrast(
        name: String,
        foreground: Color,
        background: Color,
        minimumRatio: Double = 4.5,
    ) {
        val foregroundLuminance = relativeLuminance(foreground)
        val backgroundLuminance = relativeLuminance(background)
        val ratio = (max(foregroundLuminance, backgroundLuminance) + 0.05) /
            (min(foregroundLuminance, backgroundLuminance) + 0.05)
        assertTrue(
            "$name contrast ratio is ${"%.2f".format(ratio)}:1; expected at least ${minimumRatio}:1",
            ratio >= minimumRatio,
        )
    }

    private fun relativeLuminance(color: Color): Double {
        fun linearize(channel: Float): Double {
            val value = channel.toDouble()
            return if (value <= 0.04045) value / 12.92 else ((value + 0.055) / 1.055).pow(2.4)
        }
        return 0.2126 * linearize(color.red) +
            0.7152 * linearize(color.green) +
            0.0722 * linearize(color.blue)
    }
}
