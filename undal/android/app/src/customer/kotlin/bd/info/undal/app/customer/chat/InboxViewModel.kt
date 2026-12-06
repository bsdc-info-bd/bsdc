package bd.info.undal.app.customer.chat

import bd.info.undal.app.customer.data.CustomerApiContract
import bd.info.undal.app.net.ApiError
import bd.info.undal.app.net.ApiResult
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/**
 * The list of the customer's conversations — R44.
 *
 * A separate ViewModel from [ChatViewModel] because the two are shown at different
 * moments and only one of them is open at a time: the inbox is a tab, the thread is a
 * screen that replaces it. Sharing one would keep a thread's draft alive behind the
 * inbox and refetch a conversation nobody is reading.
 *
 * The rule this file exists to keep: **an entry's unread count is the server's.** A
 * client-side decrement on open drifts the moment a message arrives on another device,
 * and a badge that is wrong is a badge people stop trusting.
 */
data class InboxUiState(
    val loading: Boolean = false,
    val entries: List<InboxEntry> = emptyList(),
    val unreadTotal: Int = 0,
    val failed: String? = null,
) {
    val isEmpty: Boolean get() = !loading && entries.isEmpty() && failed == null
}

class InboxViewModel(
    private val api: CustomerApiContract,
    private val scope: CoroutineScope,
) {
    private val _state = MutableStateFlow(InboxUiState())
    val state: StateFlow<InboxUiState> = _state.asStateFlow()

    fun load() {
        _state.value = _state.value.copy(loading = true, failed = null)
        scope.launch {
            when (val result = api.threads()) {
                is ApiResult.Ok -> _state.value = _state.value.copy(
                    loading = false,
                    entries = result.value,
                    unreadTotal = result.value.sumOf { it.unread },
                )
                is ApiResult.Err -> _state.value = _state.value.copy(
                    loading = false,
                    failed = when (result.error) {
                        is ApiError.Offline -> "No connection. Pull down to try again."
                        is ApiError.Unauthorized -> "Your session expired. Sign in again."
                        else -> "Could not load your messages."
                    },
                )
            }
        }
    }

    /** The tab badge, without loading the list. */
    fun loadBadge() {
        scope.launch {
            when (val result = api.unreadMessages()) {
                is ApiResult.Ok -> _state.value = _state.value.copy(unreadTotal = result.value)
                is ApiResult.Err -> Unit
            }
        }
    }

    /**
     * Clear one conversation's badge, locally and on the server.
     *
     * The local clear is optimistic because the customer is about to open the thread
     * anyway — but the *total* is re-read rather than subtracted, because a message can
     * arrive between the tap and the request.
     */
    fun clear(orderId: String) {
        _state.value = _state.value.copy(
            entries = _state.value.entries.map { entry ->
                if (entry.orderId == orderId) entry.copy(unread = 0) else entry
            },
        )
        scope.launch {
            api.markThreadRead(orderId)
            when (val result = api.unreadMessages()) {
                is ApiResult.Ok -> _state.value = _state.value.copy(unreadTotal = result.value)
                is ApiResult.Err -> Unit
            }
        }
    }
}

/**
 * How an entry reads in one line.
 *
 * "You: …" for the customer's own last message, because a thread whose preview is your
 * own sentence looks like an unread answer.
 */
fun InboxEntry.preview(): String = when {
    lastBody.isBlank() -> "No messages"
    lastFromRole == "customer" -> "You: $lastBody"
    else -> lastBody
}

/** The relative stamp on the right of an entry. */
fun InboxEntry.whenLabel(nowMillis: Long): String {
    val at = parseIsoOr(lastAt, 0L)
    if (at == 0L) return ""
    val minutes = (nowMillis - at) / 60_000L
    return when {
        minutes < 1 -> "now"
        minutes < 60 -> "${minutes}m"
        minutes < 24 * 60 -> "${minutes / 60}h"
        else -> "${minutes / (24 * 60)}d"
    }
}
