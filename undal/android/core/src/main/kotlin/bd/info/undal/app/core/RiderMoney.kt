package bd.info.undal.app.core

/**
 * The rider's money, and the two sentences that decide whether they trust it — R44, `0196`.
 *
 * A rider checks their balance the way anybody checks a payslip: looking for the number they
 * expected and, when it is lower, looking for the line that took it. The app's job is to make
 * both readable in under ten seconds, in a basement, with one bar of signal:
 *
 *   1. **The balance, and what it is made of.** A single number with no breakdown is the
 *      thing riders screenshot and send to support.
 *   2. **A penalty, with the rule's own sentence.** Not "Adjustment −৳80" — the catalogue
 *      sentence, so the rider knows what happened before deciding whether to argue.
 *   3. **The cap, before it matters.** "You can lose up to ৳430 this week" is a strange
 *      sentence to show voluntarily, and it is the one that makes the cap credible: a limit
 *      nobody knows about does not restrain anybody, it just surprises them.
 *
 * ### What this file does not decide
 *
 * Any arithmetic about money that has already moved. `rider_balance` is the sum of a ledger;
 * this file formats it and explains it. The only numbers computed here are *display*
 * arithmetic — a countdown, a percentage of the cap, and the sentence around a delta — and
 * each of them is stated in a way that makes a zero or a negative honest.
 */
object RiderMoney {

    /** A penalty as the statement returns it. */
    data class Penalty(
        val id: String,
        val rule: String,
        val amountPoisha: Int,
        val status: String,
        val reason: String,
        val sentence: String,
        val weekStart: String,
        val orderId: String?,
        val appealable: Boolean,
        val createdAt: String,
    ) {
        val money: Money get() = Money(amountPoisha.toLong())

        /** `active`, `disputed`, `upheld` or `waived`, as an enum the screen can switch on. */
        val state: State get() = State.of(status)

        /**
         * Whether the dispute button is drawn.
         *
         * A waived penalty has nothing to argue with; an upheld one has been argued and lost,
         * so a second argument needs support on the phone, not a button. A `disputed` one is
         * waiting, and the screen shows the pause rather than the button.
         */
        val canDispute: Boolean get() = appealable && state == State.ACTIVE
    }

    enum class State(val wire: String) {
        ACTIVE("active"),
        DISPUTED("disputed"),
        UPHELD("upheld"),
        WAIVED("waived");

        companion object {
            fun of(wire: String): State = when (wire) {
                "disputed" -> DISPUTED
                "upheld" -> UPHELD
                "waived" -> WAIVED
                else -> ACTIVE
            }
        }
    }

    /** The chip beside one penalty. */
    fun statusLabel(state: State): String = when (state) {
        State.ACTIVE -> "To pay"
        State.DISPUTED -> "Under review"
        State.UPHELD -> "Stands"
        State.WAIVED -> "Removed"
    }

    /**
     * The line under a penalty's headline: what it cost, and what the rule says.
     *
     * A waived penalty still shows its amount — struck through by the screen — because a
     * fine that disappears from the list teaches a rider that fines are not real.
     */
    fun penaltyLine(penalty: Penalty): String {
        val money = MoneyFormat.plain(penalty.amountPoisha.toLong())
        val tail = if (penalty.state == State.WAIVED) " — removed" else ""
        return "$money · ${penalty.sentence}$tail"
    }

    /**
     * The balance, as the header.
     *
     * Negative is possible and is stated as owed rather than hidden behind a zero: a rider
     * whose penalties exceeded a week still has to be told, and `0196` refuses to take more
     * than a third of a week precisely so this is rare and small.
     */
    fun balanceLine(balancePoisha: Int): String = when {
        balancePoisha > 0 -> "${MoneyFormat.plain(balancePoisha.toLong())} coming to you"
        balancePoisha == 0 -> "Nothing owed either way"
        else -> "${MoneyFormat.plain(-balancePoisha.toLong())} to be recovered from next week"
    }

    /**
     * The week, against its cap.
     *
     * Three states worth separating: no penalties, some room left, and at the cap. The
     * percentage is rounded *up* so 99.4% reads as "at the cap" rather than "1% left" — a
     * rider planning around the last taka should be told when it is gone.
     */
    fun capLine(earnedPoisha: Int, penaltiedPoisha: Int, capPoisha: Int): String = when {
        earnedPoisha <= 0 && penaltiedPoisha <= 0 -> "No deliveries logged this week yet."
        penaltiedPoisha <= 0 -> "No penalties this week. Up to ${MoneyFormat.plain(capPoisha.toLong())} could be charged."
        capPoisha <= 0 -> "This week has no earnings to charge against."
        penaltiedPoisha >= capPoisha ->
            "At the weekly cap: ${MoneyFormat.plain(penaltiedPoisha.toLong())} of " +
                "${MoneyFormat.plain(capPoisha.toLong())}."
        else -> "${MoneyFormat.plain(penaltiedPoisha.toLong())} of " +
            "${MoneyFormat.plain(capPoisha.toLong())} charged this week."
    }

    /** How much of the cap is used, 0..100, rounded up. Never above 100. */
    fun capUsedPercent(penaltiedPoisha: Int, capPoisha: Int): Int {
        if (capPoisha <= 0) return if (penaltiedPoisha > 0) 100 else 0
        val raw = (penaltiedPoisha * 100.0) / capPoisha
        return kotlin.math.ceil(raw).toInt().coerceIn(0, 100)
    }

    /** The fastest path to an explanation, when there is one. */
    fun actionLine(openPenalties: Int, openDisputes: Int): String = when {
        openPenalties == 0 -> "Nothing to argue with."
        openDisputes > 0 -> "You have $openDisputes dispute${if (openDisputes == 1) "" else "s"} waiting."
        openPenalties == 1 -> "One penalty you can dispute."
        else -> "$openPenalties penalties — you can dispute each one."
    }

    /**
     * The header of the rider's statement screen.
     *
     * `line` from the server wins: it is written by the same function that counted the
     * penalties, and a second count here would disagree on the day of a waiver.
     */
    fun headerLine(serverLine: String, openPenalties: Int): String =
        serverLine.ifBlank { actionLine(openPenalties, 0) }

    /**
     * Whether the dispute form is worth sending, and the sentence if it is not.
     *
     * The floor is ten characters — the same as `0196`'s — because "unfair" is not an
     * argument, and telling a rider that while they type is kinder than telling them after
     * they have written it twice.
     */
    fun disputeProblem(body: String): String = when {
        body.trim().length >= 10 -> ""
        body.isBlank() -> "Tell us what happened."
        else -> "A few more words — at least ten characters."
    }

    /** The confirmation after a dispute lands. */
    fun disputeConfirmation(): String =
        "Sent. Support reads these in order and answers within two working days."

    /**
     * The catalogue entry, as a rider reads it when deciding whether the fine was right.
     *
     * Both ends of the range, because a penalty at the top of its range looks arbitrary
     * without the range; and "automatic" is stated, because a rule the system applies is
     * argued with differently from one a person applied.
     */
    fun ruleLine(title: String, minPoisha: Int, maxPoisha: Int, automatic: Boolean): String {
        val range = when {
            maxPoisha <= 0 -> "no fixed amount"
            minPoisha == maxPoisha -> MoneyFormat.plain(minPoisha.toLong())
            else -> "${MoneyFormat.plain(minPoisha.toLong())}–${MoneyFormat.plain(maxPoisha.toLong())}"
        }
        val who = if (automatic) "Applied automatically" else "Applied by support"
        return "$title · $range · $who"
    }
}
