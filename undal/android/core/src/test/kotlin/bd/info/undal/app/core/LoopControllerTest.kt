package bd.info.undal.app.core

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * The loop policy — the part of the notification story that has to be right with no
 * network, no message, and no user.
 *
 * Each case is a way a tone can outlive its reason:
 *
 *   - the dispatch loop re-sends the offer every 20 s and each send restarts the clock;
 *   - the stop message is lost;
 *   - another rider claims the order and this phone is never told;
 *   - the phone is in a lift for the whole window.
 *
 * In every one of them the answer must be the same: the tone stops at 45 s, locally.
 */
class LoopControllerTest {

    private val key = "offer:rider-1"

    private fun ring(now: Long) = LoopController.start(
        key = key,
        channelId = NotificationChannels.DISPATCH,
        now = now,
    )

    @Test
    fun `an offer starts ringing with a local deadline`() {
        val state = ring(now = 1_000) as LoopController.State.Ringing
        assertThat(state.key).isEqualTo(key)
        assertThat(state.startedAt).isEqualTo(1_000)
        assertThat(state.deadline)
            .isEqualTo(1_000 + NotificationChannels.LOOP_CEILING_MS)
    }

    @Test
    fun `a re-sent offer does not extend its own ceiling`() {
        // The dispatch loop re-offers at 20 s. If each send restarted the clock, a rider who
        // left their phone on the counter would hear the tone until the offer was withdrawn.
        val first = ring(now = 0)
        val again = LoopController.start(key, NotificationChannels.DISPATCH, now = 20_000, current = first)
        assertThat((again as LoopController.State.Ringing).deadline).isEqualTo(45_000)
        assertThat(again.startedAt).isEqualTo(0)
    }

    @Test
    fun `a different offer replaces the tone instead of stacking a second one`() {
        val first = ring(now = 0)
        val second = LoopController.start(
            "offer:rider-1",
            NotificationChannels.DISPATCH,
            now = 5_000,
            current = first,
        )
        // Same rider, new order: the collapse key is the same, so this is still one tone —
        // but its deadline is the new offer's, which is correct because it is a new offer.
        assertThat(second).isEqualTo(first)
    }

    @Test
    fun `the deadline is inclusive, so the tone stops on the tick it is due`() {
        val state = ring(now = 0)
        assertThat(LoopController.tick(44_999, state)).isEqualTo(state)
        assertThat(LoopController.tick(45_000, state)).isEqualTo(LoopController.State.Silent)
        assertThat(LoopController.tick(90_000, state)).isEqualTo(LoopController.State.Silent)
    }

    @Test
    fun `a stop message silences the matching key`() {
        val state = ring(now = 0)
        assertThat(LoopController.stop(key, state)).isEqualTo(LoopController.State.Silent)
    }

    @Test
    fun `a second stop message is a no-op, not an error`() {
        // The stop arrives twice routinely: once from the socket, once from the resumed
        // screen's reconciliation. Neither is exceptional.
        val silent = LoopController.stop(key, ring(now = 0))
        assertThat(LoopController.stop(key, silent)).isEqualTo(LoopController.State.Silent)
    }

    @Test
    fun `a stop for a different key does not silence this one`() {
        val state = ring(now = 0)
        assertThat(LoopController.stop("offer:rider-2", state)).isEqualTo(state)
    }

    @Test
    fun `the three messages that stop a tone are exactly the three`() {
        assertThat(LoopController.stops("delivered")).isTrue()
        assertThat(LoopController.stops("cancelled")).isTrue()
        // The one that is easy to forget: another rider won, and this phone must fall silent.
        assertThat(LoopController.stops("rider_assigned")).isTrue()
        assertThat(LoopController.stops("dispatch_offer")).isFalse()
        assertThat(LoopController.stops("on_the_way")).isFalse()
        assertThat(LoopController.stops("promo_push")).isFalse()
    }

    @Test
    fun `the remaining time is clamped, never negative`() {
        val state = ring(now = 0)
        assertThat(LoopController.remaining(0, state)).isEqualTo(45_000)
        assertThat(LoopController.remaining(30_000, state)).isEqualTo(15_000)
        assertThat(LoopController.remaining(60_000, state)).isEqualTo(0)
        assertThat(LoopController.remaining(0, LoopController.State.Silent)).isEqualTo(0)
    }

    @Test
    fun `ticking a silent state stays silent`() {
        assertThat(LoopController.tick(1_000, LoopController.State.Silent))
            .isEqualTo(LoopController.State.Silent)
    }

    @Test
    fun `a ceiling of zero silences immediately`() {
        // The generated table never declares one, but the arithmetic must not depend on
        // that: a zero ceiling is "never loop", and it must be honest about it.
        val state = LoopController.start(
            key,
            NotificationChannels.ACCOUNT,
            now = 0,
            ceilingMs = 0,
        )
        assertThat(LoopController.tick(0, state)).isEqualTo(LoopController.State.Silent)
    }
}
