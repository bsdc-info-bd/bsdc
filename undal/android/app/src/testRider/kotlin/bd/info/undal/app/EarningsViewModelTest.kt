package bd.info.undal.app

import bd.info.undal.app.core.Earnings
import bd.info.undal.app.core.Money
import bd.info.undal.app.net.ApiError
import bd.info.undal.app.net.ApiResult
import bd.info.undal.app.rider.data.AcceptResponse
import bd.info.undal.app.rider.data.CodPage
import bd.info.undal.app.rider.data.EarningRowDto
import bd.info.undal.app.rider.data.EarningsPage
import bd.info.undal.app.rider.data.EndShiftResponse
import bd.info.undal.app.rider.data.OfferDto
import bd.info.undal.app.rider.data.PickupResponse
import bd.info.undal.app.rider.data.PurgeResponse
import bd.info.undal.app.rider.data.RejectResponse
import bd.info.undal.app.rider.data.RemitResponse
import bd.info.undal.app.rider.data.RiderApiContract
import bd.info.undal.app.rider.data.ShiftResponse
import bd.info.undal.app.rider.data.BookingDto
import bd.info.undal.app.rider.data.DropoffDto
import bd.info.undal.app.rider.data.PinCheckDto
import bd.info.undal.app.rider.data.ProofFiledDto
import bd.info.undal.app.rider.data.ProofRequest
import bd.info.undal.app.rider.data.ProofRulesDto
import bd.info.undal.app.rider.data.ShiftSlotsPage
import bd.info.undal.app.rider.earnings.EarningsPhase
import bd.info.undal.app.rider.earnings.EarningsViewModel
import bd.info.undal.app.rider.earnings.earningsStateFrom
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import org.junit.Test

/**
 * The earnings screen's state machine.
 *
 * The thing under test is not "does it fetch". It is the rule that makes the screen usable
 * on a bad connection: **a failed refresh keeps the last number and says it is old**, rather
 * than emptying the screen or showing a total that looks live when it is not. Every test
 * below is one branch of that rule.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class EarningsViewModelTest {

    private fun row(
        orderId: String = "o-1",
        delivery: Long = 8_500,
        bonus: Long = 300,
        fee: Long = 250,
        penalty: Long = 0,
        adjustment: Long = 0,
    ) = EarningRowDto(
        orderId = orderId,
        deliveryPoisha = delivery,
        bonusPoisha = bonus,
        smallFeeSharePoisha = fee,
        penaltyPoisha = penalty,
        adjustmentPoisha = adjustment,
    )

    private fun api(
        earnings: suspend () -> ApiResult<EarningsPage> = {
            ApiResult.Ok(EarningsPage(rows = listOf(row()), orderCount = 1))
        },
        cod: suspend () -> ApiResult<CodPage> = { ApiResult.Ok(CodPage(duePoisha = 185_000)) },
    ): RiderApiContract = object : RiderApiContract {
        override suspend fun offerOrNothing(): ApiResult<OfferDto?> = ApiResult.Ok(null)
        override suspend fun accept(assignmentId: String): ApiResult<AcceptResponse> =
            ApiResult.Ok(AcceptResponse())
        override suspend fun reject(assignmentId: String, reason: String): ApiResult<RejectResponse> =
            ApiResult.Ok(RejectResponse())
        override suspend fun goOnline(): ApiResult<ShiftResponse> = ApiResult.Ok(ShiftResponse())
        override suspend fun goOffline(): ApiResult<PurgeResponse> = ApiResult.Ok(PurgeResponse())
        override suspend fun endShift(): ApiResult<EndShiftResponse> = ApiResult.Ok(EndShiftResponse())
        override suspend fun earnings(): ApiResult<EarningsPage> = earnings()
        override suspend fun cod(): ApiResult<CodPage> = cod()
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
    fun `a successful fetch sums the rows into a period`() = runTest {
        val vm = EarningsViewModel(
            api(
                earnings = {
                    ApiResult.Ok(
                        EarningsPage(
                            rows = listOf(
                                row("o-1", delivery = 8_500, bonus = 300, fee = 250),
                                row("o-2", delivery = 6_000, bonus = 0, fee = 0),
                            ),
                            orderCount = 2,
                            periodStart = "2026-11-27",
                            periodEnd = "2026-12-04",
                        ),
                    )
                },
            ),
            this,
        )
        vm.refresh()
        advanceUntilIdle()

        val state = vm.state.value
        assertThat(state.phase).isEqualTo(EarningsPhase.LOADED)
        assertThat(state.rows).hasSize(2)
        assertThat(state.period.deliveryPayout.poisha).isEqualTo(14_500)
        assertThat(state.period.bonuses.poisha).isEqualTo(300)
        assertThat(state.period.smallFeeShare.poisha).isEqualTo(250)
        assertThat(state.period.net.poisha).isEqualTo(15_050)
        assertThat(state.periodStart).isEqualTo("2026-11-27")
    }

    @Test
    fun `an offline refresh keeps the previous figures and marks them stale`() = runTest {
        var call = 0
        val vm = EarningsViewModel(
            api(
                earnings = {
                    call += 1
                    if (call == 1) ApiResult.Ok(EarningsPage(rows = listOf(row())))
                    else ApiResult.Err(ApiError.Offline("no route to host"))
                },
            ),
            this,
        )
        vm.refresh()
        advanceUntilIdle()
        val fresh = vm.state.value.period.net
        vm.refresh()
        advanceUntilIdle()

        val state = vm.state.value
        // The number is still there, the phase says it is old, and the copy says why.
        assertThat(state.phase).isEqualTo(EarningsPhase.STALE)
        assertThat(state.stale).isTrue()
        assertThat(state.period.net).isEqualTo(fresh)
        assertThat(state.message).contains("offline")
    }

    @Test
    fun `a refusal does not keep the cache, because the data may not be theirs`() = runTest {
        val vm = EarningsViewModel(
            api(
                earnings = {
                    ApiResult.Err(ApiError.Refused(403, "FORBIDDEN", "not a rider"))
                },
            ),
            this,
        )
        vm.refresh()
        advanceUntilIdle()

        assertThat(vm.state.value.phase).isEqualTo(EarningsPhase.FAILED)
        assertThat(vm.state.value.message).isEqualTo("This account is not a rider.")
    }

    @Test
    fun `a 404 for a week with no settled orders is a sentence, not an error code`() = runTest {
        val vm = EarningsViewModel(
            api(earnings = { ApiResult.Err(ApiError.Refused(404, "NOT_FOUND", "no rows")) }),
            this,
        )
        vm.refresh()
        advanceUntilIdle()

        assertThat(vm.state.value.message).contains("No earnings have been settled")
    }

    @Test
    fun `a refresh while one is in flight is not duplicated`() = runTest {
        var calls = 0
        val vm = EarningsViewModel(
            api(
                earnings = {
                    calls += 1
                    ApiResult.Ok(EarningsPage(rows = listOf(row())))
                },
            ),
            this,
        )
        vm.refresh()
        vm.refresh()
        vm.refresh()
        advanceUntilIdle()
        assertThat(calls).isEqualTo(1)
    }

    @Test
    fun `the server's order count wins over the page's row count`() = runTest {
        // The page is paginated and the count is not. Averaging a 25-row page over a
        // 60-order week would tell a rider they earn less per order than they do.
        val vm = EarningsViewModel(
            api(
                earnings = {
                    ApiResult.Ok(
                        EarningsPage(rows = List(25) { row("o-$it") }, orderCount = 60),
                    )
                },
            ),
            this,
        )
        vm.refresh()
        advanceUntilIdle()

        assertThat(vm.state.value.period.orderCount).isEqualTo(60)
        assertThat(vm.state.value.rows).hasSize(25)
        val expectedAverage = vm.state.value.period.net.poisha / 60
        assertThat(vm.state.value.period.averagePerOrder().poisha).isEqualTo(expectedAverage)
    }

    @Test
    fun `the cash position arrives without touching the earnings rows`() = runTest {
        val vm = EarningsViewModel(api(), this)
        vm.refresh()
        advanceUntilIdle()
        vm.refreshCash()
        advanceUntilIdle()

        assertThat(vm.state.value.codDue).isEqualTo(Money(185_000))
        assertThat(vm.state.value.rows).hasSize(1)
    }

    @Test
    fun `a failed cash fetch does not erase a shortfall already shown`() = runTest {
        // A shortfall is the one number on this screen the rider must not lose while the
        // network wobbles: it is the money they owe.
        var call = 0
        val vm = EarningsViewModel(
            api(
                cod = {
                    call += 1
                    if (call == 1) ApiResult.Ok(CodPage(duePoisha = 185_000))
                    else ApiResult.Err(ApiError.Transient(503, "busy"))
                },
            ),
            this,
        )
        vm.refreshCash()
        advanceUntilIdle()
        vm.refreshCash()
        advanceUntilIdle()

        assertThat(vm.state.value.codDue).isEqualTo(Money(185_000))
    }

    @Test
    fun `a penalty row still sums into the period and stays visible as its own line`() {
        // The conversion is pure, so it is called directly: a test that had to build a
        // ViewModel and a scope to reach it would be testing the plumbing, not the number.
        val state = earningsStateFrom(
            EarningsPage(
                rows = listOf(row("o-1", delivery = 8_500, penalty = 1_200)),
                orderCount = 1,
            ),
            codDue = null,
        )
        assertThat(state.period.penalties.poisha).isEqualTo(1_200)
        assertThat(state.period.net.poisha).isEqualTo(8_500 + 300 + 250 - 1_200)
        assertThat(state.rows.single().lines.any { it.kind == Earnings.Line.Kind.PENALTY }).isTrue()
    }
}
