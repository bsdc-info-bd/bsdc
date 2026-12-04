package bd.info.undal.app

import bd.info.undal.app.rider.offer.parseIsoMillis
import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * The timestamp parser.
 *
 * It exists because `java.time` is the wrong dependency for a file that must also run
 * under a plain JVM test, and a hand-rolled date parser is exactly the kind of code
 * that is wrong once, silently, on the last day of February. So the cases here are the
 * ones that break naive implementations: leap days, the 1970 epoch, offsets, and a
 * time whose fractional part is not milliseconds.
 */
class TimestampTest {

    @Test
    fun `the epoch parses to zero`() {
        assertThat(parseIsoMillis("1970-01-01T00:00:00Z")).isEqualTo(0L)
    }

    @Test
    fun `a known instant matches its epoch`() {
        // 2026-12-04T10:00:00Z, the timestamp every fixture in these tests uses.
        assertThat(parseIsoMillis("2026-12-04T10:00:00Z")).isEqualTo(1_796_378_400_000L)
    }

    @Test
    fun `fractional seconds are milliseconds, not microseconds`() {
        assertThat(parseIsoMillis("2026-12-04T10:00:00.250Z"))
            .isEqualTo(1_796_378_400_250L)
        // `.5` is 500 ms, not 5 — the classic off-by-two-decimals bug.
        assertThat(parseIsoMillis("2026-12-04T10:00:00.5Z"))
            .isEqualTo(1_796_378_400_500L)
    }

    @Test
    fun `a nanosecond precision timestamp truncates rather than failing`() {
        // Postgres sends six digits. Truncating is correct: a rider cannot perceive a
        // microsecond and refusing the string would mark every offer unreadable.
        assertThat(parseIsoMillis("2026-12-04T10:00:00.123456Z"))
            .isEqualTo(1_796_378_400_123L)
    }

    @Test
    fun `an offset is applied, not ignored`() {
        // Dhaka is UTC+6: the same wall clock is six hours earlier in UTC.
        assertThat(parseIsoMillis("2026-12-04T16:00:00+06:00"))
            .isEqualTo(parseIsoMillis("2026-12-04T10:00:00Z"))
        assertThat(parseIsoMillis("2026-12-04T05:30:00-04:30"))
            .isEqualTo(parseIsoMillis("2026-12-04T10:00:00Z"))
    }

    @Test
    fun `a leap day parses and a non-leap February 29th does not`() {
        assertThat(parseIsoMillis("2024-02-29T00:00:00Z")).isNotNull()
        assertThat(parseIsoMillis("2025-02-29T00:00:00Z")).isNull()
        // 2000 is a leap year, 1900 is not — the century rule, not the four-year rule.
        assertThat(parseIsoMillis("2000-02-29T00:00:00Z")).isNotNull()
        assertThat(parseIsoMillis("1900-02-29T00:00:00Z")).isNull()
    }

    @Test
    fun `impossible fields are refused rather than wrapped`() {
        assertThat(parseIsoMillis("2026-13-01T00:00:00Z")).isNull()
        assertThat(parseIsoMillis("2026-04-31T00:00:00Z")).isNull()
        assertThat(parseIsoMillis("2026-12-04T24:00:00Z")).isNull()
        assertThat(parseIsoMillis("2026-12-04T10:60:00Z")).isNull()
    }

    @Test
    fun `a string that is not a timestamp is null, never a guess`() {
        // An offer whose expiry cannot be read must not render as sixty seconds.
        assertThat(parseIsoMillis("")).isNull()
        assertThat(parseIsoMillis("tomorrow")).isNull()
        assertThat(parseIsoMillis("2026-12-04")).isNull()
        assertThat(parseIsoMillis("2026-12-04T10:00:00")).isNull()
    }

    @Test
    fun `days are counted across a year boundary`() {
        // One day apart, and the difference must be exactly 86,400,000 ms — a month
        // table with a wrong December length breaks this and nothing else.
        val newYear = parseIsoMillis("2027-01-01T00:00:00Z")!!
        val newYearsEve = parseIsoMillis("2026-12-31T00:00:00Z")!!
        assertThat(newYear - newYearsEve).isEqualTo(86_400_000L)
    }
}
