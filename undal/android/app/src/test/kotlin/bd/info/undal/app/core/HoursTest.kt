package bd.info.undal.app.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * The opening-hours rule, pinned to the server's.
 *
 * `packages/shared-math/src/schedule.ts` decides whether a store may be live; this object
 * decides what the vendor's screen says *while they type*. If the two disagree, the screen
 * green-lights a week the Worker then refuses — the worst of both worlds, because the
 * vendor has already been told it was fine.
 *
 * The worked examples below are the same ones the TypeScript suite uses.
 */
class HoursTest {

    private fun day(from: String = "10:00", to: String = "22:00", open: Boolean = true) =
        Hours.Day(open = open, from = from, to = to)

    @Test
    fun `a full six-day week clears the rule`() {
        val verdict = Hours.verdict(Hours.defaultWeek())
        assertTrue(verdict.valid, "six days of 12 hours is exactly what the brief asks for")
        assertEquals(6, verdict.qualifyingDays)
        assertEquals(6 * 12 * 60, verdict.totalMinutes)
        assertTrue(verdict.shortDays.isEmpty())
    }

    @Test
    fun `five days is the floor, four days is not`() {
        val five = Hours.DAYS.take(5).associateWith { day() } +
            mapOf("thu" to day(open = false), "fri" to day(open = false))
        assertEquals(5, Hours.verdict(five).qualifyingDays)
        assertTrue(Hours.verdict(five).valid)

        val four = Hours.DAYS.take(4).associateWith { day() }
        assertFalse(Hours.verdict(four).valid)
        assertEquals(4, Hours.verdict(four).qualifyingDays)
    }

    @Test
    fun `a day open three hours is short, and is named`() {
        // 3 hours is below the 4-hour floor but above zero, so it is *short* rather than
        // *broken* — two different fixes, two different messages.
        val week = Hours.defaultWeek() + ("wed" to day("10:00", "13:00"))
        val verdict = Hours.verdict(week)
        assertEquals(listOf("wed"), verdict.shortDays)
        assertTrue(verdict.summary.contains("Wed") || verdict.summary.contains("5 of 5"))
    }

    @Test
    fun `exactly four hours counts`() {
        // The boundary is inclusive on the server (`minutes >= 4 * 60`), so it must be
        // inclusive here: an off-by-one makes a vendor's last valid week invalid.
        val week = Hours.DAYS.take(5).associateWith { day("10:00", "14:00") }
        val verdict = Hours.verdict(week)
        assertEquals(5, verdict.qualifyingDays)
        assertTrue(verdict.valid)
    }

    @Test
    fun `a malformed time is broken, not short`() {
        val week = Hours.defaultWeek() + ("mon" to day("9:00", "22:00"))
        val verdict = Hours.verdict(week)
        assertEquals(listOf("mon"), verdict.brokenDays)
        // A broken clock blocks the week outright rather than being counted as zero.
        assertFalse(verdict.valid)
        assertTrue(verdict.summary.startsWith("Check the times"))
    }

    @Test
    fun `opening and closing at the same moment is a closed day`() {
        val verdict = Hours.verdict(mapOf("mon" to day("10:00", "10:00")))
        assertEquals(listOf("mon"), verdict.brokenDays)
        assertEquals(0, Hours.openMinutes(day("10:00", "10:00")))
    }

    @Test
    fun `a window past midnight counts the hours served, not a negative`() {
        // 22:00–02:00 is four hours, and a takeaway that serves past midnight is the
        // normal case in Dhaka, not an edge case.
        assertEquals(4 * 60, Hours.openMinutes(day("22:00", "02:00")))
        assertEquals(4 * 60, Hours.openMinutes(day("23:00", "03:00")))
    }

    @Test
    fun `a closed day serves nothing whatever its typed hours say`() {
        assertEquals(0, Hours.openMinutes(day("10:00", "22:00", open = false)))
    }

    @Test
    fun `parses a strict clock and refuses anything else`() {
        assertEquals(0, Hours.minutesOf("00:00"))
        assertEquals(605, Hours.minutesOf("10:05"))
        assertEquals(23 * 60 + 59, Hours.minutesOf("23:59"))
        // No single-digit hour, no seconds, no stray text: the Worker's regex is the same.
        assertNull(Hours.minutesOf("9:00"))
        assertNull(Hours.minutesOf("09:00:00"))
        assertNull(Hours.minutesOf("24:00"))
        assertNull(Hours.minutesOf(""))
    }

    @Test
    fun `stepping wraps inside the day`() {
        assertEquals("10:00", Hours.step("09:45", 15))
        assertEquals("09:30", Hours.step("09:45", -15))
        assertEquals("00:00", Hours.step("23:45", 15))
        assertEquals("23:45", Hours.step("00:00", -15))
        // A malformed value steps from midnight rather than throwing in a click handler.
        assertEquals("00:15", Hours.step("nonsense", 15))
    }

    @Test
    fun `the default week is six twelve-hour days with Friday closed`() {
        val week = Hours.defaultWeek()
        assertEquals(7, week.size)
        assertFalse(week.getValue("fri").open, "Friday is the day off in Bangladesh")
        assertEquals("10:00", week.getValue("sat").from)
        assertEquals("22:00", week.getValue("sat").to)
    }
}
