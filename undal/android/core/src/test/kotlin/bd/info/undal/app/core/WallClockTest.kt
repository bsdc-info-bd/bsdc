package bd.info.undal.app.core

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * Absolute instants rendered in Dhaka.
 *
 * The whole point of this object is that it does *not* consult the handset's zone: a rider
 * whose phone is still on a Gulf timezone must see the shift at the hour the dispatcher
 * wrote it, or they turn up four hours early.
 */
class WallClockTest {

    /** 2025-12-29T16:00:00Z — 22:00 the same evening in Dhaka. */
    private val evening = 1767024000000L

    @Test
    fun `an instant renders in Dhaka regardless of the handset's zone`() {
        assertThat(WallClock.timeOf(evening)).isEqualTo("22:00")
        assertThat(WallClock.dateOf(evening)).isEqualTo("2025-12-29")
    }

    @Test
    fun `midnight local is still the same day, though UTC says it is the evening before`() {
        // 2025-12-29T18:00:00Z = 2025-12-30T00:00 in Dhaka. The *shift* belongs to the
        // 30th, and a schedule keyed on UTC would file it on the 29th.
        val localMidnight = evening + 2 * 60 * 60 * 1000L
        assertThat(WallClock.timeOf(localMidnight)).isEqualTo("00:00")
        assertThat(WallClock.dateOf(localMidnight)).isEqualTo("2025-12-30")
    }

    @Test
    fun `an instant just before local midnight is still the old day and 23 59`() {
        val beforeMidnight = evening + 2 * 60 * 60 * 1000L - 60_000L
        assertThat(WallClock.timeOf(beforeMidnight)).isEqualTo("23:59")
        assertThat(WallClock.dateOf(beforeMidnight)).isEqualTo("2025-12-29")
    }

    @Test
    fun `a leap day is a date, not an off-by-one`() {
        // 2024-02-29T00:00:00+06:00 = 2024-02-28T18:00:00Z, and 1,709,143,200 s is that
        // instant exactly (midnight UTC would render 06:00 on the 29th and prove nothing
        // about the boundary, which is the only interesting part of a leap day).
        assertThat(WallClock.dateOf(1_709_143_200_000L)).isEqualTo("2024-02-29")
        assertThat(WallClock.timeOf(1_709_143_200_000L)).isEqualTo("00:00")
        // One minute earlier is the 28th.
        assertThat(WallClock.dateOf(1_709_143_140_000L)).isEqualTo("2024-02-28")
    }

    @Test
    fun `minutes of day is stable across a year of days`() {
        for (day in 0 until 366) {
            val instant = evening + day * 24L * 60 * 60 * 1000L
            assertThat(WallClock.timeOf(instant)).isEqualTo("22:00")
        }
    }
}
