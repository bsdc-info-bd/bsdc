package bd.info.undal.app.core

/**
 * A kitchen's throughput, as four screens read it — R44, `0195`.
 *
 * The same four words (`open`, `busy`, `full`, `paused`) are shown to a customer on a store
 * card, to a cook on the board, to the rider app before a pickup, and to support during a
 * call. Four screens and one vocabulary is the reason this object exists: the day one screen
 * decides "busy" means "do not order" the customer sees an open shop that refuses them.
 *
 * ### The one rule worth arguing about
 *
 * A **full** shop and a **paused** shop are both closed to new orders, and they are not the
 * same sentence. "Full" is a compliment — it will pass in twenty minutes and the kitchen is
 * working. "Paused" is a decision with a reason, and a customer is owed the time it ends.
 * Collapsing them into "unavailable" is how a platform loses a shop its lunch rush.
 */
object Throughput {

    enum class State(val wire: String) {
        OPEN("open"),
        BUSY("busy"),
        FULL("full"),
        PAUSED("paused"),
    }

    fun stateOf(wire: String): State = when (wire) {
        "busy" -> State.BUSY
        "full" -> State.FULL
        "paused" -> State.PAUSED
        else -> State.OPEN
    }

    /**
     * Whether a customer may place an order *now*.
     *
     * Scheduled orders are the caller's business: this answers about right now, because that
     * is what a store card is. A shop that is full at seven can still take tomorrow's lunch.
     */
    fun canOrderNow(state: State): Boolean = state == State.OPEN || state == State.BUSY

    /**
     * The store card's line.
     *
     * `pausedUntil` is a Dhaka wall clock the *server* formatted (`"20:40"`), not an instant:
     * parsing an ISO string into a wall clock on the handset would make the same pause read
     * differently for a customer whose phone is set to Singapore.
     */
    fun cardLine(state: State, liveOrders: Int, limit: Int, pausedUntil: String?): String = when (state) {
        State.PAUSED -> when {
            pausedUntil.isNullOrBlank() -> "Not taking orders right now."
            else -> "Not taking orders until $pausedUntil."
        }
        State.FULL -> "Full right now — $liveOrders orders cooking."
        State.BUSY -> "Busy — $liveOrders of $limit orders cooking."
        State.OPEN -> if (liveOrders <= 0) "Taking orders." else "$liveOrders of $limit orders cooking."
    }

    /**
     * The board's colour, as a level rather than a colour: `:core` has no Compose.
     *
     * `FULL` and `PAUSED` share `STOPPED`, because a board colours them the same way — but
     * the *copy* keeps them apart, which is the distinction above.
     */
    enum class Level { FINE, WARM, STOPPED }

    fun levelOf(state: State): Level = when (state) {
        State.OPEN -> Level.FINE
        State.BUSY -> Level.WARM
        State.FULL, State.PAUSED -> Level.STOPPED
    }

    /**
     * How the headroom reads on the board.
     *
     * Headroom of one is `WARM` regardless of the state, because "one more and we stop" is
     * the sentence a cook needs *before* the stop, not after it.
     */
    fun headroomLine(state: State, headroom: Int): String = when {
        state == State.PAUSED -> "Paused — no new orders."
        headroom <= 0 -> "At the limit — new orders are being refused."
        headroom == 1 -> "One order of room left."
        else -> "$headroom orders of room."
    }

    /**
     * The forward risk list's row.
     *
     * `minutesLeft` is negative once the promise has broken; the wording switches from "6
     * minutes left" to "6 minutes late" at exactly zero, and never says "0 minutes left" for
     * a late order — a zero there reads as on time.
     */
    fun riskLabel(minutesLeft: Int): String = when {
        minutesLeft < 0 -> "${-minutesLeft}m late"
        minutesLeft == 0 -> "due now"
        minutesLeft == 1 -> "1m left"
        else -> "${minutesLeft}m left"
    }

    /** The board's header, which is the one sentence a kitchen reads from across the room. */
    fun boardLine(late: Int, atRisk: Int): String = when {
        late > 0 && atRisk > 0 -> "$late late, $atRisk about to be."
        late > 0 -> "$late late."
        atRisk == 1 -> "1 order will break its promise in ten minutes."
        atRisk > 1 -> "$atRisk orders will break their promise in ten minutes."
        else -> "Every order is inside its promise."
    }

    /**
     * A pause's remaining time, for the button that lifts it.
     *
     * Minutes, not seconds: a pause is forty minutes, and a second hand on a pause is a
     * countdown nobody asked for. Below a minute it says "under a minute" rather than zero.
     */
    fun pauseRemaining(pausedUntilMillis: Long, nowMillis: Long): String {
        val left = pausedUntilMillis - nowMillis
        if (left <= 0) return "the pause has ended"
        val minutes = left / 60_000
        return when {
            minutes < 1 -> "under a minute"
            minutes == 1L -> "1 minute"
            else -> "$minutes minutes"
        }
    }

    /**
     * Why a capacity change was refused, from the server's sentence.
     *
     * The four refusals `0195` raises all name a number, and the screen shows the sentence as
     * it arrives rather than mapping it to a generic one — the number is the useful part.
     */
    fun refusal(sentence: String): String =
        sentence.ifBlank { "That change was refused." }

    /** The limit's bounds, as `0195` enforces them. */
    val LIMIT_RANGE = 1..200

    /** The pause's bounds, as `0195` enforces them. */
    val PAUSE_MINUTES = 5..240

    /** Whether a limit the cook typed is one the database will take. */
    fun limitValid(limit: Int): Boolean = limit in LIMIT_RANGE

    /**
     * Whether a proposed limit is worth sending.
     *
     * Changing the limit to the number it already has is a no-op the server refuses with
     * "send a limit, a pause or a resume" — which is a confusing sentence for somebody who
     * *did* send a limit. The screen disables the button instead.
     */
    fun limitChanged(limit: Int, current: Int): Boolean = limit != current && limitValid(limit)
}
