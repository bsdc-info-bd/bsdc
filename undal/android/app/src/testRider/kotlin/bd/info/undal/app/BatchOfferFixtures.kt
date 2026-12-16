package bd.info.undal.app

import bd.info.undal.app.net.ApiError
import bd.info.undal.app.net.ApiResult
import bd.info.undal.app.rider.batch.BatchOfferViewModel
import bd.info.undal.app.rider.data.BatchAcceptResponse
import bd.info.undal.app.rider.data.BatchApiContract
import bd.info.undal.app.rider.data.BatchOfferDto
import bd.info.undal.app.rider.data.BatchRejectResponse
import bd.info.undal.app.rider.data.MyRunSheetResponse
import bd.info.undal.app.rider.data.RunSheetApiContract
import bd.info.undal.app.rider.offer.parseIsoMillis
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent

/**
 * The batch offer's fixtures — R48.
 *
 * The numbers are not invented here. `batchId`, the three order ids, `4.515` km and the
 * `18750` poisha payout are the batch `supabase/checks/prove-batch-run-sheet.sql` builds and
 * `0210` assigns, which is the same batch [RunSheetFixtures] drives the run sheet with. One
 * fixture across both suites is the point: a batch offer that pays a different number from the
 * batch the sheet drives would be two suites agreeing with themselves and neither agreeing with
 * the database.
 *
 * The clock is a literal, and `now` is a parameter rather than `System.currentTimeMillis`. A test
 * that waits sixty real seconds for an offer to expire is a test nobody runs twice.
 */
internal val batchOrderIds = listOf("order-near", "order-mid", "order-far")

/** 7500 + 6000 + 5250 — batch A's payout, as the proof pins it. */
internal const val BATCH_PAYOUT_POISHA: Long = 18_750

/** The batch's own distance, which the run sheet's legs add up to. */
internal const val BATCH_TOTAL_KM: Double = 4.515

/**
 * What batching saved: three separate trips from the same kitchen to three doors would have driven
 * the two return legs as well. The Worker computes it; the phone only shows it.
 */
internal const val BATCH_SAVED_KM: Double = 1.8

internal const val BATCH_EXPIRES_AT = "2026-12-04T10:01:00Z"

internal val batchExpiresMillis: Long = parseIsoMillis(BATCH_EXPIRES_AT) ?: 0L

/** Forty-five seconds left: comfortably actionable, and not yet in the urgent band. */
internal val batchNowMillis: Long = batchExpiresMillis - 45_000

internal fun batchOffer(
    vehicle: String = "motorbike",
    orderIds: List<String> = batchOrderIds,
    payoutPoisha: Long = BATCH_PAYOUT_POISHA,
    totalKm: Double = BATCH_TOTAL_KM,
    savedKm: Double = BATCH_SAVED_KM,
    expiresAt: String? = BATCH_EXPIRES_AT,
): BatchOfferDto = BatchOfferDto(
    // The run sheet fixture's batch, so an accepted offer and the sheet it hands over to are the
    // same batch. A test that accepts one id and resolves another would pass for the wrong reason.
    batchId = batchId,
    vehicle = vehicle,
    orderIds = orderIds,
    totalKm = totalKm,
    savedKm = savedKm,
    payoutPoisha = payoutPoisha,
    expiresAt = expiresAt,
)

/**
 * The batch side of the dispatch Worker.
 *
 * Every call is recorded, because "the phone did not send it" is an assertion as important as "the
 * screen said the right thing": a capacity refusal that still reached the network would tell a
 * rider their bicycle was full *after* the platform had assigned them three bags.
 */
internal fun batches(
    onCurrent: suspend () -> ApiResult<BatchOfferDto?> = { ApiResult.Ok(batchOffer()) },
    onAccept: suspend (String) -> ApiResult<BatchAcceptResponse> = { id ->
        ApiResult.Ok(BatchAcceptResponse(batchId = id, orderIds = batchOrderIds))
    },
    onReject: suspend (String, String) -> ApiResult<BatchRejectResponse> = { _, _ ->
        ApiResult.Ok(BatchRejectResponse(ok = true))
    },
    calls: MutableList<String> = mutableListOf(),
): BatchApiContract = object : BatchApiContract {
    override suspend fun current(): ApiResult<BatchOfferDto?> {
        calls += "current"
        return onCurrent()
    }

    override suspend fun accept(id: String): ApiResult<BatchAcceptResponse> {
        calls += "accept:$id"
        return onAccept(id)
    }

    override suspend fun reject(id: String, reason: String): ApiResult<BatchRejectResponse> {
        calls += "reject:$id:$reason"
        return onReject(id, reason)
    }
}

/**
 * The clock, read from the test's *scheduler* rather than frozen.
 *
 * A frozen clock is a clock the ticker can never satisfy: `Countdown.nextFrameMillis` spaces
 * frames a second apart, so the ticker loops forever, and `runTest` fails the test for a child
 * coroutine that never finished. A scheduler clock advances with `advanceTimeBy`, the offer dies
 * when the test says it dies, and the ticker ends on the frame it dies — which is also the honest
 * model, since the countdown is driven by the server's expiry and the wall clock, not by frames.
 *
 * `TestScope.currentTime` is an extension property that has to be imported to be seen, and a
 * default parameter cannot see a receiver at all; `testScheduler` is a plain member of both, so
 * `scope.testScheduler.currentTime` works wherever the scope does. This is `OfferViewModelTest`'s
 * idiom, copied rather than reinvented.
 */
internal fun batchClock(scope: TestScope): () -> Long =
    ({ batchNowMillis + scope.testScheduler.currentTime })

/**
 * The ViewModel under test.
 *
 * `sheets` defaults to the run sheet fixture's own fake, whose `mine()` answers with the sheet for
 * `batchId` — which is what makes the held-accept tests able to resolve without a second stub.
 *
 * `clock` is a parameter and not a constant because two tests need to move it by hand: the one
 * where the offer dies between frames, and the one where it is already dead when it is read.
 */
internal fun batchVm(
    scope: TestScope,
    batchApi: BatchApiContract = batches(),
    sheets: RunSheetApiContract = api(),
    clock: () -> Long = batchClock(scope),
): BatchOfferViewModel = BatchOfferViewModel(batchApi, sheets, scope, clock)

/** Let the first `current` read land, the way [load] does for the run sheet. */
internal suspend fun TestScope.settle(vm: BatchOfferViewModel) {
    vm.refresh()
    runCurrent()
}

/** The sheet answer for "the accept did not land": no batch, so no sheet. */
internal fun noSheetApi(): RunSheetApiContract = api(
    onMine = { ApiResult.Ok(MyRunSheetResponse(sheet = null, line = "You are not driving a batch.")) },
)

/** The sheet answer for "still no signal". */
internal fun offlineSheetApi(): RunSheetApiContract = api(
    onMine = { ApiResult.Err(ApiError.Offline("no route to host")) },
)
