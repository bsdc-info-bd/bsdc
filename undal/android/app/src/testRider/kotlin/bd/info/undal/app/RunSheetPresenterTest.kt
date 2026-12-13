package bd.info.undal.app

import bd.info.undal.app.net.ApiError
import bd.info.undal.app.net.ApiResult
import bd.info.undal.app.rider.data.BatchProgressResponse
import bd.info.undal.app.rider.data.MyRunSheetResponse
import bd.info.undal.app.rider.data.RunSheetRefusal
import bd.info.undal.app.rider.data.RunSheetViewDto
import bd.info.undal.app.rider.sheet.ProgressPanel
import bd.info.undal.app.rider.sheet.RunSheetPresenter
import bd.info.undal.app.rider.sheet.RunSheetViewModel
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import org.junit.Test

/**
 * R47's read-only rules: what the sheet *says*, as opposed to what tapping a stop *does*.
 *
 * Split from [RunSheetViewModelTest] by concern, and the concern is real: every test here is a
 * pure function of a sheet, so none of them can be broken by a coroutine, a dispatcher or a
 * retry. They are the arithmetic the screen renders — which stop is next, which legs remain, how
 * a cancelled door is counted, how minutes are rounded — plus the two wire contracts the phone
 * depends on: the refusal names `0210` raises, and the envelope field that carries them.
 *
 * The fixture is shared ([RunSheetFixtures]), so these numbers are the migration's numbers.
 */
class RunSheetPresenterTest {

@Test
fun `the kitchen is first even though its order was accepted last`() = runTest {
    val vm = RunSheetViewModel(api(), this)
    load(vm)

    val next = RunSheetPresenter.next(live(vm).sheet)
    assertThat(next?.kind).isEqualTo("pickup")
    assertThat(next?.seq).isEqualTo(1)
    // The pickup row carries the *nearest* order's id, which is the third one accepted.
    assertThat(next?.orderId).isEqualTo("order-near")
    assertThat(next?.position).isEqualTo(3)
}

@Test
fun `the sheet drives nearest first, which is the reverse of the positions`() = runTest {
    val vm = RunSheetViewModel(api(), this)
    load(vm)

    val order = RunSheetPresenter.remaining(live(vm).sheet).map { it.orderId }
    // position 3, 3, 2, 1 — a sheet sorted by position would drive far→mid→near.
    assertThat(order).containsExactly("order-near", "order-near", "order-mid", "order-far").inOrder()
}

@Test
fun `the numbers on the card are the numbers the migration proves`() = runTest {
    val vm = RunSheetViewModel(api(), this)
    load(vm)

    val legs = live(vm).sheet.legs
    assertThat(legs.map { it.legKm }).containsExactly(0.0, 0.852, 1.221, 2.442).inOrder()
    assertThat(legs.map { it.arriveByMinutes }).containsExactly(3.0, 8.6, 15.3, 25.6).inOrder()
    assertThat(RunSheetPresenter.minutesLabel(legs[1].arriveByMinutes)).isEqualTo("9 min")
    assertThat(RunSheetPresenter.kmLabel(legs[3].legKm)).isEqualTo("2.4 km")
}

@Test
fun `minutes are rounded up, because rounding down tells a rider to speed`() = runTest {
    // 5.6 is "6 min": the arrive-by number is a promise made to a customer, and the copy has
    // to sit on the generous side of it.
    assertThat(RunSheetPresenter.minutesLabel(5.6)).isEqualTo("6 min")
    assertThat(RunSheetPresenter.minutesLabel(0.4)).isEqualTo("1 min")
    assertThat(RunSheetPresenter.minutesLabel(0.0)).isEqualTo("now")
    assertThat(RunSheetPresenter.minutesLabel(25.6)).isEqualTo("26 min")
}

// ------------------------------------------------------------- advancing

@Test
fun `the kitchen is never treated as a cancelled door`() = runTest {
    val vm = RunSheetViewModel(
        api(onMine = { ApiResult.Ok(MyRunSheetResponse(sheet = sheet(thirdCancelled = true))) }),
        this,
    )
    load(vm)

    // `0210` refuses to skip a pickup at all (`kind<>'pickup' or state<>'skipped'`), and the
    // phone's presenter has to agree: the bags are at the kitchen whatever happens to a door.
    assertThat(RunSheetPresenter.pickup(live(vm).sheet)?.kind).isEqualTo("pickup")
    val cancelled = RunSheetPresenter.cancelled(live(vm).sheet)
    // The cancelled door is on the list — the rider has to be told it went — and the kitchen is
    // not, because `0210` will not let a pickup be skipped and the bags are where they are.
    assertThat(cancelled).hasSize(1)
    assertThat(cancelled.all { !it.isPickup }).isTrue()
}

@Test
fun `every refusal name this build switches on is the name the migration raises`() = runTest {
    // The names `0210` raises, copied from the migration. `Unknown` has no wire name of its
    // own — it is the fall-through, and a typo in any entry below would leave a real refusal
    // rendering as a generic sentence instead of the behaviour it needs.
    val raisedByTheDatabase = listOf(
        "RUN_SHEET_NO_BATCH",
        "RUN_SHEET_NOT_YOURS",
        "RUN_SHEET_NOT_ACCEPTED",
        "RUN_SHEET_NO_STORE",
        "RUN_SHEET_NO_COORDINATES",
        "RUN_SHEET_NO_LEG",
        "RUN_SHEET_ALREADY_DONE",
        "RUN_SHEET_SKIPPED",
        "RUN_SHEET_OUT_OF_SEQUENCE",
        "RUN_SHEET_BEFORE_PICKUP",
        "RUN_SHEET_ORDER_NOT_DELIVERED",
    )
    val wires = RunSheetRefusal.entries.map { it.wire }.filter { it.isNotEmpty() }
    assertThat(wires).containsNoDuplicates()
    // Everything the phone names must be a name the database actually raises.
    assertThat(raisedByTheDatabase).containsAtLeastElementsIn(wires)
    // Four of them are deliberately not switchable: NO_BATCH and NOT_YOURS arrive as a 404 or
    // a 403 before any stop is involved, and NO_STORE and NO_COORDINATES mean dispatch has to
    // fix an address — no phone-side behaviour differs for them, so they fall through to the
    // server's sentence. That is a decision, and it is recorded here so it is not mistaken for
    // an omission.
    val notSwitchedOn = raisedByTheDatabase - wires
    assertThat(notSwitchedOn).containsExactly(
        "RUN_SHEET_NO_BATCH",
        "RUN_SHEET_NOT_YOURS",
        "RUN_SHEET_NO_STORE",
        "RUN_SHEET_NO_COORDINATES",
    )
}

// ------------------------------------------------------------- no signal

@Test
fun `the progress panel reads the numbers a tower row shows`() = runTest {
    val vm = RunSheetViewModel(api(), this)
    load(vm)

    val response = api().progress(batchId)
    val dto = (response as ApiResult.Ok).value.progress
    assertThat(dto?.stopsTotal).isEqualTo(4)
    val panel = ProgressPanel.of(dto)
    assertThat(panel?.stopsTotal).isEqualTo(4)
    assertThat(panel?.payoutPoisha).isEqualTo(0L)
    assertThat(panel?.finished).isFalse()
    assertThat(ProgressPanel.of(null)).isNull()
    // A batch with no sheet is `progress: null`, not an error: an error would be an oracle for
    // "does that batch exist?" to anybody holding an id they should not have.
    val none = api(
        onProgress = { _ ->
            ApiResult.Ok(BatchProgressResponse(progress = null, line = "no sheet"))
        },
    ).progress(batchId)
    assertThat(((none as ApiResult.Ok).value.progress)).isNull()
}

@Test
fun `the fraction the bar shows never counts a cancelled door as a stop`() = runTest {
    val vm = RunSheetViewModel(api(), this)
    load(vm)
    assertThat(RunSheetPresenter.fraction(live(vm).sheet)).isEqualTo(0f)

    val closed = sheet(firstTwoDone = true, thirdCancelled = true)
    // 2 done of 3 stops, not 2 of 4 rows: the cancelled door keeps its row and leaves the count.
    assertThat(RunSheetPresenter.fraction(closed)).isWithin(0.01f).of(0.67f)
    assertThat(RunSheetPresenter.headline(closed)).contains("2 of 3")
    // A sheet with nothing on it is 0 rather than NaN, because a progress bar that divides by
    // zero renders as a full bar on some Compose versions.
    assertThat(RunSheetPresenter.fraction(RunSheetViewDto(batchId = batchId))).isEqualTo(0f)
}

@Test
fun `a refusal carries its name through the envelope, not only its sentence`() = runTest {
    // The Worker puts the name in `fields[{path:"reason"}]`; `ApiClient` lifts it onto
    // `ApiError.Refused.reason`. A screen that switches on a sentence breaks the first time
    // somebody improves the sentence, so this is the wire contract the switch depends on.
    val error = ApiError.Refused(
        status = 409,
        code = "STATE_CONFLICT",
        message = "stop 1 is next",
        reason = RunSheetRefusal.BeforePickup.wire,
    )
    assertThat(RunSheetRefusal.of(error.reason)).isEqualTo(RunSheetRefusal.BeforePickup)
    assertThat(RunSheetRefusal.of(null)).isEqualTo(RunSheetRefusal.Unknown)
}
}
