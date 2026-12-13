package bd.info.undal.app

import bd.info.undal.app.rider.batch.BatchOfferPresenter
import bd.info.undal.app.rider.data.BatchVehicle
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import org.junit.Test

/**
 * R48 — the batch card's arithmetic, as pure functions of an offer.
 *
 * These numbers are the migration's numbers. `18750` poisha is batch A's payout as
 * `supabase/checks/prove-batch-run-sheet.sql` pins it (7500 + 6000 + 5250, one row per order), and
 * `4.515` km is what its four legs add up to. A capacity of 3 for a motorbike and 2 for a bicycle
 * is `04` §2.5, `packages/shared-math/src/brain-v2.ts`'s `CAPACITY`, and `0181`'s planning filter
 * — three places that have to agree, which is why `test/android-capacity-parity.test.ts` reads
 * this file's numbers back out of the Kotlin and compares them with the TypeScript.
 */
class BatchOfferPresenterTest {

@Test
fun `what the batch pays is the number the proof pins`() = runTest {
    val offer = batchOffer()
    assertThat(BatchOfferPresenter.payout(offer).poisha).isEqualTo(BATCH_PAYOUT_POISHA)
    // 18750 poisha is 187 taka 50, and `MoneyFormat` drops the decimals only when they are zero.
    assertThat(BatchOfferPresenter.payoutLabel(offer)).isEqualTo("৳187.50")
}

@Test
fun `what one order in the batch pays is rounded down, never up`() = runTest {
    assertThat(BatchOfferPresenter.perOrderPoisha(batchOffer())).isEqualTo(6_250)
    assertThat(BatchOfferPresenter.perOrderLabel(batchOffer())).isEqualTo("৳62.50")

    // 100 poisha over three bags is 33 each with one left over. Rounding up would advertise 34 and
    // the rider would find the missing poisha at the door, which is where they can least afford to.
    assertThat(BatchOfferPresenter.perOrderPoisha(batchOffer(payoutPoisha = 100))).isEqualTo(33)

    // No bags is not a division by zero, and it is not a payout.
    assertThat(BatchOfferPresenter.perOrderPoisha(batchOffer(orderIds = emptyList()))).isEqualTo(0)
}

@Test
fun `the kilometres saved are the reason batching wins, and they are shown`() = runTest {
    val offer = batchOffer()
    assertThat(BatchOfferPresenter.savedKmLabel(offer)).isEqualTo("1.8 km saved")
    // 4.515 at one decimal, which is the precision a rider can act on: "4.515 km" is a number
    // nobody reads at 40 km/h in Sylhet traffic.
    assertThat(BatchOfferPresenter.totalKmLabel(offer)).isEqualTo("4.5 km")
}

@Test
fun `a batch that saves nothing says so rather than hiding the row`() = runTest {
    val offer = batchOffer(totalKm = 0.0, savedKm = 0.0)
    assertThat(BatchOfferPresenter.totalKmLabel(offer)).isEqualTo("0.0 km")
    assertThat(BatchOfferPresenter.savedKmLabel(offer)).isEqualTo("0.0 km saved")
}

@Test
fun `the headline carries the three numbers a rider decides on`() = runTest {
    val headline = BatchOfferPresenter.headline(batchOffer())
    assertThat(headline).contains("3 orders")
    assertThat(headline).contains("4.5 km")
    assertThat(headline).contains("৳187.50")
    assertThat(BatchOfferPresenter.bagsLabel(batchOffer())).isEqualTo("3 bags")
}

@Test
fun `capacity is the number the platform plans with, and it is the same number here`() = runTest {
    assertThat(BatchVehicle.of("motorbike")).isEqualTo(BatchVehicle.Motorbike)
    assertThat(BatchVehicle.of("bicycle")).isEqualTo(BatchVehicle.Bicycle)
    assertThat(BatchVehicle.Motorbike.capacity).isEqualTo(3)
    assertThat(BatchVehicle.Bicycle.capacity).isEqualTo(2)
    // Unknown refuses rather than guesses, and 0 is how it refuses.
    assertThat(BatchVehicle.Unknown.capacity).isEqualTo(0)
}

@Test
fun `a vehicle this build has never heard of is Unknown, not a default`() = runTest {
    assertThat(BatchVehicle.of("rickshaw")).isEqualTo(BatchVehicle.Unknown)
    assertThat(BatchVehicle.of(null)).isEqualTo(BatchVehicle.Unknown)
    assertThat(BatchVehicle.of("")).isEqualTo(BatchVehicle.Unknown)
    // A typo in the wire name must not silently become a capacity: `MOTORBIKE` is not `motorbike`.
    assertThat(BatchVehicle.of("MOTORBIKE")).isEqualTo(BatchVehicle.Unknown)
}

@Test
fun `a batch fits when it is at least one bag and no more than the vehicle carries`() = runTest {
    val motorbike = BatchVehicle.Motorbike
    val bicycle = BatchVehicle.Bicycle

    assertThat(BatchOfferPresenter.fits(batchOffer(), motorbike)).isTrue()
    assertThat(
        BatchOfferPresenter.fits(batchOffer(orderIds = batchOrderIds.take(2)), motorbike),
    ).isTrue()
    assertThat(
        BatchOfferPresenter.fits(batchOffer(orderIds = batchOrderIds + "order-extra"), motorbike),
    ).isFalse()
    // An empty batch is not a batch, and accepting it would show "Accepted — 0 bags".
    assertThat(BatchOfferPresenter.fits(batchOffer(orderIds = emptyList()), motorbike)).isFalse()

    assertThat(BatchOfferPresenter.fits(batchOffer(orderIds = batchOrderIds.take(2)), bicycle)).isTrue()
    assertThat(BatchOfferPresenter.fits(batchOffer(), bicycle)).isFalse()
    assertThat(BatchOfferPresenter.fits(batchOffer(), BatchVehicle.Unknown)).isFalse()
}

@Test
fun `every vehicle has a label in both languages, because a missing one is half a city`() = runTest {
    for (vehicle in BatchVehicle.entries) {
        assertThat(vehicle.label).isNotEmpty()
        assertThat(vehicle.labelBn).isNotEmpty()
    }
    // The two real vehicles are named differently in the two languages; if a translation were ever
    // copied from the English column, this is the assertion that notices.
    assertThat(BatchVehicle.Motorbike.label).isNotEqualTo(BatchVehicle.Motorbike.labelBn)
    assertThat(BatchVehicle.Bicycle.label).isNotEqualTo(BatchVehicle.Bicycle.labelBn)
}

@Test
fun `the wire names are the ones the database stores`() = runTest {
    // `undal_batch_offers.vehicle` and `undal_rider_profiles.vehicle` hold these strings; a rename
    // here without a migration is a fleet of Unknown vehicles refusing every batch.
    assertThat(BatchVehicle.entries.map { it.wire }.filter { it.isNotEmpty() })
        .containsExactly("motorbike", "bicycle")
}
}
