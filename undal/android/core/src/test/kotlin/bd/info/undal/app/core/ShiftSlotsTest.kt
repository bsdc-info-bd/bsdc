package bd.info.undal.app.core

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * Shift slots, and the two ways a booking screen can lie.
 *
 * The first is a slot offered with no places left. The second is a slot offered that the
 * rider is already on, or that clashes with one they hold. Both are tested here because
 * both end the same way: a rider on a bike at 18:00 with no work.
 */
class ShiftSlotsTest {

    private val now = 1_767_000_000_000L // an arbitrary instant; every case is relative

    private fun slot(
        id: String = "s1",
        startInMinutes: Long = 120,
        minutes: Long = 240,
        capacity: Int = 10,
        booked: Int = 3,
        mine: Boolean = false,
        zone: String = "Mirpur",
    ) = ShiftSlots.Slot(
        id = id,
        zoneName = zone,
        startsAtMillis = now + startInMinutes * 60_000L,
        endsAtMillis = now + (startInMinutes + minutes) * 60_000L,
        capacity = capacity,
        booked = booked,
        bonusPoisha = 5_000,
        mine = mine,
    )

    @Test
    fun `places left is never negative, even when the server overcounts`() {
        assertThat(slot(capacity = 10, booked = 10).placesLeft).isEqualTo(0)
        assertThat(slot(capacity = 10, booked = 12).placesLeft).isEqualTo(0)
        assertThat(slot(capacity = 10, booked = 12).full).isTrue()
        assertThat(slot(capacity = 10, booked = 9).placesLeft).isEqualTo(1)
    }

    @Test
    fun `a full future slot is refused with a reason the screen can show`() {
        val verdict = slot(capacity = 4, booked = 4).bookable(now)
        assertThat(verdict).isEqualTo(ShiftSlots.Verdict.Full)
    }

    @Test
    fun `a slot starting inside the lead time is too soon, and says how soon`() {
        val verdict = slot(startInMinutes = 10).bookable(now)
        assertThat(verdict).isEqualTo(ShiftSlots.Verdict.TooSoon(10))
        // Exactly at the boundary is allowed: the rule is "at least half an hour".
        assertThat(slot(startInMinutes = 30).bookable(now)).isEqualTo(ShiftSlots.Verdict.Open)
    }

    @Test
    fun `a slot that has ended is finished, and one already held is not bookable again`() {
        assertThat(slot(startInMinutes = -300).bookable(now)).isEqualTo(ShiftSlots.Verdict.Finished)
        assertThat(slot(mine = true).bookable(now)).isEqualTo(ShiftSlots.Verdict.AlreadyBooked)
    }

    @Test
    fun `an open slot is open`() {
        assertThat(slot().bookable(now)).isEqualTo(ShiftSlots.Verdict.Open)
    }

    @Test
    fun `a clash names the shift the rider already holds`() {
        val held = slot(id = "held", startInMinutes = 60, minutes = 240, mine = true)
        val overlapping = slot(id = "new", startInMinutes = 120)
        val after = slot(id = "late", startInMinutes = 360, minutes = 120)

        assertThat(ShiftSlots.clash(overlapping, listOf(held))?.id).isEqualTo("held")
        assertThat(ShiftSlots.clash(after, listOf(held))).isNull()
    }

    @Test
    fun `a back-to-back shift is not a clash`() {
        val morning = slot(id = "am", startInMinutes = 0, minutes = 240, mine = true)
        val evening = slot(id = "pm", startInMinutes = 240, minutes = 240)
        assertThat(ShiftSlots.clash(evening, listOf(morning))).isNull()
    }

    @Test
    fun `a slot with no zone reads as anywhere in Dhaka, not as a blank`() {
        assertThat(slot(zone = "").zoneLabel()).isEqualTo("Anywhere in Dhaka")
        assertThat(slot(zone = "Mirpur").zoneLabel()).isEqualTo("Mirpur")
    }

    @Test
    fun `the label is the window in 24 hour form, because a rider reads 18 not 6 pm`() {
        // 2025-12-29T20:00:00+06:00 — a 22:00 start in Dhaka, four hours on.
        val evening = ShiftSlots.Slot(
            id = "s",
            zoneName = "Mirpur",
            startsAtMillis = 1767038400000L,
            endsAtMillis = 1767052800000L,
            capacity = 10,
            booked = 0,
            bonusPoisha = 0,
            mine = false,
        )
        assertThat(evening.label()).isEqualTo("22:00–02:00")
        assertThat(evening.minutes).isEqualTo(240)
    }

    @Test
    fun `the next slot is the soonest that has not started`() {
        val started = slot(id = "started", startInMinutes = -5)
        val soon = slot(id = "soon", startInMinutes = 60)
        val later = slot(id = "later", startInMinutes = 600)
        assertThat(ShiftSlots.next(listOf(later, started, soon), now)?.id).isEqualTo("soon")
        assertThat(ShiftSlots.next(listOf(started), now)).isNull()
    }

    @Test
    fun `reliability is at risk below seventy percent, but not before four shifts`() {
        val clean = ShiftSlots.Reliability(28, 10, 10, 0, 84, 100)
        assertThat(clean.atRisk).isFalse()
        assertThat(clean.summary()).isEqualTo("10 of 10 shifts attended · 84 deliveries")

        // One shift and one miss is not a pattern; a dispatcher should not see a warning.
        assertThat(ShiftSlots.Reliability(28, 1, 0, 1, 0, 0).atRisk).isFalse()
        assertThat(ShiftSlots.Reliability(28, 8, 4, 4, 20, 50).atRisk).isTrue()
    }
}
