package bd.info.undal.app.core

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * The money type and the rider's fare breakdown, proved on a plain JVM.
 *
 * These tests could not exist before the module split: `app/src/test` is an *Android*
 * unit-test source set and needs the AGP test runtime, so the arithmetic was only ever
 * exercised through a screen. In `:core` it runs in about a second with no Android at all,
 * which is what makes proving the arithmetic cheaper than assuming it.
 *
 * What is deliberately checked: the operations money is used for (add, subtract, multiply
 * by a quantity), the invariant the breakdown *promises in its own doc comment*
 * (`lines` sums to `total`), and the formatter's two rules.
 */
class MoneyTest {

    @Test
    fun `addition and subtraction keep whole poisha`() {
        assertThat((Money(10_050) + Money(2_525)).poisha).isEqualTo(12_575L)
        assertThat((Money(10_050) - Money(2_525)).poisha).isEqualTo(7_525L)
        // A refund line is negative, and the type has to carry it.
        assertThat((Money(2_525) - Money(10_050)).poisha).isEqualTo(-7_525L)
    }

    @Test
    fun `multiplication is exact for a quantity`() {
        // 3.33 BDT x 3 must be 9.99, not the 9.98 a float gives.
        assertThat((Money(333) * 3).poisha).isEqualTo(999L)
    }

    @Test
    fun `fromBdt builds the amount a customer will see`() {
        assertThat(Money.fromBdt(taka = 25).poisha).isEqualTo(2_500L)
        assertThat(Money.fromBdt(taka = 25, poisha = 50).poisha).isEqualTo(2_550L)
    }

    @Test
    fun `comparison orders by value`() {
        assertThat(Money(100) < Money(101)).isTrue()
        assertThat(Money(100) == Money(100)).isTrue()
    }

    @Test
    fun `a fare breakdown's lines sum to its total`() {
        // The class documents this as an invariant, so it is a test rather than a hope:
        // every line the screen renders adds up to the number at the bottom.
        val fare = FareBreakdown(
            basePoisha = 4_000,
            distancePoisha = 3_600,
            weatherPoisha = 800,
            trafficPoisha = 500,
            bonusPoisha = 300,
            smallOrderSharePoisha = 500,
        )
        assertThat(fare.lines.sumOf { it.amount.poisha }).isEqualTo(fare.total.poisha)
        assertThat(fare.checkSums()).isTrue()
        assertThat(fare.total.poisha).isEqualTo(9_700L)
    }

    @Test
    fun `a zero component is not rendered as a line`() {
        // A rider who sees `Weather premium ৳0` learns to stop reading the breakdown.
        val fare = FareBreakdown(basePoisha = 4_000, distancePoisha = 0)
        assertThat(fare.lines).hasSize(1)
        assertThat(fare.lines.first().label).isEqualTo("Base fare")
    }

    @Test
    fun `every fare line is in both languages`() {
        val fare = FareBreakdown(basePoisha = 1, distancePoisha = 1, weatherPoisha = 1, trafficPoisha = 1, bonusPoisha = 1, smallOrderSharePoisha = 1)
        for (line in fare.lines) {
            assertThat(line.label).isNotEmpty()
            assertThat(line.labelBn).isNotEmpty()
            // A Bengali label that is the English one is an untranslated string.
            assertThat(line.labelBn).isNotEqualTo(line.label)
        }
    }

    @Test
    fun `the formatter puts the symbol first and never invents decimals`() {
        val whole = MoneyFormat.format(Money(10_500))
        assertThat(whole.startsWith("\u09F3")).isTrue()
        assertThat(whole).doesNotContain(".00")
        val withPoisha = MoneyFormat.format(Money(10_821))
        assertThat(withPoisha).contains(".21")
    }

    @Test
    fun `the formatter uses no thousands separator`() {
        // `৳108,500` and `৳1,08,500` are both "correct" and a rider reading the wrong one
        // sees a number off by a factor of a hundred. The doc comment argues it; this
        // pins it.
        assertThat(MoneyFormat.format(Money(10_850_000))).doesNotContain(",")
    }
}
