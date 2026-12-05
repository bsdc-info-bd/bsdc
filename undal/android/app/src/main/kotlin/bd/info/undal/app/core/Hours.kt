package bd.info.undal.app.core

/**
 * Opening hours, as the vendor app edits them.
 *
 * The rule the platform enforces is the brief's: **at least 4 open hours a day across
 * at least 5 days a week** to go live. Two things follow, and both are here rather than
 * in a screen:
 *
 *  1. **The editor must show the verdict before saving**, not after. A vendor who types
 *     a week, taps Save, and is told "too short" has to re-enter it; a vendor who sees
 *     "3 days · minimum is 5" as they type fixes it in place.
 *  2. **The arithmetic must match the server's**, or the screen green-lights a week the
 *     server then refuses. `WeekVerdict` mirrors `validateSchedule()` in
 *     `packages/shared-math/src/schedule.ts` line for line, and a test pins both to the
 *     same worked examples.
 */
object Hours {

    const val MIN_MINUTES_PER_DAY = 4 * 60
    const val MIN_DAYS_PER_WEEK = 5

    /** The seven keys, in the order a Bangladeshi week is read (Friday is the day off). */
    val DAYS = listOf("sat", "sun", "mon", "tue", "wed", "thu", "fri")

    /** A day's hours as the form holds them: raw strings, because a half-typed time is not an error yet. */
    data class Day(val open: Boolean, val from: String, val to: String)

    data class Verdict(
        val valid: Boolean,
        val qualifyingDays: Int,
        val totalMinutes: Int,
        /** Which days are open less than four hours, and by how much. */
        val shortDays: List<String>,
        /** Which days have a time that is not `HH:MM`, or open == close. */
        val brokenDays: List<String>,
    ) {
        /** One sentence, because a vendor under pressure reads one sentence. */
        val summary: String
            get() = when {
                brokenDays.isNotEmpty() -> "Check the times for ${brokenDays.joinToString(", ")}"
                valid && shortDays.isNotEmpty() ->
                    "$qualifyingDays days a week · ${shortDays.size} " +
                        (if (shortDays.size == 1) "day is" else "days are") + " under 4 hours"
                valid -> "$qualifyingDays days a week · ${Duration.hoursMinutes(totalMinutes)} total"
                else ->
                    "$qualifyingDays of $MIN_DAYS_PER_WEEK days long enough — " +
                        "each open day needs at least 4 hours"
            }
    }

    private val CLOCK = Regex("""^([01]\d|2[0-3]):([0-5]\d)$""")

    /** `HH:MM` to minutes past midnight, or null. Strict: no `9:00`, no `09:00:00`. */
    fun minutesOf(clock: String): Int? {
        val match = CLOCK.matchEntire(clock.trim()) ?: return null
        val hour = match.groupValues[1].toInt()
        val minute = match.groupValues[2].toInt()
        return hour * 60 + minute
    }

    /**
     * Minutes this day is open — the server's own expression, character for character.
     *
     * A window past midnight is the sum of both halves: `22:00`–`02:00` is four hours
     * (`60 * 24 - 1320 + 120`), not "the two hours left in the day". The first version
     * of this function dropped the `+ to` term, which said 2 h and would have told a
     * takeaway serving until 2 a.m. that its evening was too short to go live.
     */
    fun openMinutes(day: Day): Int {
        if (!day.open) return 0
        val from = minutesOf(day.from) ?: return 0
        val to = minutesOf(day.to) ?: return 0
        if (from == to) return 0
        return if (to > from) to - from else MINUTES_PER_DAY - from + to
    }

    private const val MINUTES_PER_DAY = 24 * 60

    /**
     * The verdict, computed exactly as `validateSchedule()` computes it.
     *
     * A day counts only if it is open for four hours *and* its times parse; a broken
     * clock is reported separately from a short day because the fix is different (type
     * a time vs. open earlier).
     */
    fun verdict(week: Map<String, Day>): Verdict {
        var qualifying = 0
        var total = 0
        val short = mutableListOf<String>()
        val broken = mutableListOf<String>()

        for (day in DAYS) {
            val hours = week[day] ?: continue
            if (hours.open) {
                val from = minutesOf(hours.from)
                val to = minutesOf(hours.to)
                if (from == null || to == null || from == to) {
                    broken += day
                    continue
                }
            }
            val minutes = openMinutes(hours)
            total += minutes
            when {
                minutes >= MIN_MINUTES_PER_DAY -> qualifying += 1
                minutes > 0 -> short += day
            }
        }

        return Verdict(
            // The server's rule is `qualifyingDays >= 5` and nothing else: a day with a
            // broken clock simply never reaches the count (`validateSchedule` skips it
            // with a `continue`). Adding `&& broken.isEmpty()` here made the app stricter
            // than the platform — it would have told a vendor with six good days and one
            // typo "stay offline" while the Worker would have approved them.
            valid = qualifying >= MIN_DAYS_PER_WEEK,
            qualifyingDays = qualifying,
            totalMinutes = total,
            shortDays = short,
            brokenDays = broken,
        )
    }

    /**
     * Step a clock by [deltaMinutes], wrapping inside the day.
     *
     * `09:55` +1 is `10:00`, and `23:55` +1 is `00:00`. Wrapping rather than clamping is
     * what makes a 15-minute control usable: a vendor closing at midnight taps up from
     * `23:45` and gets `00:00`, which is a real closing time (and is stored as `00:00`,
     * which the server reads as "open until end of day" for a same-day window).
     */
    fun step(clock: String, deltaMinutes: Int): String {
        val current = minutesOf(clock) ?: 0
        val next = Math.floorMod(current + deltaMinutes, 24 * 60)
        return "%02d:%02d".format(next / 60, next % 60)
    }

    /**
     * The default a new store starts with: 10:00–22:00, six days, Friday closed.
     *
     * Six twelve-hour days is 72 hours against a 20-hour floor, so a vendor who saves
     * the default is live — which is the point of a default.
     */
    fun defaultWeek(): Map<String, Day> = DAYS.associateWith { day ->
        if (day == "fri") Day(open = false, from = "10:00", to = "22:00")
        else Day(open = true, from = "10:00", to = "22:00")
    }

    /**
     * A duration in minutes, spoken the way a customer reads a sign on a shut shop.
     *
     * "Opens in 40 minutes" for a short wait, "Opens in 1 h 20 m" beyond an hour, and
     * "Opens tomorrow" for anything half a day away — because "Opens in 11 h 20 m" at
     * 9 pm is a number nobody converts into a day, while "tomorrow" is the word they
     * already think in.
     *
     * The threshold is twelve hours, not twenty-four. A shop opening within the next
     * twelve hours opens later today, and the clock time is worth knowing; beyond that it
     * opens on another day, and the day is worth more than the hour. A twenty-four-hour
     * threshold — the first thing that reads correctly — told a customer at 9 pm that a
     * shop would open "in 11 h", which is precisely the sentence this function exists to
     * avoid. Its own test caught it.
     */
    fun spokenDuration(minutes: Int): String = when {
        minutes <= 0 -> "soon"
        minutes < 60 -> "$minutes minutes"
        minutes < 12 * 60 -> {
            val hours = minutes / 60
            val rest = minutes % 60
            if (rest == 0) "$hours h" else "$hours h $rest m"
        }
        else -> "tomorrow"
    }


    /** Bilingual day names, in the reading order above. */
    fun label(day: String): String = when (day) {
        "sat" -> "Saturday"
        "sun" -> "Sunday"
        "mon" -> "Monday"
        "tue" -> "Tuesday"
        "wed" -> "Wednesday"
        "thu" -> "Thursday"
        else -> "Friday"
    }
}
