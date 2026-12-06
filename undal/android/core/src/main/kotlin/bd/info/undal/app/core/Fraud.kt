package bd.info.undal.app.core

/**
 * The fraud queue, as a read model — R44h, `0200`.
 *
 * The admin surface is the web console, not this app, and that is the right place for it: acting
 * on a finding means suspending a store or reversing a credit, which are wide, irreversible
 * operations that belong on a desktop with a keyboard and an audit trail. But two things about
 * the queue are *not* admin-only, and they are what this file holds:
 *
 *   1. **A rider is told why their cash is held.** `cod_shortfall` findings surface as a shift
 *      that stayed `locked_pending_remittance`; the rider sees a lock and, without the reason,
 *      calls support believing the app lost their money.
 *   2. **A customer is told what a hold means.** A referral credit paused by `0193`'s risk check
 *      arrives as one sentence on the earnings screen. Neither screen ever shows the queue, the
 *      evidence, or the words "fraud" and "risk" — a suspicion is not a verdict, and an app that
 *      prints one is an app that defames somebody who turns out to be innocent.
 *
 * ### The three decisions
 *
 *   * **[FindingState] is the rider's view, not the detector's.** There is no severity, no
 *     subject and no evidence here: those are staff facts. What a rider needs is "held", "being
 *     looked at", "cleared", and one sentence each.
 *   * **The wording never accuses.** [HoldReason.line] says what is happening to the money and
 *     what to do; it does not say the rider took it. The support team decides that.
 *   * **A hold has a deadline in the sentence.** "Being checked" with no timeframe is the phrase
 *     that produces three support calls; "within two working days" produces none.
 */

/** What a held shift or a paused credit looks like from the rider's or customer's side. */
enum class FindingState {
    /** Cash is in, a remittance has not been approved yet. The normal state for a few hours. */
    HELD,

    /** Somebody is looking at it. Past three days, support has the finding open. */
    REVIEWING,

    /** Cleared. The money moves and the sentence says so. */
    CLEARED,
}

/** Why money or credit is not where the person expects it, in their words. */
data class HoldReason(
    val state: FindingState,
    val amountPoisha: Long = 0,
    val shiftCount: Int = 0,
) {
    /** The line the rider reads on the shift screen. Never the word "fraud". */
    val line: String
        get() = when (state) {
            FindingState.HELD -> when {
                amountPoisha > 0 && shiftCount > 1 ->
                    "৳${taka(amountPoisha)} of cash from $shiftCount shifts is waiting to be matched to a bKash payment. " +
                        "Send the transaction number and it clears the same day."
                amountPoisha > 0 ->
                    "৳${taka(amountPoisha)} of cash is waiting to be matched to a bKash payment. " +
                        "Send the transaction number and it clears the same day."
                else ->
                    "This cash is waiting to be matched to a bKash payment."
            }
            FindingState.REVIEWING ->
                "Support is checking this remittance. You will hear from us within two working days " +
                    "on the number you ride with, and your next shift is not affected."
            FindingState.CLEARED ->
                "Matched. The cash shows in your earnings."
        }

    /** Whether the app should offer the "send the transaction number" button. */
    val canResubmit: Boolean get() = state == FindingState.HELD

    companion object {
        /**
         * Reads the state the server sent.
         *
         * An unknown string is [HELD] rather than [CLEARED]: telling somebody their money is
         * cleared when the server said something this build does not understand is the worse of
         * the two mistakes.
         */
        fun of(state: String?, amountPoisha: Long = 0, shiftCount: Int = 0): HoldReason =
            HoldReason(
                state = when (state?.lowercase()) {
                    "reviewing" -> FindingState.REVIEWING
                    "cleared" -> FindingState.CLEARED
                    else -> FindingState.HELD
                },
                amountPoisha = amountPoisha,
                shiftCount = shiftCount,
            )
    }
}

/** A paused referral credit, as the earnings screen shows it. */
data class CreditHold(val amountPoisha: Long, val friendName: String = "") {
    /**
     * One sentence, and it says when the credit lands rather than why it is late. A customer
     * cannot act on "a risk check"; they can act on "by Friday".
     */
    val line: String
        get() = if (friendName.isNotBlank()) {
            "৳${taka(amountPoisha)} for $friendName is being confirmed. It lands by Friday."
        } else {
            "৳${taka(amountPoisha)} of invite credit is being confirmed. It lands by Friday."
        }
}

/** The rules this file promises, in one place so a screen cannot invent its own. */
object FraudCopyRules {
    /** The words that never appear in front of a customer or a rider. */
    val NEVER_SHOWN: List<String> = listOf("fraud", "risk", "flagged", "suspicious", "abuse")

    /** How long support has to answer, as the sentence promises. */
    const val REVIEW_WORKING_DAYS: Int = 2

    /** True when [text] would show a suspicion to the person suspected. */
    fun accuses(text: String): Boolean {
        val lower = text.lowercase()
        return NEVER_SHOWN.any { lower.contains(it) }
    }
}
