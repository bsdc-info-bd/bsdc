package bd.info.undal.app.core

/**
 * A substitution offer, as the customer's screen reads it.
 *
 * The rules here are the ones a customer will judge the whole platform by in the two
 * minutes after a kitchen says it has run out:
 *
 *  1. **The number is the whole line, not the unit.** A swap that is ৳130 cheaper on two
 *     portions saves ৳260, and a screen that shows ৳130 is the one a customer screenshots.
 *  2. **A countdown is a promise, and it must not go negative.** After the expiry the
 *     screen says "we are checking with the kitchen", not "0:00" — the offer has been
 *     resolved by the sweep by then and the customer should not be shown a dead clock.
 *  3. **A dearer swap is allowed and named.** No cap is enforced on the platform's side
 *     (see 0192's comment), so the sentence must carry the increase plainly.
 *  4. **The refusal is free and says what happens next.** Declining is not a complaint;
 *     it means the dish comes off the bill, and the sheet says so *before* the tap.
 */
object Substitution {

    /** What an offer is doing right now. */
    enum class Status(val wire: String) {
        OFFERED("offered"),
        ACCEPTED("accepted"),
        DECLINED("declined"),
        EXPIRED("expired");

        companion object {
            fun of(wire: String): Status = entries.firstOrNull { it.wire == wire } ?: OFFERED
        }
    }

    /** The money a swap moves, as the customer reads it. */
    data class Money(val perUnitPoisha: Long, val qty: Int) {
        /** Signed, whole line: positive means the customer pays more. */
        val totalPoisha: Long get() = perUnitPoisha * qty

        val samePrice: Boolean get() = totalPoisha == 0L
    }

    /**
     * The sentence above the two buttons.
     *
     * Deliberately three sentences rather than one with a variable: "costs the same" is
     * not "costs ৳0 more", and a customer reading the second one suspects a rounding.
     */
    fun headline(originalName: String, replacementName: String, money: Money): String =
        when {
            money.samePrice -> "We are out of $originalName. $replacementName instead, at the same price."
            money.totalPoisha < 0 ->
                "We are out of $originalName. $replacementName instead — " +
                    "${MoneyFormat.plain(-money.totalPoisha)} less."
            else ->
                "We are out of $originalName. $replacementName instead — " +
                    "${MoneyFormat.plain(money.totalPoisha)} more."
        }

    /** The kitchen's reason, quoted, because it is theirs and not the platform's. */
    fun reasonLine(reason: String): String? =
        if (reason.isBlank()) null else "“${reason.trim()}” — the kitchen"

    /**
     * What happens if the customer says no.
     *
     * Said *before* the tap, because a decline that surprises the customer with a
     * missing dish is worse than the swap it refused.
     */
    fun declineConsequence(originalName: String, qty: Int): String =
        "$originalName comes off the bill and the kitchen cooks the rest. " +
            if (qty == 1) "One portion." else "$qty portions."

    /**
     * The countdown, or null when there is nothing honest to count.
     *
     * `mm:ss` under a minute, `m min` under ten, and nothing above that: a customer does
     * not need a clock on a five-minute question, and showing one invites them to watch it.
     */
    fun countdown(remainingMillis: Long): String? {
        if (remainingMillis <= 0L) return null
        val seconds = remainingMillis / 1000L
        return when {
            seconds < 60 -> "0:${seconds.toString().padStart(2, '0')}"
            seconds < 600 -> "${seconds / 60} min"
            else -> null
        }
    }

    /** What the sheet says once the clock has run out, instead of a zero countdown. */
    const val EXPIRED_LINE = "This question timed out. We are checking with the kitchen."

    /** The label on the primary button, which names the dish rather than saying "OK". */
    fun acceptLabel(replacementName: String): String = "Send $replacementName instead"

    /** The label on the secondary button. */
    const val DECLINE_LABEL = "No thanks — take it off"

    /**
     * Whether the sheet may still answer.
     *
     * Both facts are needed: the status and the clock. The database enforces both and
     * this mirrors it so a screen does not draw a live button over a dead offer.
     */
    fun canAnswer(status: Status, remainingMillis: Long): Boolean =
        status == Status.OFFERED && remainingMillis > 0L

    /**
     * The chip a finished offer leaves on the order.
     *
     * One line each, never "expired" alone: the customer needs to know what happened to
     * their food, not the name of a state machine.
     */
    fun outcomeLine(status: Status, replacementName: String): String? = when (status) {
        Status.OFFERED -> null
        Status.ACCEPTED -> "You agreed to $replacementName."
        Status.DECLINED -> "You kept the original dish."
        Status.EXPIRED -> "It timed out, so the dish came off the bill."
    }

    /** A clock the sheet can format against, without a `java.time` in a composable. */
    fun remaining(expiresAtMillis: Long, nowMillis: Long): Long =
        (expiresAtMillis - nowMillis).coerceAtLeast(0L)
}
