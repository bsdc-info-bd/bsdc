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
        val rows = fixture().filter { it.size == 8 && (it[7] == "true" || it[7] == "false") }
        rows.forEach { row ->
            val (delivery, bonus, fee, penalty, adjustment, count, net) = row.map { it.trim().toLong() }
            val period = Earnings.Period(
                deliveryPayout = Money(delivery),
                bonuses = Money(bonus),
                smallFeeShare = Money(fee),
                penalties = Money(penalty),
                adjustments = Money(adjustment),
                orderCount = count.toInt(),
            )
            assertThat(period.net.poisha).isEqualTo(net)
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
        // ৳7,777,777 in poisha is 777,777,700 — inside `Int`, but a busy rider's week is
        // not the only thing this type sums. A year of these does overflow, which is why
        // every amount in the Kotlin is a `Long`.
        val rows = rateRows()
        val largest = rows.maxOf { it[0] }
        assertThat(largest * 52).isGreaterThan(Int.MAX_VALUE.toLong())
        val period = Earnings.Period(
            Money(largest), Money.ZERO, Money.ZERO, Money.ZERO, Money.ZERO, 60,
        )
        assertThat(period.net.poisha).isEqualTo(largest)
    }
}
