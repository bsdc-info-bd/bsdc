package bd.info.bsdc.app.core.designsystem

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BsdcAdaptiveLayoutTest {
    @Test
    fun `classifies compact medium and expanded widths at the breakpoints`() {
        assertEquals(BsdcWindowWidthClass.COMPACT, bsdcWindowWidthClass(599))
        assertEquals(BsdcWindowWidthClass.MEDIUM, bsdcWindowWidthClass(600))
        assertEquals(BsdcWindowWidthClass.MEDIUM, bsdcWindowWidthClass(839))
        assertEquals(BsdcWindowWidthClass.EXPANDED, bsdcWindowWidthClass(840))
    }

    @Test
    fun `uses the bottom bar only for compact widths`() {
        assertFalse(bsdcShouldUseNavigationRail(599))
        assertTrue(bsdcShouldUseNavigationRail(600))
        assertTrue(bsdcShouldUseNavigationRail(840))
    }
}
