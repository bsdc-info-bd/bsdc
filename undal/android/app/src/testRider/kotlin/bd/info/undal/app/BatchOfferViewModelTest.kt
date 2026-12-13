package bd.info.undal.app

import bd.info.undal.app.core.RejectReason
import bd.info.undal.app.net.ApiError
import bd.info.undal.app.net.ApiResult
import bd.info.undal.app.rider.batch.BatchNote
import bd.info.undal.app.rider.batch.BatchOfferUiState
import bd.info.undal.app.rider.batch.BatchSentences
import bd.info.undal.app.rider.data.BatchAcceptResponse
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Test

/**
 * R48 — what tapping a batch does.
 *
 * The read-only arithmetic is in [BatchOfferPresenterTest]; this file is the state machine, and
 * the state machine is where the money is at risk. Three of these tests exist because of one
 * question a rider will actually be in: *I tapped Accept in a lift and the phone said nothing —
 * do I have the batch?* The answer has to be a read of the run sheet, never a second accept, and
 * never a confident "no".
 */
class BatchOfferViewModelTest {

@Test
fun `a live batch says what it pays, how many bags, and how long is left`() = runTest {
    val vm = batchVm(this)
    settle(vm)

    val state = vm.state.value as BatchOfferUiState.Live
    assertThat(state.offer.batchId).isEqualTo(batchId)
    assertThat(state.offer.payoutPoisha).isEqualTo(BATCH_PAYOUT_POISHA)
    assertThat(state.vehicle.wire).isEqualTo("motorbike")
    assertThat(state.vehicle.capacity).isEqualTo(3)
    assertThat(state.tick.secondsRemaining).isEqualTo(45)
    assertThat(state.tick.actionable).isTrue()
    assertThat(state.accepting).isFalse()
    assertThat(state.rejectSheetOpen).isFalse()
}

@Test
fun `no batch is an empty state, never an error`() = runTest {
    val vm = batchVm(this, batchApi = batches(onCurrent = { ApiResult.Ok(null) }))
    settle(vm)

    assertThat(vm.state.value).isEqualTo(BatchOfferUiState.Empty)
}

@Test
fun `a 404 is an empty state, because the batch is simply gone`() = runTest {
    // A proxy or an older deployment answers 404 where the Worker answers `{ offer: null }`. Both
    // mean "no batch", and only one of them is a red banner.
    val vm = batchVm(
        this,
        batchApi = batches(
            onCurrent = { ApiResult.Err(ApiError.Refused(404, "NOT_FOUND", "no batch")) },
        ),
    )
    settle(vm)

    assertThat(vm.state.value).isEqualTo(BatchOfferUiState.Empty)
}

@Test
fun `taking a batch takes all of it, and the orders come back with it`() = runTest {
    val calls = mutableListOf<String>()
    val vm = batchVm(this, batchApi = batches(calls = calls))
    settle(vm)

    vm.accept()
    runCurrent()

    val state = vm.state.value as BatchOfferUiState.Accepted
    assertThat(state.batchId).isEqualTo(batchId)
    assertThat(state.orderIds).containsExactlyElementsIn(batchOrderIds)
    assertThat(calls).containsExactly("current", "accept:$batchId").inOrder()
}

@Test
fun `a batch that does not fit the vehicle is refused before the phone sends anything`() = runTest {
    val calls = mutableListOf<String>()
    val vm = batchVm(
        this,
        batchApi = batches(onCurrent = { ApiResult.Ok(batchOffer(vehicle = "bicycle")) }, calls = calls),
    )
    settle(vm)

    vm.accept()
    runCurrent()

    val state = vm.state.value as BatchOfferUiState.Refused
    assertThat(state.text).isEqualTo(BatchSentences.CAPACITY.text)
    assertThat(state.retryable).isFalse()
    // The assertion that matters: a rider on a bicycle was not assigned three bags. Telling them
    // "this does not fit" *after* the platform had accepted on their behalf is the bug.
    assertThat(calls.filter { it.startsWith("accept") }).isEmpty()
}

@Test
fun `a vehicle this build has never heard of refuses rather than guessing a capacity`() = runTest {
    val calls = mutableListOf<String>()
    val vm = batchVm(
        this,
        batchApi = batches(onCurrent = { ApiResult.Ok(batchOffer(vehicle = "rickshaw")) }, calls = calls),
    )
    settle(vm)

    vm.accept()
    runCurrent()

    assertThat(vm.state.value).isInstanceOf(BatchOfferUiState.Refused::class.java)
    assertThat(calls.filter { it.startsWith("accept") }).isEmpty()
}

@Test
fun `a bicycle is offered two bags, and two bags fit`() = runTest {
    val two = batchOrderIds.take(2)
    val vm = batchVm(
        this,
        batchApi = batches(
            onCurrent = {
                ApiResult.Ok(batchOffer(vehicle = "bicycle", orderIds = two, payoutPoisha = 12_000))
            },
            // The accept response is the server's list of assigned orders, not an echo of the
            // offer, and the fixture's default answers with all three. A bicycle is assigned two.
            onAccept = { id -> ApiResult.Ok(BatchAcceptResponse(batchId = id, orderIds = two)) },
        ),
    )
    settle(vm)

    val state = vm.state.value as BatchOfferUiState.Live
    assertThat(state.vehicle.capacity).isEqualTo(2)

    vm.accept()
    runCurrent()

    assertThat((vm.state.value as BatchOfferUiState.Accepted).orderIds).containsExactlyElementsIn(two)
}

@Test
fun `the clock ends the offer, once, and it stays ended`() = runTest {
    val vm = batchVm(this)
    settle(vm)
    assertThat(vm.state.value).isInstanceOf(BatchOfferUiState.Live::class.java)

    // The fixture's offer has forty-five seconds on it, so forty-six ends it — and the ticker ends
    // with it, on the frame the offer dies rather than once per frame after that.
    advanceTimeBy(46_000)
    runCurrent()
    assertThat(vm.state.value).isEqualTo(BatchOfferUiState.Expired)

    // A state that flaps between Live and Expired is a button that flaps between tappable and not.
    advanceTimeBy(10_000)
    runCurrent()
    assertThat(vm.state.value).isEqualTo(BatchOfferUiState.Expired)
}

@Test
fun `an accept after the clock died is not sent`() = runTest {
    var now = batchNowMillis
    val calls = mutableListOf<String>()
    // Parenthesised, not a trailing lambda: `clock` is the *last* parameter of `batchVm`, but the
    // second positional one is `batchApi` — and Kotlin binds a trailing lambda to the last
    // parameter, which is how a clock ends up in a sheet argument.
    val vm = batchVm(this, batches(calls = calls), clock = { now })
    settle(vm)

    // The clock has died but the ticker has not run yet — which is exactly the frame in which a
    // rider's thumb is already moving. The check before the call is what covers it.
    now = batchExpiresMillis + 1_000
    runCurrent()
    assertThat(vm.state.value).isInstanceOf(BatchOfferUiState.Live::class.java)

    vm.accept()
    runCurrent()

    assertThat(vm.state.value).isEqualTo(BatchOfferUiState.Expired)
    assertThat(calls.filter { it.startsWith("accept") }).isEmpty()
}

@Test
fun `a double tap does not accept twice`() = runTest {
    val calls = mutableListOf<String>()
    val vm = batchVm(this, batchApi = batches(calls = calls))
    settle(vm)

    vm.accept()
    vm.accept()
    runCurrent()

    assertThat(calls.filter { it.startsWith("accept") }).hasSize(1)
    assertThat(vm.state.value).isInstanceOf(BatchOfferUiState.Accepted::class.java)
}

// ------------------------------------------------------- the lost accept

@Test
fun `an accept with no signal is held, not retried`() = runTest {
    val calls = mutableListOf<String>()
    val vm = batchVm(
        this,
        batchApi = batches(
            onAccept = { ApiResult.Err(ApiError.Offline("no route to host")) },
            calls = calls,
        ),
    )
    settle(vm)

    vm.accept()
    runCurrent()

    val held = vm.state.value as BatchOfferUiState.Held
    assertThat(held.batchId).isEqualTo(batchId)
    assertThat(held.text).isEqualTo(BatchSentences.HELD.text)
    // One accept, and then the phone stops talking. Retrying an accept that may have landed is how
    // a rider gets told "too late" about a batch they own.
    assertThat(calls.filter { it.startsWith("accept") }).hasSize(1)
}

@Test
fun `a held accept is resolved by reading the sheet, not by accepting again`() = runTest {
    val calls = mutableListOf<String>()
    val vm = batchVm(
        this,
        batchApi = batches(
            onAccept = { ApiResult.Err(ApiError.Transient(504, "the platform did not answer")) },
            calls = calls,
        ),
        // The default sheet fixture answers with the sheet for `batchId`, which is what a landed
        // accept leaves behind — R47's `myRunSheet` opens it on read.
        sheets = api(),
    )
    settle(vm)
    vm.accept()
    runCurrent()
    assertThat(vm.state.value).isInstanceOf(BatchOfferUiState.Held::class.java)

    vm.refresh()
    runCurrent()

    val state = vm.state.value as BatchOfferUiState.Accepted
    assertThat(state.batchId).isEqualTo(batchId)
    assertThat(state.orderIds).containsExactlyElementsIn(batchOrderIds)
    assertThat(calls.filter { it.startsWith("accept") }).hasSize(1)
}

@Test
fun `a held accept that did not land does not claim the batch`() = runTest {
    val vm = batchVm(
        this,
        batchApi = batches(onAccept = { ApiResult.Err(ApiError.Offline("no route to host")) }),
        sheets = noSheetApi(),
    )
    settle(vm)
    vm.accept()
    runCurrent()
    assertThat(vm.state.value).isInstanceOf(BatchOfferUiState.Held::class.java)

    vm.refresh()
    runCurrent()

    // Not `Accepted` — that would send a rider to a kitchen with no bags assigned — and not a bare
    // `Empty` either, which would say nothing about the tap they remember making.
    val state = vm.state.value as BatchOfferUiState.Live
    assertThat(state.note?.text).isEqualTo(BatchSentences.ACCEPT_LOST.text)
    assertThat(state.note?.tone).isEqualTo(BatchNote.Tone.Refusal)
}

@Test
fun `a held accept stays held while the phone is still offline`() = runTest {
    val vm = batchVm(
        this,
        batchApi = batches(onAccept = { ApiResult.Err(ApiError.Offline("no route to host")) }),
        sheets = offlineSheetApi(),
    )
    settle(vm)
    vm.accept()
    runCurrent()

    vm.refresh()
    runCurrent()

    // Dropping the hold would lose the only record that a tap happened, and the rider would be
    // told "no batch" while carrying three bags.
    val held = vm.state.value as BatchOfferUiState.Held
    assertThat(held.text).isEqualTo(BatchSentences.HELD_STILL.text)
}

// ------------------------------------------------------------- declining

@Test
fun `a decline sends the batch back with the reason code dispatch reads`() = runTest {
    val calls = mutableListOf<String>()
    val vm = batchVm(this, batchApi = batches(calls = calls))
    settle(vm)

    vm.openRejectSheet()
    runCurrent()
    assertThat((vm.state.value as BatchOfferUiState.Live).rejectSheetOpen).isTrue()

    vm.reject(RejectReason.TOO_FAR)
    runCurrent()

    assertThat(vm.state.value).isEqualTo(BatchOfferUiState.Empty)
    // The code, not the label: dispatch reads one vocabulary across single orders and batches.
    assertThat(calls).contains("reject:$batchId:too_far")
    assertThat(calls.filter { it.startsWith("accept") }).isEmpty()
}

@Test
fun `a decline nobody else can take leaves the batch with the rider`() = runTest {
    val vm = batchVm(
        this,
        batchApi = batches(
            onReject = { _, _ ->
                ApiResult.Err(ApiError.Refused(409, "STATE_CONFLICT", "no other rider can carry it"))
            },
        ),
    )
    settle(vm)

    vm.reject(RejectReason.UNSAFE)
    runCurrent()

    val state = vm.state.value as BatchOfferUiState.Refused
    assertThat(state.text).isEqualTo(BatchSentences.DECLINE_REFUSED.text)
    assertThat(state.retryable).isFalse()
}

@Test
fun `a decline with no signal keeps the offer and says it was not sent`() = runTest {
    val vm = batchVm(
        this,
        batchApi = batches(onReject = { _, _ -> ApiResult.Err(ApiError.Offline("no route to host")) }),
    )
    settle(vm)

    vm.reject(RejectReason.OTHER)
    runCurrent()

    // The batch is still the rider's to decide about: a decline that did not travel changed
    // nothing, and clearing the card would strand them with an offer they cannot act on.
    val state = vm.state.value as BatchOfferUiState.Live
    assertThat(state.accepting).isFalse()
    assertThat(state.note?.tone).isEqualTo(BatchNote.Tone.Waiting)
    assertThat(state.note?.text).isEqualTo(BatchSentences.DECLINE_OFFLINE.text)
}

@Test
fun `declining an expired batch does not send anything`() = runTest {
    var now = batchExpiresMillis + 5_000
    val calls = mutableListOf<String>()
    val vm = batchVm(this, batches(calls = calls), clock = { now })
    settle(vm)
    assertThat(vm.state.value).isEqualTo(BatchOfferUiState.Expired)

    vm.reject(RejectReason.TOO_FAR)
    runCurrent()

    assertThat(calls.filter { it.startsWith("reject") }).isEmpty()
}

// -------------------------------------------------------------- refusals

@Test
fun `too late is not offered as something to try again`() = runTest {
    val vm = batchVm(
        this,
        batchApi = batches(
            onAccept = { ApiResult.Err(ApiError.Refused(409, "STATE_CONFLICT", "the offer expired")) },
        ),
    )
    settle(vm)

    vm.accept()
    runCurrent()

    val state = vm.state.value as BatchOfferUiState.Refused
    assertThat(state.text).isEqualTo(BatchSentences.TOO_LATE.text)
    // "Try again" on a batch that is gone sends the rider into the same refusal, on a screen they
    // are watching for a living.
    assertThat(state.retryable).isFalse()
}

@Test
fun `another rider's batch is said as another rider's batch`() = runTest {
    val vm = batchVm(
        this,
        batchApi = batches(
            onAccept = { ApiResult.Err(ApiError.Refused(403, "FORBIDDEN", "not yours")) },
        ),
    )
    settle(vm)

    vm.accept()
    runCurrent()

    assertThat((vm.state.value as BatchOfferUiState.Refused).text)
        .isEqualTo(BatchSentences.NOT_YOURS.text)
}

@Test
fun `an accept the platform answered with nothing is worth retrying`() = runTest {
    val vm = batchVm(
        this,
        batchApi = batches(
            onAccept = { ApiResult.Err(ApiError.Transient(503, "no answer")) },
        ),
    )
    settle(vm)

    vm.accept()
    runCurrent()

    // A 503 on accept is held rather than failed, because the request may have landed — the same
    // reasoning as the offline case, and the reason this is not `Refused`.
    assertThat(vm.state.value).isInstanceOf(BatchOfferUiState.Held::class.java)
}

@Test
fun `a session that has ended says so, and does not pretend there is no batch`() = runTest {
    val vm = batchVm(
        this,
        batchApi = batches(
            onCurrent = { ApiResult.Err(ApiError.Unauthorized("UNAUTHENTICATED", "session ended")) },
        ),
    )
    settle(vm)

    assertThat(vm.state.value).isInstanceOf(BatchOfferUiState.Unreachable::class.java)
}

@Test
fun `an offer with no timer is refused rather than shown without a clock`() = runTest {
    val vm = batchVm(
        this,
        batchApi = batches(onCurrent = { ApiResult.Ok(batchOffer(expiresAt = null)) }),
    )
    settle(vm)

    val state = vm.state.value as BatchOfferUiState.Refused
    assertThat(state.text).isEqualTo(BatchSentences.NO_TIMER.text)
    assertThat(state.retryable).isTrue()
}

@Test
fun `an accept that answers with an empty batch is not a success`() = runTest {
    // `acceptBatch` on the Worker raises on an empty set, but a phone that trusts a 200 with no
    // orders would show "Accepted — 0 bags" and send a rider to a kitchen with nothing assigned.
    val vm = batchVm(
        this,
        batchApi = batches(
            onAccept = { id -> ApiResult.Ok(BatchAcceptResponse(batchId = id, orderIds = emptyList())) },
        ),
    )
    settle(vm)

    vm.accept()
    runCurrent()

    val state = vm.state.value as BatchOfferUiState.Refused
    assertThat(state.text).isEqualTo(BatchSentences.ACCEPTED_NOTHING.text)
    assertThat(state.retryable).isTrue()
}
}
