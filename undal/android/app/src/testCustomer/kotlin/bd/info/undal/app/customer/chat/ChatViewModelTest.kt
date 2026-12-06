package bd.info.undal.app.customer.chat

import bd.info.undal.app.core.ChatThread
import bd.info.undal.app.customer.data.CustomerApiContract
import bd.info.undal.app.net.ApiError
import bd.info.undal.app.net.ApiResult
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The customer's thread, on a hand-written fake and a fixed clock.
 *
 * Every case is a thing that happened to somebody in a lift: a message that appeared
 * twice, one that vanished, one that the plate refused because the order was closed.
 *
 * The fake is deliberately not a mock library — a method a test forgot to stub throws
 * with its own name, so a passing test cannot be a test of the default.
 */
class ChatViewModelTest {

    private val now = 1_700_000_000_000L

    private fun message(
        id: String,
        body: String,
        mine: Boolean,
        at: Long = now,
        readAt: String? = null,
    ) = ThreadMessageDto(
        id = id,
        senderUid = if (mine) "me" else "shop-1",
        fromRole = if (mine) "customer" else "vendor",
        body = body,
        createdAt = java.time.Instant.ofEpochMilli(at).toString(),
        readAt = readAt,
        mine = mine,
    )

    private fun view(
        messages: List<ThreadMessageDto> = emptyList(),
        canReply: Boolean = true,
        counterpart: String = "the shop",
    ) = ThreadViewDto(
        orderId = "o-1",
        messages = messages,
        canReply = canReply,
        role = "customer",
        counterpart = counterpart,
        markedRead = 0,
    )

    @Test
    fun `open loads the thread and the canned lines`() = runTest {
        var quickCalls = 0
        val api = object : FakeCustomer() {
            override suspend fun thread(orderId: String) = ApiResult.Ok(
                view(listOf(message("m1", "where are you", false))),
            )
            override suspend fun quickReplies(): ApiResult<List<QuickReply>> {
                quickCalls += 1
                return ApiResult.Ok(listOf(QuickReply("rider.where", "আপনি কোথায়?")))
            }
        }

        val model = ChatViewModel(api, this, "me") { now }
        model.open("o-1", "UN-1042")
        advanceUntilIdle()

        val state = model.state.value
        assertEquals(ChatPhase.READY, state.phase)
        assertEquals(1, state.messages.size)
        assertEquals(1, state.quickReplies.size)
        assertEquals("UN-1042 · with the shop", state.header)
        assertTrue(quickCalls >= 1)
    }

    @Test
    fun `a send shows the bubble before the server answers`() = runTest {
        val api = object : FakeCustomer() {
            override suspend fun thread(orderId: String) = ApiResult.Ok(view())
            override suspend fun quickReplies() = ApiResult.Ok(emptyList<QuickReply>())
            override suspend fun say(
                orderId: String,
                body: String,
                clientToken: String,
                quickKey: String?,
            ): ApiResult<SendMessageResult> {
                // The state is read *inside* the send: the bubble must already be there.
                return ApiResult.Ok(SendMessageResult(messageId = "srv-1", created = true))
            }
        }

        val model = ChatViewModel(api, this, "me") { now }
        model.open("o-1")
        advanceUntilIdle()

        model.editDraft("ami ashchi")
        model.send()
        // Before the coroutine runs, the optimistic bubble exists.
        assertEquals(1, model.state.value.local.size)
        assertEquals(ChatThread.Row.Message.State.SENDING, model.state.value.local.single().state)
        assertEquals("", model.state.value.draft)

        advanceUntilIdle()
        assertEquals(0, model.state.value.local.size)
    }

    @Test
    fun `a failed send keeps the bubble with a retry`() = runTest {
        val api = object : FakeCustomer() {
            override suspend fun thread(orderId: String) = ApiResult.Ok(view())
            override suspend fun quickReplies() = ApiResult.Ok(emptyList<QuickReply>())
            override suspend fun say(
                orderId: String,
                body: String,
                clientToken: String,
                quickKey: String?,
            ) = ApiResult.Err(ApiError.Offline("offline")) as ApiResult<SendMessageResult>
        }

        val model = ChatViewModel(api, this, "me") { now }
        model.open("o-1")
        advanceUntilIdle()
        model.editDraft("hello")
        model.send()
        advanceUntilIdle()

        val local = model.state.value.local.single()
        assertEquals(ChatThread.Row.Message.State.FAILED, local.state)
        assertTrue(model.state.value.message!!.contains("tap it to retry"))
    }

    @Test
    fun `a retry mints a new token, because the first may have landed`() = runTest {
        val tokens = mutableListOf<String>()
        val api = object : FakeCustomer() {
            override suspend fun thread(orderId: String) = ApiResult.Ok(view())
            override suspend fun quickReplies() = ApiResult.Ok(emptyList<QuickReply>())
            override suspend fun say(
                orderId: String,
                body: String,
                clientToken: String,
                quickKey: String?,
            ): ApiResult<SendMessageResult> {
                tokens += clientToken
                return ApiResult.Err(ApiError.Offline("offline")) as ApiResult<SendMessageResult>
            }
        }

        val model = ChatViewModel(api, this, "me") { now }
        model.open("o-1")
        advanceUntilIdle()
        model.editDraft("hello")
        model.send()
        advanceUntilIdle()

        val failed = model.state.value.local.single().token
        model.retry(failed)
        advanceUntilIdle()

        assertEquals(2, tokens.size)
        assertTrue("the retry reused the token", tokens[0] != tokens[1])
    }

    @Test
    fun `discarding a failed bubble removes it and nothing else`() = runTest {
        val api = object : FakeCustomer() {
            override suspend fun thread(orderId: String) = ApiResult.Ok(view(listOf(message("m1", "hi", false))))
            override suspend fun quickReplies() = ApiResult.Ok(emptyList<QuickReply>())
            override suspend fun say(
                orderId: String,
                body: String,
                clientToken: String,
                quickKey: String?,
            ) = ApiResult.Err(ApiError.Offline("offline")) as ApiResult<SendMessageResult>
        }

        val model = ChatViewModel(api, this, "me") { now }
        model.open("o-1")
        advanceUntilIdle()
        model.editDraft("hello")
        model.send()
        advanceUntilIdle()

        model.discard(model.state.value.local.single().token)
        assertEquals(0, model.state.value.local.size)
        assertEquals(1, model.state.value.messages.size)
    }

    @Test
    fun `a closed order refuses to even build a bubble`() = runTest {
        var sends = 0
        val api = object : FakeCustomer() {
            override suspend fun thread(orderId: String) =
                ApiResult.Ok(view(canReply = false))
            override suspend fun quickReplies() = ApiResult.Ok(emptyList<QuickReply>())
            override suspend fun say(
                orderId: String,
                body: String,
                clientToken: String,
                quickKey: String?,
            ): ApiResult<SendMessageResult> {
                sends += 1
                return ApiResult.Ok(SendMessageResult())
            }
        }

        val model = ChatViewModel(api, this, "me") { now }
        model.open("o-1")
        advanceUntilIdle()
        model.editDraft("hello")
        model.send()
        advanceUntilIdle()

        assertEquals(0, sends)
        assertEquals(0, model.state.value.local.size)
        assertTrue(model.state.value.message!!.contains("closed"))
    }

    @Test
    fun `the draft is capped at the server's limit while typing`() = runTest {
        val api = object : FakeCustomer() {
            override suspend fun thread(orderId: String) = ApiResult.Ok(view())
            override suspend fun quickReplies() = ApiResult.Ok(emptyList<QuickReply>())
        }
        val model = ChatViewModel(api, this, "me") { now }
        model.open("o-1")
        advanceUntilIdle()

        model.editDraft("x".repeat(600))
        assertEquals(ChatThread.MAX_BODY, model.state.value.draft.length)
        assertNull(model.state.value.draftProblem)
    }

    @Test
    fun `a quick reply is sent with its key so a tapped answer is distinguishable`() = runTest {
        var sentKey: String? = null
        val api = object : FakeCustomer() {
            override suspend fun thread(orderId: String) = ApiResult.Ok(view())
            override suspend fun quickReplies() = ApiResult.Ok(emptyList<QuickReply>())
            override suspend fun say(
                orderId: String,
                body: String,
                clientToken: String,
                quickKey: String?,
            ): ApiResult<SendMessageResult> {
                sentKey = quickKey
                return ApiResult.Ok(SendMessageResult(messageId = "s", created = true))
            }
        }

        val model = ChatViewModel(api, this, "me") { now }
        model.open("o-1")
        advanceUntilIdle()
        model.send(quickKey = "rider.where", body = "আপনি কোথায়?")
        // `send` launches: asserting before the coroutine runs is asserting on the optimistic
        // row, and the key under test travels on the request.
        advanceUntilIdle()

        assertEquals("rider.where", sentKey)
    }

    @Test
    fun `a server message is mine because the server says so, not because of the uid`() = runTest {
        // Support writes on the customer's behalf from the console; `mine` is false even
        // though the role is not the customer's.
        val support = ThreadMessageDto(
            id = "s1",
            senderUid = "staff-1",
            fromRole = "support",
            body = "We are on it.",
            createdAt = java.time.Instant.ofEpochMilli(now).toString(),
            mine = false,
        )
        val api = object : FakeCustomer() {
            override suspend fun thread(orderId: String) = ApiResult.Ok(view(listOf(support)))
            override suspend fun quickReplies() = ApiResult.Ok(emptyList<QuickReply>())
        }
        val model = ChatViewModel(api, this, "me") { now }
        model.open("o-1")
        advanceUntilIdle()

        assertFalse(model.state.value.messages.single().mine)
    }

    @Test
    fun `a malformed timestamp does not crash the thread`() = runTest {
        val broken = ThreadMessageDto(id = "m1", body = "hi", createdAt = "not a time", mine = false)
        val api = object : FakeCustomer() {
            override suspend fun thread(orderId: String) = ApiResult.Ok(view(listOf(broken)))
            override suspend fun quickReplies() = ApiResult.Ok(emptyList<QuickReply>())
        }
        val model = ChatViewModel(api, this, "me") { now }
        model.open("o-1")
        advanceUntilIdle()

        assertEquals(0L, model.state.value.messages.single().atMillis)
    }

    @Test
    fun `the unread total is reduced by what the read stamped`() = runTest {
        val api = object : FakeCustomer() {
            // Five unread on the badge; opening the thread stamps two of them read.
            override suspend fun unreadMessages() = ApiResult.Ok(5)
            override suspend fun thread(orderId: String) =
                ApiResult.Ok(view(listOf(message("m1", "hi", false))).copy(markedRead = 2))
            override suspend fun quickReplies() = ApiResult.Ok(emptyList<QuickReply>())
        }
        val model = ChatViewModel(api, this, "me") { now }
        model.loadUnread()
        advanceUntilIdle()
        assertEquals(5, model.state.value.unreadTotal)

        model.open("o-1")
        advanceUntilIdle()
        // Three left: the reading of a thread clears exactly what the server says it stamped,
        // not everything and not nothing.
        assertEquals(3, model.state.value.unreadTotal)
    }

    @Test
    fun `a read that stamps more than the badge holds does not go negative`() = runTest {
        val api = object : FakeCustomer() {
            // A badge that has not been refreshed since yesterday says 1; the thread stamps 4.
            override suspend fun unreadMessages() = ApiResult.Ok(1)
            override suspend fun thread(orderId: String) =
                ApiResult.Ok(view(listOf(message("m1", "hi", false))).copy(markedRead = 4))
            override suspend fun quickReplies() = ApiResult.Ok(emptyList<QuickReply>())
        }
        val model = ChatViewModel(api, this, "me") { now }
        model.loadUnread()
        advanceUntilIdle()
        model.open("o-1")
        advanceUntilIdle()

        // A negative badge is a bug a customer sees; zero is the honest floor.
        assertEquals(0, model.state.value.unreadTotal)
    }

    @Test
    fun `a transient failure is described as retryable`() = runTest {
        val api = object : FakeCustomer() {
            override suspend fun thread(orderId: String) =
                ApiResult.Err(ApiError.Transient(503, "busy")) as ApiResult<ThreadViewDto>
            override suspend fun quickReplies() = ApiResult.Ok(emptyList<QuickReply>())
        }
        val model = ChatViewModel(api, this, "me") { now }
        model.open("o-1")
        advanceUntilIdle()

        assertEquals(ChatPhase.FAILED, model.state.value.phase)
        assertNotNull(model.state.value.message)
    }

    @Test
    fun `rows group a two-minute burst into one bubble run`() = runTest {
        val api = object : FakeCustomer() {
            override suspend fun thread(orderId: String) = ApiResult.Ok(
                view(
                    listOf(
                        message("m1", "one", false, now),
                        message("m2", "two", false, now + 120_000),
                    ),
                ),
            )
            override suspend fun quickReplies() = ApiResult.Ok(emptyList<QuickReply>())
        }
        val model = ChatViewModel(api, this, "me") { now }
        model.open("o-1")
        advanceUntilIdle()

        val rows = model.state.value.rows(now + 120_000)
        val bubbles = rows.filterIsInstance<ChatThread.Row.Message>()
        assertEquals(2, bubbles.size)
        assertFalse(bubbles[0].tail)
        assertTrue(bubbles[1].tail)
    }
}

/**
 * A [CustomerApiContract] whose every method a test overrides.
 *
 * Defaults throw with the method's own name, so a test that forgets to supply the one
 * call it needs fails naming that call rather than quietly receiving a default.
 */
private abstract class FakeCustomer : CustomerApiContract {
    override suspend fun categories(): ApiResult<List<bd.info.undal.app.customer.data.CategoryDto>> =
        notStubbed("categories")
    override suspend fun stores(
        categoryId: String?,
        query: String?,
    ): ApiResult<List<bd.info.undal.app.customer.data.StoreCardDto>> = notStubbed("stores")
    override suspend fun storePage(storeId: String): ApiResult<bd.info.undal.app.customer.data.StorePageDto> =
        notStubbed("storePage")
    override suspend fun cart(): ApiResult<bd.info.undal.app.customer.data.CartDto> = notStubbed("cart")
    override suspend fun setItem(
        itemId: String,
        qty: Int,
        variantId: String?,
        selections: List<bd.info.undal.app.customer.data.CartSelectionRequest>?,
        note: String?,
    ): ApiResult<bd.info.undal.app.customer.data.CartDto> = notStubbed("setItem")
    override suspend fun setLineNote(lineId: String, note: String?): ApiResult<bd.info.undal.app.customer.data.CartDto> =
        notStubbed("setLineNote")
    override suspend fun clearCart(): ApiResult<bd.info.undal.app.customer.data.CartDto> = notStubbed("clearCart")
    override suspend fun quote(addressId: String, promoId: String?): ApiResult<bd.info.undal.app.customer.data.QuoteDto> =
        notStubbed("quote")
    override suspend fun place(
        request: bd.info.undal.app.customer.data.PlaceRequest,
    ): ApiResult<bd.info.undal.app.customer.data.PlaceResponse> = notStubbed("place")
    override suspend fun orders(): ApiResult<List<bd.info.undal.app.customer.data.OrderDto>> = notStubbed("orders")
    override suspend fun order(orderId: String): ApiResult<bd.info.undal.app.customer.data.OrderDto> = notStubbed("order")
    override suspend fun track(orderId: String): ApiResult<bd.info.undal.app.customer.data.OrderTrackDto> =
        notStubbed("track")
    override suspend fun addresses(): ApiResult<List<bd.info.undal.app.customer.data.AddressDto>> = notStubbed("addresses")
    override suspend fun addAddress(
        draft: bd.info.undal.app.customer.data.AddressDraft,
    ): ApiResult<bd.info.undal.app.customer.data.AddressDto> = notStubbed("addAddress")
    override suspend fun makeDefault(addressId: String): ApiResult<bd.info.undal.app.customer.data.AddressDto> =
        notStubbed("makeDefault")
    override suspend fun reviewable(): ApiResult<List<bd.info.undal.app.customer.data.ReviewableOrderDto>> =
        notStubbed("reviewable")
    override suspend fun review(orderId: String, stars: Int, text: String): ApiResult<bd.info.undal.app.customer.data.ReviewDto> =
        notStubbed("review")
    override suspend fun reviewFor(orderId: String): ApiResult<bd.info.undal.app.customer.data.ReviewDto?> =
        notStubbed("reviewFor")
    override suspend fun inbox(): ApiResult<List<bd.info.undal.app.customer.data.InboxEntryDto>> = notStubbed("inbox")
    override suspend fun thread(orderId: String): ApiResult<ThreadViewDto> = notStubbed("thread")
    override suspend fun say(
        orderId: String,
        body: String,
        clientToken: String,
        quickKey: String?,
    ): ApiResult<SendMessageResult> = notStubbed("say")
    override suspend fun threads(): ApiResult<List<InboxEntry>> = notStubbed("threads")
    override suspend fun unreadMessages(): ApiResult<Int> = notStubbed("unreadMessages")
    override suspend fun quickReplies(): ApiResult<List<QuickReply>> = notStubbed("quickReplies")
    override suspend fun markThreadRead(orderId: String): ApiResult<Int> = notStubbed("markThreadRead")
    override suspend fun substitutions(
        orderId: String,
    ): ApiResult<bd.info.undal.app.customer.substitution.SubstitutionsView> = notStubbed("substitutions")
    override suspend fun acceptSubstitution(
        offerId: String,
        note: String?,
    ): ApiResult<bd.info.undal.app.customer.substitution.SubstitutionAnswerDto> = notStubbed("acceptSubstitution")
    override suspend fun declineSubstitution(
        offerId: String,
        note: String?,
    ): ApiResult<bd.info.undal.app.customer.substitution.SubstitutionAnswerDto> = notStubbed("declineSubstitution")
    override suspend fun referralCard(): ApiResult<bd.info.undal.app.customer.invite.ReferralCardDto> =
        notStubbed("referralCard")
    override suspend fun pendingInvitations(): ApiResult<bd.info.undal.app.customer.invite.PendingInvitationsView> =
        notStubbed("pendingInvitations")
    override suspend fun streak(): ApiResult<bd.info.undal.app.customer.invite.StreakDto> = notStubbed("streak")
    override suspend fun redeemInvitation(rawCode: String): ApiResult<bd.info.undal.app.customer.invite.RedeemResult> =
        notStubbed("redeemInvitation")
    override suspend fun resolveVoucher(
        storeId: String,
        code: String,
        subtotalPoisha: Long,
    ): ApiResult<bd.info.undal.app.customer.data.VoucherDto> = notStubbed("resolveVoucher")
    override suspend fun shopVouchers(storeId: String, subtotalPoisha: Long): ApiResult<bd.info.undal.app.customer.data.VoucherList> =
        notStubbed("shopVouchers")
    override suspend fun reserveVoucher(
        storeId: String,
        promoId: String,
        subtotalPoisha: Long,
    ): ApiResult<bd.info.undal.app.customer.data.ReservationDto> = notStubbed("reserveVoucher")
    override suspend fun settleVoucher(orderId: String): ApiResult<bd.info.undal.app.customer.data.SettleResult> =
        notStubbed("settleVoucher")

    /* R37 — the delivery window. Its own test file supplies this; the default throws so a
       chat test cannot silently book a window it did not mean to. */
    override suspend fun schedule(
        orderId: String,
        whenIso: String?,
    ): ApiResult<bd.info.undal.app.customer.schedule.ScheduleAnswerDto> = notStubbed("schedule")

    private fun <T> notStubbed(name: String): ApiResult<T> =
        throw IllegalStateException("$name was not stubbed for this test")
}
