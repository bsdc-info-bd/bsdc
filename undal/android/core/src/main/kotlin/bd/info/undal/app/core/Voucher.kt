package bd.info.undal.app.core

import kotlin.math.abs
import kotlin.math.floor

/**
 * A voucher, in the four states a customer can be in with one — R44e, `0197`.
 *
 * [Voucher] is the pure half of the offer sheet: given what the server said, it decides what
 * the row says, whether the button is alive, and what the customer is told when it is not. It
 * holds no Android types and does nothing on its own, so the interesting cases — a basket one
 * poisha under the minimum, a voucher that has been spent, a code that resolves but rounds to
 * nothing — are testable without a screen.
 *
 * ### Why this is not a `data class` with `val canUse`
 *
 * A boolean computed by the server goes stale the moment the customer adds a dish. `canUse`
 * here is computed from the *current* basket, so a sheet that is already on screen updates
 * when the cart total changes rather than offering a button that will refuse.
 */
data class Voucher(
    val promoId: String,
    val code: String,
    /** The percentage the vendor funds, for the "25% off" line. */
    val discountPct: Int,
    /** What this basket saves, in poisha, as the *server* computed it. */
    val discountPoisha: Long,
    /** The subtotal the voucher needs before it applies. */
    val minSubtotalPoisha: Long,
    val endsAt: String?,
    val usedByYou: Boolean,
    val perCustomerLimit: Int,
    /**
     * Why the server says this voucher cannot be used on this basket, or empty.
     *
     * The server's verdict, kept verbatim rather than re-derived, because the caps it knows
     * about — a total limit, a per-customer count above one — are not visible from here. A
     * screen that recomputed "can use" from the basket alone would offer a button for a
     * voucher the customer has already spent.
     */
    val whyNot: String = "",
) {
    /** The server's own answer, as a boolean. */
    val serverCanUse: Boolean get() = whyNot.isEmpty()

    /**
     * Whether this voucher applies to a basket of [subtotalPoisha] right now.
     *
     * `usedByYou` is checked first and cannot be overridden: a one-per-customer voucher that
     * has been spent is spent, whatever the basket total says. When the limit is more than
     * one, `usedByYou` is a history flag on the row rather than a refusal, so the server's
     * `canUse` is what decides — this class does not know how many times it has been used.
     */
    fun appliesTo(subtotalPoisha: Long, serverCanUse: Boolean = true): Boolean =
        serverCanUse && subtotalPoisha >= minSubtotalPoisha && !spentOut

    /** True when the customer has no use left on a strictly-one-per-customer voucher. */
    val spentOut: Boolean get() = usedByYou && perCustomerLimit == 1

    /**
     * What the row says. Money in taka, because a person reads it — never `৳62.50`; the
     * poisha exist in the model and not in the sentence.
     */
    fun line(subtotalPoisha: Long, serverCanUse: Boolean = true): String = when {
        spentOut -> "$code — already used"
        subtotalPoisha < minSubtotalPoisha ->
            "$code — spend ৳${taka(minSubtotalPoisha - subtotalPoisha)} more to use it"
        !serverCanUse -> "$code — not available on this order"
        discountPoisha <= 0 -> "$code — 25% off, but this basket rounds to nothing"
        else -> "$code — ৳${taka(discountPoisha)} off"
    }

    /** The sentence under the sheet's total: what the customer saves, or why not. */
    fun summary(subtotalPoisha: Long, serverCanUse: Boolean = true): String = when {
        spentOut -> "You have used this voucher. It comes back next campaign, not next order."
        subtotalPoisha < minSubtotalPoisha ->
            "This one needs a ৳${taka(minSubtotalPoisha)} basket. You are ৳${taka(minSubtotalPoisha - subtotalPoisha)} short."
        !serverCanUse -> "This voucher cannot be used on this order right now."
        discountPoisha <= 0 -> "Applied. The discount rounds to ৳0 on this basket."
        else -> "৳${taka(discountPoisha)} comes off this order."
    }
}

/**
 * A code the customer typed, and what the server made of it.
 *
 * The three states that matter to a screen are [Idle], [Checking] and one of [Found] or
 * [Refused]. A refusal is not an error: "that code is not valid here", "this offer has
 * expired" and "you have already used this offer" are all normal answers, and collapsing them
 * into a red banner is what makes a voucher field feel broken.
 */
sealed interface CodeLookup {
    data object Idle : CodeLookup
    data object Checking : CodeLookup
    data class Found(val voucher: Voucher, val line: String) : CodeLookup
    data class Refused(val message: String) : CodeLookup
}

/**
 * The typed code, normalised the way the server normalises it.
 *
 * A code is read off a poster, typed in a hurry and often pasted with a space from a
 * screenshot. Upper-casing and trimming here means the field's own "apply" button and the
 * server agree about what was typed, and the customer's keyboard case does not decide whether
 * their voucher works.
 *
 * Returns `null` when the code cannot be one, so the field can disable its button instead of
 * sending a request that is certain to be refused. The shape is `0197`'s: 3–24 characters of
 * upper-case letters, digits and dashes.
 */
object VoucherCode {
    const val MIN_LENGTH = 3
    const val MAX_LENGTH = 24

    fun normalise(raw: String): String = raw.trim().uppercase()

    fun problem(raw: String): String? {
        val code = normalise(raw)
        if (code.isEmpty()) return "Type the code from the voucher."
        if (code.length < MIN_LENGTH) return "A voucher code is at least $MIN_LENGTH characters."
        if (code.length > MAX_LENGTH) return "A voucher code is at most $MAX_LENGTH characters."
        if (!code.all { it in 'A'..'Z' || it in '0'..'9' || it == '-' }) {
            return "A voucher code has letters, digits and dashes only."
        }
        return null
    }

    fun isAcceptable(raw: String): Boolean = problem(raw) == null
}

/**
 * The voucher row as the *checkout* shows it: the applied code, the amount, and the one thing
 * that can go wrong after it is applied.
 *
 * [applied] is deliberately a `Voucher?` rather than a nullable code string: a checkout that
 * held only the code would have to re-resolve to know how much to show, and the screen would
 * then display a number the order did not use.
 */
data class AppliedVoucher(
    val voucher: Voucher? = null,
    val code: String = "",
) {
    val applied: Boolean get() = voucher != null

    /** The row above the total. Empty when nothing is applied, so the layout does not jump. */
    val line: String
        get() = when {
            voucher == null -> ""
            voucher.discountPoisha > 0 -> "${voucher.code} · −৳${taka(voucher.discountPoisha)}"
            else -> "${voucher.code} · no discount on this basket"
        }

    /** The remove affordance's label, which is a sentence and not an "x" on a 48dp target. */
    val removeLabel: String get() = if (applied) "Remove ${voucher!!.code}" else ""

    /**
     * What the total row says after the voucher.
     *
     * Computed here rather than in the screen so the arithmetic shown is the arithmetic
     * charged: `total − discount`, floored at zero. A total can never go negative, and a
     * negative total on a checkout is a refund Undal did not agree to.
     */
    fun totalAfter(totalPoisha: Long): Long {
        val discount = voucher?.discountPoisha ?: 0L
        return (totalPoisha - discount).coerceAtLeast(0L)
    }
}

/**
 * The vendor's side of one code: what it has done, not what it is.
 *
 * `0190`'s voucher list answers "what is running". This answers the question a shop asks a
 * week after a campaign — how many people used it, how many are left, and whether the
 * customers came back — so the four numbers are kept together with the sentence a manager
 * reads them as.
 */
data class VoucherPerformance(
    val code: String,
    val spent: Int,
    val reserved: Int,
    val released: Int,
    val customers: Int,
    val totalLimit: Int,
    val perCustomerLimit: Int,
) {
    /** The fraction of the overall limit used, clamped; `null` when there is no limit. */
    val usedPercent: Int?
        get() {
            if (totalLimit <= 0) return null
            val raw = (spent.toDouble() / totalLimit.toDouble()) * 100.0
            return floor(raw).toInt().coerceIn(0, 100)
        }

    /** how much a limit is left, as a count — the number that decides whether to widen it. */
    val remaining: Int? get() = if (totalLimit <= 0) null else (totalLimit - spent).coerceAtLeast(0)

    val line: String
        get() = when {
            totalLimit > 0 -> "$spent of $totalLimit used · $customers customer${if (customers == 1) "" else "s"}"
            else -> "$spent use${if (spent == 1) "" else "s"} · no overall limit"
        }

    /**
     * The warning a manager needs before a Friday: a voucher that is about to run out.
     *
     * Only when there *is* a limit and less than a tenth of it is left — a shop told "3 left"
     * forty minutes before the dinner rush can decide to widen it, which is the whole point of
     * showing the count.
     */
    val runningOut: String?
        get() {
            val left = remaining ?: return null
            val threshold = (totalLimit / 10).coerceAtLeast(1)
            return if (left in 0 until threshold) {
                if (left == 0) "Fully claimed — nobody else can use this code."
                else "$left left of $totalLimit. Widen the limit or expect refusals tonight."
            } else {
                null
            }
        }

    /**
     * How the voucher is doing as a percentage of the people who touched it, and `null` when
     * nobody has. Reserved-but-unspent is the interesting number: it is customers who reached
     * the payment screen and left, which is a checkout problem and not a voucher one.
     */
    val conversionPercent: Int?
        get() {
            val touched = spent + reserved
            if (touched == 0) return null
            return floor((spent.toDouble() / touched.toDouble()) * 100.0).toInt().coerceIn(0, 100)
        }

    val conversionLine: String
        get() {
            val percent = conversionPercent ?: return "No one has used this code yet."
            return "$percent% of the carts that held it went through"
        }
}

/**
 * Taka, from poisha, with no decimal point and no thousands separator.
 *
 * The app writes ৳250 and ৳1,250 the same way a shop signs them; a locale-formatted number
 * here would disagree with the receipt, which is generated server-side as a plain integer of
 * taka. `abs` because a discount is shown as a magnitude beside a minus sign the layout adds.
 */
internal fun taka(poisha: Long): String = (abs(poisha) / 100).toString()
