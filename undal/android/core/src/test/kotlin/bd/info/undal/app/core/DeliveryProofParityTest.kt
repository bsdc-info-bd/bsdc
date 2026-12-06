package bd.info.undal.app.core

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * The proof-of-delivery rules, checked against the fixture the TypeScript side generates.
 *
 * `apps/site/test/delivery-proof-parity.test.ts` recomputes every row from 0189's threshold
 * and from the contactless pattern *independently of this file*, so a change to either side
 * that the other does not know about is a failing test on both. The failures this prevents
 * are silent ones:
 *
 *  * a threshold that drifted by a taka shows a rider "no PIN needed" on a ৳2,000 order,
 *    and the delivery cannot be completed by anybody at the door;
 *  * a contactless pattern that gained the word "home" would demand a photo for every
 *    ordinary handover, which is a button every rider learns to ignore.
 */
class DeliveryProofParityTest {

    private data class Row(
        val totalPoisha: Long,
        val address: String,
        val note: String,
        val pinRequired: Boolean,
        val photoRequired: Boolean,
        val allowed: List<String>,
        val actionLabel: String,
    )

    private fun rows(): List<Row> {
        val text = checkNotNull(javaClass.classLoader?.getResourceAsStream("delivery-proof-parity.csv"))
            .bufferedReader()
            .readText()
        return text.lineSequence()
            .filter { it.isNotBlank() && !it.startsWith("#") }
            .map { line ->
                val parts = line.split("|")
                Row(
                    totalPoisha = parts[0].toLong(),
                    address = parts[1],
                    note = parts[2],
                    pinRequired = parts[3].toBoolean(),
                    photoRequired = parts[4].toBoolean(),
                    allowed = parts[5].split(","),
                    actionLabel = parts[6],
                )
            }
            .toList()
    }

    @Test
    fun `the fixture is not empty and every row has seven columns`() {
        val rows = rows()
        assertThat(rows.size).isAtLeast(8)
        val raw = checkNotNull(javaClass.classLoader?.getResourceAsStream("delivery-proof-parity.csv"))
            .bufferedReader()
            .readText()
        raw.lineSequence()
            .filter { it.isNotBlank() && !it.startsWith("#") }
            .forEach { assertThat(it.split("|")).hasSize(7) }
    }

    @Test
    fun `every fixture row agrees with the local rules`() {
        for (row in rows()) {
            val rules = DeliveryProof.localRules(row.totalPoisha, row.address, row.note)
            assertThat(rules.pinRequired).isEqualTo(row.pinRequired)
            assertThat(rules.photoRequired).isEqualTo(row.photoRequired)
            assertThat(rules.allowed.map { it.name.lowercase() }).isEqualTo(row.allowed)
            assertThat(rules.actionLabel).isEqualTo(row.actionLabel)
        }
    }
}
