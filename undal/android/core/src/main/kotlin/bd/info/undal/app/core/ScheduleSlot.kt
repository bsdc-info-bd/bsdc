package bd.info.undal.app.core

/**
 * Scheduled delivery, as the phone plans it before the database agrees.
 *
 * `0184` added `scheduled_for`, `undal.schedule_order` and `release_scheduled_orders`; the
 * platform has been able to take an order for 19:30 since R37. What no customer app could do
 * was *ask* for one, which is the gap this closes: Foodpanda and Uber Eats both sell "order
 * now, eat at eight", and so does every kitchen in Dhaka that takes a phone call.
 *
 * The division of labour is the same as everywhere else in this tree:
 *
 *  * **[Segment] and the arithmetic are here**, because a slot picker must draw before the
 *    network answers and must refuse an impossible slot without spending a request. They
 *    mirror `undal.schedule_order`'s three checks — a slot not in the past (the database
 *    allows a minute of clock skew), not more than [MAX_DAYS] out, and only on an order the
 *    kitchen has not started.
 *  * **The database is the authority.** `POST /orders/:id/schedule` runs the same rules again
 *    inside a row lock, and its refusal is what the screen shows. This file is a courtesy
 *    that saves a round trip, not a second opinion — the two agree by test, and where they
 *    could disagree the server wins.
 *
 * ### Why a slot is a segment and not a time
 *
 * A customer does not want "19:37"; they want "dinner". Rounding to the half hour is what
 * makes a promise a kitchen can keep — an order released at 19:07 for a 19:37 slot is a cook
 * holding a pan while a rider is still in traffic on Mirpur Road. The windows are the three a
 * restaurant in this market actually books against, and the names are the ones on a menu.
 */
object ScheduleSlot {

    /*
     * The arithmetic constants come first, and it is not cosmetic: a Kotlin object
     * initialises its properties in declaration order, so `LEAD_MS = 3 * HOUR_MS` written
     * above `HOUR_MS` compiles to a read of a field that is still zero — and the compiler
     * refuses it outright ("Variable 'HOUR_MS' must be initialized"), which is how this
     * was caught rather than shipped as a zero-hour lead time.
     */
    private const val MINUTE_MS = 60_000L
    internal const val HOUR_MS = 60 * MINUTE_MS
    internal const val DAY_MS = 24 * HOUR_MS

    /** `undal.max_schedule_days()` — a kitchen plans a week, not a quarter. */
    const val MAX_DAYS = 7

    /**
     * The database's grace for clock skew (`p_when < now() - interval '1 minute'`).
     *
     * A phone whose clock is forty seconds fast must not be told its own 19:30 is in the past,
     * and a phone whose clock is slow must not be allowed to book a slot the kitchen has
     * already started. One minute in both directions, exactly as SQL does it.
     */
    const val GRACE_MS = 60_000L

    /**
     * The one sentence for a window whose start has gone by.
     *
     * A constant and not four copies of a string: the row's note, the banner after a stale
     * tap, the button's blocker and the confirmation all have to agree, and the way that
     * stops being true is a sentence retyped in each place. If the wording changes it
     * changes here.
     */
    const val STARTED = "This window has already started. Pick a later one."

    /** One bookable window: a name, and the hour it opens (local time). */
    enum class Segment(val label: String, val fromHour: Int, val toHour: Int) {
        /** 12:00–15:00. */
        LUNCH("Lunch", 12, 15),

        /** 15:00–18:00 — the tea-and-snack window, which is when a home kitchen is quiet. */
        AFTERNOON("Afternoon", 15, 18),

        /** 18:00–22:00. */
        DINNER("Dinner", 18, 22),
    }

    /** One concrete choice the picker draws: a segment on a particular day. */
    data class Slot(
        val segment: Segment,
        /** Midnight of the day in Dhaka, as epoch millis. */
        val dayStartMillis: Long,
        /**
         * Whole days from the day the picker was built. Carried rather than recomputed,
         * because recomputing needs the timezone the caller built the week with and a Slot
         * that guessed Dhaka would label a phone in Manila wrongly.
         */
        val dayOffset: Int,
        /** The slot's start, epoch millis. */
        val startsAtMillis: Long,
        /** The slot's end. */
        val endsAtMillis: Long,
        /** False when the slot cannot be booked, and [note] says why. */
        val available: Boolean,
        /** A refusal, or the reason a slot is the recommended one. Null when there is nothing to say. */
        val note: String? = null,
    ) {
        /** "Today · Dinner · 18:00–22:00", the one line the picker shows. */
        fun label(): String {
            val day = when (dayOffset) {
                0 -> "Today"
                1 -> "Tomorrow"
                else -> dayLabel(dayStartMillis)
            }
            return "$day · ${segment.label} · ${window()}"
        }

        /** "18:00–22:00". 24-hour, because a rider reads 18 and not 6 pm. */
        fun window(): String = "${hours(segment.fromHour)}:00–${hours(segment.toHour)}:00"
    }

    /**
     * The slots a customer may choose between, in the order a menu prints them.
     *
     * `nowMillis` and `tzOffsetMillis` are both passed in rather than read from the phone:
     * the offset for Dhaka is `+06:00` and fixed, but a test must be able to walk a DST
     * boundary without pretending to be in a country that has one, and a phone in another
     * timezone must still see Dhaka's dinner.
     *
     * @return every slot from today to [MAX_DAYS] out, marked available or not. Marked, not
     *   omitted: a picker that silently hides 19:30 today makes a customer think the
     *   restaurant is closed, and the note is what tells them it is the time that is gone.
     */
    fun week(nowMillis: Long, tzOffsetMillis: Long): List<Slot> =
        (0..MAX_DAYS).flatMap { dayOffset ->
            val dayStart = dayStart(nowMillis, tzOffsetMillis) + dayOffset * DAY_MS
            Segment.entries.map { segment ->
                val startsAt = dayStart + segment.fromHour * HOUR_MS
                val endsAt = dayStart + segment.toHour * HOUR_MS
                val verdict = verdictOf(startsAt, nowMillis, dayOffset)
                Slot(
                    segment = segment,
                    dayStartMillis = dayStart,
                    dayOffset = dayOffset,
                    startsAtMillis = startsAt,
                    endsAtMillis = endsAt,
                    available = verdict == null,
                    note = verdict,
                )
            }
        }

    /**
     * Why a slot cannot be taken, or null when it can.
     *
     * Three cases, in the order they matter: a slot that has begun is gone (with the
     * database's one-minute grace); a slot beyond [MAX_DAYS] is not bookable even if it was
     * drawn; and a slot on day zero that starts less than [LEAD_MS] from now cannot be cooked.
     */
    fun refusal(slot: Slot, nowMillis: Long): String? = refusalOf(slot.startsAtMillis, nowMillis)

    /**
     * How much notice a kitchen needs: three hours, because that is `0190`'s ceiling.
     *
     * `undal.prep_promise` returns `least(base + 2·(items − 1), 90)` inflated by the store's
     * `rushExtraMinutes` and capped again at 180. So the *worst* case the platform itself
     * promises is three hours, and a slot booked inside that window can be promised to a
     * customer at a time the kitchen has already been unable to meet. A shorter lead would be
     * a number this file made up and `prep_promise` would contradict.
     */
    /**
     * The same lead in whole hours, for the sentence a screen repeats.
     *
     * Public because `HOUR_MS` is `internal`: a Compose file in `:app` that divided the
     * milliseconds itself would be a second copy of the number, and the copy is what drifts
     * when `prep_promise`'s ceiling changes. Declared *before* [LEAD_MS] for the same reason
     * the arithmetic constants are at the top of this object.
     */
    const val LEAD_HOURS = 3

    const val LEAD_MS = LEAD_HOURS * HOUR_MS

    /** The slot a picker should highlight: the soonest one that can actually be booked. */
    fun recommended(slots: List<Slot>, nowMillis: Long): Slot? =
        slots.firstOrNull { it.available && refusal(it, nowMillis) == null }

    /**
     * The minutes between now and a slot's start, for the confirmation screen's sentence.
     *
     * Rounded down, and never negative: "in 3 hours" is what a customer checks, and a number
     * that rounds up past an hour they then miss is worse than a number that rounds down.
     */
    fun minutesUntil(slot: Slot, nowMillis: Long): Int =
        ((slot.startsAtMillis - nowMillis) / 60_000L).toInt().coerceAtLeast(0)

    /**
     * The whole confirmation line, e.g. "Tomorrow · Dinner · 18:00–22:00 — in 26 hours".
     *
     * Built here rather than in a composable so the sentence and its arithmetic are testable
     * without a device, which is the only way the "in 26 hours" half ever gets asserted.
     */
    fun describe(slot: Slot, nowMillis: Long): String {
        val minutes = minutesUntil(slot, nowMillis)
        val when_ = when {
            minutes < 60 -> "in $minutes ${if (minutes == 1) "minute" else "minutes"}"
            minutes < 24 * 60 -> {
                val hours = minutes / 60
                "in $hours ${if (hours == 1) "hour" else "hours"}"
            }
            else -> {
                val days = minutes / (24 * 60)
                "in $days ${if (days == 1) "day" else "days"}"
            }
        }
        return "${slot.label()} — $when_"
    }

    /**
     * Parse the ISO string the server sends into a slot, or null.
     *
     * Null rather than an exception: an order whose `scheduledFor` the app cannot read is an
     * order that "as soon as possible" describes correctly, and a crash on the tracking screen
     * over a timestamp is not a trade anybody would make.
     */
    fun fromIso(iso: String?): Long? {
        if (iso.isNullOrBlank()) return null
        return runCatching { java.time.Instant.parse(iso).toEpochMilli() }.getOrNull()
    }

    /* ------------------------------- arithmetic ------------------------------ */

    /** Midnight of the day `nowMillis` falls on, in the caller's offset. */
    fun dayStart(nowMillis: Long, tzOffsetMillis: Long): Long {
        val local = nowMillis + tzOffsetMillis
        val sinceMidnight = ((local % DAY_MS) + DAY_MS) % DAY_MS
        return nowMillis - sinceMidnight
    }

    /** Dhaka is `+06:00` with no DST; the platform stores every timestamp in UTC. */
    const val DHAKA_OFFSET_MS = 6 * HOUR_MS

    /** "18" from 18. Zero-padded, because a column of times must line up. */
    private fun hours(hour: Int): String = hour.toString().padStart(2, '0')

    /**
     * "Sat 6 Dec" — the day a slot beyond tomorrow falls on.
     *
     * Written out here rather than with `DateTimeFormatter`, because `:core` has no Android
     * and a formatter would drag a locale database into a pure-Kotlin module for one line.
     */
    private fun dayLabel(dayStartMillis: Long): String {
        val local = java.time.Instant.ofEpochMilli(dayStartMillis + DHAKA_OFFSET_MS)
            .atOffset(java.time.ZoneOffset.UTC)
        val day = local.dayOfMonth
        val month = MONTHS[local.monthValue - 1]
        val weekday = WEEKDAYS[local.dayOfWeek.value - 1]
        return "$weekday $day $month"
    }

    private val MONTHS = listOf(
        "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
    )

    private val WEEKDAYS = listOf("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")

    /**
     * The three checks `undal.schedule_order` performs, in the order it performs them.
     *
     * `startsAt < now - grace` is the database's `22007` for a past slot; the lead time is
     * this app's own rule, and it is deliberately not sent to the server — the server would
     * accept an order four minutes away, and the kitchen would not.
     */
    private fun refusalOf(startsAtMillis: Long, nowMillis: Long): String? = when {
        startsAtMillis < nowMillis - GRACE_MS -> STARTED
        startsAtMillis > nowMillis + MAX_DAYS * DAY_MS -> "Bookings open $MAX_DAYS days ahead."
        startsAtMillis - nowMillis < LEAD_MS ->
            "Too soon to cook — pick a window at least $LEAD_HOURS hours ahead."
        else -> null
    }

    /** The reason a drawn slot is not offered, from the same three rules [refusal] applies. */
    private fun verdictOf(startsAtMillis: Long, nowMillis: Long, dayOffset: Int): String? =
        if (dayOffset > MAX_DAYS) "Bookings open $MAX_DAYS days ahead."
        else refusalOf(startsAtMillis, nowMillis)
}
