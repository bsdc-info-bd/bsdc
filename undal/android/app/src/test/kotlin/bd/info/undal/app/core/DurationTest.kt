package bd.info.undal.app.core

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * The accept bar's clock.
 *
 * These are the assertions that keep the countdown honest under pressure: `1:47` and not
 * `107`, `0:07` and not `0:7`, and a zero that stays zero instead of counting into
 * negative numbers while the cook reads it.
 */
class DurationTest {

    @Test
    fun `formats seconds under a minute with a padded zero`() {
        assertThat(Duration.mmss(0)).isEqualTo("0:00")
        assertThat(Duration.mmss(7)).isEqualTo("0:07")
        assertThat(Duration.mmss(59)).isEqualTo("0:59")
    }

    @Test
    fun `formats the full accept window`() {
        // 2:00 is the whole window the brief grants a vendor.
        assertThat(Duration.mmss(120)).isEqualTo("2:00")
        assertThat(Duration.mmss(107)).isEqualTo("1:47")
        assertThat(Duration.mmss(119)).isEqualTo("1:59")
        assertThat(Duration.mmss(605)).isEqualTo("10:05")
    }

    @Test
    fun `never renders a negative countdown`() {
        // The ticker is cancelled at zero, but a stale frame can still ask. A bar that
        // says "-0:01 left" is worse than a bar that says "0:00 left".
        assertThat(Duration.mmss(-1)).isEqualTo("0:00")
        assertThat(Duration.mmss(-9_000)).isEqualTo("0:00")
    }

    @Test
    fun `formats opening hours in hours and minutes`() {
        assertThat(Duration.hoursMinutes(0)).isEqualTo("0m")
        assertThat(Duration.hoursMinutes(45)).isEqualTo("45m")
        assertThat(Duration.hoursMinutes(60)).isEqualTo("1h")
        assertThat(Duration.hoursMinutes(260)).isEqualTo("4h 20m")
        assertThat(Duration.hoursMinutes(720)).isEqualTo("12h")
    }

    @Test
    fun `the accept bar says what to do`() {
        // §5.1's copy, asserted: a cook under time pressure reads one sentence, and it
        // has to be the sentence the brief approved.
        assertThat(Duration.acceptBar(107)).isEqualTo("1:47 left — accept this order")
        assertThat(Duration.acceptBarUrgent(12)).isEqualTo("0:12 left — the customer is waiting")
    }
}
