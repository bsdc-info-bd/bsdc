package bd.info.undal.app.core

import kotlin.test.Test
import kotlin.test.assertEquals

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
        assertEquals("0:00", Duration.mmss(0))
        assertEquals("0:07", Duration.mmss(7))
        assertEquals("0:59", Duration.mmss(59))
    }

    @Test
    fun `formats the full accept window`() {
        // 2:00 is the whole window the brief grants a vendor.
        assertEquals("2:00", Duration.mmss(120))
        assertEquals("1:47", Duration.mmss(107))
        assertEquals("1:59", Duration.mmss(119))
        assertEquals("10:05", Duration.mmss(605))
    }

    @Test
    fun `never renders a negative countdown`() {
        // The ticker is cancelled at zero, but a stale frame can still ask. A bar that
        // says "-0:01 left" is worse than a bar that says "0:00 left".
        assertEquals("0:00", Duration.mmss(-1))
        assertEquals("0:00", Duration.mmss(-9_000))
    }

    @Test
    fun `formats opening hours in hours and minutes`() {
        assertEquals("0m", Duration.hoursMinutes(0))
        assertEquals("45m", Duration.hoursMinutes(45))
        assertEquals("1h", Duration.hoursMinutes(60))
        assertEquals("4h 20m", Duration.hoursMinutes(260))
        assertEquals("12h", Duration.hoursMinutes(720))
    }

    @Test
    fun `the accept bar says what to do`() {
        // §5.1's copy, asserted: a cook under time pressure reads one sentence, and it
        // has to be the sentence the brief approved.
        assertEquals("1:47 left — accept this order", Duration.acceptBar(107))
        assertEquals("0:12 left — the customer is waiting", Duration.acceptBarUrgent(12))
    }
}
