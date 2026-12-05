package bd.info.undal.app.customer.chat

import bd.info.undal.app.core.ChatThread
import bd.info.undal.app.customer.data.CustomerApiContract
import bd.info.undal.app.net.ApiError
import bd.info.undal.app.net.ApiResult
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/**
 * The customer's order thread — R44.
 *
 * ### The optimistic bubble, and why it is a data class and not a flag
 *
 * A message typed into a lift has to appear instantly or the customer taps send again,
 * which is the duplicate this whole surface is built to avoid. So a send creates a
 * *local* `ChatThread.Row.Message` with `State.SENDING`, keyed by its retry token. When
 * the server answers, the real message arrives on the next read and `ChatThread.merge`
 * drops the local one by token. When it fails, the bubble stays with `State.FAILED` and
 * a retry affordance: deleting it silently is how a customer believes they complained.
 *
 * ### The token, and the counter
 *
 * `newToken` is pure; the counter lives here. It increments per send *and* per retry, so
 * a retry after a failure mints a new token — because the previous attempt may have
 * landed without its response arriving, and reusing the token would then silently
 * swallow the retried sentence. The trade is a rare duplicate over a silently lost
 * message, which is the right way round for support.
 */
enum class ChatPhase { LOADING, READY, FAILED }

data class ChatUiState(
    val phase: ChatPhase = ChatPhase.LOADING,
    val orderId: String = "",
    val orderNumber: String = "",
    val counterpart: String = "the shop",
    val canReply: Boolean = false,
    /** The server's messages, oldest first. */
    val messages: List<ChatThread.Row.Message> = emptyList(),
    /** Bubbles this phone sent that the server has not acknowledged yet. */
    val local: List<ChatThread.Row.Message> = emptyList(),
    val draft: String = "",
    val quickReplies: List<QuickReply> = emptyList(),
    val message: String? = null,
    val unreadTotal: Int = 0,
) {
    /**
     * The thread as drawn: separators, grouping and tails, on the merged list.
     *
     * Computed per render rather than stored, because the day label depends on *now* and
     * a stored list would keep saying "Today" after midnight.
     */
    fun rows(nowMillis: Long): List<ChatThread.Row> =
        ChatThread.rows(ChatThread.merge(messages, local), nowMillis)

    /** The sentence beside the field, if the draft cannot be sent. */
    val draftProblem: String? get() = if (draft.isEmpty()) null else ChatThread.draftProblem(draft)

    val canSend: Boolean get() = canReply && ChatThread.draftProblem(draft) == null

    val header: String get() = ChatThread.header(counterpart, orderNumber)
}

class ChatViewModel(
    private val api: CustomerApiContract,
    private val scope: CoroutineScope,
    /** The signed-in uid, so a local bubble is attributed without a round trip. */
    private val uid: String,
    private val nowMillis: () -> Long = System::currentTimeMillis,
) {
    private val _state = MutableStateFlow(ChatUiState())
    val state: StateFlow<ChatUiState> = _state.asStateFlow()

    /** Monotonic per-send token counter. See the class comment for why a retry gets a new one. */
    private var tokenCounter = 0

    fun open(orderId: String, orderNumber: String = "") {
        _state.value = _state.value.copy(
            phase = ChatPhase.LOADING,
            orderId = orderId,
            orderNumber = orderNumber,
            message = null,
        )
        scope.launch {
            when (val result = api.thread(orderId)) {
                is ApiResult.Ok -> {
                    val view = result.value
                    _state.value = _state.value.copy(
                        phase = ChatPhase.READY,
                        counterpart = view.counterpart,
                        canReply = view.canReply,
                        messages = view.messages.map { it.toRow(uid) },
                        // A re-open clears the badge for this thread; the server stamped
                        // the messages as part of the read, so only the local total is stale.
                        unreadTotal = (_state.value.unreadTotal - view.markedRead).coerceAtLeast(0),
                    )
                }
                is ApiResult.Err -> _state.value = _state.value.copy(
                    phase = ChatPhase.FAILED,
                    message = describe(result.error),
                )
            }
        }
        loadQuickReplies()
    }

    private fun loadQuickReplies() {
        scope.launch {
            when (val result = api.quickReplies()) {
                is ApiResult.Ok -> _state.value = _state.value.copy(quickReplies = result.value)
                // A missing canned line is not a broken thread: the customer can still
                // type, so a failure here is silent on purpose.
                is ApiResult.Err -> Unit
            }
        }
    }

    fun editDraft(text: String) {
        // Capped at the server's limit rather than refused after the fact: a customer
        // watching a counter stop at 500 understands, one watching a send button grey out
        // at 501 does not.
        _state.value = _state.value.copy(draft = text.take(ChatThread.MAX_BODY))
    }

    /**
     * Send what is in the field.
     *
     * The bubble appears before the request is built. `quickKey` is passed only when the
     * caller used a canned line, so analytics can tell a typed answer from a tapped one.
     */
    fun send(quickKey: String? = null, body: String? = null) {
        val current = _state.value
        if (!current.canReply) {
            _state.value = current.copy(
                message = "This order is closed. Message support from Help instead.",
            )
            return
        }
        val text = body ?: _state.value.draft
        val problem = ChatThread.draftProblem(text)
        if (problem != null) {
            _state.value = current.copy(message = problem)
            return
        }

        tokenCounter += 1
        val token = ChatThread.newToken(uid, nowMillis(), tokenCounter)
        val optimistic = ChatThread.Row.Message(
            id = "",
            token = token,
            senderKey = uid,
            body = text.trim(),
            atMillis = nowMillis(),
            mine = true,
            quickKey = quickKey.orEmpty(),
            state = ChatThread.Row.Message.State.SENDING,
            tail = true,
            // The same rule `ChatThread.rows` uses: a server id when there is one, the retry
            // token while the message is still in flight. Two places build a row and they
            // must agree, or the bubble re-keys itself the moment the server answers.
            key = "local-$token",
        )

        _state.value = current.copy(
            draft = "",
            message = null,
            local = current.local + optimistic,
        )

        scope.launch {
            when (val result = api.say(current.orderId, text.trim(), token, quickKey)) {
                is ApiResult.Ok -> {
                    // Both branches are success: `created = false` is a retry the server
                    // had already accepted, and the bubble is now the server's.
                    _state.value = _state.value.copy(
                        local = _state.value.local.filterNot { it.token == token },
                    )
                    refreshMessages(current.orderId)
                }
                is ApiResult.Err -> {
                    _state.value = _state.value.copy(
                        local = _state.value.local.map { row ->
                            if (row.token == token) row.copy(state = ChatThread.Row.Message.State.FAILED)
                            else row
                        },
                        message = describe(result.error),
                    )
                }
            }
        }
    }

    /**
     * Retry a failed bubble.
     *
     * Mints a **new** token: the failed attempt may have landed with its response lost,
     * and reusing the token would make the server dedupe a message the customer still
     * needs delivered. A duplicate is recoverable; a lost message is not.
     */
    fun retry(token: String) {
        val row = _state.value.local.firstOrNull { it.token == token } ?: return
        _state.value = _state.value.copy(local = _state.value.local.filterNot { it.token == token })
        send(quickKey = row.quickKey.ifBlank { null }, body = row.body)
    }

    /** Drop a failed bubble the customer has given up on. */
    fun discard(token: String) {
        _state.value = _state.value.copy(
            local = _state.value.local.filterNot { it.token == token },
            message = null,
        )
    }

    /** Re-read the thread, usually after coming back to the screen. */
    fun refresh() {
        val orderId = _state.value.orderId
        if (orderId.isNotBlank()) refreshMessages(orderId)
    }

    private fun refreshMessages(orderId: String) {
        scope.launch {
            when (val result = api.thread(orderId)) {
                is ApiResult.Ok -> _state.value = _state.value.copy(
                    phase = ChatPhase.READY,
                    messages = result.value.messages.map { it.toRow(uid) },
                    counterpart = result.value.counterpart,
                    canReply = result.value.canReply,
                )
                is ApiResult.Err -> Unit
            }
        }
    }

    /** The tab badge. Called when the chat tab is shown, not on a timer. */
    fun loadUnread() {
        scope.launch {
            when (val result = api.unreadMessages()) {
                is ApiResult.Ok -> _state.value = _state.value.copy(unreadTotal = result.value)
                is ApiResult.Err -> Unit
            }
        }
    }

    fun dismiss() {
        _state.value = _state.value.copy(message = null)
    }

    private fun describe(error: ApiError): String = when (error) {
        is ApiError.Offline -> "No connection. Your message is still here — tap it to retry."
        is ApiError.Refused -> error.message.ifBlank { "That message was refused." }
        is ApiError.Unauthorized -> "Your session expired. Sign in again."
        is ApiError.Transient -> "The server is busy. Tap the message to retry."
    }
}

/** The server's message as a row. `mine` is the server's, not a uid comparison. */
internal fun ThreadMessageDto.toRow(myUid: String): ChatThread.Row.Message = ChatThread.Row.Message(
    id = id,
    token = "",
    senderKey = if (mine) myUid else senderUid.ifBlank { fromRole },
    body = body,
    atMillis = parseIsoOr(createdAt, 0L),
    mine = mine,
    quickKey = quickKey,
    state = ChatThread.Row.Message.State.SENT,
    tail = false,
    key = if (id.isNotBlank()) id else "local-$token",
)

/** ISO-8601 to millis, or the fallback. A malformed timestamp must not crash a thread. */
internal fun parseIsoOr(value: String, fallback: Long): Long = try {
    java.time.Instant.parse(value).toEpochMilli()
} catch (_: java.time.format.DateTimeParseException) {
    fallback
}
