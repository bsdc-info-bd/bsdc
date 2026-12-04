package bd.info.undal.app.vendor.board

import bd.info.undal.app.net.ApiError
import bd.info.undal.app.net.ApiResult
import bd.info.undal.app.vendor.data.VendorApiContract
import bd.info.undal.app.vendor.data.VendorOrderDto
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/**
 * V3 — the orders board, and the two minutes that decide whether a kitchen answers.
 *
 * The board is the screen the whole vendor app exists for, so its state is a single
 * object rather than a scatter of booleans, and two rules shape it:
 *
 *  1. **The countdown is the server's.** `secondsToAccept` arrives computed by `core`
 *     from `accept_by`, and every second the screen subtracts one locally. The phone's
 *     clock is never consulted — a cook with a fast clock would otherwise see an order
 *     they had already lost, and one with a slow clock would tap Accept into a 409.
 *  2. **An expired order does not vanish.** §5.1: at 0:00 the order leaves the board
 *     and becomes `cancelled / VENDOR_DEVICE_UNREACHABLE`, and the screen says so
 *     plainly. A row that silently disappears is a cook who thinks the app lost an
 *     order — which it did — and cannot tell whether the customer or the network was
 *     at fault.
 */
sealed interface BoardState {
    /** Skeletons matching the rows, never a spinner over an empty page. */
    data object Loading : BoardState

    data class Loaded(
        val orders: List<BoardRow>,
        /** The last refresh failed but the list is still real. §6: mark it, do not blank it. */
        val staleMessage: String? = null,
        val refreshing: Boolean = false,
    ) : BoardState

    /** No orders right now — the brief's own copy, and an action. */
    data object Empty : BoardState

    data class Failed(val message: String, val retryable: Boolean) : BoardState
}

/**
 * One order on the board, with its countdown already resolved.
 *
 * `localSeconds` is the live number the bar renders; it starts at the server's
 * `secondsToAccept` and decrements once a second. `expired` is derived from it, so the
 * row cannot show three seconds while the button refuses — the two come from one number.
 */
data class BoardRow(
    val order: VendorOrderDto,
    val localSeconds: Int?,
    /** Set once the accept window has closed on this device. */
    val expired: Boolean,
    /** True while a transition on this row is in flight; the row's buttons are disabled. */
    val busy: Boolean = false,
    /** A message this row owns: "a rider was offered it", or a refusal. */
    val note: String? = null,
) {
    val id: String get() = order.id
    val needsAccept: Boolean get() = order.status == "placed" && !expired
    val needsStart: Boolean get() = order.status == "confirmed"
    val needsReady: Boolean get() = order.status == "preparing"
    val waitingOnRider: Boolean
        get() = order.status in setOf("ready", "rider_assigned", "picked_up", "on_the_way")
}

class BoardViewModel(
    private val api: VendorApiContract,
    private val scope: CoroutineScope,
    private val storeId: () -> String?,
    private val tickMillis: Long = 1_000,
) {
    private val _state = MutableStateFlow<BoardState>(BoardState.Loading)
    val state: StateFlow<BoardState> = _state.asStateFlow()

    private var ticker: Job? = null

    /**
     * Load, then start the clock.
     *
     * Safe to call on every resume and on a pull-to-refresh: a cancelled ticker is
     * replaced, never doubled, so a board left open for a shift runs exactly one timer.
     */
    fun refresh() {
        val id = storeId()
        if (id == null) {
            _state.value = BoardState.Failed("Choose a store first.", retryable = false)
            return
        }

        val current = _state.value
        if (current is BoardState.Loaded) _state.value = current.copy(refreshing = true)
        else _state.value = BoardState.Loading

        scope.launch {
            when (val result = api.board(id)) {
                is ApiResult.Ok -> {
                    val rows = result.value.map { it.toRow() }
                    _state.value = if (rows.isEmpty()) BoardState.Empty else BoardState.Loaded(rows)
                    startTicker()
                }
                is ApiResult.Err -> {
                    // A failed refresh with a good list on screen is a *stale* board, not
                    // a failure: the cook can still work the orders in front of them.
                    _state.value = if (current is BoardState.Loaded && current.orders.isNotEmpty()) {
                        current.copy(refreshing = false, staleMessage = result.error.boardCopy())
                    } else {
                        result.error.toState()
                    }
                    startTicker()
                }
            }
        }
    }

    /** Accept the order. The kitchen has two minutes and this is the tap that spends them. */
    fun accept(orderId: String) = transition(orderId) { api.accept(orderId) }

    /** Confirm the promise and start cooking. The prep time is the confirmed suggestion. */
    fun start(orderId: String, prepMinutes: Int) = transition(orderId) { api.start(orderId, prepMinutes) }

    /**
     * Mark it ready — and keep the platform's answer.
     *
     * The transition always succeeds if the food is finished; `dispatched` is what
     * happened *next*, and it is a note on the row rather than an error, because the
     * order is genuinely ready and the sweep will offer it again within a minute.
     */
    fun markReady(orderId: String) {
        update(orderId) { it.copy(busy = true, note = null) }
        scope.launch {
            when (val result = api.ready(orderId)) {
                is ApiResult.Ok -> {
                    update(result.value.order.id) {
                        it.copy(busy = false, note = result.value.dispatched.sentence)
                    }
                    refreshKeepingNotes()
                }
                is ApiResult.Err -> fail(orderId, result.error)
            }
        }
    }

    /**
     * Re-read the board but keep the notes already on screen.
     *
     * "A rider has been offered this order" is the sentence a cook needs *after* the
     * row has been re-fetched, and a naive refresh would wipe it in the same frame it
     * appeared.
     */
    private fun refreshKeepingNotes() {
        val notes = (_state.value as? BoardState.Loaded)
            ?.orders
            ?.mapNotNull { row -> row.note?.let { row.id to it } }
            ?.toMap()
            .orEmpty()
        refresh()
        if (notes.isEmpty()) return
        val loaded = _state.value as? BoardState.Loaded ?: return
        _state.value = loaded.copy(
            orders = loaded.orders.map { row -> notes[row.id]?.let { row.copy(note = it) } ?: row },
        )
    }

    private fun transition(
        orderId: String,
        call: suspend () -> ApiResult<VendorOrderDto>,
    ) {
        update(orderId) { it.copy(busy = true, note = null) }
        scope.launch {
            when (val result = call()) {
                is ApiResult.Ok -> {
                    update(result.value.id) { it.copy(busy = false) }
                    refreshKeepingNotes()
                }
                is ApiResult.Err -> fail(orderId, result.error)
            }
        }
    }

    private fun fail(orderId: String, error: ApiError) {
        update(orderId) { it.copy(busy = false, note = error.boardCopy()) }
    }

    private fun update(orderId: String, change: (BoardRow) -> BoardRow) {
        val loaded = _state.value as? BoardState.Loaded ?: return
        _state.value = loaded.copy(
            orders = loaded.orders.map { row -> if (row.id == orderId) change(row) else row },
        )
    }

    /**
     * One timer for the whole board.
     *
     * It stops itself when no row has a live countdown left, because a kitchen with
     * eight orders minutely refreshing an idle screen is a battery complaint — and
     * restarts on the next refresh, which is what a new order triggers.
     */
    private fun startTicker() {
        ticker?.cancel()
        ticker = scope.launch {
            while (true) {
                val loaded = _state.value as? BoardState.Loaded ?: return@launch
                val anyLive = loaded.orders.any { (it.localSeconds ?: 0) > 0 }
                if (!anyLive) return@launch

                val next = loaded.orders.map { row ->
                    val seconds = row.localSeconds ?: return@map row
                    if (seconds <= 0) return@map row
                    row.copy(localSeconds = seconds - 1, expired = seconds - 1 <= 0)
                }
                _state.value = loaded.copy(orders = next)
                delay(tickMillis)
            }
        }
    }

    fun onCleared() {
        ticker?.cancel()
        ticker = null
    }

    private fun VendorOrderDto.toRow(): BoardRow {
        val seconds = secondsToAccept
        return BoardRow(
            order = this,
            localSeconds = seconds,
            // The server's verdict is authoritative for the *first* frame: an order
            // that arrived already dead must not render as live for one second.
            expired = acceptExpired || seconds == 0,
        )
    }

    private fun ApiError.toState(): BoardState = when (this) {
        is ApiError.Offline -> BoardState.Failed(
            "You are offline. Showing the last data we had.",
            retryable = true,
        )
        is ApiError.Unauthorized -> BoardState.Failed(
            "Your session ended. Sign in again.",
            retryable = false,
        )
        is ApiError.Transient -> BoardState.Failed("The platform did not answer.", retryable = true)
        is ApiError.Refused -> if (status == 404) BoardState.Empty
        else BoardState.Failed(message, retryable = false)
    }
}

/**
 * The sentence a cook reads for each failure.
 *
 * Written per case because a cook cannot act on `BUSINESS_RULE`, and because the two
 * refusals that actually happen in a kitchen have different fixes: "the window closed"
 * means let it go, "finish the promise first" means the order is in another state.
 */
internal fun ApiError.boardCopy(): String = when (this) {
    is ApiError.Offline -> "You are offline. The order is still on the platform."
    is ApiError.Unauthorized -> "Your session ended. Sign in again."
    is ApiError.Transient -> "The platform did not answer. Try again."
    is ApiError.Refused -> when (code) {
        "BUSINESS_RULE" -> message
        "CONFLICT", "GONE" -> "The accept window closed. This order has gone."
        "FORBIDDEN" -> "This store is not yours to work."
        else -> message
    }
}
