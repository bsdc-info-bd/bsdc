package bd.info.undal.app.core

/**
 * The shift slots a rider books, as the app shows them.
 *
 * The shift *switch* says "I am online now". A slot says "I will be in Mirpur at 18:00",
 * which is the only form of that promise a dispatcher can plan against. Riders who only
 * have a switch are riders a scheduler cannot count, so on a Friday night the platform
 * has more orders than it had any way of knowing it would.
 *
 * Three properties matter, and each is a bug this file exists to prevent:
 *
 *  1. **Places left come from the server.** `shift_slots_for()` counts in SQL. An app that
 *     counted its own view would offer a full shift to two riders at once, and one of
 *     them would arrive to no work — which is how a rider stops trusting the app.
 *  2. **Overlap is refused locally too.** A rider cannot be in two places, and the second
 *     booking will fail server-side anyway; saying so before the tap is the difference
 *     between "that clashes with your 6 pm shift" and a red banner with no context.
 *  3. **Time is shown on the handset's clock but decided on the server's.** `startsAt` is
 *     an absolute instant; "in 40 minutes" is computed against a clock offset measured
 *     once, exactly like [Countdown]. A phone whose clock is wrong must not show a shift
 *     as starting when it is over.
 */
object ShiftSlots {

    /**
     * One bookable window.
     *
     * [zoneName] is a display string, not an id: a slot with no zone (the whole city) has
     * an empty name, and the app renders "Anywhere in Dhaka" for it rather than a blank.
     */
    data class Slot(
        val id: String,
        val zoneName: String,
        val startsAtMillis: Long,
        val endsAtMillis: Long,
        val capacity: Int,
        val booked: Int,
        val bonusPoisha: Long,
        val mine: Boolean,
    ) {
        val placesLeft: Int get() = (capacity - booked).coerceAtLeast(0)
        val full: Boolean get() = placesLeft == 0
        val minutes: Int get() = ((endsAtMillis - startsAtMillis) / 60_000L).toInt()

        /** What the booking button may do, and why not when it may not. */
        fun bookable(nowMillis: Long): Verdict = when {
            mine -> Verdict.AlreadyBooked
            endsAtMillis <= nowMillis -> Verdict.Finished
            startsAtMillis - nowMillis < MIN_LEAD_MS -> Verdict.TooSoon(((startsAtMillis - nowMillis) / 60_000L).toInt())
            full -> Verdict.Full
            else -> Verdict.Open
        }

        /** "18:00–22:00 · Mirpur" — a slot is read at a glance on a moving bike. */
        fun label(): String = "${WallClock.timeOf(startsAtMillis)}–${WallClock.timeOf(endsAtMillis)}"

        fun zoneLabel(): String = zoneName.ifBlank { "Anywhere in Dhaka" }
    }

    /** A rider has to commit a little ahead: booking a shift that starts in two minutes is
     *  not a promise, it is a way to game an attendance score. */
    const val MIN_LEAD_MS: Long = 30 * 60 * 1000L

    /** The database refuses a slot longer than this; the editor says so first. */
    const val MAX_SLOT_MINUTES = 12 * 60

    sealed interface Verdict {
        data object Open : Verdict
        data object AlreadyBooked : Verdict
        data object Finished : Verdict
        data object Full : Verdict
        data class TooSoon(val minutesAway: Int) : Verdict
    }

    /** Which of the rider's own bookings clash, so the app can name the one it refused. */
    fun clash(slot: Slot, mine: List<Slot>): Slot? =
        mine.firstOrNull { other ->
            other.id != slot.id &&
                other.mine &&
                slot.startsAtMillis < other.endsAtMillis &&
                other.startsAtMillis < slot.endsAtMillis
        }

    /**
     * The reliability numbers the earnings tab shows, from `undal.rider_reliability()`.
     *
     * `attendancePct` is the server's integer and is *not* recomputed here: two roundings
     * of the same fraction disagree eventually, and the number a dispatcher sees beside an
     * offer must be the number the rider was shown.
     */
    data class Reliability(
        val days: Int,
        val shiftsBooked: Int,
        val shiftsAttended: Int,
        val shiftsMissed: Int,
        val deliveriesCompleted: Int,
        val attendancePct: Int,
    ) {
        /** The sentence under the number, because "87%" alone does not say 87% of what. */
        fun summary(): String =
            "$shiftsAttended of $shiftsBooked shifts attended · $deliveriesCompleted deliveries"

        /** True when the platform would rank this rider below a peer with a clean record. */
        val atRisk: Boolean get() = attendancePct < 70 && shiftsBooked >= 4
    }

    /** The next slot that has not started, if any — what the home screen offers. */
    fun next(slots: List<Slot>, nowMillis: Long): Slot? =
        slots.filter { it.startsAtMillis > nowMillis }.minByOrNull { it.startsAtMillis }
}
