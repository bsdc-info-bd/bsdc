package bd.info.undal.app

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
import bd.info.undal.app.rider.data.ShiftSlotsPage
import bd.info.undal.app.rider.dropoff.DropoffPhase
import bd.info.undal.app.rider.dropoff.DropoffViewModel
import bd.info.undal.app.core.DeliveryProof
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import org.junit.Test

/**
 * The end of a delivery, where each branch is a door somebody stood at.
 *
 * Six refusals and one success, and every refusal is tested because every refusal is a
 * real Tuesday: the ৳4,000 order with the wrong PIN, the mistyped fourth digit, the
 * leave-at with no photo, the swipe that stopped at 80%, the proof the database refused,
 * and the flat with no signal.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class DropoffViewModelTest {

    private fun rules(
        total: Long = 15_000,
        pin: Boolean = false,
        photo: Boolean = false,
        allowed: List<String> = listOf("photo", "signature", "none"),
    ) = ProofRulesDto(
        orderId = "order-1",
        totalPoisha = total,
        pinRequired = pin,
        photoRequired = photo,
        allowed = allowed,
    )

    private fun api(
        rules: ApiResult<ProofRulesDto> = ApiResult.Ok(rules()),
        pin: suspend (String) -> ApiResult<PinCheckDto> = { ApiResult.Ok(PinCheckDto(ok = true)) },
        dropoff: suspend (ProofRequest?) -> ApiResult<DropoffDto> = {
            ApiResult.Ok(
                DropoffDto(
                    ok = true,
                    status = "delivered",
                    codCollectedPoisha = 18_500,
                    riderPaidPoisha = 4_360,
                ),
            )
        },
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
        override suspend fun proofRules(orderId: String): ApiResult<ProofRulesDto> = rules
        override suspend fun checkPin(orderId: String, pin: String): ApiResult<PinCheckDto> = pin(pin)
        override suspend fun recordProof(orderId: String, proof: ProofRequest): ApiResult<ProofFiledDto> =
            ApiResult.Ok(ProofFiledDto(ok = true))
        override suspend fun shifts(days: Int): ApiResult<ShiftSlotsPage> = ApiResult.Ok(ShiftSlotsPage())
        override suspend fun bookShift(slotId: String): ApiResult<BookingDto> = ApiResult.Ok(BookingDto(ok = true))
        override suspend fun dropoff(orderId: String, proof: ProofRequest?): ApiResult<DropoffDto> = dropoff(proof)
    }

    /* ------------------------------------------------------------------ rules */

    @Test
    fun `a cheap order arrives ready with nothing to prove`() = runTest {
        val vm = DropoffViewModel(api(), this)
        vm.load("order-1", totalPoisha = 15_000, address = "House 12, Road 5")
        advanceUntilIdle()

        assertThat(vm.state.value.phase).isEqualTo(DropoffPhase.READY)
        assertThat(vm.state.value.rules?.pinRequired).isFalse()
        // Nothing is required, and the starting kind is the tap rather than a camera: a
        // cheap handover must not open on "photograph the bag".
        assertThat(vm.state.value.kind).isEqualTo(DeliveryProof.Kind.NONE)
        assertThat(vm.state.value.blocked).isFalse()
    }

    @Test
    fun `an expensive order stops at the PIN before anything else`() = runTest {
        val vm = DropoffViewModel(
            api(rules = ApiResult.Ok(rules(total = 400_000, pin = true, allowed = listOf("pin", "signature")))),
            this,
        )
        vm.load("order-1", totalPoisha = 400_000)
        advanceUntilIdle()

        assertThat(vm.state.value.phase).isEqualTo(DropoffPhase.NEEDS_PIN)
        assertThat(vm.state.value.blocked).isTrue()
        assertThat(vm.state.value.actionLabel).isEqualTo("Ask for the PIN")
    }

    @Test
    fun `a rules read that fails keeps the local mirror on screen but refuses to proceed`() = runTest {
        val vm = DropoffViewModel(api(rules = ApiResult.Err(ApiError.Offline("no route to host"))), this)
        vm.load("order-1", totalPoisha = 300_000)
        advanceUntilIdle()

        assertThat(vm.state.value.phase).isEqualTo(DropoffPhase.OFFLINE)
        // The mirror said a PIN would be needed, and it is shown — but the swipe is blocked
        // because the server has not confirmed the rule.
        assertThat(vm.state.value.rules?.pinRequired).isTrue()
        assertThat(vm.state.value.blocked).isTrue()
        assertThat(vm.state.value.message).contains("No signal")
        // A swipe cannot quietly become a delivery while the rule is unconfirmed, and the
        // refusal keeps the phase where it was rather than pretending the rules arrived.
        vm.swipe(1f)
        vm.commit()
        advanceUntilIdle()
        assertThat(vm.state.value.phase).isEqualTo(DropoffPhase.OFFLINE)
    }

    /* -------------------------------------------------------------------- pin */

    @Test
    fun `four digits submit themselves, and a match unlocks the swipe`() = runTest {
        var seen = ""
        val vm = DropoffViewModel(
            api(
                rules = ApiResult.Ok(rules(total = 400_000, pin = true, allowed = listOf("pin"))),
                pin = { entered ->
                    seen = entered
                    ApiResult.Ok(PinCheckDto(ok = true))
                },
            ),
            this,
        )
        vm.load("order-1", totalPoisha = 400_000)
        advanceUntilIdle()

        "4821".forEach { vm.typePin(it.toString()) }
        advanceUntilIdle()

        assertThat(seen).isEqualTo("4821")
        assertThat(vm.state.value.pinVerified).isTrue()
        assertThat(vm.state.value.phase).isEqualTo(DropoffPhase.READY)
        assertThat(vm.state.value.blocked).isFalse()
    }

    @Test
    fun `a wrong pin clears the field, counts a try and says how many are left`() = runTest {
        val vm = DropoffViewModel(
            api(
                rules = ApiResult.Ok(rules(total = 400_000, pin = true, allowed = listOf("pin"))),
                pin = { ApiResult.Ok(PinCheckDto(ok = false)) },
            ),
            this,
        )
        vm.load("order-1", totalPoisha = 400_000)
        advanceUntilIdle()

        "1111".forEach { vm.typePin(it.toString()) }
        advanceUntilIdle()

        assertThat(vm.state.value.pin).isEmpty()
        assertThat(vm.state.value.pinVerified).isFalse()
        assertThat(vm.state.value.phase).isEqualTo(DropoffPhase.NEEDS_PIN)
        assertThat(vm.state.value.pinMessage).isEqualTo("That PIN did not match. 4 tries left.")
    }

    @Test
    fun `a fifth wrong pin names support rather than saying failed`() = runTest {
        val vm = DropoffViewModel(
            api(
                rules = ApiResult.Ok(rules(total = 400_000, pin = true, allowed = listOf("pin"))),
                pin = { ApiResult.Ok(PinCheckDto(ok = false)) },
            ),
            this,
        )
        vm.load("order-1", totalPoisha = 400_000)
        advanceUntilIdle()

        repeat(5) {
            "0000".forEach { digit -> vm.typePin(digit.toString()) }
            advanceUntilIdle()
        }

        assertThat(vm.state.value.pinMessage).contains("Ask support")
    }

    @Test
    fun `the fifth digit is ignored rather than growing a fifth box`() = runTest {
        val vm = DropoffViewModel(
            api(
                rules = ApiResult.Ok(rules(total = 400_000, pin = true, allowed = listOf("pin"))),
                pin = { ApiResult.Ok(PinCheckDto(ok = false)) },
            ),
            this,
        )
        vm.load("order-1", totalPoisha = 400_000)
        advanceUntilIdle()

        "12345".forEach { vm.typePin(it.toString()) }
        advanceUntilIdle()
        // Four were sent, the fifth was dropped, and the field was cleared by the refusal.
        assertThat(vm.state.value.pin).isEmpty()
        assertThat(vm.state.value.pinAttempts).isEqualTo(1)
    }

    /* ----------------------------------------------------------------- commit */

    @Test
    fun `a swipe that stops short does nothing at all`() = runTest {
        var called = false
        val vm = DropoffViewModel(
            api(dropoff = {
                called = true
                ApiResult.Ok(DropoffDto(ok = true))
            }),
            this,
        )
        vm.load("order-1", totalPoisha = 15_000)
        advanceUntilIdle()

        vm.swipe(0.8f)
        vm.commit()
        advanceUntilIdle()

        assertThat(called).isFalse()
        assertThat(vm.state.value.swipeProgress).isEqualTo(0f)
        assertThat(vm.state.value.phase).isEqualTo(DropoffPhase.READY)
    }

    @Test
    fun `a completed swipe on a cheap order files nothing and completes`() = runTest {
        var proof: ProofRequest? = null
        val vm = DropoffViewModel(
            api(dropoff = { sent ->
                proof = sent
                ApiResult.Ok(
                    DropoffDto(ok = true, status = "delivered", codCollectedPoisha = 18_500, riderPaidPoisha = 4_360),
                )
            }),
            this,
        )
        vm.load("order-1", totalPoisha = 15_000)
        advanceUntilIdle()

        vm.chooseKind(DeliveryProof.Kind.NONE)
        vm.swipe(1f)
        vm.commit()
        advanceUntilIdle()

        assertThat(vm.state.value.phase).isEqualTo(DropoffPhase.DONE)
        assertThat(vm.state.value.codCollected.poisha).isEqualTo(18_500)
        assertThat(vm.state.value.earnedLabel).isEqualTo("৳43.60")
        assertThat(proof?.kind).isEqualTo("none")
    }

    @Test
    fun `a leave-at with no photo will not commit, and says what is missing`() = runTest {
        var called = false
        val vm = DropoffViewModel(
            api(
                rules = ApiResult.Ok(rules(total = 15_000, photo = true, allowed = listOf("photo", "signature"))),
                dropoff = {
                    called = true
                    ApiResult.Ok(DropoffDto(ok = true))
                },
            ),
            this,
        )
        vm.load("order-1", totalPoisha = 15_000)
        advanceUntilIdle()

        vm.swipe(1f)
        vm.commit()
        advanceUntilIdle()

        assertThat(called).isFalse()
        assertThat(vm.state.value.message).contains("leave-at")
    }

    @Test
    fun `a photo satisfies a leave-at, and the proof names the kind`() = runTest {
        var proof: ProofRequest? = null
        val vm = DropoffViewModel(
            api(
                rules = ApiResult.Ok(rules(total = 15_000, photo = true, allowed = listOf("photo", "signature"))),
                dropoff = { sent ->
                    proof = sent
                    ApiResult.Ok(DropoffDto(ok = true, status = "delivered"))
                },
            ),
            this,
        )
        vm.load("order-1", totalPoisha = 15_000)
        advanceUntilIdle()

        vm.withPhoto("https://cdn.test/door.jpg")
        vm.swipe(1f)
        vm.commit()
        advanceUntilIdle()

        assertThat(proof?.kind).isEqualTo("photo")
        assertThat(proof?.photoUrl).isEqualTo("https://cdn.test/door.jpg")
        assertThat(vm.state.value.phase).isEqualTo(DropoffPhase.DONE)
    }

    @Test
    fun `an expensive leave-at needs the digits and the photo, and files both`() = runTest {
        // The defect this covers: the guard trigger refuses this row without a PIN *and*
        // without a picture, and the screen's first implementation inspected only the
        // selected kind. A rider typed four correct digits, saw an enabled swipe on a ৳5,000
        // reception drop, swiped — and met a `422` at the door with the customer waiting.
        var proof: ProofRequest? = null
        val vm = DropoffViewModel(
            api(
                rules = ApiResult.Ok(
                    rules(total = 500_000, pin = true, photo = true, allowed = listOf("pin", "signature", "photo")),
                ),
                dropoff = { sent ->
                    proof = sent
                    ApiResult.Ok(DropoffDto(ok = true, status = "delivered"))
                },
            ),
            this,
        )
        vm.load("order-1", totalPoisha = 500_000, address = "Tower B, reception desk")
        advanceUntilIdle()

        // Step one: the digits. Still blocked, because the picture is missing.
        "4821".forEach { vm.typePin(it.toString()) }
        advanceUntilIdle()
        assertThat(vm.state.value.pinVerified).isTrue()
        assertThat(vm.state.value.blocked).isTrue()

        // Step two: the photo. Now the same screen is allowed to finish.
        vm.withPhoto("https://cdn.test/desk.jpg")
        vm.swipe(1f)
        vm.commit()
        advanceUntilIdle()

        assertThat(vm.state.value.phase).isEqualTo(DropoffPhase.DONE)
        // Both facts travel: the PIN flag and the URL, whatever `kind` names, because the
        // trigger reads the columns and not the label.
        assertThat(proof?.pinOk).isTrue()
        assertThat(proof?.photoUrl).isEqualTo("https://cdn.test/desk.jpg")
    }

    @Test
    fun `a photo taken first is kept while the pin is entered, not thrown away`() = runTest {
        var proof: ProofRequest? = null
        val vm = DropoffViewModel(
            api(
                rules = ApiResult.Ok(
                    rules(total = 500_000, pin = true, photo = true, allowed = listOf("pin", "photo")),
                ),
                dropoff = { sent ->
                    proof = sent
                    ApiResult.Ok(DropoffDto(ok = true))
                },
            ),
            this,
        )
        vm.load("order-1", totalPoisha = 500_000, address = "leave it at reception")
        advanceUntilIdle()

        // A rider photographs the bag first because the door is open and the customer is not
        // answering yet. The URL must survive the PIN step that follows.
        assertThat(vm.state.value.phase).isEqualTo(DropoffPhase.NEEDS_PIN)
        vm.withPhoto("https://cdn.test/first.jpg")
        assertThat(vm.state.value.phase).isEqualTo(DropoffPhase.NEEDS_PIN)

        "4821".forEach { vm.typePin(it.toString()) }
        advanceUntilIdle()
        vm.swipe(1f)
        vm.commit()
        advanceUntilIdle()

        assertThat(proof?.photoUrl).isEqualTo("https://cdn.test/first.jpg")
        assertThat(vm.state.value.phase).isEqualTo(DropoffPhase.DONE)
    }

    @Test
    fun `choosing a signature does not waive the pin the platform requires`() = runTest {
        val vm = DropoffViewModel(
            api(rules = ApiResult.Ok(rules(total = 400_000, pin = true, allowed = listOf("pin", "signature")))),
            this,
        )
        vm.load("order-1", totalPoisha = 400_000)
        advanceUntilIdle()

        vm.chooseKind(DeliveryProof.Kind.SIGNATURE)

        // The choice is remembered and the screen says what it is still waiting for; it does
        // not quietly promote itself to `READY` and offer a swipe the trigger will refuse.
        assertThat(vm.state.value.kind).isEqualTo(DeliveryProof.Kind.SIGNATURE)
        assertThat(vm.state.value.phase).isEqualTo(DropoffPhase.NEEDS_PIN)
        assertThat(vm.state.value.message).contains("four digits")
    }

    @Test
    fun `a server refusal is not retryable, because the same bytes will fail again`() = runTest {
        val vm = DropoffViewModel(
            api(dropoff = { ApiResult.Err(ApiError.Refused(422, "BUSINESS_RULE", "this order needs the customer's PIN")) }),
            this,
        )
        vm.load("order-1", totalPoisha = 15_000)
        advanceUntilIdle()

        vm.swipe(1f)
        vm.commit()
        advanceUntilIdle()

        assertThat(vm.state.value.phase).isEqualTo(DropoffPhase.REFUSED)
        assertThat(vm.state.value.retryable).isFalse()
        assertThat(vm.state.value.message).contains("PIN")
    }

    @Test
    fun `a network failure is retryable, because the proof is idempotent`() = runTest {
        val vm = DropoffViewModel(api(dropoff = { ApiResult.Err(ApiError.Offline("no route to host")) }), this)
        vm.load("order-1", totalPoisha = 15_000)
        advanceUntilIdle()

        vm.swipe(1f)
        vm.commit()
        advanceUntilIdle()

        assertThat(vm.state.value.phase).isEqualTo(DropoffPhase.OFFLINE)
        assertThat(vm.state.value.retryable).isTrue()
        assertThat(vm.state.value.message).contains("nothing has been sent")
    }

    @Test
    fun `an unbound screen is idle and refuses a commit`() = runTest {
        val vm = DropoffViewModel(api(), this)
        assertThat(vm.state.value.phase).isEqualTo(DropoffPhase.IDLE)
        assertThat(vm.state.value.blocked).isTrue()
        vm.swipe(1f)
        vm.commit()
        // Still idle: there is no order to complete, and a crash here would be a bug in
        // the tab bar rather than in the delivery.
        assertThat(vm.state.value.phase).isEqualTo(DropoffPhase.IDLE)
    }
}
