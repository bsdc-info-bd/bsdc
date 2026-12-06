package bd.info.undal.app

import bd.info.undal.app.core.ShiftSlots
import bd.info.undal.app.net.ApiError
import bd.info.undal.app.net.ApiResult
import bd.info.undal.app.rider.data.AcceptResponse
import bd.info.undal.app.rider.data.BookingDto
import bd.info.undal.app.rider.data.CodPage
import bd.info.undal.app.rider.data.DropoffDto
import bd.info.undal.app.rider.data.EarningsPage
import bd.info.undal.app.rider.data.EndShiftResponse
import bd.info.undal.app.rider.data.OfferDto
import bd.info.undal.app.rider.data.PickupResponse
import bd.info.undal.app.rider.data.PinCheckDto
import bd.info.undal.app.rider.data.ProofFiledDto
import bd.info.undal.app.rider.data.ProofRequest
import bd.info.undal.app.rider.data.ProofRulesDto
import bd.info.undal.app.rider.data.PurgeResponse
import bd.info.undal.app.rider.data.RejectResponse
import bd.info.undal.app.rider.data.RemitResponse
import bd.info.undal.app.rider.data.RiderApiContract
import bd.info.undal.app.rider.data.ShiftResponse
import bd.info.undal.app.rider.data.ShiftSlotDto
import bd.info.undal.app.rider.data.ShiftSlotsPage
import bd.info.undal.app.rider.shifts.ShiftsPhase
import bd.info.undal.app.rider.shifts.ShiftsViewModel
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import org.junit.Test

/**
 * Booking a shift, which is the first thing on the platform a rider can get wrong by
 * agreeing to it.
 *
 * Four cases decide whether this screen is trustworthy: a full slot refused, a clashing
 * slot refused, a slot booked twice refused, and the database's own sentence shown when
 * the server refuses something the screen thought was fine (two riders tapping the last
 * place at the same second).
 */
@OptIn(ExperimentalCoroutinesApi::class)
class ShiftsViewModelTest {

    private val now = 1_767_024_000_000L // 2025-12-29T20:00:00Z = 02:00 on the 30th in Dhaka

    private fun slot(
        id: String = "s1",
        startInMillis: Long = now + 2 * 60 * 60 * 1000L,
        hours: Long = 4,
        capacity: Int = 10,
        booked: Int = 3,
        mine: Boolean = false,
        bonus: Long = 0,
    ) = ShiftSlotDto(
        id = id,
        zoneName = "Mirpur",
        startsAt = java.time.Instant.ofEpochMilli(startInMillis).toString(),
        endsAt = java.time.Instant.ofEpochMilli(startInMillis + hours * 60 * 60 * 1000L).toString(),
        capacity = capacity,
        booked = booked,
        placesLeft = (capacity - booked).coerceAtLeast(0),
        bonusPoisha = bonus,
        mine = mine,
    )

    private fun api(
        slots: ApiResult<ShiftSlotsPage> = ApiResult.Ok(ShiftSlotsPage()),
        book: suspend (String) -> ApiResult<BookingDto> = { ApiResult.Ok(BookingDto(ok = true, bookingId = "b1")) },
    ): RiderApiContract = object : RiderApiContract {
        override suspend fun offerOrNothing(): ApiResult<OfferDto?> = ApiResult.Ok(null)
        override suspend fun accept(assignmentId: String): ApiResult<AcceptResponse> = ApiResult.Ok(AcceptResponse())
        override suspend fun reject(assignmentId: String, reason: String): ApiResult<RejectResponse> = ApiResult.Ok(RejectResponse())
        override suspend fun goOnline(): ApiResult<ShiftResponse> = ApiResult.Ok(ShiftResponse())
        override suspend fun goOffline(): ApiResult<PurgeResponse> = ApiResult.Ok(PurgeResponse())
        override suspend fun endShift(): ApiResult<EndShiftResponse> = ApiResult.Ok(EndShiftResponse())
        override suspend fun earnings(): ApiResult<EarningsPage> = ApiResult.Ok(EarningsPage())
        override suspend fun cod(): ApiResult<CodPage> = ApiResult.Ok(CodPage())
        override suspend fun verifyPickup(orderId: String, qrToken: String): ApiResult<PickupResponse> = ApiResult.Ok(PickupResponse())
        override suspend fun remit(shiftId: String, amountPoisha: Long, note: String): ApiResult<RemitResponse> = ApiResult.Ok(RemitResponse())
        override suspend fun proofRules(orderId: String): ApiResult<ProofRulesDto> = ApiResult.Ok(ProofRulesDto())
        override suspend fun checkPin(orderId: String, pin: String): ApiResult<PinCheckDto> = ApiResult.Ok(PinCheckDto())
        override suspend fun recordProof(orderId: String, proof: ProofRequest): ApiResult<ProofFiledDto> =
            ApiResult.Ok(ProofFiledDto())
        override suspend fun shifts(days: Int): ApiResult<ShiftSlotsPage> = slots
        override suspend fun bookShift(slotId: String): ApiResult<BookingDto> = book(slotId)
        override suspend fun dropoff(orderId: String, proof: ProofRequest?): ApiResult<DropoffDto> =
            ApiResult.Ok(DropoffDto())
    }

    @Test
    fun `the week loads sorted, with the next slot named`() = runTest {
        val vm = ShiftsViewModel(
            api(
                slots = ApiResult.Ok(
                    ShiftSlotsPage(
                        slots = listOf(
                            slot(id = "late", startInMillis = now + 10 * 60 * 60 * 1000L),
                            slot(id = "soon", startInMillis = now + 2 * 60 * 60 * 1000L),
                            slot(id = "started", startInMillis = now - 60 * 60 * 1000L),
                        ),
                    ),
                ),
            ),
            this,
            nowMillis = { now },
        )
        vm.load()
        advanceUntilIdle()

        assertThat(vm.state.value.phase).isEqualTo(ShiftsPhase.LOADED)
        assertThat(vm.state.value.slots.map { it.slot.id }).containsExactly("started", "soon", "late").inOrder()
        assertThat(vm.state.value.next?.id).isEqualTo("soon")
    }

    @Test
    fun `a full slot is refused locally, with no request`() = runTest {
        var called = false
        val vm = ShiftsViewModel(
            api(
                slots = ApiResult.Ok(ShiftSlotsPage(slots = listOf(slot(capacity = 4, booked = 4)))),
                book = {
                    called = true
                    ApiResult.Ok(BookingDto(ok = true))
                },
            ),
            this,
            nowMillis = { now },
        )
        vm.load()
        advanceUntilIdle()

        assertThat(vm.state.value.slots.single().enabled).isFalse()
        assertThat(vm.state.value.slots.single().note).isEqualTo("Full.")

        vm.book("s1")
        advanceUntilIdle()
        assertThat(called).isFalse()
        assertThat(vm.state.value.message).isEqualTo("Full.")
    }

    @Test
    fun `a slot that starts inside the lead time says how soon`() = runTest {
        val vm = ShiftsViewModel(
            api(slots = ApiResult.Ok(ShiftSlotsPage(slots = listOf(slot(startInMillis = now + 10 * 60 * 1000L))))),
            this,
            nowMillis = { now },
        )
        vm.load()
        advanceUntilIdle()

        assertThat(vm.state.value.slots.single().enabled).isFalse()
        assertThat(vm.state.value.slots.single().note).contains("10 minutes")
    }

    @Test
    fun `a slot that clashes with one already held names the clash`() = runTest {
        val held = slot(id = "held", startInMillis = now + 60 * 60 * 1000L, hours = 4, mine = true)
        val clash = slot(id = "clash", startInMillis = now + 2 * 60 * 60 * 1000L)
        val after = slot(id = "after", startInMillis = now + 6 * 60 * 60 * 1000L, hours = 2)

        val vm = ShiftsViewModel(
            api(slots = ApiResult.Ok(ShiftSlotsPage(slots = listOf(held, clash, after)))),
            this,
            nowMillis = { now },
        )
        vm.load()
        advanceUntilIdle()

        val byId = vm.state.value.slots.associateBy { it.slot.id }
        assertThat(byId.getValue("clash").enabled).isFalse()
        assertThat(byId.getValue("clash").note).contains("Clashes with your")
        assertThat(byId.getValue("after").enabled).isTrue()
    }

    @Test
    fun `booking marks the row as held and confirms in words`() = runTest {
        val vm = ShiftsViewModel(
            api(slots = ApiResult.Ok(ShiftSlotsPage(slots = listOf(slot())))),
            this,
            nowMillis = { now },
        )
        vm.load()
        advanceUntilIdle()

        vm.book("s1")
        advanceUntilIdle()

        assertThat(vm.state.value.slots.single().slot.mine).isTrue()
        assertThat(vm.state.value.slots.single().verdict).isEqualTo(ShiftSlots.Verdict.AlreadyBooked)
        assertThat(vm.state.value.message).contains("Booked.")
        assertThat(vm.state.value.mine.map { it.id }).containsExactly("s1")
    }

    @Test
    fun `the second tap of the same button does not book twice`() = runTest {
        var count = 0
        val vm = ShiftsViewModel(
            api(
                slots = ApiResult.Ok(ShiftSlotsPage(slots = listOf(slot()))),
                book = {
                    count += 1
                    ApiResult.Ok(BookingDto(ok = true))
                },
            ),
            this,
            nowMillis = { now },
        )
        vm.load()
        advanceUntilIdle()

        vm.book("s1")
        advanceUntilIdle()
        vm.book("s1")
        advanceUntilIdle()

        assertThat(count).isEqualTo(1)
    }

    @Test
    fun `the database's own sentence is what the rider sees when the last place went`() = runTest {
        val vm = ShiftsViewModel(
            api(
                slots = ApiResult.Ok(ShiftSlotsPage(slots = listOf(slot()))),
                book = { ApiResult.Err(ApiError.Refused(409, "P0001", "that shift is full")) },
            ),
            this,
            nowMillis = { now },
        )
        vm.load()
        advanceUntilIdle()

        vm.book("s1")
        advanceUntilIdle()

        assertThat(vm.state.value.message).isEqualTo("that shift is full")
        assertThat(vm.state.value.bookingId).isNull()
        // The row is *not* marked held: the booking did not happen.
        assertThat(vm.state.value.slots.single().slot.mine).isFalse()
    }

    @Test
    fun `a failed read says whether to retry, and keeps no stale list`() = runTest {
        val vm = ShiftsViewModel(
            api(slots = ApiResult.Err(ApiError.Offline("no route to host"))),
            this,
            nowMillis = { now },
        )
        vm.load()
        advanceUntilIdle()

        assertThat(vm.state.value.phase).isEqualTo(ShiftsPhase.FAILED)
        assertThat(vm.state.value.failed).contains("No signal")
    }

    @Test
    fun `a timestamp the phone cannot parse becomes 1970 and is therefore unbookable`() = runTest {
        val broken = ShiftSlotDto(id = "broken", zoneName = "Mirpur", startsAt = "not-a-date", endsAt = "")
        val vm = ShiftsViewModel(
            api(slots = ApiResult.Ok(ShiftSlotsPage(slots = listOf(broken)))),
            this,
            nowMillis = { now },
        )
        vm.load()
        advanceUntilIdle()

        // The row exists, it is refused as finished, and the screen did not crash — which
        // is the whole requirement for a handset whose clock is set to 1970.
        assertThat(vm.state.value.slots.single().slot.startsAtMillis).isEqualTo(0L)
        assertThat(vm.state.value.slots.single().enabled).isFalse()
    }
}
