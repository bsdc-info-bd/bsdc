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
