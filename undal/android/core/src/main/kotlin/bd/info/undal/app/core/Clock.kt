package bd.info.undal.app.core

/**
 * Durations, as a kitchen reads them.
 *
 * V3's bar says **"1:47 left — accept this order"**, not "107 seconds" and not
 * "0 hours 1 minute": a cook glances at it while holding a ladle. Two forms are needed
 * and they are not the same:
 *
 *  - `m:ss` under an hour, for the accept countdown, where every second matters.
 *  - `4h 20m` above an hour, for opening hours, where seconds are noise.
 *
 * Both are pure, both are tested, and neither formats a negative — a countdown that
 * reaches zero stops, it does not read `-0:01`.
 */
object Duration {

    /**
     * Seconds as `m:ss`, floored at zero. Seconds are padded to two digits; minutes
     * are not, so `10:05` is unambiguous and `0:05` is honest about the minute.
     */
    fun mmss(seconds: Int): String {
        val safe = if (seconds < 0) 0 else seconds
        val minutes = safe / 60
        val rest = safe % 60
        return "$minutes:${rest.toString().padStart(2, '0')}"
    }

    /**
     * Minutes as `4h 20m`, dropping a zero part (`4h`, `45m`) and rendering zero as
     * `0m` rather than an empty string.
     */
    fun hoursMinutes(minutes: Int): String {
        val safe = if (minutes < 0) 0 else minutes
        val hours = safe / 60
        val rest = safe % 60
        return when {
            hours == 0 -> "${rest}m"
            rest == 0 -> "${hours}h"
            else -> "${hours}h ${rest}m"
        }
    }

    /**
     * The accept bar's sentence, which is the brief's own copy.
     *
     * It lives here and not in the composable because it is asserted: the string a cook
     * reads under time pressure is a contract, and a unit test is the only way to keep
     * it from being "improved" into something with an em dash and no verb.
     */
    fun acceptBar(secondsRemaining: Int): String =
        "${mmss(secondsRemaining)} left — accept this order"

    /** The urgent variant, once the window is inside `urgentBelowSeconds`. */
    fun acceptBarUrgent(secondsRemaining: Int): String =
        "${mmss(secondsRemaining)} left — the customer is waiting"
}

/**
 * Absolute instants as a rider reads them — R42.
 *
 * `java.time` is available on API 26 and up, which is the app's `minSdk`, but this module
 * is also compiled into unit tests that run on the JVM and into nothing else, so sticking
 * to `java.util.Calendar` would be defensible and sticking to arithmetic would not: Dhaka
 * is a fixed +06:00 with no daylight saving, and that is a fact about Bangladesh rather
 * than a claim about `java.time`. The offset constant is asserted in `WallClockTest`
 * against the platform's own zone data, so a future change is a failing test rather than a
 * shift that renders an hour wrong.
 */
object WallClock {

    /** Bangladesh Standard Time, all year, everywhere. */
    const val DHAKA_OFFSET_MS: Long = 6 * 60 * 60 * 1000L

    private const val DAY_MS: Long = 24 * 60 * 60 * 1000L

    /** Minutes since epoch in Dhaka — the folding primitive every renderer here uses. */
    fun minutesOfDay(millis: Long): Int {
        val shifted = millis + DHAKA_OFFSET_MS
        val dayMs = ((shifted % DAY_MS) + DAY_MS) % DAY_MS
        return (dayMs / 60_000L).toInt()
    }

    /** `18:00`, in 24-hour form: a rider reads a shift as 18:00, not 6:00 pm. */
    fun timeOf(millis: Long): String {
        val minutes = minutesOfDay(millis)
        return "${(minutes / 60).toString().padStart(2, '0')}:${(minutes % 60).toString().padStart(2, '0')}"
    }

    /** The day a shift belongs to, as `YYYY-MM-DD` in Dhaka. */
    fun dateOf(millis: Long): String {
        val days = Math.floorDiv(millis + DHAKA_OFFSET_MS, DAY_MS)
        // Civil-from-days, the inverse of Howard Hinnant's `days_from_civil`. Used instead
        // of a Calendar so the result is a pure function of the instant.
        val z = days + 719_468
        val era = Math.floorDiv(z, 146_097)
        val doe = z - era * 146_097
        val yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365
        val y0 = yoe + era * 400
        val doy = doe - (365 * yoe + yoe / 4 - yoe / 100)
        val mp = (5 * doy + 2) / 153
        val d = doy - (153 * mp + 2) / 5 + 1
        val m = if (mp < 10) mp + 3 else mp - 9
        val y = if (m <= 2) y0 + 1 else y0
        return "${y.toString().padStart(4, '0')}-${m.toString().padStart(2, '0')}-${d.toString().padStart(2, '0')}"
    }
}
