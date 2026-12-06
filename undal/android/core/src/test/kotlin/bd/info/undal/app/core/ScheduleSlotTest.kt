package bd.info.undal.app.core

import com.google.common.truth.Truth.assertThat
import org.junit.Test
import java.time.LocalDateTime
import java.time.ZoneOffset

/**
 * The slot arithmetic, asserted against `0184`'s three rules.
 *
 * Every fixture is built from a literal Dhaka wall-clock time (`dhaka(2026, 12, 5, 11, 0)`)
 * rather than an epoch constant, because the rules are about *what a customer sees on a
 * calendar*: "lunch today is too soon at eleven o'clock" is a sentence a person can check,
 * and `1764…` is not.
 */
class ScheduleSlotTest {

    @Test
    fun `the week is every segment from today to the last bookable day`() {
        val now = dhaka(2026, 12, 5, 11, 0)
        val week = ScheduleSlot.week(now, ScheduleSlot.DHAKA_OFFSET_MS)

        // Eight calendar days (today plus `max_schedule_days()`), three windows each, in the
        // order a menu prints them rather than the order a map happens to iterate.
        assertThat(week).hasSize(8 * 3)
        assertThat(week.take(3).map { it.segment })
            .containsExactly(
                ScheduleSlot.Segment.LUNCH,
                ScheduleSlot.Segment.AFTERNOON,
                ScheduleSlot.Segment.DINNER,
            )
            .inOrder()
        assertThat(week.map { it.dayOffset }.distinct()).containsExactly(0, 1, 2, 3, 4, 5, 6, 7).inOrder()
    }

    @Test
    fun `a window too soon to cook is marked unavailable, not hidden`() {
        // Eleven in the morning: a twelve o'clock lunch is an hour out, and `0190` promises
        // a kitchen up to three. A picker that dropped the row would read as "closed for lunch".
        val now = dhaka(2026, 12, 5, 11, 0)
        val lunch = ScheduleSlot.week(now, ScheduleSlot.DHAKA_OFFSET_MS).first { it.dayOffset == 0 }

        assertThat(lunch.available).isFalse()
        assertThat(lunch.note).isEqualTo("Too soon to cook — pick a window at least 3 hours ahead.")
    }

    @Test
    fun `dinner tonight is offered from eleven in the morning`() {
        val now = dhaka(2026, 12, 5, 11, 0)
        val dinner = ScheduleSlot.week(now, ScheduleSlot.DHAKA_OFFSET_MS)
            .first { it.dayOffset == 0 && it.segment == ScheduleSlot.Segment.DINNER }

        assertThat(dinner.available).isTrue()
        assertThat(dinner.note).isNull()
        assertThat(dinner.window()).isEqualTo("18:00–22:00")
        assertThat(dinner.label()).isEqualTo("Today · Dinner · 18:00–22:00")
    }

    @Test
    fun `a window that has begun is past, and one within the grace is not`() {
        val now = dhaka(2026, 12, 5, 19, 0)
        val slot = { startsAt: Long ->
            ScheduleSlot.Slot(
                segment = ScheduleSlot.Segment.DINNER,
                dayStartMillis = now,
                dayOffset = 0,
                startsAtMillis = startsAt,
                endsAtMillis = startsAt + ScheduleSlot.HOUR_MS,
                available = true,
            )
        }

        // `undal.schedule_order` refuses `p_when < now() - interval '1 minute'`; nine seconds
        // inside that grace is a phone whose clock is fast, not a customer booking the past.
        assertThat(ScheduleSlot.refusal(slot(now - 9_000), now))
            .isEqualTo("Too soon to cook — pick a window at least 3 hours ahead.")
        assertThat(ScheduleSlot.refusal(slot(now - 90_000), now))
            .isEqualTo("This window has already started. Pick a later one.")
    }

    @Test
    fun `beyond a week the picker refuses before the server has to`() {
        val now = dhaka(2026, 12, 5, 11, 0)
        val tooFar = ScheduleSlot.Slot(
            segment = ScheduleSlot.Segment.DINNER,
            dayStartMillis = now,
            dayOffset = ScheduleSlot.MAX_DAYS + 1,
            startsAtMillis = now + (ScheduleSlot.MAX_DAYS + 1) * ScheduleSlot.DAY_MS,
            endsAtMillis = now + (ScheduleSlot.MAX_DAYS + 1) * ScheduleSlot.DAY_MS,
            available = true,
        )

        // The database's own `22007`, in the customer's words rather than SQL's.
        assertThat(ScheduleSlot.refusal(tooFar, now)).isEqualTo("Bookings open 7 days ahead.")
    }

    @Test
    fun `the recommendation is the soonest window that can actually be cooked`() {
        // Eleven in the morning: lunch is an hour away and dinner is seven, so the
        // *afternoon* row is the recommendation — never the first row drawn.
        val morning = dhaka(2026, 12, 5, 11, 0)
        val early = ScheduleSlot.recommended(
            ScheduleSlot.week(morning, ScheduleSlot.DHAKA_OFFSET_MS),
            morning,
        )!!
        assertThat(early.label()).isEqualTo("Today · Afternoon · 15:00–18:00")

        // Half past two: the afternoon is now too soon as well, so the recommendation is
        // dinner, three and a half hours out — the first row that clears the lead.
        val afternoon = dhaka(2026, 12, 5, 14, 30)
        val late = ScheduleSlot.recommended(
            ScheduleSlot.week(afternoon, ScheduleSlot.DHAKA_OFFSET_MS),
            afternoon,
        )!!
        assertThat(late.label()).isEqualTo("Today · Dinner · 18:00–22:00")
    }

    @Test
    fun `minutes until a slot never goes negative`() {
        val now = dhaka(2026, 12, 5, 18, 0)
        val dinner = ScheduleSlot.week(now, ScheduleSlot.DHAKA_OFFSET_MS)
            .first { it.dayOffset == 0 && it.segment == ScheduleSlot.Segment.DINNER }

        // The slot has just opened: the honest answer is zero, not a negative number that
        // some formatter would later render as "-0 minutes".
        assertThat(ScheduleSlot.minutesUntil(dinner, now)).isEqualTo(0)
        assertThat(ScheduleSlot.minutesUntil(dinner, now + ScheduleSlot.HOUR_MS)).isEqualTo(0)
        assertThat(ScheduleSlot.minutesUntil(dinner, now - 3 * ScheduleSlot.HOUR_MS)).isEqualTo(180)
    }

    @Test
    fun `the confirmation line says how far away the window is`() {
        val now = dhaka(2026, 12, 5, 11, 0)
        val week = ScheduleSlot.week(now, ScheduleSlot.DHAKA_OFFSET_MS)
        val afternoon = week.first { it.dayOffset == 0 && it.segment == ScheduleSlot.Segment.AFTERNOON }
        val lunchTomorrow = week.first { it.dayOffset == 1 && it.segment == ScheduleSlot.Segment.LUNCH }
        val dinnerTomorrow = week.first { it.dayOffset == 1 && it.segment == ScheduleSlot.Segment.DINNER }

        // Four hours to the afternoon: hours, not "240 minutes".
        assertThat(ScheduleSlot.describe(afternoon, now))
            .isEqualTo("Today · Afternoon · 15:00–18:00 — in 4 hours")

        // Beyond a day the sentence switches to days — at 25 hours a customer who reads
        // "in 25 hours" has to do the division themselves, and the whole point of the line
        // is that they do not have to.
        assertThat(ScheduleSlot.describe(lunchTomorrow, now))
            .isEqualTo("Tomorrow · Lunch · 12:00–15:00 — in 1 day")
        assertThat(ScheduleSlot.describe(dinnerTomorrow, now))
            .isEqualTo("Tomorrow · Dinner · 18:00–22:00 — in 1 day")
    }

    @Test
    fun `a window four days out is counted in days`() {
        val now = dhaka(2026, 12, 5, 11, 0)
        val later = ScheduleSlot.week(now, ScheduleSlot.DHAKA_OFFSET_MS)
            .first { it.dayOffset == 4 && it.segment == ScheduleSlot.Segment.DINNER }

        // 2026-12-09 at 18:00 is 103 hours away: "in 4 days", not "in 103 hours".
        assertThat(ScheduleSlot.describe(later, now))
            .isEqualTo("Wed 9 Dec · Dinner · 18:00–22:00 — in 4 days")
    }

    @Test
    fun `the longest day is named, not numbered`() {
        val now = dhaka(2026, 12, 5, 11, 0)
        val week = ScheduleSlot.week(now, ScheduleSlot.DHAKA_OFFSET_MS)
        val lastDinner = week.last()

        // 2026-12-12 is a Saturday. A name is what a customer checks against a calendar.
        assertThat(lastDinner.label()).startsWith("Sat 12 Dec · Dinner · 18:00–22:00")
    }

    @Test
    fun `an order's scheduled time survives the trip from json, and junk does not`() {
        assertThat(ScheduleSlot.fromIso("2026-12-05T13:00:00+00:00"))
            .isEqualTo(dhaka(2026, 12, 5, 19, 0))
        assertThat(ScheduleSlot.fromIso("2026-12-05T13:00:00Z"))
            .isEqualTo(dhaka(2026, 12, 5, 19, 0))
        assertThat(ScheduleSlot.fromIso(null)).isNull()
        assertThat(ScheduleSlot.fromIso("")).isNull()
        assertThat(ScheduleSlot.fromIso("tomorrow-ish")).isNull()
    }

    @Test
    fun `midnight is midnight in Dhaka and not in UTC`() {
        val now = dhaka(2026, 12, 5, 0, 30)
        assertThat(ScheduleSlot.dayStart(now, ScheduleSlot.DHAKA_OFFSET_MS))
            .isEqualTo(dhaka(2026, 12, 5, 0, 0))
        // And read with no offset, that same instant sits on 3 December 18:30 UTC, so midnight
        // is a different moment entirely — which is why the offset is an argument.
        assertThat(ScheduleSlot.dayStart(now, 0)).isEqualTo(dhaka(2026, 12, 4, 6, 0))
    }

    /** A Dhaka wall-clock time as epoch millis. `+06:00`, no DST, every day of the year. */
    private fun dhaka(year: Int, month: Int, day: Int, hour: Int, minute: Int): Long =
        LocalDateTime.of(year, month, day, hour, minute)
            .toInstant(ZoneOffset.ofHours(6))
            .toEpochMilli()
}
