package bd.info.bsdc.app.core.designsystem

import org.junit.Assert.assertEquals
import org.junit.Test

class AppThemeTest {
    @Test
    fun `app entry point exposes only the fixed light scheme`() {
        assertEquals(BsdcLightColorScheme, AppLightColorScheme)
        assertEquals(BsdcPalette.LightBg, BsdcLightColorScheme.background)
        assertEquals(BsdcPalette.LightText, BsdcLightColorScheme.onBackground)
        assertEquals(BsdcPalette.LightSurface2, BsdcLightColorScheme.surfaceVariant)
    }

    @Test
    fun `extended tokens use the same light palette as Material colors`() {
        assertEquals(BsdcPalette.LightBorder, LightExtendedColors.border)
        assertEquals(BsdcPalette.LightSurface2, LightExtendedColors.surfaceElevated)
        assertEquals(BsdcPalette.LightGreen800, LightExtendedColors.brandStrong)
        assertEquals(BsdcPalette.LightGreen200, LightExtendedColors.brandSoft)
        assertEquals(BsdcPalette.LightTextMuted, BsdcLightColorScheme.onSurfaceVariant)
    }
}
