package bd.info.undal.app.customer.schedule

import bd.info.undal.app.core.ScheduleSlot
import bd.info.undal.app.customer.data.AddressDraft
import bd.info.undal.app.customer.data.AddressDto
import bd.info.undal.app.customer.data.CartDto
import bd.info.undal.app.customer.data.CartSelectionRequest
import bd.info.undal.app.customer.data.CategoryDto
import bd.info.undal.app.customer.data.OrderDto
import bd.info.undal.app.customer.data.OrderTrackDto
import bd.info.undal.app.customer.data.PlaceRequest
import bd.info.undal.app.customer.data.PlaceResponse
import bd.info.undal.app.customer.data.QuoteDto
import bd.info.undal.app.customer.data.ReviewDto
import bd.info.undal.app.customer.data.ReviewableOrderDto
import bd.info.undal.app.customer.data.StoreCardDto
import bd.info.undal.app.customer.data.StorePageDto
import bd.info.undal.app.customer.data.CustomerApiContract as Contract
import bd.info.undal.app.net.ApiError
import bd.info.undal.app.net.ApiResult
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDateTime
import java.time.ZoneOffset

/**
 * The window picker's state machine, and the two rules that make it trustworthy.
 *
 * Every test drives the clock explicitly — 11:00, 14:30, 17:55 — because the interesting
 * behaviour is at the boundary between "today is still bookable" and "it is not", and a test
 * that used the real clock would assert something different depending on when CI ran.
 */
class ScheduleViewModelTest {

    /* ------------------------------ the picker ------------------------------ */

    @Test
    fun `the picker draws a week before any call has answered`() = runTest {
        val api = FakeSchedule()
        val model = ScheduleViewModel(api, this) { at(11, 0) }

        model.open("o-1")

        // Not one suspension has run yet: the grid is arithmetic on the clock, and a picker
        // that waits for the network to draw is a picker that shows a spinner over nothing.
        assertEquals(8 * 3, model.state.value.slots.size)
        assertEquals(0, api.scheduled)
        assertNull(model.state.value.error)
    }

    @Test
    fun `the soonest window that clears the kitchen's notice is preselected`() = runTest {
        val model = ScheduleViewModel(FakeSchedule(), this) { at(11, 0) }
        model.open("o-1")

        // Lunch is an hour away and `prep_promise` promises three, so the afternoon is the
        // first honest answer — and the button is live without the customer tapping a row.
        val at = at(11, 0)
        assertEquals("Today · Afternoon · 15:00–18:00", model.state.value.chosenOrPreferred(at)!!.label())
        assertTrue(model.state.value.canConfirm(at))
        assertEquals(
            "Today · Afternoon · 15:00–18:00 — in 4 hours",
            model.state.value.summary(at),
        )
    }

    @Test
    fun `a window the kitchen cannot make is refused and stays on screen`() = runTest {
        val model = ScheduleViewModel(FakeSchedule(), this) { at(11, 0) }
        model.open("o-1")
        val lunch = model.state.value.slots.first { it.dayOffset == 0 && it.segment == ScheduleSlot.Segment.LUNCH }

        // Shown, disabled, with the reason — not hidden, which would read as "closed".
        assertFalse(lunch.available)
        assertEquals("Too soon to cook — pick a window at least 3 hours ahead.", lunch.note)

        model.choose(lunch)
        assertNull("a disabled row must not become the choice", model.state.value.chosen)
    }

    @Test
    fun `an order already on a window opens on that window`() = runTest {
        val dinner = at(18, 0)
        val api = FakeSchedule(order = OrderDto(id = "o-1", scheduledFor = iso(dinner)))
        // 09:00, because `0184` only lets a customer move a window while the order sits at
        // `placed` or `confirmed` — by 18:00 the kitchen is cooking and the sheet is closed.
        val model = ScheduleViewModel(api, this) { at(9, 0) }

        model.open("o-1")
        advanceUntilIdle()

        // Changing 19:00 to 20:00 must not require finding 19:00 again in an eight-day grid.
        assertEquals(dinner, model.state.value.chosen!!.startsAtMillis)
        assertTrue(model.state.value.isScheduled)
    }

    @Test
    fun `a failed order read still leaves a usable picker`() = runTest {
        val api = FakeSchedule(orderError = ApiError.Offline("no signal"))
        val model = ScheduleViewModel(api, this) { at(11, 0) }

        model.open("o-1")
        advanceUntilIdle()

        // A customer on a bad connection can still pick a time; the server is the authority
        // on whether the order exists. A retry banner over a perfectly good grid is noise.
        assertEquals(24, model.state.value.slots.size)
        assertNull(model.state.value.error)
        assertTrue(model.state.value.canConfirm(at(11, 0)))
    }

    /* ------------------------------ the booking ----------------------------- */

    @Test
    fun `confirming sends the chosen window as an instant`() = runTest {
        val api = FakeSchedule()
        val model = ScheduleViewModel(api, this) { at(11, 0) }
        model.open("o-1")
        advanceUntilIdle()

        model.confirm()
        advanceUntilIdle()

        // 15:00 in Dhaka is 09:00 UTC. The request carries an absolute instant, so a phone in
        // another timezone books the same window in Dhaka that the customer saw.
        assertEquals("2026-12-05T09:00:00Z", api.lastWhenIso)
        assertEquals(SchedulePhase.PLANNED, model.state.value.phase)
    }

    @Test
    fun `the confirmation quotes the server's release time, not the phone's arithmetic`() = runTest {
        // The kitchen must start at 12:00 to meet the 15:00 window.
        val api = FakeSchedule(releasesAt = iso(at(12, 0)), minutesUntilRelease = 60)
        val model = ScheduleViewModel(api, this) { at(11, 0) }
        model.open("o-1")
        advanceUntilIdle()
        model.confirm()
        advanceUntilIdle()

        assertEquals(
            "Today · Afternoon · 15:00–18:00 — in 4 hours — the kitchen starts at 12:00.",
            model.state.value.confirmation,
        )
    }

    @Test
    fun `a kitchen that started cooking is shown as the sentence the server sent`() = runTest {
        val api = FakeSchedule(
            scheduleError = ApiError.Refused(
                status = 409,
                code = "CONFLICT",
                message = "this order is already preparing and cannot be rescheduled",
            ),
        )
        val model = ScheduleViewModel(api, this) { at(11, 0) }
        model.open("o-1")
        advanceUntilIdle()
        model.confirm()
        advanceUntilIdle()

        // The most likely refusal in the field: the sheet was open when the kitchen began.
        // Swallowing it into "something went wrong" hides the one fact the customer needs.
        assertEquals(SchedulePhase.FAILED, model.state.value.phase)
        assertEquals(
            "this order is already preparing and cannot be rescheduled",
            model.state.value.error,
        )
        assertEquals("Could not book that window. Try again.", model.state.value.blocker(at(11, 0)))
    }

    @Test
    fun `a window that passes while the sheet is open is refused, not silently replaced`() = runTest {
        var clock = at(14, 50)
        val api = FakeSchedule()
        val model = ScheduleViewModel(api, this) { clock }
        model.open("o-1")
        advanceUntilIdle()

        // At ten to three the afternoon is ten minutes away and the kitchen needs three
        // hours, so the picker is already pointing at dinner. The customer picks it.
        val dinner = model.state.value.chosenOrPreferred(at(14, 50))!!
        assertEquals("Today · Dinner · 18:00–22:00", dinner.label())
        model.choose(dinner)

        // Three hours of leaving the sheet open. Dinner has begun, so confirming must refuse
        // — and must NOT quietly book tomorrow's lunch instead. A platform that promises a
        // delivery the customer never asked for is worse than one that says "pick another".
        clock = at(18, 2)
        model.confirm()
        advanceUntilIdle()

        assertEquals(0, api.scheduled)
        assertEquals(SchedulePhase.PLANNING, model.state.value.phase)
        assertEquals(ScheduleSlot.STARTED, model.state.value.error)
        assertNull(model.state.value.chosen)
        // The recommendation is live again, so the next tap has something honest to book.
        assertEquals(
            "Tomorrow · Lunch · 12:00–15:00",
            model.state.value.preferred(at(18, 2))!!.label(),
        )
        assertTrue(model.state.value.canConfirm(at(18, 2)))

        // And that next tap does book it, at the right instant: 12:00 Dhaka is 06:00Z.
        model.confirm()
        advanceUntilIdle()
        assertEquals(1, api.scheduled)
        assertEquals("2026-12-06T06:00:00Z", api.lastWhenIso)
        assertEquals(SchedulePhase.PLANNED, model.state.value.phase)
    }

    @Test
    fun `tapping a row that has just passed says so instead of accepting it`() = runTest {
        var clock = at(11, 0)
        val model = ScheduleViewModel(FakeSchedule(), this) { clock }
        model.open("o-1")
        advanceUntilIdle()
        // Dinner is seven hours out at eleven o'clock, so the row really was drawn open.
        val dinner = model.state.value.slots
            .first { it.dayOffset == 0 && it.segment == ScheduleSlot.Segment.DINNER }
        assertTrue(dinner.available)

        // Seven hours later. The row the customer is looking at says it is bookable; the
        // clock says it began five minutes ago, so `choose` refuses and says which rule.
        clock = at(18, 5)
        model.choose(dinner)

        assertNull(model.state.value.chosen)
        assertEquals(ScheduleSlot.STARTED, model.state.value.error)
        // The grid was rebuilt against the new clock, so the passed row carries its reason.
        val redrawn = model.state.value.slots.first { it.startsAtMillis == dinner.startsAtMillis }
        assertEquals(ScheduleSlot.STARTED, model.state.value.reason(redrawn, at(18, 5)))
    }

    @Test
    fun `a row still to come but inside the kitchen's notice is refused with the notice sentence`() = runTest {
        var clock = at(11, 0)
        val model = ScheduleViewModel(FakeSchedule(), this) { clock }
        model.open("o-1")
        advanceUntilIdle()
        // The afternoon is four hours out, so it clears the three-hour lead and is open.
        val afternoon = model.state.value.slots
            .first { it.dayOffset == 0 && it.segment == ScheduleSlot.Segment.AFTERNOON }
        assertTrue(afternoon.available)

        // Two hours later it is two hours out: not passed, but no longer cookable. The two
        // refusals must not wear one message — "that window has passed" would be a lie.
        clock = at(13, 0)
        model.choose(afternoon)

        assertNull(model.state.value.chosen)
        assertEquals(
            "Too soon to cook — pick a window at least 3 hours ahead.",
            model.state.value.error,
        )
    }

    @Test
    fun `a sheet left open closes the window it was offering`() = runTest {
        var clock = at(17, 50)
        val model = ScheduleViewModel(FakeSchedule(), this) { clock }
        model.open("o-1")
        advanceUntilIdle()

        val open = at(17, 50)
        // Nothing today clears the three-hour lead from ten to six; the recommendation is
        // already tomorrow's lunch, and the button is rightly live for it.
        assertEquals("Tomorrow · Lunch · 12:00–15:00", model.state.value.preferred(open)!!.label())
        assertTrue(model.state.value.canConfirm(open))

        // Ten minutes later the dinner window has begun. The screen keeps ticking, so the
        // recommendation moves to tomorrow's lunch rather than standing on a window that is
        // gone — availability is a question about now, not about when the grid was drawn.
        // 18:10 and not 18:00: the grace is a full minute, and a test that lands inside it
        // is asserting on the skew tolerance rather than on the rule.
        clock = at(18, 10)
        val later = at(18, 10)
        assertEquals("Tomorrow · Lunch · 12:00–15:00", model.state.value.preferred(later)!!.label())

        // And the window the sheet *was* offering is now refused against the same clock, which
        // is the answer the button's enabled state is drawn from.
        val dinner = model.state.value.slots.first { it.startsAtMillis == at(18, 0) }
        assertEquals(ScheduleSlot.STARTED, model.state.value.reason(dinner, later))
        assertTrue(model.state.value.slots.none { it.available && it.startsAtMillis == at(18, 0) })
    }

    /* --------------------------- as soon as possible ------------------------ */

    @Test
    fun `clearing the window sends null, which is a real instruction`() = runTest {
        val api = FakeSchedule(order = OrderDto(id = "o-1", scheduledFor = iso(at(18, 0))))
        val model = ScheduleViewModel(api, this) { at(9, 0) }
        model.open("o-1")
        advanceUntilIdle()

        model.asSoonAsPossible()
        advanceUntilIdle()

        // `0184` distinguishes "null" from "unchanged": a customer who scheduled by mistake
        // must be able to undo it without cancelling the order.
        assertEquals(1, api.scheduled)
        assertNull(api.lastWhenIso)
        assertEquals(
            "Back to as soon as possible. The kitchen will start when the order comes in.",
            model.state.value.confirmation,
        )
        assertNull(model.state.value.releasesAtMillis)
    }

    @Test
    fun `a second confirm while one is in flight is ignored`() = runTest {
        val api = FakeSchedule()
        val model = ScheduleViewModel(api, this) { at(11, 0) }
        model.open("o-1")
        advanceUntilIdle()

        // Two taps on a slow connection must not be two bookings.
        model.confirm()
        model.confirm()
        advanceUntilIdle()

        assertEquals(1, api.scheduled)
    }

    @Test
    fun `a failure can be dismissed so a retry does not re-read it`() = runTest {
        val api = FakeSchedule(scheduleError = ApiError.Transient(503, "unavailable"))
        val model = ScheduleViewModel(api, this) { at(11, 0) }
        model.open("o-1")
        advanceUntilIdle()
        model.confirm()
        advanceUntilIdle()

        assertEquals("We could not reach Undal. Try again in a moment.", model.state.value.error)
        model.dismissError()
        assertNull(model.state.value.error)
    }

    /* -------------------------------- helpers ------------------------------- */

    /** A Dhaka wall-clock time on the fixture's fixed day, as epoch millis. */
    private fun at(hour: Int, minute: Int): Long =
        LocalDateTime.of(2026, 12, 5, hour, minute)
            .toInstant(ZoneOffset.ofHours(6))
            .toEpochMilli()

    /** The ISO form the Worker sends: UTC, with a `Z`. */
    private fun iso(millis: Long): String =
        java.time.Instant.ofEpochMilli(millis).toString()

    /**
     * A contract whose every method throws except the three this screen calls.
     *
     * Same discipline as `ChatViewModelTest`'s fake: a test that forgets a stub fails naming
     * the call, rather than reading a default that happens to look plausible.
     */
    private class FakeSchedule(
        private val order: OrderDto? = null,
        private val orderError: ApiError? = null,
        private val releasesAt: String? = null,
        private val minutesUntilRelease: Int = 0,
        private val scheduleError: ApiError? = null,
    ) : Contract {

        var scheduled: Int = 0
            private set
        var lastWhenIso: String? = null
            private set

        override suspend fun schedule(
            orderId: String,
            whenIso: String?,
        ): ApiResult<ScheduleAnswerDto> {
            scheduled++
            lastWhenIso = whenIso
            val failure = scheduleError
            if (failure != null) return ApiResult.Err(failure)
            return ApiResult.Ok(
                ScheduleAnswerDto(
                    order = ScheduledOrderDto(
                        id = orderId,
                        status = "placed",
                        scheduledFor = whenIso,
                    ),
                    releasesAt = releasesAt,
                    minutesUntilRelease = minutesUntilRelease,
                ),
            )
        }

        override suspend fun order(orderId: String): ApiResult<OrderDto> {
            val failure = orderError
            if (failure != null) return ApiResult.Err(failure)
            return ApiResult.Ok(order ?: OrderDto(id = orderId))
        }

        override suspend fun categories(): ApiResult<List<CategoryDto>> = stub("categories")

        override suspend fun stores(
            categoryId: String?,
            query: String?,
        ): ApiResult<List<StoreCardDto>> = stub("stores")

        override suspend fun storePage(storeId: String): ApiResult<StorePageDto> = stub("storePage")
        override suspend fun cart(): ApiResult<CartDto> = stub("cart")

        override suspend fun setItem(
            itemId: String,
            qty: Int,
            variantId: String?,
            selections: List<CartSelectionRequest>?,
            note: String?,
        ): ApiResult<CartDto> = stub("setItem")

        override suspend fun setLineNote(lineId: String, note: String?): ApiResult<CartDto> =
            stub("setLineNote")

        override suspend fun clearCart(): ApiResult<CartDto> = stub("clearCart")

        override suspend fun quote(addressId: String, promoId: String?): ApiResult<QuoteDto> =
            stub("quote")

        override suspend fun place(request: PlaceRequest): ApiResult<PlaceResponse> = stub("place")
        override suspend fun orders(): ApiResult<List<OrderDto>> = stub("orders")
        override suspend fun track(orderId: String): ApiResult<OrderTrackDto> = stub("track")
        override suspend fun addresses(): ApiResult<List<AddressDto>> = stub("addresses")
        override suspend fun addAddress(draft: AddressDraft): ApiResult<AddressDto> = stub("addAddress")
        override suspend fun makeDefault(addressId: String): ApiResult<AddressDto> = stub("makeDefault")

        override suspend fun reviewable(): ApiResult<List<ReviewableOrderDto>> = stub("reviewable")

        override suspend fun review(orderId: String, stars: Int, text: String): ApiResult<ReviewDto> =
            stub("review")

        override suspend fun reviewFor(orderId: String): ApiResult<ReviewDto?> = stub("reviewFor")

        override suspend fun inbox(): ApiResult<List<bd.info.undal.app.customer.data.InboxEntryDto>> =
            stub("inbox")

        override suspend fun thread(
            orderId: String,
        ): ApiResult<bd.info.undal.app.customer.chat.ThreadViewDto> = stub("thread")

        override suspend fun say(
            orderId: String,
            body: String,
            clientToken: String,
            quickKey: String?,
        ): ApiResult<bd.info.undal.app.customer.chat.SendMessageResult> = stub("say")

        override suspend fun threads(): ApiResult<List<bd.info.undal.app.customer.chat.InboxEntry>> =
            stub("threads")

        override suspend fun unreadMessages(): ApiResult<Int> = stub("unreadMessages")
        override suspend fun quickReplies(): ApiResult<List<bd.info.undal.app.customer.chat.QuickReply>> =
            stub("quickReplies")

        override suspend fun markThreadRead(orderId: String): ApiResult<Int> = stub("markThreadRead")

        override suspend fun substitutions(
            orderId: String,
        ): ApiResult<bd.info.undal.app.customer.substitution.SubstitutionsView> = stub("substitutions")

        override suspend fun acceptSubstitution(
            offerId: String,
            note: String?,
        ): ApiResult<bd.info.undal.app.customer.substitution.SubstitutionAnswerDto> =
            stub("acceptSubstitution")

        override suspend fun declineSubstitution(
            offerId: String,
            note: String?,
        ): ApiResult<bd.info.undal.app.customer.substitution.SubstitutionAnswerDto> =
            stub("declineSubstitution")

        override suspend fun referralCard(): ApiResult<bd.info.undal.app.customer.invite.ReferralCardDto> =
            stub("referralCard")

        override suspend fun pendingInvitations(): ApiResult<bd.info.undal.app.customer.invite.PendingInvitationsView> =
            stub("pendingInvitations")

        override suspend fun streak(): ApiResult<bd.info.undal.app.customer.invite.StreakDto> =
            stub("streak")

        override suspend fun redeemInvitation(
            rawCode: String,
        ): ApiResult<bd.info.undal.app.customer.invite.RedeemResult> = stub("redeemInvitation")

        override suspend fun resolveVoucher(
            storeId: String,
            code: String,
            subtotalPoisha: Long,
        ): ApiResult<bd.info.undal.app.customer.data.VoucherDto> = stub("resolveVoucher")

        override suspend fun shopVouchers(
            storeId: String,
            subtotalPoisha: Long,
        ): ApiResult<bd.info.undal.app.customer.data.VoucherList> = stub("shopVouchers")

        override suspend fun reserveVoucher(
            storeId: String,
            promoId: String,
            subtotalPoisha: Long,
        ): ApiResult<bd.info.undal.app.customer.data.ReservationDto> = stub("reserveVoucher")

        override suspend fun settleVoucher(
            orderId: String,
        ): ApiResult<bd.info.undal.app.customer.data.SettleResult> = stub("settleVoucher")

        private fun <T> stub(name: String): ApiResult<T> =
            throw IllegalStateException("$name was not stubbed for this test")
    }
}
