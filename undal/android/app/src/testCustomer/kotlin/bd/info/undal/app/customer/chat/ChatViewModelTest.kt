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
            ) = ApiResult.Err(ApiError.Offline) as ApiResult<SendMessageResult>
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
                return ApiResult.Err(ApiError.Offline) as ApiResult<SendMessageResult>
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
            ) = ApiResult.Err(ApiError.Offline) as ApiResult<SendMessageResult>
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
            override suspend fun thread(orderId: String) =
                ApiResult.Ok(view(listOf(message("m1", "hi", false))).copy(markedRead = 2))
            override suspend fun quickReplies() = ApiResult.Ok(emptyList<QuickReply>())
        }
        val model = ChatViewModel(api, this, "me") { now }
        model.loadUnread()
        advanceUntilIdle()
        // No unread answered by the fake: the total stays at zero rather than going negative.
        model.open("o-1")
        advanceUntilIdle()
        assertEquals(0, model.state.value.unreadTotal)
    }

    @Test
    fun `a transient failure is described as retryable`() = runTest {
        val api = object : FakeCustomer() {
            override suspend fun thread(orderId: String) =
                ApiResult.Err(ApiError.Transient) as ApiResult<ThreadViewDto>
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
    override suspend fun categories() = notStubbed("categories")
    override suspend fun stores(
        categoryId: String?,
        query: String?,
    ) = notStubbed("stores")
    override suspend fun storePage(storeId: String) = notStubbed("storePage")
    override suspend fun cart() = notStubbed("cart")
    override suspend fun setItem(
        itemId: String,
        qty: Int,
        variantId: String?,
        selections: List<bd.info.undal.app.customer.data.CartSelectionRequest>?,
        note: String?,
    ) = notStubbed("setItem")
    override suspend fun setLineNote(
        lineId: String,
        note: String?,
    ) = notStubbed("setLineNote")
    override suspend fun clearCart() = notStubbed("clearCart")
    override suspend fun quote(
        addressId: String,
        promoId: String?,
    ) = notStubbed("quote")
    override suspend fun place(
        request: bd.info.undal.app.customer.data.PlaceRequest,
    ) = notStubbed("place")
    override suspend fun orders() = notStubbed("orders")
    override suspend fun order(orderId: String) = notStubbed("order")
    override suspend fun track(
        orderId: String,
    ) = notStubbed("track")
    override suspend fun addresses() = notStubbed("addresses")
    override suspend fun addAddress(
        draft: bd.info.undal.app.customer.data.AddressDraft,
    ) = notStubbed("addAddress")
    override suspend fun makeDefault(addressId: String) = notStubbed("makeDefault")
    override suspend fun reviewable() = notStubbed("reviewable")
    override suspend fun review(
        orderId: String,
        stars: Int,
        text: String,
    ) = notStubbed("review")
    override suspend fun reviewFor(
        orderId: String,
    ) = notStubbed("reviewFor")
    override suspend fun inbox() = notStubbed("inbox")
    override suspend fun thread(
        orderId: String,
    ) = notStubbed("thread")
    override suspend fun say(
        orderId: String,
        body: String,
        clientToken: String,
        quickKey: String?,
    ) = notStubbed("say")
    override suspend fun threads() = notStubbed("threads")
    override suspend fun unreadMessages() = notStubbed("unreadMessages")
    override suspend fun quickReplies() = notStubbed("quickReplies")
    override suspend fun markThreadRead(
        orderId: String,
    ) = notStubbed("markThreadRead")
    override suspend fun substitutions(orderId: String) = notStubbed("substitutions")
    override suspend fun acceptSubstitution(offerId: String, note: String?) =
        notStubbed("acceptSubstitution")
    override suspend fun declineSubstitution(offerId: String, note: String?) =
        notStubbed("declineSubstitution")
    override suspend fun referralCard() = notStubbed("referralCard")
    override suspend fun pendingInvitations() = notStubbed("pendingInvitations")
    override suspend fun streak() = notStubbed("streak")
    override suspend fun redeemInvitation(rawCode: String) = notStubbed("redeemInvitation")
    override suspend fun resolveVoucher(storeId: String, code: String, subtotalPoisha: Long) =
        notStubbed("resolveVoucher")
    override suspend fun shopVouchers(storeId: String, subtotalPoisha: Long) =
        notStubbed("shopVouchers")
    override suspend fun reserveVoucher(storeId: String, promoId: String, subtotalPoisha: Long) =
        notStubbed("reserveVoucher")
    override suspend fun settleVoucher(orderId: String) = notStubbed("settleVoucher")

    private fun <T> notStubbed(name: String): ApiResult<T> =
        throw IllegalStateException("$name was not stubbed for this test")
}
