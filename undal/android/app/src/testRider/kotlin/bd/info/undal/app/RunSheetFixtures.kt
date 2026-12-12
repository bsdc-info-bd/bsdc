package bd.info.undal.app

import bd.info.undal.app.net.ApiError
import bd.info.undal.app.net.ApiResult
import bd.info.undal.app.rider.data.BatchProgressDto
import bd.info.undal.app.rider.data.BatchProgressResponse
import bd.info.undal.app.rider.data.LegDoneResponse
import bd.info.undal.app.rider.data.MyRunSheetResponse
import bd.info.undal.app.rider.data.RunSheetApiContract
import bd.info.undal.app.rider.data.RunSheetLegDto
import bd.info.undal.app.rider.data.RunSheetOpenResponse
import bd.info.undal.app.rider.data.RunSheetRefusal
import bd.info.undal.app.rider.data.RunSheetViewDto
import bd.info.undal.app.rider.sheet.RunSheetUiState
import bd.info.undal.app.rider.sheet.RunSheetViewModel
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent

/**
 * The run sheet's fixtures, shared by [RunSheetViewModelTest] and [RunSheetPresenterTest].
 *
 * One file rather than a copy in each, because the fixture *is* the parity claim: it is the batch
 * `0210`'s own proof builds, down to 0.852 km and 8.6 minutes, and two copies of it would be two
 * suites free to drift apart — which is exactly the failure mode a parity fixture exists to
 * prevent. The 700-line gate asked for a split by concern; the concern these two files share is
 * the shape of a sheet, so that is what lives here.
 *
 * Top-level and `internal` rather than an `object`, so a test body reads `sheet(thirdCancelled =
 * true)` and not `Fixtures.sheet(...)`: the fixture is the subject of these tests, not a utility.
 */
internal val batchId = "11111111-1111-4111-8111-111111111111"

/**
 * The sheet `0210` opens for the proof's batch.
 *
 * `position` is the order's place in the batch as it was accepted; `seq` is the order the
 * rider actually drives. They differ on every row here, on purpose.
 */
internal fun legs(
    firstTwoDone: Boolean = false,
    thirdCancelled: Boolean = false,
): List<RunSheetLegDto> {
    // A cancelled door leaves the `seq` space entirely and keeps `plannedSeq` forever, so the
    // stops after it move up by one — 4 becomes 3 — and are re-measured from the leg that now
    // precedes them (2.442 km becomes 3.663 km, 10.3 minutes becomes 14.0).
    fun seqFor(planned: Int): Int? = when {
        !thirdCancelled -> planned
        planned == 3 -> null
        else -> planned - 1
    }

    fun row(
        planned: Int,
        kind: String,
        orderId: String,
        position: Int,
        km: Double,
        minutes: Double,
        arriveBy: Double,
    ): RunSheetLegDto {
        val skipped = thirdCancelled && planned == 3
        val done = firstTwoDone && (planned == 1 || planned == 2)
        return RunSheetLegDto(
            seq = if (skipped) null else seqFor(planned),
            plannedSeq = planned,
            orderId = orderId,
            kind = kind,
            position = position,
            state = when {
                skipped -> "skipped"
                done -> "done"
                else -> "pending"
            },
            legKm = km,
            legMinutes = minutes,
            arriveByMinutes = arriveBy,
            lat = 24.9,
            lng = 91.88,
            completedAt = if (done) "2026-12-04T10:14:00Z" else null,
            isNext = false,
        )
    }

    val rows = listOf(
        row(1, "pickup", "order-near", 3, 0.0, 3.0, 3.0),
        row(2, "dropoff", "order-near", 3, 0.852, 5.6, 8.6),
        row(
            planned = 3,
            kind = "dropoff",
            orderId = "order-mid",
            position = 2,
            km = if (thirdCancelled) 0.0 else 1.221,
            minutes = if (thirdCancelled) 0.0 else 6.7,
            arriveBy = if (thirdCancelled) 0.0 else 15.3,
        ),
        row(
            planned = 4,
            kind = "dropoff",
            orderId = "order-far",
            position = 1,
            km = if (thirdCancelled) 3.663 else 2.442,
            minutes = if (thirdCancelled) 14.0 else 10.3,
            arriveBy = if (thirdCancelled) 22.6 else 25.6,
        ),
    )
    val next = rows.firstOrNull { it.state == "pending" && it.seq != null }?.seq
    return rows.map { it.copy(isNext = it.seq != null && it.seq == next) }
}

internal fun sheet(firstTwoDone: Boolean = false, thirdCancelled: Boolean = false) =
    RunSheetViewDto(
        batchId = batchId,
        legs = legs(firstTwoDone, thirdCancelled),
        stopsDone = if (firstTwoDone) 2 else 0,
        stopsTotal = if (thirdCancelled) 3 else 4,
        stopsSkipped = if (thirdCancelled) 1 else 0,
        nextSeq = legs(firstTwoDone, thirdCancelled).firstOrNull { it.isNext }?.seq,
        finished = false,
        payoutPoisha = 18_750,
    )

/**
 * The contract, with only the calls each test cares about supplied.
 *
 * The parameters are named `onMine`/`onComplete`/… rather than `mine`/`complete`/… on purpose:
 * a lambda parameter and an overridden member of the same name in the same expression is a
 * shadowing question nobody should have to answer while reading a test.
 */
internal fun api(
    onMine: suspend () -> ApiResult<MyRunSheetResponse> = {
        ApiResult.Ok(MyRunSheetResponse(sheet = sheet(), line = "Stop 1 of 4 is next."))
    },
    onComplete: suspend (String, Int) -> ApiResult<LegDoneResponse> = { _, seq ->
        ApiResult.Ok(LegDoneResponse(seq = seq, nextSeq = seq + 1, finished = false))
    },
    onOpen: suspend (String) -> ApiResult<RunSheetOpenResponse> = { _ ->
        ApiResult.Ok(RunSheetOpenResponse(legs = legs(), count = 4, line = "Stop 1 of 4 is next."))
    },
    onProgress: suspend (String) -> ApiResult<BatchProgressResponse> = { _ ->
        ApiResult.Ok(BatchProgressResponse(progress = BatchProgressDto(stopsTotal = 4)))
    },
    reads: MutableList<String> = mutableListOf(),
): RunSheetApiContract = object : RunSheetApiContract {
    override suspend fun open(batchId: String): ApiResult<RunSheetOpenResponse> {
        reads += "open:$batchId"
        return onOpen(batchId)
    }

    override suspend fun mine(): ApiResult<MyRunSheetResponse> {
        reads += "mine"
        return onMine()
    }

    override suspend fun complete(batchId: String, seq: Int): ApiResult<LegDoneResponse> {
        reads += "complete:$seq"
        return onComplete(batchId, seq)
    }

    override suspend fun progress(batchId: String): ApiResult<BatchProgressResponse> {
        reads += "progress:$batchId"
        return onProgress(batchId)
    }
}

/** A refusal the Worker sends: an envelope with a `reason` name beside the sentence. */
internal fun refused(status: Int, reason: RunSheetRefusal, message: String) =
    ApiResult.Err(
        ApiError.Refused(status = status, code = "STATE_CONFLICT", message = message, reason = reason.wire),
    )

internal fun live(vm: RunSheetViewModel): RunSheetUiState.Live =
    vm.state.value as RunSheetUiState.Live

/**
 * Let the first `mine` read land before anything is asserted.
 *
 * An extension on `TestScope` and not a plain suspend function: `runCurrent()` is itself an
 * extension on `TestScope`, so a helper that calls it has to be invoked where the scope is —
 * which, inside `runTest { }`, is the test body. `OfferViewModelTest` calls `runCurrent()`
 * directly for the same reason.
 */
internal suspend fun TestScope.load(vm: RunSheetViewModel) {
    vm.refresh()
    runCurrent()
}

// ---------------------------------------------------------------- loading
