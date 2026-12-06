package bd.info.undal.app

import bd.info.undal.app.core.Money
import bd.info.undal.app.net.ApiError
import bd.info.undal.app.net.ApiResult
import bd.info.undal.app.rider.data.AcceptResponse
import bd.info.undal.app.rider.data.CodPage
import bd.info.undal.app.rider.data.EarningsPage
import bd.info.undal.app.rider.data.EndShiftResponse
import bd.info.undal.app.rider.data.OfferDto
import bd.info.undal.app.rider.data.PickupResponse
import bd.info.undal.app.rider.data.PurgeResponse
import bd.info.undal.app.rider.data.RejectResponse
import bd.info.undal.app.rider.data.RemitResponse
import bd.info.undal.app.rider.data.RiderApiContract
import bd.info.undal.app.rider.data.BookingDto
import bd.info.undal.app.rider.data.DropoffDto
import bd.info.undal.app.rider.data.PinCheckDto
import bd.info.undal.app.rider.data.ProofFiledDto
import bd.info.undal.app.rider.data.ProofRequest
import bd.info.undal.app.rider.data.ProofRulesDto
import bd.info.undal.app.rider.data.ShiftSlotsPage
import bd.info.undal.app.rider.data.ShiftResponse
import bd.info.undal.app.rider.pickup.PickupPhase
import bd.info.undal.app.rider.pickup.PickupViewModel
import bd.info.undal.app.rider.pickup.RemitPhase
import bd.info.undal.app.rider.pickup.RemitViewModel
import bd.info.undal.app.rider.pickup.fromTaka
import bd.info.undal.app.rider.pickup.normalise
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import org.junit.Test

/**
 * The two flows that move money and custody: the QR handshake and the cash handover.
 *
 * Both are written around the refusals, because the success path is the easy half. A QR
 * consumed twice, a code for the wrong bag, a shortfall the rider did not notice — each of
 * those is a support ticket if the screen does not say the right thing at the moment it
 * happens.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class PickupRemitTest {

    private fun api(
        verify: suspend (String, String) -> ApiResult<PickupResponse> = { _, _ ->
            ApiResult.Ok(PickupResponse(ok = true, orderId = "order-1"))
        },
        cod: suspend () -> ApiResult<CodPage> = { ApiResult.Ok(CodPage(shiftId = "shift-1", duePoisha = 185_000)) },
        remit: suspend (String, Long, String) -> ApiResult<RemitResponse> = { _, _, _ ->
            ApiResult.Ok(RemitResponse(ok = true, id = "rem-1", duePoisha = 0))
        },
    ): RiderApiContract = object : RiderApiContract {
        override suspend fun offerOrNothing(): ApiResult<OfferDto?> = ApiResult.Ok(null)
        override suspend fun accept(assignmentId: String): ApiResult<AcceptResponse> =
            ApiResult.Ok(AcceptResponse())
        override suspend fun reject(assignmentId: String, reason: String): ApiResult<RejectResponse> =
            ApiResult.Ok(RejectResponse())
        override suspend fun goOnline(): ApiResult<ShiftResponse> = ApiResult.Ok(ShiftResponse())
        override suspend fun goOffline(): ApiResult<PurgeResponse> = ApiResult.Ok(PurgeResponse())
        override suspend fun endShift(): ApiResult<EndShiftResponse> = ApiResult.Ok(EndShiftResponse())
        override suspend fun earnings(): ApiResult<EarningsPage> = ApiResult.Ok(EarningsPage())
        override suspend fun cod(): ApiResult<CodPage> = cod()
        override suspend fun verifyPickup(orderId: String, qrToken: String): ApiResult<PickupResponse> =
            verify(orderId, qrToken)
        override suspend fun remit(shiftId: String, amountPoisha: Long, note: String): ApiResult<RemitResponse> =
            remit(shiftId, amountPoisha, note)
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
     * A code of the shape `mintQrToken` actually produces (R7).
     *
     * 20 characters, upper-case, and from the alphabet that omits `i`, `l`, `o`, `0` and `1`
     * because a human reads this aloud at a counter. The first draft of this fixture was 19
     * characters — it spelt the alphabet straight through and dropped the second `p` — so
     * every test around it was exercising the length refusal instead of the flow.
     */
    private val token = "ABCDEFGHJKMNPQRSTUVW"

    /* ---------------------------------------------------------------- pickup */

    @Test
    fun `a scanned token is verified against the order`() = runTest {
        var seen: Pair<String, String>? = null
        val vm = PickupViewModel(
            api(verify = { order, code ->
                seen = order to code
                ApiResult.Ok(PickupResponse(ok = true, orderId = order))
            }),
            this,
        )
        vm.bind("order-1")
        vm.submit(token)
        advanceUntilIdle()

        assertThat(seen).isEqualTo("order-1" to token)
        assertThat(vm.state.value.phase).isEqualTo(PickupPhase.VERIFIED)
        assertThat(vm.state.value.confirmedOrder).isEqualTo("order-1")
    }

    @Test
    fun `a lower-case code with spaces is the same code`() = runTest {
        var seen = ""
        val vm = PickupViewModel(
            api(verify = { _, code ->
                seen = code
                ApiResult.Ok(PickupResponse(ok = true, orderId = "order-1"))
            }),
            this,
        )
        vm.bind("order-1")
        // A pasted lower-case code with spaces — four groups of five, as the receipt prints
        // it — is the same twenty characters after normalisation.
        vm.submit("abcde fghjk mnpqr stuvw")
        advanceUntilIdle()

        // The QR is upper-case and the alphabet has no lowercase to confuse; a rider typing
        // the code on a keyboard will use either, and a space from a paste is not an error.
        assertThat(seen).isEqualTo(token)
        assertThat(normalise(" abc def ")).isEqualTo("ABCDEF")
    }

    @Test
    fun `a short code is refused locally, without a request`() = runTest {
        var called = false
        val vm = PickupViewModel(
            api(verify = { _, _ ->
                called = true
                ApiResult.Ok(PickupResponse(ok = true))
            }),
            this,
        )
        vm.bind("order-1")
        vm.submit("ABC")
        advanceUntilIdle()

        assertThat(called).isFalse()
        assertThat(vm.state.value.phase).isEqualTo(PickupPhase.REFUSED)
        assertThat(vm.state.value.message).contains("3 characters")
    }

    @Test
    fun `a consumed token says so, and says what to check`() = runTest {
        val vm = PickupViewModel(
            api(verify = { _, _ -> ApiResult.Ok(PickupResponse(ok = false, reason = "CONSUMED")) }),
            this,
        )
        vm.bind("order-1")
        vm.submit(token)
        advanceUntilIdle()

        assertThat(vm.state.value.phase).isEqualTo(PickupPhase.REFUSED)
        assertThat(vm.state.value.message).contains("already marked picked up")
        // Still refused, but the token stays on screen so it can be corrected by hand.
        assertThat(vm.state.value.token).isEqualTo(token)
    }

    @Test
    fun `a code for another order tells the rider to look at the bag`() = runTest {
        val vm = PickupViewModel(
            api(verify = { _, _ -> ApiResult.Ok(PickupResponse(ok = false, reason = "MISMATCH")) }),
            this,
        )
        vm.bind("order-1")
        vm.submit(token)
        advanceUntilIdle()

        // "Invalid code" would waste a minute at every counter with more than one bag.
        assertThat(vm.state.value.message).contains("different order")
    }

    @Test
    fun `an offline scan is retryable and does not consume the token`() = runTest {
        val vm = PickupViewModel(
            api(verify = { _, _ -> ApiResult.Err(ApiError.Offline("no route")) }),
            this,
        )
        vm.bind("order-1")
        vm.submit(token)
        advanceUntilIdle()

        assertThat(vm.state.value.phase).isEqualTo(PickupPhase.OFFLINE)
        assertThat(vm.state.value.retryable).isTrue()
        // The critical sentence: the rider must not be sent to the vendor for a new code.
        assertThat(vm.state.value.message).contains("still valid")
    }

    @Test
    fun `opening the screen without an order does not send a request the Worker will refuse`() = runTest {
        var called = false
        val vm = PickupViewModel(
            api(verify = { _, _ ->
                called = true
                ApiResult.Ok(PickupResponse())
            }),
            this,
        )
        vm.submit(token)
        advanceUntilIdle()

        assertThat(called).isFalse()
        assertThat(vm.state.value.message).contains("Open this from an order")
    }

    /* ----------------------------------------------------------------- remit */

    @Test
    fun `the expected cash is loaded from the shift`() = runTest {
        val vm = RemitViewModel(api(), this)
        vm.load("shift-1")
        advanceUntilIdle()

        assertThat(vm.state.value.phase).isEqualTo(RemitPhase.READY)
        assertThat(vm.state.value.expected).isEqualTo(Money(185_000))
    }

    @Test
    fun `typing an amount reconciles it live against the expected cash`() = runTest {
        val vm = RemitViewModel(api(), this)
        vm.load("shift-1")
        advanceUntilIdle()
        vm.onAmountChange("1800")
        advanceUntilIdle()

        val check = vm.state.value.check
        assertThat(check).isNotNull()
        assertThat(check!!.shortfall).isEqualTo(Money(5_000))
        assertThat(check.needsExplanation).isTrue()
    }

    @Test
    fun `a shortfall without a note is refused before it reaches the network`() = runTest {
        var submitted = false
        val vm = RemitViewModel(
            api(remit = { _, _, _ ->
                submitted = true
                ApiResult.Ok(RemitResponse(duePoisha = 0))
            }),
            this,
        )
        vm.load("shift-1")
        advanceUntilIdle()
        vm.onAmountChange("1800")
        vm.submit()
        advanceUntilIdle()

        assertThat(submitted).isFalse()
        assertThat(vm.state.value.phase).isEqualTo(RemitPhase.REFUSED)
        assertThat(vm.state.value.message).contains("৳50")
        assertThat(vm.state.value.message).contains("short")
    }

    @Test
    fun `an excess also needs a note, because it is someone else's money`() = runTest {
        val vm = RemitViewModel(api(), this)
        vm.load("shift-1")
        advanceUntilIdle()
        vm.onAmountChange("1900")
        vm.submit()
        advanceUntilIdle()

        assertThat(vm.state.value.phase).isEqualTo(RemitPhase.REFUSED)
        assertThat(vm.state.value.message).contains("more than expected")
    }

    @Test
    fun `a balanced amount submits without a note`() = runTest {
        var amount = 0L
        val vm = RemitViewModel(
            api(remit = { _, poisha, _ ->
                amount = poisha
                ApiResult.Ok(RemitResponse(duePoisha = 0))
            }),
            this,
        )
        vm.load("shift-1")
        advanceUntilIdle()
        vm.onAmountChange("1850")
        vm.submit()
        advanceUntilIdle()

        assertThat(amount).isEqualTo(185_000)
        assertThat(vm.state.value.phase).isEqualTo(RemitPhase.SUBMITTED)
        assertThat(vm.state.value.message).contains("owe nothing")
    }

    @Test
    fun `a partial handover reports what is still due`() = runTest {
        val vm = RemitViewModel(
            api(remit = { _, _, _ -> ApiResult.Ok(RemitResponse(duePoisha = 50_000)) }),
            this,
        )
        vm.load("shift-1")
        advanceUntilIdle()
        vm.onAmountChange("1350")
        vm.onNoteChange("handed over at the hub")
        vm.submit()
        advanceUntilIdle()

        assertThat(vm.state.value.phase).isEqualTo(RemitPhase.SUBMITTED)
        assertThat(vm.state.value.remainingDue).isEqualTo(Money(50_000))
        assertThat(vm.state.value.message).contains("৳500")
    }

    @Test
    fun `an offline submission says nothing was submitted, because nothing was`() = runTest {
        val vm = RemitViewModel(
            api(remit = { _, _, _ -> ApiResult.Err(ApiError.Transient(503, "busy")) }),
            this,
        )
        vm.load("shift-1")
        advanceUntilIdle()
        vm.onAmountChange("1850")
        vm.submit()
        advanceUntilIdle()

        assertThat(vm.state.value.phase).isEqualTo(RemitPhase.OFFLINE)
        // Retrying a remittance is safe only because the server dedupes on the shift and
        // the rider is told so; "may have gone through" is not a sentence to leave out.
        assertThat(vm.state.value.message).contains("nothing was submitted")
    }

    @Test
    fun `a zero amount is refused, and so is an empty one`() = runTest {
        val vm = RemitViewModel(api(), this)
        vm.load("shift-1")
        advanceUntilIdle()
        vm.onAmountChange("0")
        vm.submit()
        advanceUntilIdle()
        assertThat(vm.state.value.message).contains("cannot be zero")

        vm.onAmountChange("")
        vm.submit()
        advanceUntilIdle()
        assertThat(vm.state.value.message).contains("Enter the amount")
    }

    @Test
    fun `taka are parsed from a string, not from a double`() {
        // The whole point of the parser: "1850.555" is not money and must not become one.
        assertThat(Money.fromTaka("1850")).isEqualTo(Money(185_000))
        assertThat(Money.fromTaka("1850.5")).isEqualTo(Money(185_050))
        assertThat(Money.fromTaka("1850.50")).isEqualTo(Money(185_050))
        assertThat(Money.fromTaka(".5")).isEqualTo(Money(50))
        assertThat(Money.fromTaka("1850.555")).isNull()
        assertThat(Money.fromTaka("18.5.0")).isNull()
        assertThat(Money.fromTaka("")).isNull()
        assertThat(Money.fromTaka("abc")).isNull()
    }

    @Test
    fun `a half-typed decimal does not become a zero`() = runTest {
        val vm = RemitViewModel(api(), this)
        vm.load("shift-1")
        advanceUntilIdle()
        // The rider has typed "1850." — the field keeps the string and the check waits.
        vm.onAmountChange("1850.")
        assertThat(vm.state.value.amountInput).isEqualTo("1850.")
        assertThat(vm.state.value.check).isNotNull()

        vm.onAmountChange(".")
        assertThat(vm.state.value.check).isNull()
    }

    @Test
    fun `a note is capped so it cannot become a paragraph`() = runTest {
        val vm = RemitViewModel(api(), this)
        vm.onNoteChange("x".repeat(500))
        assertThat(vm.state.value.note).hasLength(200)
    }
}
