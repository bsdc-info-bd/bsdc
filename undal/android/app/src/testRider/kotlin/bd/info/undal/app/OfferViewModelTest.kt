package bd.info.undal.app

import bd.info.undal.app.core.RejectReason
import bd.info.undal.app.net.ApiError
import bd.info.undal.app.net.ApiResult
import bd.info.undal.app.rider.data.AcceptResponse
import bd.info.undal.app.rider.data.CodPage
import bd.info.undal.app.rider.data.EarningsPage
import bd.info.undal.app.rider.data.PickupResponse
import bd.info.undal.app.rider.data.RemitResponse
import bd.info.undal.app.rider.data.OfferDto
import bd.info.undal.app.rider.data.EndShiftResponse
import bd.info.undal.app.rider.data.PurgeResponse
import bd.info.undal.app.rider.data.RejectResponse
import bd.info.undal.app.rider.data.RiderApiContract
import bd.info.undal.app.rider.data.ShiftResponse
import bd.info.undal.app.rider.data.BookingDto
import bd.info.undal.app.rider.data.DropoffDto
import bd.info.undal.app.rider.data.PinCheckDto
import bd.info.undal.app.rider.data.ProofFiledDto
import bd.info.undal.app.rider.data.ProofRequest
import bd.info.undal.app.rider.data.ProofRulesDto
import bd.info.undal.app.rider.data.ShiftSlotsPage
import bd.info.undal.app.rider.offer.OfferUiState
import bd.info.undal.app.rider.offer.OfferViewModel
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Test

/**
 * R3's state machine, driven without a device.
 *
 * The offer card is the one screen where a bug costs a rider money, so the tests are
 * about the transitions the brief calls out: the sixty-second window, an accept that
 * lands too late, a decline refused because nobody else is free, and a decline that is
 * a rule rather than an error.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class OfferViewModelTest {

    /** The instant every fixture is relative to: 2026-12-04T10:00:00Z. */
    private val started = 1_796_378_400_000L

    /**
     * The clock the ViewModel reads: the fixture's start *plus virtual time*.
     *
     * A constant clock is what made the first version of this file hang — the offer
     * never expired, so the ticker never terminated and `advanceUntilIdle()` ran
     * forever. A clock that follows `currentTime` is also the honest model: the
     * countdown is driven by the server's expiry and the wall clock, not by frames.
     */
    /**
     * The clock, read from the test's *scheduler*.
     *
     * `TestScope.currentTime` is an extension property that has to be imported to be
     * seen from here, and a field initialiser cannot see the receiver at all. The
     * scheduler is a plain member of both, so `scope.testScheduler.currentTime` works
     * wherever the scope does — and it is the same number `advanceTimeBy` moves.
     */
    private fun clock(scope: kotlinx.coroutines.test.TestScope): () -> Long =
        ({ started + scope.testScheduler.currentTime })

    /** The contract, with only the three calls R3 uses supplied by each test. */
    private fun api(
        offer: suspend () -> ApiResult<OfferDto?> = { ApiResult.Ok(null) },
        accept: suspend (String) -> ApiResult<AcceptResponse> = { ApiResult.Ok(AcceptResponse()) },
        reject: suspend (String, String) -> ApiResult<RejectResponse> = { _, _ ->
            ApiResult.Ok(RejectResponse())
        },
    ): RiderApiContract = object : RiderApiContract {
        override suspend fun offerOrNothing(): ApiResult<OfferDto?> = offer()
        override suspend fun accept(assignmentId: String): ApiResult<AcceptResponse> = accept(assignmentId)
        override suspend fun reject(assignmentId: String, reason: String): ApiResult<RejectResponse> =
            reject(assignmentId, reason)
        override suspend fun goOnline(): ApiResult<ShiftResponse> =
            ApiResult.Ok(ShiftResponse())
        override suspend fun goOffline(): ApiResult<PurgeResponse> =
            ApiResult.Ok(PurgeResponse(purged = true))
        override suspend fun endShift(): ApiResult<EndShiftResponse> =
            ApiResult.Ok(EndShiftResponse(purged = true))
        override suspend fun earnings(): ApiResult<EarningsPage> = ApiResult.Ok(EarningsPage())
        override suspend fun cod(): ApiResult<CodPage> = ApiResult.Ok(CodPage())
        override suspend fun verifyPickup(orderId: String, qrToken: String): ApiResult<PickupResponse> =
            ApiResult.Ok(PickupResponse())
        override suspend fun remit(shiftId: String, amountPoisha: Long, note: String): ApiResult<RemitResponse> =
            ApiResult.Ok(RemitResponse())
        override suspend fun proofRules(orderId: String): ApiResult<ProofRulesDto> =
            ApiResult.Ok(ProofRulesDto())
        override suspend fun checkPin(orderId: String, pin: String): ApiResult<PinCheckDto> =
            ApiResult.Ok(PinCheckDto(ok = true))
        override suspend fun recordProof(orderId: String, proof: ProofRequest): ApiResult<ProofFiledDto> =
            ApiResult.Ok(ProofFiledDto(ok = true))
        override suspend fun shifts(days: Int): ApiResult<ShiftSlotsPage> =
            ApiResult.Ok(ShiftSlotsPage())
        override suspend fun bookShift(slotId: String): ApiResult<BookingDto> =
            ApiResult.Ok(BookingDto(ok = true))
        override suspend fun dropoff(orderId: String, proof: ProofRequest?): ApiResult<DropoffDto> =
            ApiResult.Ok(DropoffDto(ok = true))
    }

    /**
     * An offer expiring [expiresInMillis] from the fixture's start.
     *
     * The timestamp is formatted by hand rather than via `java.time`, because the
     * parser under test is hand-rolled and a round-trip through a different
     * implementation would test the wrong thing.
     */
    private fun offer(expiresInMillis: Long) = OfferDto(
        assignmentId = "assignment-1",
        orderId = "order-1",
        storeName = "Bismillah Biryani",
        customerArea = "Mirpur 10",
        distanceKm = 2.4,
        etaMinutes = 11,
        payoutPoisha = 12050,
        expiresAt = isoAt(started + expiresInMillis),
    )

    /** Epoch millis to `yyyy-MM-ddTHH:mm:ssZ`, the format Postgres sends. */
    private fun isoAt(millis: Long): String {
        val seconds = Math.floorDiv(millis, 1000L)
        val days = Math.floorDiv(seconds, 86_400L)
        val withinDay = Math.floorMod(seconds, 86_400L)
        val (year, month, day) = civilFromDays(days)
        val hour = withinDay / 3600
        val minute = (withinDay % 3600) / 60
        val second = withinDay % 60
        return "%04d-%02d-%02dT%02d:%02d:%02dZ".format(year, month, day, hour, minute, second)
    }

    /** Hinnant's civil-from-days, the inverse of the parser's `daysFromCivil`. */
    private fun civilFromDays(days: Long): Triple<Int, Int, Int> {
        val z = days + 719_468
        val era = Math.floorDiv(z, 146_097L)
        val doe = z - era * 146_097
        val yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365
        val y = yoe + era * 400
        val doy = doe - (365 * yoe + yoe / 4 - yoe / 100)
        val mp = (5 * doy + 2) / 153
        val d = doy - (153 * mp + 2) / 5 + 1
        val m = if (mp < 10) mp + 3 else mp - 9
        return Triple((if (m <= 2) y + 1 else y).toInt(), m.toInt(), d.toInt())
    }

    @Test
    fun `no offer is an empty state, never an error`() = runTest {
        val vm = OfferViewModel(api(offer = { ApiResult.Ok(null) }), this, clock(this))
        vm.refresh()
        runCurrent()

        // Most of a shift. A red banner here would be a rider worrying all evening.
        assertThat(vm.state.value).isEqualTo(OfferUiState.Empty)
    }

    @Test
    fun `a live offer counts down and expires on its own`() = runTest {
        val vm = OfferViewModel(api(offer = { ApiResult.Ok(offer(60_000)) }), this, clock(this))
        vm.refresh()
        runCurrent()

        val live = vm.state.value as OfferUiState.Live
        assertThat(live.tick.secondsRemaining).isEqualTo(60)
        assertThat(live.offer.payout.poisha).isEqualTo(12050L)

        // 41 s in, 19 s left: past the one-third mark, so the ring is amber and the
        // rider has been warned while the offer is still worth accepting.
        advanceTimeBy(41_000)
        // `advanceTimeBy` runs everything scheduled *strictly before* the new time, so
        // the frame due at exactly 41 s is still pending. Without this the assertion
        // reads 20 and the test fails on the scheduler's boundary, not on a bug.
        runCurrent()
        val later = vm.state.value as OfferUiState.Live
        assertThat(later.tick.secondsRemaining).isEqualTo(19)
        assertThat(later.tick.urgent).isTrue()
    }

    @Test
    fun `the ticker stops when the window closes`() = runTest {
        val vm = OfferViewModel(api(offer = { ApiResult.Ok(offer(2_000)) }), this, clock(this))
        vm.refresh()
        runCurrent()

        assertThat(vm.state.value).isInstanceOf(OfferUiState.Live::class.java)
        advanceTimeBy(3_000)
        runCurrent()

        // The job must end here rather than spinning forever against an expired offer,
        // which is a battery complaint and a state the card cannot render. The test
        // itself is the proof: `runTest` fails if a coroutine outlives its body.
        assertThat(vm.state.value).isEqualTo(OfferUiState.Expired)
    }

    @Test
    fun `an offer whose expiry has already passed never renders as live`() = runTest {
        val vm = OfferViewModel(api(offer = { ApiResult.Ok(offer(-1_000)) }), this, clock(this))
        vm.refresh()
        runCurrent()

        assertThat(vm.state.value).isEqualTo(OfferUiState.Expired)
    }

    @Test
    fun `accepting hands back the address the server sends on accept`() = runTest {
        val vm = OfferViewModel(
            api(
                offer = { ApiResult.Ok(offer(60_000)) },
                accept = { ApiResult.Ok(AcceptResponse(orderId = "order-1", address = "House 12, Road 4")) },
            ),
            this,
            clock(this),
        )
        vm.refresh()
        runCurrent()
        vm.accept()
        runCurrent()

        val accepted = vm.state.value as OfferUiState.Accepted
        assertThat(accepted.orderId).isEqualTo("order-1")
        assertThat(accepted.address).isEqualTo("House 12, Road 4")
    }

    @Test
    fun `accepting a dead offer is refused locally, before the network`() = runTest {
        var called = false
        val vm = OfferViewModel(
            api(
                offer = { ApiResult.Ok(offer(1)) },
                accept = { called = true; ApiResult.Ok(AcceptResponse()) },
            ),
            this,
            clock(this),
        )
        vm.refresh()
        runCurrent()
        // Time has passed; the card is expired, so the button is not actionable.
        advanceTimeBy(2_000)
        vm.accept()
        runCurrent()

        assertThat(called).isFalse()
        assertThat(vm.state.value).isEqualTo(OfferUiState.Expired)
    }

    @Test
    fun `a decline refused for lack of riders is shown as a rule, not an error`() = runTest {
        val vm = OfferViewModel(
            api(
                offer = { ApiResult.Ok(offer(60_000)) },
                reject = { _, _ ->
                    ApiResult.Err(
                        ApiError.Refused(
                            422,
                            "BUSINESS_RULE",
                            "Another rider must be available before you can decline.",
                        ),
                    )
                },
            ),
            this,
            clock(this),
        )
        vm.refresh()
        runCurrent()
        vm.openRejectSheet()
        vm.reject(RejectReason.TOO_FAR)
        runCurrent()

        val refused = vm.state.value as OfferUiState.RejectRefused
        assertThat(refused.message).contains("Another rider")
        assertThat(refused.messageBn).isNotEmpty()
    }

    @Test
    fun `an expired-offer conflict while rejecting moves to the expired state`() = runTest {
        val vm = OfferViewModel(
            api(
                offer = { ApiResult.Ok(offer(60_000)) },
                reject = { _, _ -> ApiResult.Err(ApiError.Refused(409, "CONFLICT", "offer expired")) },
            ),
            this,
            clock(this),
        )
        vm.refresh()
        runCurrent()
        vm.openRejectSheet()
        vm.reject(RejectReason.UNSAFE)
        runCurrent()

        assertThat(vm.state.value).isEqualTo(OfferUiState.Expired)
    }

    @Test
    fun `a successful decline returns to waiting, because the next offer is not ours to know`() = runTest {
        val vm = OfferViewModel(
            api(
                offer = { ApiResult.Ok(offer(60_000)) },
                reject = { _, _ -> ApiResult.Ok(RejectResponse(ok = true, alternativeAvailable = true)) },
            ),
            this,
            clock(this),
        )
        vm.refresh()
        runCurrent()
        vm.reject(RejectReason.VEHICLE)
        runCurrent()

        assertThat(vm.state.value).isEqualTo(OfferUiState.Empty)
    }

    @Test
    fun `offline is retryable and the copy says the offer is still live`() = runTest {
        val vm = OfferViewModel(
            api(
                offer = { ApiResult.Ok(offer(60_000)) },
                accept = { ApiResult.Err(ApiError.Offline("no network")) },
            ),
            this,
            clock(this),
        )
        vm.refresh()
        runCurrent()
        vm.accept()
        runCurrent()

        val failed = vm.state.value as OfferUiState.Failed
        assertThat(failed.retryable).isTrue()
        assertThat(failed.message).contains("offline")
    }

    @Test
    fun `the reason codes match the server's vocabulary`() {
        // A typo here is a 422 the rider sees as "the platform refused this request".
        assertThat(RejectReason.entries.map { it.code })
            .containsExactly("too_far", "vehicle_issue", "unsafe_area", "other")
        assertThat(RejectReason.fromCode("unsafe_area")).isEqualTo(RejectReason.UNSAFE)
        assertThat(RejectReason.fromCode("nonsense")).isNull()
    }

    @Test
    fun `both languages are present for every reason`() {
        for (reason in RejectReason.entries) {
            assertThat(reason.label).isNotEmpty()
            assertThat(reason.labelBn).isNotEmpty()
        }
    }
}
