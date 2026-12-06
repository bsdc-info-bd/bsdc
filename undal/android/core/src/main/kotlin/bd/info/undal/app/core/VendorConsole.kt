package bd.info.undal.app.core

/**
 * The kitchen console's arithmetic, with no Android and no network.
 *
 * Three questions the vendor app answers *before* a round trip, because all three are the
 * difference between a shop that keeps its promise and one that does not:
 *
 *  1. **May I open?** A kitchen that is `pending` or `suspended` cannot take orders, and a
 *     button that lets it try is a button that produces a red banner instead of a decision.
 *  2. **What promise does a customer see?** The board's suggestion and the customer's store
 *     card must be the same number. This mirrors `undal.prep_promise` exactly — base plus two
 *     minutes a dish, plus the rush premium, capped — and `prep-promise-parity.test.ts` reads
 *     both to keep them equal.
 *  3. **Is this a rush?** Not a feeling: at least five extra minutes, and the number is what
 *     the board shows and what the customer is told.
 *
 * The thresholds are here rather than in each composable because there are three consumers
 * (the state sheet, the board header, the store card preview) and three copies of "5 minutes"
 * is how one of them becomes 3.
 */
object VendorConsole {

    /** The four modes, as the database names them. */
    enum class Mode(val wire: String) {
        OPEN("open"),
        BUSY("busy"),
        PAUSED("paused"),
        CLOSED("closed"),
    }

    fun modeOf(wire: String): Mode = when (wire) {
        "busy" -> Mode.BUSY
        "paused" -> Mode.PAUSED
        "closed" -> Mode.CLOSED
        else -> Mode.OPEN
    }

    /**
     * Rush is at least this many extra minutes.
     *
     * Below it, the mode changes nothing a customer can see — and a switch that does nothing is
     * worse than no switch, because a shop will believe it has warned somebody.
     */
    const val MIN_RUSH_MINUTES = 5

    /** A promise is never longer than this, rush included; beyond it the shop should close. */
    const val MAX_PROMISE_MINUTES = 180

    /** Each extra dish adds two minutes of plating, which is what `prep_promise` does in SQL. */
    const val MINUTES_PER_EXTRA_ITEM = 2

    /** The promise before rush, capped so a party order does not promise tomorrow. */
    const val BASE_CAP_MINUTES = 90

    /**
     * The promise a customer sees — the exact arithmetic of `undal.prep_promise`.
     *
     * `itemCount` is floored at one: an empty basket still has a promise, because the store
     * card is shown before anything is chosen.
     */
    fun promiseMinutes(baseMinutes: Int, itemCount: Int = 1, rushExtraMinutes: Int = 0): Int {
        val base = baseMinutes.coerceIn(5, 200)
        val extra = (itemCount.coerceAtLeast(1) - 1) * MINUTES_PER_EXTRA_ITEM
        val inflated = (base + extra).coerceAtMost(BASE_CAP_MINUTES)
        return (inflated + rushExtraMinutes.coerceAtLeast(0)).coerceAtMost(MAX_PROMISE_MINUTES)
    }

    /**
     * Whether the switch may be used, and the sentence when it may not.
     *
     * The platform's approval is the gate, not the shop's mood: a suspended store has been
     * stopped for a reason and a switch that overrules it is a switch that undoes enforcement.
     */
    data class Openability(val allowed: Boolean, val reason: String?) {
        companion object {
            val YES = Openability(true, null)
        }
    }

    fun mayOpen(storeStatus: String): Openability = when (storeStatus) {
        "approved" -> Openability.YES
        "pending" -> Openability(false, "Your shop is still being reviewed — you cannot open yet.")
        "suspended" -> Openability(false, "The platform has paused this shop. Contact support.")
        else -> Openability(false, "This shop is $storeStatus and cannot take orders.")
    }

    /**
     * What a mode change needs from the sheet.
     *
     * Returned as a small value rather than a boolean because the sheet's job is to *ask* for
     * the missing thing, and "invalid" does not say which field to focus.
     */
    sealed interface ChangeCheck {
        data object Ready : ChangeCheck
        /** `paused` needs a return time; the sheet opens its time picker. */
        data object NeedsResume : ChangeCheck
        /** `busy` needs minutes; the sheet focuses the stepper. */
        data object NeedsRushMinutes : ChangeCheck
        /** The mode itself is refused, with the database's own rule restated. */
        data class Refused(val message: String) : ChangeCheck
    }

    fun checkChange(
        mode: Mode,
        rushExtraMinutes: Int,
        resumesAtMillis: Long?,
        nowMillis: Long,
        storeStatus: String,
    ): ChangeCheck {
        val open = mayOpen(storeStatus)
        if (mode == Mode.OPEN || mode == Mode.BUSY) {
            if (!open.allowed) return ChangeCheck.Refused(open.reason ?: "This shop cannot open.")
        }
        if (mode == Mode.PAUSED) {
            if (resumesAtMillis == null) return ChangeCheck.NeedsResume
            if (resumesAtMillis <= nowMillis) {
                return ChangeCheck.Refused("That pause would end before it began.")
            }
        }
        if (mode == Mode.BUSY && rushExtraMinutes < MIN_RUSH_MINUTES) {
            return ChangeCheck.NeedsRushMinutes
        }
        return ChangeCheck.Ready
    }

    /** The mode's own label, in the words a manager uses. */
    fun label(mode: Mode): String = when (mode) {
        Mode.OPEN -> "Open"
        Mode.BUSY -> "Rush — longer promise"
        Mode.PAUSED -> "Paused"
        Mode.CLOSED -> "Closed for today"
    }

    /** The line under the state card, which has to be true at a glance. */
    fun describe(mode: Mode, rushExtraMinutes: Int, resumesAtMillis: Long?, nowMillis: Long): String =
        when (mode) {
            Mode.OPEN -> "Taking orders."
            Mode.BUSY -> "Taking orders, promising ${rushExtraMinutes} minutes longer."
            Mode.PAUSED -> {
                val minutes = ((resumesAtMillis ?: nowMillis) - nowMillis) / 60_000L
                if (minutes <= 0) {
                    "Paused — should already be back; check the clock."
                } else {
                    "Paused for another ${Duration.hoursMinutes(minutes.toInt())}."
                }
            }
            Mode.CLOSED -> "Closed until you open it."
        }

    /**
     * A dish's availability as the menu screen shows it.
     *
     * `back at 21:30` is the difference between "gone for the night" and "gone until the
     * delivery arrives" — the same row, and a kitchen reads them differently.
     */
    fun soldOutLine(reason: String, comesBackAtMillis: Long?): String = when {
        reason.isNotBlank() && comesBackAtMillis != null ->
            "86 — $reason. Back at ${WallClock.timeOf(comesBackAtMillis)}."
        comesBackAtMillis != null -> "86 until ${WallClock.timeOf(comesBackAtMillis)}."
        reason.isNotBlank() -> "86 — $reason. Until you say otherwise."
        else -> "86. Until you say otherwise."
    }

    /**
     * What a shop's review queue badge should read.
     *
     * A single number, and `null` when there is nothing to do — an empty badge is a badge a
     * shop learns to ignore, and this one is the only prompt a complaint ever gets.
     */
    fun reviewBadge(unanswered: Int, lowStars: Int): String? = when {
        unanswered <= 0 -> null
        lowStars > 0 -> "$unanswered to answer, $lowStars unhappy"
        else -> "$unanswered to answer"
    }

    /**
     * A ledger's net as a sentence, because a table's last row is easy to misread.
     *
     * Deliberately not "profit": the platform's net here is sale − commission − tax + fee share,
     * which is what is *owed to the shop*, not what the shop made on the food.
     */
    fun netLine(netPoisha: Long, days: Int): String =
        "${MoneyFormat.format(Money(netPoisha))} owed for the last ${if (days == 1) "day" else "$days days"}."

    /** A voucher's code, normalised the way the database stores it. */
    fun normaliseCode(raw: String): String = raw.trim().uppercase()

    /**
     * Whether a typed code is shaped like a voucher.
     *
     * Mirrors `0190`'s `^[A-Z0-9-]{3,24}$`. Checked before the save so a shop sees the problem
     * on the field, not as a database sentence under a button.
     */
    fun codeProblem(raw: String): String? {
        val code = normaliseCode(raw)
        if (code.isEmpty()) return "Give the voucher a code customers can type."
        if (code.length < 3) return "At least three characters."
        if (code.length > 24) return "At most 24 characters."
        if (!code.all { it.isLetterOrDigit() && it.code < 128 || it == '-' }) {
            return "Letters, digits and dashes only."
        }
        return null
    }
}
