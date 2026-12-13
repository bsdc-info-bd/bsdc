package bd.info.undal.app

import bd.info.undal.app.net.ApiError
import bd.info.undal.app.net.ApiResult
import bd.info.undal.app.rider.data.LegDoneResponse
import bd.info.undal.app.rider.data.MyRunSheetResponse
import bd.info.undal.app.rider.data.RunSheetRefusal
import bd.info.undal.app.rider.sheet.Banner
import bd.info.undal.app.rider.sheet.RunSheetPresenter
import bd.info.undal.app.rider.sheet.RunSheetUiState
import bd.info.undal.app.rider.sheet.RunSheetViewModel
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Test

/**
 * R47's state machine, driven without a device: what tapping a stop *does*.
 *
 * The read-only rules — which stop is next, how a cancelled door is counted, how minutes are
 * rounded, the refusal names themselves — are in [RunSheetPresenterTest]; the fixture both files
 * use is in [RunSheetFixtures] and is the batch `0210`'s proof builds.
 *
 * What is tested here is the part a screenshot cannot show: the refusals. Three of them are not
 * failures, and rendering one as an error is the bug.
 *
 *  - "already done" means the stop *is* closed (a double tap, or a retry after a timeout);
 *  - "skipped" means the door was cancelled and the rider must not drive there;
 *  - a tap with no signal is a fact the phone owes the server, not a lost gesture.
 */
class RunSheetViewModelTest {

@Test
fun `no batch is an empty state, never an error`() = runTest {
    val vm = RunSheetViewModel(
        api(
            onMine = {
                ApiResult.Ok(
                    MyRunSheetResponse(
                        sheet = null,
                        line = "You are not driving a batch right now.",
                    ),
                )
            },
        ),
        this,
    )
    load(vm)

    val empty = vm.state.value as RunSheetUiState.Empty
    // The Worker's own sentence, not a blank page: an empty state that explains itself is
    // the difference between "I have no work" and "the app is broken".
    assertThat(empty.line).isEqualTo("You are not driving a batch right now.")
}

@Test
fun `a sheet that cannot be read is its own state, not an empty one`() = runTest {
    val vm = RunSheetViewModel(
        api(onMine = { ApiResult.Err(ApiError.Transient(502, "bad gateway")) }),
        this,
    )
    load(vm)

    val failed = vm.state.value as RunSheetUiState.Unreachable
    assertThat(failed.message).contains("could not be loaded")
    assertThat(failed.messageBn).isNotEmpty()
}

@Test
fun `being offline is said as being offline, not as a server failure`() = runTest {
    val vm = RunSheetViewModel(
        api(onMine = { ApiResult.Err(ApiError.Offline("no route to host")) }),
        this,
    )
    load(vm)

    val failed = vm.state.value as RunSheetUiState.Unreachable
    assertThat(failed.message).contains("No signal")
}

// ------------------------------------------------------------- the sheet

@Test
fun `closing a stop advances the sheet without waiting for a reload`() = runTest {
    val vm = RunSheetViewModel(
        api(
            onComplete = { _, seq ->
                ApiResult.Ok(
                    LegDoneResponse(
                        seq = seq,
                        orderId = "order-near",
                        kind = "pickup",
                        completedAt = "2026-12-04T10:03:00Z",
                        nextSeq = 2,
                        finished = false,
                        line = "Stop 2 is next.",
                    ),
                )
            },
        ),
        this,
    )
    load(vm)
    vm.complete(1)
    runCurrent()

    val state = live(vm)
    assertThat(state.sheet.stopsDone).isEqualTo(1)
    assertThat(state.sheet.nextSeq).isEqualTo(2)
    assertThat(state.sheet.finished).isFalse()
    assertThat(state.closing).isNull()
    assertThat(state.banner?.tone).isEqualTo(Banner.Tone.Progress)
    // The server's own sentence, so the phone never rewrites what the platform said.
    assertThat(state.banner?.text).isEqualTo("Stop 2 is next.")
    assertThat(RunSheetPresenter.next(state.sheet)?.seq).isEqualTo(2)
}

@Test
fun `the last stop closes the sheet`() = runTest {
    val vm = RunSheetViewModel(
        api(
            onMine = {
                ApiResult.Ok(MyRunSheetResponse(sheet = sheet(firstTwoDone = true)))
            },
            onComplete = { _, seq ->
                ApiResult.Ok(
                    LegDoneResponse(
                        seq = seq,
                        nextSeq = null,
                        finished = true,
                        line = "That was the last stop on this batch.",
                    ),
                )
            },
        ),
        this,
    )
    load(vm)
    vm.complete(3)
    runCurrent()

    val state = live(vm)
    assertThat(state.sheet.finished).isTrue()
    assertThat(state.sheet.nextSeq).isNull()
    assertThat(RunSheetPresenter.next(state.sheet)).isNull()
    assertThat(state.banner?.text).isEqualTo("That was the last stop on this batch.")
}

@Test
fun `a tap while another is in flight is ignored`() = runTest {
    val calls = mutableListOf<String>()
    val vm = RunSheetViewModel(
        api(
            onComplete = { _, seq ->
                calls += "$seq"
                // Never answered: the first tap stays in flight, which is the state a second
                // tap has to survive.
                ApiResult.Err(ApiError.Transient(504, "gateway timeout"))
            },
        ),
        this,
    )
    load(vm)
    vm.complete(1)
    vm.complete(1)
    runCurrent()

    // The second tap found `closing` set and did nothing — but the first one was offline, so
    // it is being held, and holding is not the same as sending twice.
    assertThat(calls).containsExactly("1")
    assertThat(live(vm).pendingOffline).isEqualTo(1)
}

// ------------------------------------------------------------- refusals

@Test
fun `already done is progress, not failure`() = runTest {
    val reads = mutableListOf<String>()
    var mineCalls = 0
    val vm = RunSheetViewModel(
        api(
            // The reload after the refusal is what tells the rider the stop is green.
            onMine = {
                mineCalls += 1
                ApiResult.Ok(
                    MyRunSheetResponse(
                        sheet = if (mineCalls == 1) sheet() else sheet(firstTwoDone = true),
                    ),
                )
            },
            onComplete = { _, _ ->
                refused(409, RunSheetRefusal.AlreadyDone, "stop 2 was already closed")
            },
            reads = reads,
        ),
        this,
    )
    load(vm)
    vm.complete(2)
    runCurrent()

    val state = live(vm)
    // A double tap is not an error. Red here teaches a rider to distrust the button.
    assertThat(state.banner?.tone).isEqualTo(Banner.Tone.Progress)
    assertThat(state.banner?.text).contains("already closed")
    // Both of the first two stops are closed on the reload: the rider's copy was stale, which
    // is what "already done" means.
    assertThat(state.sheet.stopsDone).isEqualTo(2)
    assertThat(reads.filter { it == "mine" }).hasSize(2)
}

@Test
fun `an out-of-sequence tap reloads the sheet and shows the server's sentence`() = runTest {
    val reads = mutableListOf<String>()
    val vm = RunSheetViewModel(
        api(
            onComplete = { _, _ ->
                refused(409, RunSheetRefusal.OutOfSequence, "stop 1 is next; 3 is not reachable yet")
            },
            reads = reads,
        ),
        this,
    )
    load(vm)
    vm.complete(3)
    runCurrent()

    val state = live(vm)
    assertThat(state.banner?.tone).isEqualTo(Banner.Tone.Refusal)
    // The sentence is the Worker's, not the phone's: the SQL hint names the stop that *is*
    // next, and a phone that paraphrases it loses exactly the part that helps.
    assertThat(state.banner?.text)
        .isEqualTo("stop 1 is next; 3 is not reachable yet")
    assertThat(reads.filter { it == "mine" }).hasSize(2)
    // Nothing was marked done locally: the sheet moved, so the phone fetched it.
    assertThat(state.sheet.stopsDone).isEqualTo(0)
}

@Test
fun `a cancelled door is named and is not folded into the stop count`() = runTest {
    val vm = RunSheetViewModel(
        api(
            onMine = {
                ApiResult.Ok(
                    MyRunSheetResponse(
                        sheet = sheet(firstTwoDone = true, thirdCancelled = true),
                    ),
                )
            },
            onComplete = { _, _ ->
                refused(409, RunSheetRefusal.Skipped, "that order was cancelled")
            },
        ),
        this,
    )
    load(vm)

    val state = live(vm)
    val cancelled = RunSheetPresenter.cancelled(state.sheet)
    assertThat(cancelled).hasSize(1)
    // The row is kept, and keeps the number it was going to have: a rider who was told to
    // carry three bags and is carrying two needs to know which one went.
    assertThat(cancelled.single().plannedSeq).isEqualTo(3)
    assertThat(cancelled.single().seq).isNull()
    assertThat(cancelled.single().orderId).isEqualTo("order-mid")
    // `stopsTotal` counts stops, not rows — 4 rows, 3 stops, 1 cancelled.
    assertThat(RunSheetPresenter.headline(state.sheet))
        .isEqualTo("2 of 3 stops closed · 1 cancelled")
    // The legs *after* the cancelled door were re-measured from the leg that now precedes
    // them, because quoting the old distance gives a customer an ETA for a drive nobody makes:
    // `order-far` was 2.442 km and 10.3 minutes from `order-mid`, and is 3.663 km and 14.0
    // minutes from `order-near`. These are the numbers `0210`'s own proof pins.
    val far = state.sheet.legs.last()
    assertThat(far.orderId).isEqualTo("order-far")
    assertThat(far.seq).isEqualTo(3)
    assertThat(far.legKm).isWithin(0.0001).of(3.663)
    assertThat(far.legMinutes).isWithin(0.0001).of(14.0)
    assertThat(far.arriveByMinutes).isWithin(0.0001).of(22.6)

    // Not "exactly these two rows": `remaining` runs from the next stop onwards and so still
    // lists a door that is already closed. What must be absent is the cancelled one — a rider
    // must never be shown a drive to a customer who is not coming.
    assertThat(RunSheetPresenter.remaining(state.sheet).map { it.orderId })
        .doesNotContain("order-mid")

    // The number a *stale* sheet would send: on the rider's copy `order-mid` was stop 3, and
    // it still is on the screen they tapped from. The server's answer is the only one that
    // counts, and it is "that door is gone".
    vm.complete(3)
    runCurrent()
    assertThat(live(vm).banner?.text)
        .isEqualTo("That order was cancelled, so it is not a stop any more.")
    assertThat(live(vm).banner?.tone).isEqualTo(Banner.Tone.Refusal)
}

@Test
fun `a refusal the server adds and this build does not know shows the server's sentence`() = runTest {
    val vm = RunSheetViewModel(
        api(
            onComplete = { _, _ ->
                ApiResult.Err(
                    ApiError.Refused(
                        status = 409,
                        code = "STATE_CONFLICT",
                        message = "a rule added after this build shipped",
                        reason = "RUN_SHEET_SOMETHING_NEW",
                    ),
                )
            },
        ),
        this,
    )
    load(vm)
    vm.complete(1)
    runCurrent()

    val state = live(vm)
    // Falling through to the server's own words is what makes an unknown refusal survivable
    // rather than a crash or a blank banner.
    assertThat(RunSheetRefusal.of("RUN_SHEET_SOMETHING_NEW")).isEqualTo(RunSheetRefusal.Unknown)
    assertThat(state.banner?.text).isEqualTo("a rule added after this build shipped")
    assertThat(state.banner?.tone).isEqualTo(Banner.Tone.Refusal)
}

@Test
fun `a tap with no signal is kept, shown, and sent when the phone is back`() = runTest {
    val reads = mutableListOf<String>()
    var online = false
    val vm = RunSheetViewModel(
        api(
            onMine = { ApiResult.Ok(MyRunSheetResponse(sheet = sheet())) },
            onComplete = { _, seq ->
                if (online) {
                    ApiResult.Ok(LegDoneResponse(seq = seq, nextSeq = 2, finished = false))
                } else {
                    ApiResult.Err(ApiError.Offline("no route to host"))
                }
            },
            reads = reads,
        ),
        this,
    )
    load(vm)
    vm.complete(1)
    runCurrent()

    // Losing the tap would mean the rider arrives, taps, sees nothing happen, and drives on
    // with an open stop that a payout is later read from. So it is held and *shown*.
    val held = live(vm)
    assertThat(held.pendingOffline).isEqualTo(1)
    assertThat(held.banner?.tone).isEqualTo(Banner.Tone.Waiting)
    assertThat(held.banner?.text).contains("waiting to be sent")
    assertThat(reads.filter { it.startsWith("complete") }).hasSize(1)

    online = true
    vm.refresh()
    runCurrent()

    val sent = live(vm)
    assertThat(sent.pendingOffline).isNull()
    assertThat(sent.banner?.tone).isEqualTo(Banner.Tone.Progress)
    assertThat(reads.filter { it.startsWith("complete") }).hasSize(2)
    assertThat(sent.sheet.stopsDone).isEqualTo(1)
}

@Test
fun `a timeout is held like being offline, because the request may have landed`() = runTest {
    var attempt = 0
    val vm = RunSheetViewModel(
        api(
            onComplete = { _, seq ->
                attempt += 1
                // The first attempt times out: the server may well have closed the stop, and
                // the phone cannot know. Holding it and re-reading is the honest answer —
                // and if it did land, the retry comes back "already done", which is progress.
                if (attempt == 1) ApiResult.Err(ApiError.Transient(504, "gateway timeout"))
                else refused(409, RunSheetRefusal.AlreadyDone, "stop 1 was already closed")
            },
        ),
        this,
    )
    load(vm)
    vm.complete(1)
    runCurrent()
    assertThat(live(vm).pendingOffline).isEqualTo(1)

    vm.refresh()
    runCurrent()
    assertThat(live(vm).banner?.tone).isEqualTo(Banner.Tone.Progress)
    assertThat(live(vm).pendingOffline).isNull()
}

@Test
fun `a session that has ended says so, and does not pretend the sheet is empty`() = runTest {
    val vm = RunSheetViewModel(
        api(onMine = { ApiResult.Err(ApiError.Unauthorized("UNAUTHORIZED", "sign in again")) }),
        this,
    )
    load(vm)

    val state = vm.state.value as RunSheetUiState.Unreachable
    assertThat(state.message).isEqualTo("sign in again")
    assertThat(state.messageBn).isNotEmpty()
}

// ---------------------------------------------------------------- read
}
