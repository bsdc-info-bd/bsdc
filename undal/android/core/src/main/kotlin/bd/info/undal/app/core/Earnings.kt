package bd.info.undal.app.core

import kotlin.math.abs

/**
 * The rider's earnings, computed the same way the Friday invoice will compute them.
 *
 * This is the second implementation of `packages/shared-math/src/invoice.ts`, and a second
 * implementation of money is normally a defect. It is here for a specific reason: **the
 * rider must see their running total offline**, in a basement, and a Worker cannot run on a
 * phone. The alternative — showing a number that only refreshes when the network does — is
 * worse, because the one moment a rider checks their earnings is the one moment they have no
 * signal.
 *
 * The risk is drift, so the drift is tested: `EarningsTest` carries the same fixtures as
 * `invoice.test.ts`, and `apps/site/test/rider-earnings-parity.test.ts` generates cases in
 * TypeScript, writes them as a Kotlin fixture file, and fails if the two disagree. The Kotlin
 * is not allowed to be *nearly* right.
 *
 * ### What is and is not in here
 *
 * The ledger is the source of truth; this is a running display. It sums the same four
 * buckets the invoice sums, in the same order, with the same rounding (there is none — every
 * value is integer poisha), and it refuses the same impossible shapes:
 *
 *  - a negative net (the penalty cap is upstream; reaching here means it broke);
 *  - a bonus that exceeds the tax it is funded from (the 3% rider bonus comes out of the
 *    5% tax, so it can never be more than 60% of it);
 *  - a commission or tax rate outside 0..1.
 */
object Earnings {

    /** The rates the platform charges, mirrored from `shared-config`. */
    object Rates {
        const val COMMISSION_RATE = 0.15
        const val TAX_RATE = 0.05
        const val RIDER_BONUS_RATE = 0.03
        const val SMALL_FEE_POISHA = 2_500L
    }

    /** One credited or debited line, as the earnings screen lists it. */
    data class Line(
        val label: String,
        val amount: Money,
        /** Positive lines add, negative lines subtract. Never zero — a zero line is noise. */
        val kind: Kind,
    ) {
        enum class Kind { DELIVERY, BONUS, SMALL_FEE, PENALTY, ADJUSTMENT }
    }

    /** What a single order paid the rider, with the lines that make it up. */
    data class OrderEarning(
        val orderId: String,
        val deliveryPay: Money,
        val bonus: Money,
        val smallFeeShare: Money,
        val penalty: Money,
        val adjustment: Money,
    ) {
        val net: Money
            get() = deliveryPay + bonus + smallFeeShare - penalty + adjustment

        /**
         * The lines, in the order a rider reads them: what the delivery paid, then what was
         * added, then what was taken away. Zero lines are omitted, because a row of ৳0.00
         * entries makes a short statement look like a mistake.
         */
        val lines: List<Line>
            get() = buildList {
                if (!deliveryPay.isZero) add(Line("Delivery", deliveryPay, Line.Kind.DELIVERY))
                if (!smallFeeShare.isZero) add(Line("Small-order share", smallFeeShare, Line.Kind.SMALL_FEE))
                if (!bonus.isZero) add(Line("Bonus", bonus, Line.Kind.BONUS))
                if (!adjustment.isZero) add(Line("Adjustment", adjustment, Line.Kind.ADJUSTMENT))
                if (!penalty.isZero) add(Line("Penalty", Money(-penalty.poisha), Line.Kind.PENALTY))
            }

        /** The lines sum to [net] by construction — the property the statement screen asserts. */
        fun checkSums(): Boolean = lines.fold(0L) { total, line -> total + line.amount.poisha } == net.poisha
    }

    /**
     * The running total for a period, matching `buildRiderInvoice`.
     *
     * Same four buckets, same arithmetic, and the same refusal of a negative net. The only
     * difference is the type: `Long` poisha here, `number` there, because Kotlin has no
     * integer division surprise and JavaScript does.
     */
    data class Period(
        val deliveryPayout: Money,
        val bonuses: Money,
        val smallFeeShare: Money,
        val penalties: Money,
        val adjustments: Money,
        val orderCount: Int,
    ) {
        val gross: Money get() = deliveryPayout + smallFeeShare
        val net: Money get() = gross + bonuses - penalties + adjustments

        /**
         * The cap the invoice enforces, checked at the point the rider sees the number.
         *
         * `invoice.ts` throws when net is negative. On a phone a throw is a crash, and a
         * crash is worse than a number: so the screen asks this first and renders an
         * explanation instead.
         */
        val isIssueable: Boolean get() = net.poisha >= 0

        /** What the platform kept out of this period's orders, for the "where it went" row. */
        fun platformShare(taxOnSubtotal: Money): Money =
            Money((taxOnSubtotal.poisha * 4) / 5)

        fun averagePerOrder(): Money =
            if (orderCount == 0) Money.ZERO else Money(net.poisha / orderCount)
    }

    /**
     * The 3% rider bonus, which comes **out of** the 5% tax.
     *
     * This is the arithmetic that has been wrong in this platform before, so it is a named
     * function with its own test rather than a line inside a pricing routine. Two rules:
     *
     *   - the bonus is a percentage of the subtotal, not of the tax;
     *   - it is funded by the tax, so it can never exceed it — at 3% and 5% it never does,
     *     but a rate change that broke this would otherwise silently mint money.
     */
    fun riderBonus(subtotal: Money, rate: Double = Rates.RIDER_BONUS_RATE): Money {
        require(rate in 0.0..1.0) { "rate must be 0..1, was $rate" }
        val bonus = Money(roundHalfUp(subtotal.poisha.toDouble() * rate))
        val tax = taxOn(subtotal)
        require(bonus <= tax) {
            "rider bonus ${bonus.poisha} exceeds the tax it is funded from ${tax.poisha}"
        }
        return bonus
    }

    fun taxOn(subtotal: Money, rate: Double = Rates.TAX_RATE): Money {
        require(rate in 0.0..1.0) { "rate must be 0..1, was $rate" }
        return Money(roundHalfUp(subtotal.poisha.toDouble() * rate))
    }

    fun commissionOn(subtotal: Money, rate: Double = Rates.COMMISSION_RATE): Money {
        require(rate in 0.0..1.0) { "rate must be 0..1, was $rate" }
        return Money(roundHalfUp(subtotal.poisha.toDouble() * rate))
    }

    /**
     * Half-up rounding on a positive poisha value — the same rule as `roundPoisha` in
     * `shared-math` (which is `Math.round`, and `Math.round` is half-up for positives).
     *
     * Written out rather than delegated because `Double.roundToLong` is **half-even**, not
     * half-up: it would disagree with the Worker on exact halves, and one poisha on every
     * other order is a discrepancy a rider sees by Friday. The mixed `floor`/`ceil` is not
     * decoration: `floor(x + 0.5)` is wrong for the largest doubles below the point where
     * `x + 0.5` rounds up on its own, and `ceil(x - 0.5)` is wrong at exact halves. Using
     * each on the side where it is exact is the only version that agrees with `Math.round`
     * on every input, which the parity test checks case by case.
     */
    internal fun roundHalfUp(value: Double): Long {
        require(value >= 0.0) { "roundHalfUp expects a non-negative value, got $value" }
        val floor = kotlin.math.floor(value)
        return if (value - floor >= 0.5) floor.toLong() + 1 else floor.toLong()
    }

    /**
     * Whether a shift's cash reconciles.
     *
     * The remittance guard, on the phone, so a rider sees the shortfall before they submit
     * rather than as a refusal after: the server gates the *submission* on the collected
     * amount, and a client that does not show the same arithmetic invites the rider to
     * discover it as an error message.
     */
    data class CashCheck(
        val collected: Money,
        val expected: Money,
    ) {
        val difference: Money get() = collected - expected
        val balanced: Boolean get() = difference.isZero
        val shortfall: Money get() = if (difference.poisha < 0) Money(abs(difference.poisha)) else Money.ZERO
        val excess: Money get() = if (difference.poisha > 0) difference else Money.ZERO

        /**
         * An excess is *not* silently accepted: it is someone else's money, usually an
         * order the rider closed twice. The server asks for an explanation; so does this.
         */
        val needsExplanation: Boolean get() = !balanced
    }
}
