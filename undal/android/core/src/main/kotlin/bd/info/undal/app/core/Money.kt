package bd.info.undal.app.core

/**
 * Money, as the platform stores it: integer poisha.
 *
 * The single most important rule in the brief's money presentation (§6.5) is that a
 * rider must never read a fare that is scrolling from zero, and the second is that a
 * total is never an opaque number. Both start here: a `Money` wraps an `Int` of
 * poisha, so there is no `Double` anywhere in the money path that could acquire a
 * rounding error at ৳108.21.
 *
 * Kotlin's `Int` is enough: the largest plausible order is well under ৳2 crore
 * (2,000,000,000 poisha), and Bangladesh's largest banknote is ৳1,000.
 */
@JvmInline
value class Money(val poisha: Long) : Comparable<Money> {

    operator fun plus(other: Money): Money = Money(poisha + other.poisha)

    operator fun minus(other: Money): Money = Money(poisha - other.poisha)

    operator fun times(factor: Int): Money = Money(poisha * factor)

    override fun compareTo(other: Money): Int = poisha.compareTo(other.poisha)

    val isZero: Boolean get() = poisha == 0L

    companion object {
        const val POISHA_PER_BDT = 100

        val ZERO = Money(0)

        /** ৳108.21 -> 10821. Refuses fractions of a poisha, loudly. */
        fun fromBdt(taka: Int, poisha: Int = 0): Money {
            require(poisha in 0..99) { "poisha must be 0..99, was $poisha" }
            return Money(taka.toLong() * POISHA_PER_BDT + poisha)
        }
    }
}

/**
 * The fare, broken into the lines the customer and the rider are promised.
 *
 * §6.5: "A fare breakdown is always shown as additive lines summing to the total".
 * That is a *checkable* property, not a style note — so [lines] sums to the total by
 * construction, and [checkSums] lets a screen assert it rather than trusting the
 * server to have done so. A breakdown that does not add up is the single fastest way
 * to lose a rider's trust.
 */
data class FareBreakdown(
    val basePoisha: Long,
    val distancePoisha: Long,
    val weatherPoisha: Long = 0,
    val trafficPoisha: Long = 0,
    /** Rider bonus is funded from the platform's tax share, never the customer. */
    val bonusPoisha: Long = 0,
    /** The small-order fee's rider share (5 BDT of 25), when the order qualified. */
    val smallOrderSharePoisha: Long = 0,
) {
    /** Everything the rider is paid, added in the order a rider would count it. */
    val total: Money
        get() = Money(
            basePoisha + distancePoisha + weatherPoisha + trafficPoisha +
                bonusPoisha + smallOrderSharePoisha,
        )

    /** The lines, named, for a screen that renders them in order. */
    val lines: List<FareLine>
        get() = buildList {
            add(FareLine("Base fare", "বেস ভাড়া", Money(basePoisha)))
            if (distancePoisha > 0) add(FareLine("Distance", "দূরত্ব", Money(distancePoisha)))
            if (weatherPoisha > 0) add(FareLine("Weather premium", "আবহাওয়া", Money(weatherPoisha)))
            if (trafficPoisha > 0) add(FareLine("Traffic compensation", "যানজট", Money(trafficPoisha)))
            if (bonusPoisha > 0) add(FareLine("Rider bonus", "রাইডার বোনাস", Money(bonusPoisha)))
            if (smallOrderSharePoisha > 0) {
                add(FareLine("Small-order share", "ছোট অর্ডার", Money(smallOrderSharePoisha)))
            }
        }

    /** The lines sum to [total]. Asserted by `FareBreakdownTest` and by the screen. */
    fun checkSums(): Boolean = lines.fold(0L) { sum, line -> sum + line.amount.poisha } == total.poisha
}

/** One additive line of a fare, in both languages the platform ships. */
data class FareLine(val label: String, val labelBn: String, val amount: Money)

/**
 * The formatter, matching §6.5 exactly.
 *
 * The `৳` symbol comes first, then the amount with **no thousands separator** — a
 * separators decision, not an oversight: `৳1,08,500` (lakh grouping) and `৳108,500`
 * (western) are both "correct" and a rider reading the wrong one sees a number that
 * is off by a factor of a hundred. The brief's examples are `৳108.21` and `৳105`,
 * and the platform's largest plausible single fare is four digits, so the ambiguity
 * a separator solves does not arise.
 *
 * Decimals appear only when the value actually has poisha: `৳105`, never `৳105.00`.
 */
object MoneyFormat {

    private const val TAKA = "৳"

    fun format(money: Money): String {
        val scale = Money.POISHA_PER_BDT.toLong()
        val taka = money.poisha / scale
        val poisha = (money.poisha % scale).toInt()
        return if (poisha == 0) "$TAKA$taka" else "$TAKA$taka.${poisha.toString().padStart(2, '0')}"
    }

    /** For a breakdown that must always read with two decimals (an invoice line). */
    fun formatFixed(money: Money): String {
        val scale = Money.POISHA_PER_BDT.toLong()
        val taka = money.poisha / scale
        val poisha = (money.poisha % scale).toInt()
        return "$TAKA$taka.${poisha.toString().padStart(2, '0')}"
    }

    /** `Money.ZERO` renders as `৳0`, not `৳0.00` — zero is a real and common value. */
    val zero: String get() = format(Money.ZERO)

    /**
     * An absolute amount, without a minus sign.
     *
     * For a sentence that already says "less" or "more": "৳260 less" reads, "৳-260 less"
     * does not. The caller passes the magnitude and the words carry the direction.
     */
    fun plain(poisha: Long): String = format(Money(kotlin.math.abs(poisha)))
}
