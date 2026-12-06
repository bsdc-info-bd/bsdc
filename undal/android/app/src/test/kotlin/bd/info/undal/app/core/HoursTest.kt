package bd.info.undal.app.core

import com.google.common.truth.Truth.assertThat
import org.junit.Test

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
        assertThat(verdict.valid).isTrue()
        assertThat(verdict.qualifyingDays).isEqualTo(6)
        assertThat(verdict.totalMinutes).isEqualTo(6 * 12 * 60)
        assertThat(verdict.shortDays.isEmpty()).isTrue()
    }

    @Test
    fun `five days is the floor, four days is not`() {
        val five = Hours.DAYS.take(5).associateWith { day() } +
            mapOf("thu" to day(open = false), "fri" to day(open = false))
        assertThat(Hours.verdict(five).qualifyingDays).isEqualTo(5)
        assertThat(Hours.verdict(five).valid).isTrue()

        val four = Hours.DAYS.take(4).associateWith { day() }
        assertThat(Hours.verdict(four).valid).isFalse()
        assertThat(Hours.verdict(four).qualifyingDays).isEqualTo(4)
    }

    @Test
    fun `a day open three hours is short, and is named`() {
        // 3 hours is below the 4-hour floor but above zero, so it is *short* rather than
        // *broken* — two different fixes, two different messages. The week is still valid
        // (five other days clear the floor) but the short day is called out.
        val week = Hours.defaultWeek() + ("wed" to day("10:00", "13:00"))
        val verdict = Hours.verdict(week)
        assertThat(verdict.shortDays).isEqualTo(listOf("wed"))
        assertThat(verdict.valid).isTrue()
        assertThat(verdict.summary.contains("under 4 hours")).isTrue()
    }

    @Test
    fun `exactly four hours counts`() {
        // The boundary is inclusive on the server (`minutes >= 4 * 60`), so it must be
        // inclusive here: an off-by-one makes a vendor's last valid week invalid.
        val week = Hours.DAYS.take(5).associateWith { day("10:00", "14:00") }
        val verdict = Hours.verdict(week)
        assertThat(verdict.qualifyingDays).isEqualTo(5)
        assertThat(verdict.valid).isTrue()
    }

    @Test
    fun `a malformed time is broken, not short, and never counts`() {
        // `9:00` is not `HH:MM`. The server skips such a day rather than failing the week,
        // so six other good days still make this valid — and the screen says which day to
        // fix, because a vendor cannot act on "invalid".
        val week = Hours.defaultWeek() + ("mon" to day("9:00", "22:00"))
        val verdict = Hours.verdict(week)
        assertThat(verdict.brokenDays).isEqualTo(listOf("mon"))
        assertThat(verdict.qualifyingDays).isEqualTo(5)
        assertThat(verdict.valid).isTrue()
        assertThat(verdict.summary.startsWith("Check the times")).isTrue()
    }

    @Test
    fun `a week whose only six days include two broken ones fails`() {
        // The boundary the previous test does not reach: dropping from five good days to
        // four is what makes a week invalid, and validity must track that count alone.
        val week = Hours.defaultWeek() +
            ("mon" to day("9:00", "22:00")) +
            ("tue" to day("22:00", "22:00"))
        val verdict = Hours.verdict(week)
        assertThat(verdict.brokenDays).isEqualTo(listOf("mon", "tue"))
        assertThat(verdict.qualifyingDays).isEqualTo(4)
        assertThat(verdict.valid).isFalse()
    }

    @Test
    fun `opening and closing at the same moment is a closed day`() {
        val verdict = Hours.verdict(mapOf("mon" to day("10:00", "10:00")))
        assertThat(verdict.brokenDays).isEqualTo(listOf("mon"))
        assertThat(Hours.openMinutes(day("10:00", "10:00"))).isEqualTo(0)
    }

    @Test
    fun `a window past midnight counts the hours served, not a negative`() {
        // 22:00–02:00 is four hours, and a takeaway that serves past midnight is the
        // normal case in Dhaka, not an edge case.
        assertThat(Hours.openMinutes(day("22:00", "02:00"))).isEqualTo(4 * 60)
        assertThat(Hours.openMinutes(day("23:00", "03:00"))).isEqualTo(4 * 60)
    }

    @Test
    fun `a closed day serves nothing whatever its typed hours say`() {
        assertThat(Hours.openMinutes(day("10:00", "22:00", open = false))).isEqualTo(0)
    }

    @Test
    fun `parses a strict clock and refuses anything else`() {
        assertThat(Hours.minutesOf("00:00")).isEqualTo(0)
        assertThat(Hours.minutesOf("10:05")).isEqualTo(605)
        assertThat(Hours.minutesOf("23:59")).isEqualTo(23 * 60 + 59)
        // No single-digit hour, no seconds, no stray text: the Worker's regex is the same.
        assertThat(Hours.minutesOf("9:00")).isNull()
        assertThat(Hours.minutesOf("09:00:00")).isNull()
        assertThat(Hours.minutesOf("24:00")).isNull()
        assertThat(Hours.minutesOf("")).isNull()
    }

    @Test
    fun `stepping wraps inside the day`() {
        assertThat(Hours.step("09:45", 15)).isEqualTo("10:00")
        assertThat(Hours.step("09:45", -15)).isEqualTo("09:30")
        assertThat(Hours.step("23:45", 15)).isEqualTo("00:00")
        assertThat(Hours.step("00:00", -15)).isEqualTo("23:45")
        // A malformed value steps from midnight rather than throwing in a click handler.
        assertThat(Hours.step("nonsense", 15)).isEqualTo("00:15")
    }

    @Test
    fun `the default week is six twelve-hour days with Friday closed`() {
        val week = Hours.defaultWeek()
        assertThat(week.size).isEqualTo(7)
        assertThat(week.getValue("fri").open).isFalse()
        assertThat(week.getValue("sat").from).isEqualTo("10:00")
        assertThat(week.getValue("sat").to).isEqualTo("22:00")
    }
}
