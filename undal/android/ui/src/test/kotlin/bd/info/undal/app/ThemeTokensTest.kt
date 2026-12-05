package bd.info.undal.app.ui

import bd.info.undal.app.ui.theme.RiderPalette
import bd.info.undal.app.ui.theme.VendorPalette
import com.google.common.truth.Truth.assertThat
import java.io.File
import org.junit.Test

/**
 * The Kotlin palette against the CSS tokens.
 *
 * An Android app cannot read a CSS file at runtime, so the rider colour is duplicated
 * in `Theme.kt` — and a duplicated constant is a constant that will drift. This test
 * parses `packages/shared-ui/src/tokens.css` and fails if the two disagree, which makes
 * the duplication *checked* rather than trusted.
 *
 * The CSS is found by walking up from the working directory because Gradle's unit-test
 * working directory is the module (`undal/android/app`), not the repository root. If
 * the file cannot be found the test fails rather than skipping: a check that silently
 * passes when its input is missing is a check that stopped running months ago.
 */
class ThemeTokensTest {

    /**
     * Find `tokens.css` by walking up from the working directory.
     *
     * This test lives in `:ui` so it exercises the module that *owns* the theme. The walk
     * is why the module boundary did not break it: `:ui`'s working directory is
     * `android/ui`, one level deeper than `:app`'s, and both are inside the repository —
     * so the same upward search reaches `packages/shared-ui/src/tokens.css` from either.
     */
    private fun tokensCss(): File {
        var dir: File? = File(".").absoluteFile
        while (dir != null) {
            val candidate = File(dir, "packages/shared-ui/src/tokens.css")
            if (candidate.exists()) return candidate
            // Gradle may run a module's tests from the module directory or from the
            // project root depending on configuration; the second spelling covers the
            // root case without a second search loop.
            val fromRoot = File(dir, "undal/packages/shared-ui/src/tokens.css")
            if (fromRoot.exists()) return fromRoot
            dir = dir.parentFile
        }
        throw AssertionError(
            "tokens.css not found from ${File(".").absolutePath} upward — the palette " +
                "consistency check cannot run, and a skipped check is worse than none.",
        )
    }

    private fun tokenValue(name: String): String {
        val css = tokensCss().readText()
        val match = Regex("""--$name:\s*(#[0-9A-Fa-f]{6})""").find(css)
        return match?.groupValues?.get(1)
            ?: throw AssertionError("--$name is not declared in tokens.css")
    }

    @Test
    fun `the rider role colour matches the design tokens`() {
        // `--u-rider: #1F3C31` in light mode. If the CSS changes, this fails and the
        // Kotlin is updated in the same commit — the only way a duplicate stays true.
        // Uppercased on the CSS side: the token file is lowercase, and asserting a
        // case-insensitive match hides a token that stopped being a hex literal.
        assertThat(tokenValue("u-rider").uppercase()).isEqualTo("#1F3C31")
        assertThat(RiderPalette.role).isEqualTo(androidx.compose.ui.graphics.Color(0xFF1F3C31))
    }

    @Test
    fun `the urgent colour is amber and distinct from the role colour`() {
        // Amber means "act now" and must never be mistaken for the brand green.
        assertThat(RiderPalette.urgent).isNotEqualTo(RiderPalette.role)
        assertThat(RiderPalette.urgent).isNotEqualTo(RiderPalette.ok)
    }

    @Test
    fun `the role colour is legible on white at AAA`() {
        // #1F3C31 on white is 12.01:1 per 07 §3. This recomputes it rather than
        // quoting it, so a darkened brand colour cannot silently fail.
        val ratio = contrast(RiderPalette.role, androidx.compose.ui.graphics.Color(0xFFFFFFFF))
        assertThat(ratio).isAtLeast(7.0)
    }

    @Test
    fun `danger and ok are distinguishable in greyscale`() {
        // Colour alone must not carry meaning; these two differ by lightness as well
        // as hue, which is what makes the shift screen readable to a colour-blind rider.
        val dangerLuma = luminance(RiderPalette.danger)
        val okLuma = luminance(RiderPalette.ok)
        assertThat(Math.abs(dangerLuma - okLuma)).isGreaterThan(0.02)
    }

    private fun luminance(color: androidx.compose.ui.graphics.Color): Double {
        fun channel(c: Float): Double {
            val v = c.toDouble()
            return if (v <= 0.03928) v / 12.92 else Math.pow((v + 0.055) / 1.055, 2.4)
        }
        return 0.2126 * channel(color.red) + 0.7152 * channel(color.green) + 0.0722 * channel(color.blue)
    }

    private fun contrast(a: androidx.compose.ui.graphics.Color, b: androidx.compose.ui.graphics.Color): Double {
        val la = luminance(a)
        val lb = luminance(b)
        val lighter = Math.max(la, lb)
        val darker = Math.min(la, lb)
        return (lighter + 0.05) / (darker + 0.05)
    }

    @Test
    fun `the vendor role colour matches the design tokens`() {
        // The design system calls the vendor role *partner*; the Kotlin is `VendorPalette`
        // because that is the flavour's name. Same colour, two names — and this is what
        // stops the second name from acquiring a second value.
        assertThat(tokenValue("u-partner").uppercase()).isEqualTo("#213D35")
        assertThat(VendorPalette.role).isEqualTo(androidx.compose.ui.graphics.Color(0xFF213D35))
    }

    @Test
    fun `the accept window's warning pair matches the design tokens`() {
        // §5.1: the countdown is ink on warning background at 7.36:1. Both halves are
        // asserted, because the contrast ratio is a property of the *pair*.
        assertThat(tokenValue("u-warning-bg").uppercase()).isEqualTo("#FFF4D6")
        assertThat(tokenValue("u-warning-ink").uppercase()).isEqualTo("#6B4A00")
        assertThat(VendorPalette.warningBg).isEqualTo(androidx.compose.ui.graphics.Color(0xFFFFF4D6))
        assertThat(VendorPalette.warningInk).isEqualTo(androidx.compose.ui.graphics.Color(0xFF6B4A00))
    }

    @Test
    fun `the vendor's danger and success match the design tokens`() {
        assertThat(tokenValue("u-danger").uppercase()).isEqualTo("#A32035")
        assertThat(tokenValue("u-success").uppercase()).isEqualTo("#1F6B4F")
        assertThat(VendorPalette.danger).isEqualTo(androidx.compose.ui.graphics.Color(0xFFA32035))
        assertThat(VendorPalette.ok).isEqualTo(androidx.compose.ui.graphics.Color(0xFF1F6B4F))
    }
}
