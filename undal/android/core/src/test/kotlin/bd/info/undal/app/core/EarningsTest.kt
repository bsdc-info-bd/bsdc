package bd.info.undal.app.core

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * The rider's running total, checked against the invoice's rules.
 *
 * Every case here is one the Friday invoice also has a case for. That is deliberate: this
 * file's job is to make the drift between two implementations of the same arithmetic
 * impossible to miss, and the parity test
 * (`apps/site/test/rider-earnings-parity.test.ts`) generates the same numbers in TypeScript
 * and compares them. When the two disagree, this file is the half that runs in a second.
 */
class EarningsTest {

    private fun money(taka: Long) = Money(taka * 100)

    @Test
    fun `commission, tax and the rider bonus are the platform rates`() {
        val subtotal = money(1_000)
        assertThat(Earnings.commissionOn(subtotal).poisha).isEqualTo(15_000)
        assertThat(Earnings.taxOn(subtotal).poisha).isEqualTo(5_000)
        assertThat(Earnings.riderBonus(subtotal).poisha).isEqualTo(3_000)
    }

    @Test
    fun `the rider bonus is funded by the tax and can never exceed it`() {
        // 3% of the subtotal against 5% of it: 60%. The assertion exists because a rate
        // change that inverted this would mint money out of nothing.
        repeat(50) { taka ->
            val subtotal = money(taka.toLong())
            assertThat(Earnings.riderBonus(subtotal) <= Earnings.taxOn(subtotal)).isTrue()
        }
    }

    @Test
    fun `rounding is half-up, the same as Math round for positives`() {
        // Exact halves are where a `roundToLong` (half-even) would disagree with the Worker.
        assertThat(Earnings.roundHalfUp(0.5)).isEqualTo(1)
        assertThat(Earnings.roundHalfUp(1.5)).isEqualTo(2)
        assertThat(Earnings.roundHalfUp(2.5)).isEqualTo(3)
        assertThat(Earnings.roundHalfUp(2.4999999)).isEqualTo(2)
        assertThat(Earnings.roundHalfUp(0.0)).isEqualTo(0)
        assertThat(Earnings.roundHalfUp(10_499.5)).isEqualTo(10_500)
    }

    @Test
    fun `a percentage of a subtotal lands on the poisha the Worker lands on`() {
        // ৳333.33 at 15%: 4999.95 -> 5000. A `floor` would give 4999 and a half-even
        // round would give 5000; only a half-up gives the same answer as the Worker.
        val subtotal = Money(33_333)
        assertThat(Earnings.commissionOn(subtotal).poisha).isEqualTo(5_000)
        assertThat(Earnings.taxOn(subtotal).poisha).isEqualTo(1_667)
    }

    @Test
    fun `a period sums the four buckets the invoice sums`() {
        val period = Earnings.Period(
            deliveryPayout = money(1_200),
            bonuses = money(90),
            smallFeeShare = money(50),
            penalties = money(20),
            adjustments = Money(-1_000),
            orderCount = 12,
        )
        assertThat(period.gross.poisha).isEqualTo(125_000)
        assertThat(period.net.poisha).isEqualTo(125_000 + 9_000 - 2_000 - 1_000)
        // 131000 / 12 = 10916.67: floor, because an average shown to a rider must never
        // round up — a rider told they average ৳109.17 when the Friday statement says
        // ৳109.16 has been told a number the platform will not pay.
        assertThat(period.averagePerOrder().poisha).isEqualTo(10_916)
    }

    @Test
    fun `a negative period is not issueable, and the phone does not crash on it`() {
        // `buildRiderInvoice` throws. A phone must render an explanation instead: this is
        // the difference between the two implementations that is *meant* to exist.
        val period = Earnings.Period(
            deliveryPayout = money(100),
            bonuses = Money.ZERO,
            smallFeeShare = Money.ZERO,
            penalties = money(300),
            adjustments = Money.ZERO,
            orderCount = 4,
        )
        assertThat(period.net.poisha).isLessThan(0)
        assertThat(period.isIssueable).isFalse()
    }

    @Test
    fun `an empty period averages zero rather than dividing by zero`() {
        val period = Earnings.Period(Money.ZERO, Money.ZERO, Money.ZERO, Money.ZERO, Money.ZERO, 0)
        assertThat(period.averagePerOrder()).isEqualTo(Money.ZERO)
        assertThat(period.net).isEqualTo(Money.ZERO)
    }

    @Test
    fun `an order earning's lines sum to its net`() {
        val earning = Earnings.OrderEarning(
            orderId = "o-1",
            deliveryPay = money(85),
            bonus = money(12),
            smallFeeShare = money(5),
            penalty = Money.ZERO,
            adjustment = Money.ZERO,
        )
        assertThat(earning.lines.fold(0L) { sum, line -> sum + line.amount.poisha })
            .isEqualTo(earning.net.poisha)
        assertThat(earning.checkSums()).isTrue()
    }

    @Test
    fun `a penalty appears as a negative line, not as a smaller delivery`() {
        // A rider who sees "Delivery ৳85" and a net of ৳73 must be able to find the ৳12.
        val earning = Earnings.OrderEarning(
            orderId = "o-2",
            deliveryPay = money(85),
            bonus = Money.ZERO,
            smallFeeShare = Money.ZERO,
            penalty = money(12),
            adjustment = Money.ZERO,
        )
        val penalty = earning.lines.single { it.kind == Earnings.Line.Kind.PENALTY }
        assertThat(penalty.amount.poisha).isEqualTo(-1_200)
        assertThat(earning.net.poisha).isEqualTo(7_300)
    }

    @Test
    fun `zero lines are omitted, so a short statement does not look like a mistake`() {
        val earning = Earnings.OrderEarning(
            "o-3", money(60), Money.ZERO, Money.ZERO, Money.ZERO, Money.ZERO,
        )
        assertThat(earning.lines).hasSize(1)
        assertThat(earning.lines.single().kind).isEqualTo(Earnings.Line.Kind.DELIVERY)
    }

    @Test
    fun `a balanced cash check needs no explanation`() {
        val check = Earnings.CashCheck(collected = money(1_850), expected = money(1_850))
        assertThat(check.balanced).isTrue()
        assertThat(check.needsExplanation).isFalse()
        assertThat(check.shortfall).isEqualTo(Money.ZERO)
        assertThat(check.excess).isEqualTo(Money.ZERO)
    }

    @Test
    fun `a shortfall is a positive number the rider can be asked about`() {
        val check = Earnings.CashCheck(collected = money(1_800), expected = money(1_850))
        assertThat(check.shortfall.poisha).isEqualTo(5_000)
        assertThat(check.excess).isEqualTo(Money.ZERO)
        assertThat(check.needsExplanation).isTrue()
    }

    @Test
    fun `an excess is someone else's money, and is reported rather than accepted`() {
        // The usual cause is an order closed twice on a second phone. The server asks for
        // an explanation; so does the phone, before the rider submits.
        val check = Earnings.CashCheck(collected = money(1_900), expected = money(1_850))
        assertThat(check.excess.poisha).isEqualTo(5_000)
        assertThat(check.shortfall).isEqualTo(Money.ZERO)
        assertThat(check.needsExplanation).isTrue()
    }

    @Test
    fun `a rate outside 0 to 1 is refused loudly`() {
        for (rate in listOf(-0.01, 1.01, 15.0)) {
            val failed = runCatching { Earnings.commissionOn(money(100), rate) }.isFailure
            assertThat(failed).isTrue()
        }
    }
}
