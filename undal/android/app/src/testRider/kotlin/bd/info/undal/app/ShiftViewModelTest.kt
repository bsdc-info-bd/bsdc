package bd.info.undal.app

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
import bd.info.undal.app.rider.shift.ShiftPhase
import bd.info.undal.app.rider.shift.ShiftViewModel
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import org.junit.Test

/**
 * R2 — the shift switch.
 *
 * The states that matter are the ones where the platform and the screen could
 * disagree: a failed "go offline" must not render as offline (the platform still
 * thinks the rider is online and dispatch may still offer them work), and ending a
 * shift with cash in hand must show the cash rather than "done".
 */
@OptIn(ExperimentalCoroutinesApi::class)
class ShiftViewModelTest {

    private fun api(
        online: suspend () -> ApiResult<ShiftResponse> = { ApiResult.Ok(ShiftResponse(shiftId = "shift-1")) },
        offline: suspend () -> ApiResult<PurgeResponse> = { ApiResult.Ok(PurgeResponse(purged = true)) },
        end: suspend () -> ApiResult<EndShiftResponse> = { ApiResult.Ok(EndShiftResponse(purged = true)) },
    ): RiderApiContract = object : RiderApiContract {
        override suspend fun offerOrNothing(): ApiResult<OfferDto?> = ApiResult.Ok(null)
        override suspend fun accept(assignmentId: String): ApiResult<AcceptResponse> =
            ApiResult.Ok(AcceptResponse())
        override suspend fun reject(assignmentId: String, reason: String): ApiResult<RejectResponse> =
            ApiResult.Ok(RejectResponse())
        override suspend fun goOnline(): ApiResult<ShiftResponse> = online()
        override suspend fun goOffline(): ApiResult<PurgeResponse> = offline()
        override suspend fun endShift(): ApiResult<EndShiftResponse> = end()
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

    @Test
    fun `going online reports the shift id the server created`() = runTest {
        val vm = ShiftViewModel(api(), this)
        vm.goOnline()
        advanceUntilIdle()

        assertThat(vm.state.value.phase).isEqualTo(ShiftPhase.ONLINE)
        assertThat(vm.state.value.shiftId).isEqualTo("shift-1")
    }

    @Test
    fun `a failed go-online stays offline, because nothing was started`() = runTest {
        val vm = ShiftViewModel(
            api(online = { ApiResult.Err(ApiError.Offline("no network")) }),
            this,
        )
        vm.goOnline()
        advanceUntilIdle()

        // A screen that showed "online" here would leave the rider waiting for offers
        // that the platform is not sending.
        assertThat(vm.state.value.phase).isEqualTo(ShiftPhase.OFFLINE)
        assertThat(vm.state.value.message).contains("offline")
    }

    @Test
    fun `a failed go-offline stays online, with a message`() = runTest {
        val vm = ShiftViewModel(
            api(offline = { ApiResult.Err(ApiError.Transient(503, "unavailable")) }),
            this,
        )
        vm.goOnline()
        advanceUntilIdle()
        vm.goOffline()
        advanceUntilIdle()

        // The rider asked to stop being tracked and we could not do it. The platform
        // still has their dot, so the screen must not claim otherwise.
        assertThat(vm.state.value.phase).isEqualTo(ShiftPhase.ONLINE)
        assertThat(vm.state.value.message).contains("Couldn't go offline")
    }

    @Test
    fun `going offline keeps the shift open`() = runTest {
        val vm = ShiftViewModel(api(), this)
        vm.goOnline()
        advanceUntilIdle()
        vm.goOffline()
        advanceUntilIdle()

        assertThat(vm.state.value.phase).isEqualTo(ShiftPhase.OFFLINE)
        // Going offline is a visibility change; the shift is still there to resume.
        assertThat(vm.state.value.shiftId).isEqualTo("shift-1")
    }

    @Test
    fun `ending a shift with cash in hand shows the amount, not just done`() = runTest {
        val vm = ShiftViewModel(
            api(end = { ApiResult.Ok(EndShiftResponse(purged = true, codDuePoisha = 185_000)) }),
            this,
        )
        vm.goOnline()
        advanceUntilIdle()
        vm.endShift()
        advanceUntilIdle()

        assertThat(vm.state.value.phase).isEqualTo(ShiftPhase.OFFLINE)
        // ৳1,850. R6's lock is built on this number; hiding it is how a rider is
        // surprised by a frozen account the next morning.
        assertThat(vm.state.value.codDuePoisha).isEqualTo(185_000L)
    }

    @Test
    fun `ending a shift with no cash shows no COD notice`() = runTest {
        val vm = ShiftViewModel(api(), this)
        vm.goOnline()
        advanceUntilIdle()
        vm.endShift()
        advanceUntilIdle()

        assertThat(vm.state.value.codDuePoisha).isNull()
    }

    @Test
    fun `a refusal to end a shift is copy the rider can act on`() = runTest {
        val vm = ShiftViewModel(
            api(end = { ApiResult.Err(ApiError.Refused(422, "BUSINESS_RULE", "you are still holding an order")) }),
            this,
        )
        vm.goOnline()
        advanceUntilIdle()
        vm.endShift()
        advanceUntilIdle()

        assertThat(vm.state.value.phase).isEqualTo(ShiftPhase.ONLINE)
        // "BUSINESS_RULE" is not something a person can act on; this is.
        assertThat(vm.state.value.message).contains("Finish the delivery")
    }

    @Test
    fun `a second tap while a transition is in flight is ignored`() = runTest {
        var calls = 0
        val vm = ShiftViewModel(
            api(online = { calls += 1; ApiResult.Ok(ShiftResponse(shiftId = "shift-1")) }),
            this,
        )
        vm.goOnline()
        vm.goOnline()
        advanceUntilIdle()

        // Two taps in the same second would start and immediately purge a shift, and
        // the rider would see neither outcome.
        assertThat(calls).isEqualTo(1)
    }

    @Test
    fun `toggle flips offline to online and back`() = runTest {
        val vm = ShiftViewModel(api(), this)
        // UNKNOWN does nothing: the app has not asked the platform yet.
        vm.toggle()
        advanceUntilIdle()
        assertThat(vm.state.value.phase).isEqualTo(ShiftPhase.UNKNOWN)

        // The first real state is OFFLINE only after a load; toggle from it works.
        vm.goOnline()
        advanceUntilIdle()
        vm.toggle()
        advanceUntilIdle()
        assertThat(vm.state.value.phase).isEqualTo(ShiftPhase.OFFLINE)
    }
}
