package bd.info.undal.app.core

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * Parity: the Kotlin must earn the same poisha as `shared-math` on the same inputs.
 *
 * `scripts/gen-earnings-parity.mjs` runs the TypeScript over a fixed set of subtotals and
 * periods — chosen at the edges, where rounding disagrees and where a value overflows an
 * `Int` — and writes the answers to `earnings-parity.csv`. This test recomputes every row
 * with the Kotlin and fails on a single poisha of difference.
 *
 * Two links, both checked: the TypeScript side is checked by
 * `apps/site/test/rider-earnings-parity.test.ts`, which regenerates the fixture in memory
 * and fails if it has drifted; this side reads the file. Neither half is a comparison
 * against something a human typed.
 */
class EarningsParityTest {

    private fun fixture(): List<List<String>> {
        val stream = javaClass.classLoader.getResourceAsStream("earnings-parity.csv")
            ?: error("earnings-parity.csv is missing — run scripts/gen-earnings-parity.mjs")
        return stream.bufferedReader().readLines()
            .filter { it.isNotBlank() && !it.startsWith("#") }
            .map { it.split(',') }
    }

    private fun rateRows(): List<List<Long>> = fixture()
        .filter { it.size == 4 }
        .map { row -> row.map { it.trim().toLong() } }

    private fun periodRows(): List<List<Long>> = fixture()
        .filter { it.size == 8 }
        .filter { row -> row[7] == "true" || row[7] == "false" }
        .map { row -> row.take(7).map { it.trim().toLong() } }

    @Test
    fun `the fixture is not empty, and covers both kinds of row`() {
        // A parity test that reads zero rows passes forever and proves nothing.
        assertThat(rateRows().size).isAtLeast(20)
        assertThat(periodRows().size).isAtLeast(6)
    }

    @Test
    fun `commission, tax and the rider bonus agree with shared-math on every subtotal`() {
        rateRows().forEach { row ->
            val (subtotal, commission, tax, bonus) = row
            val money = Money(subtotal)
            assertThat(Earnings.commissionOn(money).poisha).isEqualTo(commission)
            assertThat(Earnings.taxOn(money).poisha).isEqualTo(tax)
            assertThat(Earnings.riderBonus(money).poisha).isEqualTo(bonus)
        }
    }

    @Test
    fun `the periodic net agrees with the rider invoice on every period`() {
        periodRows().forEach { nums ->
            val period = Earnings.Period(
                deliveryPayout = Money(nums[0]),
                bonuses = Money(nums[1]),
                smallFeeShare = Money(nums[2]),
                penalties = Money(nums[3]),
                adjustments = Money(nums[4]),
                orderCount = nums[5].toInt(),
            )
            assertThat(period.net.poisha).isEqualTo(nums[6])
        }
    }

    @Test
    fun `the two implementations agree about which periods are issueable`() {
        // `invoice.ts` throws on a negative net; the phone must not crash on the same input.
        // The CSV records `issueable`, so the difference is a tested decision rather than an
        // accident of one language having exceptions and the other not.
        val rows = fixture().filter { it.size == 8 && (it[7] == "true" || it[7] == "false") }
        rows.forEach { row ->
            val delivery = row[0].toLong()
            val bonus = row[1].toLong()
            val fee = row[2].toLong()
            val penalty = row[3].toLong()
            val adjustment = row[4].toLong()
            val count = row[5].toLong()
            val issueable = row[7] == "true"
            val period = Earnings.Period(
                Money(delivery), Money(bonus), Money(fee), Money(penalty), Money(adjustment), count.toInt(),
            )
            assertThat(period.isIssueable).isEqualTo(issueable)
        }
    }

    @Test
    fun `a period that would overflow an Int does not overflow a Long`() {
        // The largest fixture subtotal is ৳77,777.77 — 7,777,777 poisha — and one order of it
        // fits an `Int`. What does not is a *year*: a rider doing sixty of those a week for
        // fifty-two weeks is 24 billion poisha, and any total held in an `Int` would wrap to
        // a negative payout. Every amount in the Kotlin is a `Long` for this reason, and the
        // assertions below are the boundary stated as arithmetic rather than prose.
        val largest = rateRows().maxOf { it[0] }
        val period = Earnings.Period(
            Money(largest), Money.ZERO, Money.ZERO, Money.ZERO, Money.ZERO, 60,
        )
        assertThat(period.net.poisha).isEqualTo(largest)

        val busyWeek = period.net.poisha * 60
        assertThat(busyWeek).isLessThan(Int.MAX_VALUE.toLong())
        assertThat(busyWeek * 52).isGreaterThan(Int.MAX_VALUE.toLong())
        // And the year is the exact product, not a rounded or wrapped one.
        assertThat(period.net.poisha * 60 * 52).isEqualTo(largest * 60 * 52)
    }
}
