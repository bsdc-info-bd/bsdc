package bd.info.undal.app

import bd.info.undal.app.core.Countdown
import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * The sixty seconds, asserted.
 *
 * The offer's expiry comes from Postgres and the handset's clock cannot be trusted, so
 * every number here is computed from two absolute times. A countdown that rounds down
 * shows `0s` while the offer is still live — a rider who closes a card that would have
 * been accepted.
 */
class CountdownTest {

    private val start = 1_700_000_000_000L

    @Test
    fun `sixty seconds left at the start of the window`() {
        assertThat(Countdown.remainingSeconds(start + 60_000, start)).isEqualTo(60)
    }

    @Test
    fun `rounds up, so a live offer never reads zero`() {
        // 0.4 s remaining is still an offer; it must read 1, not 0.
        assertThat(Countdown.remainingSeconds(start + 400, start)).isEqualTo(1)
        assertThat(Countdown.remainingSeconds(start + 1_100, start)).isEqualTo(2)
    }

    @Test
    fun `is zero once expired and never negative`() {
        assertThat(Countdown.remainingSeconds(start, start)).isEqualTo(0)
        assertThat(Countdown.remainingSeconds(start - 5_000, start)).isEqualTo(0)
    }

    @Test
    fun `the first two thirds are not urgent`() {
        val tick = Countdown.tick(start + 41_000, start)
        assertThat(tick.urgent).isFalse()
        assertThat(tick.actionable).isTrue()
        assertThat(tick.secondsRemaining).isEqualTo(41)
    }

    @Test
    fun `the last third turns urgent`() {
        // 20 s of 60 — early enough to act, late enough not to cry wolf from 55.
        assertThat(Countdown.tick(start + 20_000, start).urgent).isTrue()
        assertThat(Countdown.tick(start + 21_000, start).urgent).isFalse()
    }

    @Test
    fun `expired offers are not actionable`() {
        val tick = Countdown.tick(start - 1, start)
        assertThat(tick.actionable).isFalse()
        assertThat(tick.fraction).isEqualTo(0f)
    }

    @Test
    fun `the fraction drives the progress ring`() {
        assertThat(Countdown.tick(start + 60_000, start).fraction).isEqualTo(1f)
        assertThat(Countdown.tick(start + 30_000, start).fraction).isEqualTo(0.5f)
    }

    @Test
    fun `the label is the number and the unit`() {
        assertThat(Countdown.tick(start + 12_000, start).label).isEqualTo("12s")
    }

    @Test
    fun `the frame interval tightens in the last five seconds`() {
        // A countdown that shows `2s` twice is a countdown a rider stops trusting.
        assertThat(Countdown.nextFrameMillis(30)).isEqualTo(1_000L)
        assertThat(Countdown.nextFrameMillis(5)).isEqualTo(250L)
        assertThat(Countdown.nextFrameMillis(1)).isEqualTo(250L)
    }

    @Test
    fun `a positive window is required`() {
        assertThat(runCatching { Countdown.tick(start, start, totalSeconds = 0) }.isFailure).isTrue()
    }
}
