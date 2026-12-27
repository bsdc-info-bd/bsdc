package bd.info.bsdc.app.core.media

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class BsdcBillboardSlotSessionTest {
    private data class Item(val id: String)

    private val rows = listOf("a", "b", "c", "d").map(::Item)

    @Test
    fun `selection preserves the current claim and excludes siblings`() {
        val session = BsdcBillboardSlotPageSession()
        assertTrue(session.claim("one", "a"))
        assertTrue(session.claim("two", "b"))
        assertEquals(
            rows[0],
            selectBsdcBillboardSlot(
                rows, 0, session.hiddenIds(), session.exclusionsFor("one"),
                session.claimFor("one"), Item::id, { session.canUse("one", it) },
            ),
        )
        assertEquals(
            rows[2],
            selectBsdcBillboardSlot(
                rows, 0, session.hiddenIds(), session.exclusionsFor("three"),
                null, Item::id, { session.canUse("three", it) },
            ),
        )
    }

    @Test
    fun `page budget releases a claim for replacement`() {
        val session = BsdcBillboardSlotPageSession()
        assertTrue(session.claim("one", "a"))
        assertTrue(session.claim("two", "b"))
        assertTrue(session.claim("three", "c"))
        assertFalse(session.canUse("four", "d"))
        session.release("two")
        assertTrue(session.canUse("four", "d"))
        assertTrue(session.claim("four", "d"))
        assertEquals("d", session.claimFor("four"))
    }

    @Test
    fun `claim replacement advances the sibling lifecycle`() {
        val session = BsdcBillboardSlotPageSession()
        val initial = session.lifecycleRevision
        assertTrue(session.claim("one", "a"))
        assertEquals(initial, session.lifecycleRevision)
        assertTrue(session.claim("one", "b"))
        assertEquals(initial + 1, session.lifecycleRevision)
        session.release("one")
        assertEquals(initial + 2, session.lifecycleRevision)
    }

    @Test
    fun `hide is synchronous and prevents reuse`() {
        val session = BsdcBillboardSlotPageSession()
        session.claim("one", "a")
        session.hide("one", "a")
        assertNull(session.claimFor("one"))
        assertFalse(session.canUse("two", "a"))
        assertEquals(
            rows[1],
            selectBsdcBillboardSlot(
                rows, 0, session.hiddenIds(), session.exclusionsFor("two"),
                null, Item::id, { session.canUse("two", it) },
            ),
        )
    }
}
