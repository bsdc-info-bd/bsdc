package bd.info.undal.app

import bd.info.undal.app.core.FareBreakdown
import bd.info.undal.app.core.Money
import bd.info.undal.app.core.MoneyFormat
import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * The money formatter, against §6.5's examples and the two rules behind them.
 *
 * A fare is the number a rider is paid, so these are the assertions that matter most
 * in the whole app: `৳105` not `৳105.00`, `৳108.21` when there are poisha, and never a
 * thousands separator that could be read two ways.
 */
class MoneyFormatTest {

    @Test
    fun `whole taka render without decimals`() {
        assertThat(MoneyFormat.format(Money.fromBdt(105))).isEqualTo("৳105")
    }

    @Test
    fun `poisha render with exactly two decimals`() {
        assertThat(MoneyFormat.format(Money(10821))).isEqualTo("৳108.21")
    }

    @Test
    fun `a single poisha pads to two digits`() {
        // The bug this catches: `৳105.5` for 105.05, which reads as 50 poisha.
        assertThat(MoneyFormat.format(Money(10505))).isEqualTo("৳105.05")
    }

    @Test
    fun `zero is a real value and renders plainly`() {
        assertThat(MoneyFormat.zero).isEqualTo("৳0")
    }

    @Test
    fun `no thousands separator, because lakh and western grouping disagree`() {
        // ৳1,08,500 (lakh) and ৳108,500 (western) differ by a factor of a hundred to a
        // reader who expects the other convention. The platform renders neither.
        assertThat(MoneyFormat.format(Money.fromBdt(108_500))).isEqualTo("৳108500")
    }

    @Test
    fun `fixed formatting always shows two decimals, for an invoice line`() {
        assertThat(MoneyFormat.formatFixed(Money.fromBdt(105))).isEqualTo("৳105.00")
    }

    @Test
    fun `money arithmetic stays in integer poisha`() {
        val fare = Money.fromBdt(80) + Money.fromBdt(25, 21) - Money.fromBdt(5)
        assertThat(fare.poisha).isEqualTo(10021L)
        assertThat(MoneyFormat.format(fare)).isEqualTo("৳100.21")
    }

    @Test
    fun `multiplying keeps integer arithmetic`() {
        assertThat((Money.fromBdt(50) * 3).poisha).isEqualTo(15000L)
    }

    @Test
    fun `a fraction of a poisha is refused rather than rounded`() {
        val error = runCatching { Money.fromBdt(1, 100) }.exceptionOrNull()
        assertThat(error).isInstanceOf(IllegalArgumentException::class.java)
    }
}

/**
 * The fare breakdown, whose one promise is that its lines add up to its total.
 */
class FareBreakdownTest {

    @Test
    fun `lines sum to the total`() {
        val fare = FareBreakdown(
            basePoisha = 4000,
            distancePoisha = 3000,
            weatherPoisha = 1000,
            trafficPoisha = 500,
            bonusPoisha = 720,
            smallOrderSharePoisha = 500,
        )
        assertThat(fare.total.poisha).isEqualTo(9720L)
        assertThat(fare.checkSums()).isTrue()
    }

    @Test
    fun `zero lines are omitted, not rendered as zero`() {
        val fare = FareBreakdown(basePoisha = 4000, distancePoisha = 3000)
        assertThat(fare.lines.map { it.label }).containsExactly("Base fare", "Distance")
    }

    @Test
    fun `the rider bonus is a line, so nobody has to guess where it came from`() {
        val fare = FareBreakdown(basePoisha = 4000, distancePoisha = 1000, bonusPoisha = 720)
        assertThat(fare.lines.map { it.label }).contains("Rider bonus")
        assertThat(fare.total.poisha).isEqualTo(5720L)
    }

    @Test
    fun `a breakdown with a negative line does not sum and is caught`() {
        // A refund line can legitimately be negative, but it must be modelled as one;
        // a "fare" that does not add up is never shown.
        val broken = FareBreakdown(basePoisha = 4000, distancePoisha = -500)
        assertThat(broken.checkSums()).isFalse()
    }

    @Test
    fun `every line carries both languages`() {
        val fare = FareBreakdown(basePoisha = 4000, distancePoisha = 1000, bonusPoisha = 500)
        for (line in fare.lines) {
            assertThat(line.label).isNotEmpty()
            assertThat(line.labelBn).isNotEmpty()
        }
    }
}
