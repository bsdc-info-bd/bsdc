package bd.info.bsdc.app.core.media

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class BsdcAdSlotSessionTest {
    private data class Item(val creativeId: String)

    private val rows = listOf("a", "b", "c", "d").map(::Item)

    @Test
    fun `selection avoids sibling claims without skipping the preferred row`() {
        assertEquals(
            rows[1],
            selectBsdcAdSlot(rows, 1, emptySet(), emptySet(), null, Item::creativeId),
        )
        assertEquals(
            rows[1],
            selectBsdcAdSlot(rows, 0, emptySet(), setOf("a"), null, Item::creativeId),
        )
        assertEquals(
            rows[2],
            selectBsdcAdSlot(rows, 1, emptySet(), setOf("a", "b"), null, Item::creativeId),
        )
    }

    @Test
    fun `page budget releases a claim for replacement`() {
        val session = BsdcAdSlotPageSession()
        assertTrue(session.claim("one", "a"))
        assertTrue(session.claim("two", "b"))
        assertTrue(session.claim("three", "c"))
        assertFalse(session.canUse("four", "d"))
        assertFalse(session.claim("four", "d"))
        session.release("two")
        assertTrue(session.canUse("four", "d"))
        assertTrue(session.claim("four", "d"))
        assertEquals("d", session.claimFor("four"))
    }

    @Test
    fun `hide is synchronous and prevents reuse`() {
        val session = BsdcAdSlotPageSession()
        session.claim("one", "a")
        session.hide("one", "a")
        assertNull(session.claimFor("one"))
        assertFalse(session.canUse("two", "a"))
        assertEquals(
            rows[1],
            selectBsdcAdSlot(
                rows,
                0,
                session.hiddenIds(),
                session.exclusionsFor("two"),
                null,
                Item::creativeId,
                { session.canUse("two", it) },
            ),
        )
    }
}
