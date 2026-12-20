package bd.info.undal.app.vendor.board

import android.os.SystemClock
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
 *     from `accept_by`, and a monotonic elapsed clock measures time since the request.
 *     The wall clock is never consulted — a cook with a fast clock would otherwise see an order
 *     they had already lost, and one with a slow clock would tap Accept into a 409.
 *  2. **An expired order does not vanish.** §5.1: at 0:00 the order leaves the board
 *     and the screen says to refresh rather than asserting cancellation before the
 *     watchdog confirms it. A row that silently disappears is a cook who thinks the app lost an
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
 * `secondsToAccept` and is recalculated from monotonic elapsed time. `expired` is derived from it, so the
 * row cannot show three seconds while the button refuses — the two come from one number.
 */
data class BoardRow(
    val order: VendorOrderDto,
    val localSeconds: Int?,
    /** Set once the accept window has closed on this device. */
    val expired: Boolean,
    /** True while a transition on this row is in flight; the row's buttons are disabled. */
    val busy: Boolean = false,
    val uncertain: Boolean = false,
    val deadlineElapsedMillis: Long? = null,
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
    private val elapsedMillis: () -> Long = SystemClock::elapsedRealtime,
) {
    private val _state = MutableStateFlow<BoardState>(BoardState.Loading)
    val state: StateFlow<BoardState> = _state.asStateFlow()

    private var ticker: Job? = null
    private var refreshGeneration = 0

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
        if (current is BoardState.Loaded && current.orders.any { it.busy }) return
        val generation = ++refreshGeneration
        val requestedAt = elapsedMillis()
        if (current is BoardState.Loaded) _state.value = current.copy(refreshing = true)
        else _state.value = BoardState.Loading

        scope.launch {
            when (val result = api.board(id)) {
                is ApiResult.Ok -> {
                    if (generation != refreshGeneration) return@launch
                    val previous = (_state.value as? BoardState.Loaded)?.orders?.associateBy { it.id }.orEmpty()
                    val rows = result.value.map { order ->
                        val prior = previous[order.id]
                        val stillUncertain = prior?.uncertain == true && prior.order.status == order.status
                        order.toRow(requestedAt).copy(
                            uncertain = stillUncertain,
                            note = if (stillUncertain || prior?.uncertain == false) prior?.note else null,
                        )
                    }
                    _state.value = if (rows.isEmpty()) BoardState.Empty else BoardState.Loaded(rows)
                    // Three panels of the brief say the bar is at 0:00 the instant the
                    // window closes, not one second later — so no frame is ever drawn
                    // showing `0:01 left — accept this order` for a dead order.
                    expireClosedWindows()
                    startTicker()
                }
                is ApiResult.Err -> {
                    if (generation != refreshGeneration) return@launch
                    // A failed refresh with a good list on screen is a *stale* board, not
                    // a failure: the cook can still work the orders in front of them.
                    val latest = _state.value as? BoardState.Loaded
                    _state.value = if (latest != null && latest.orders.isNotEmpty()) {
                        latest.copy(refreshing = false, staleMessage = result.error.boardCopy())
                    } else {
                        result.error.toState()
                    }
                    expireClosedWindows()
                    startTicker()
                }
            }
        }
    }

    /** Accept the order. The kitchen has two minutes and this is the tap that spends them. */
    fun accept(orderId: String) = transition(orderId, "placed") { api.accept(orderId) }

    /** Confirm the promise and start cooking. The prep time is the confirmed suggestion. */
    fun start(orderId: String, prepMinutes: Int) = transition(orderId, "confirmed") { api.start(orderId, prepMinutes) }

    /**
     * Mark it ready — and keep the platform's answer.
     *
     * The transition always succeeds if the food is finished; `dispatched` is what
     * happened *next*, and it is a note on the row rather than an error, because the
     * order is genuinely ready and the sweep will offer it again within a minute.
     */
    fun markReady(orderId: String) {
        if (!begin(orderId, "preparing")) return
        scope.launch {
            when (val result = api.ready(orderId)) {
                is ApiResult.Ok -> {
                    // The order the transition returned *is* the authoritative one, and
                    // the sentence belongs to it. Re-fetching and then re-attaching the
                    // note was racy by construction: the read could land before the state
                    // it was meant to describe. One update, from one response.
                    update(result.value.order.id) {
                        it.copy(order = result.value.order, busy = false, note = result.value.dispatched.sentence)
                    }
                }
                is ApiResult.Err -> fail(orderId, result.error)
            }
        }
    }

    /**
     * Turn any row whose window has closed into its expired form, once, on arrival.
     *
     * This is the fix for the bug the tests caught: `localSeconds == 0` arrived with
     * `expired == false`, so the first frame still offered an Accept button on an order
     * the platform had already cancelled.
     */
    private fun expireClosedWindows() {
        val loaded = _state.value as? BoardState.Loaded ?: return
        _state.value = loaded.copy(
            orders = loaded.orders.map { row ->
                val seconds = row.localSeconds
                if (seconds != null && seconds <= 0) row.copy(expired = true) else row
            },
        )
    }

    private fun transition(
        orderId: String,
        expectedStatus: String,
        call: suspend () -> ApiResult<VendorOrderDto>,
    ) {
        if (!begin(orderId, expectedStatus)) return
        scope.launch {
            when (val result = call()) {
                is ApiResult.Ok -> {
                    update(orderId) { result.value.toRow(elapsedMillis()).copy(note = it.note) }
                    refresh()
                }
                is ApiResult.Err -> fail(orderId, result.error)
            }
        }
    }

    private fun begin(orderId: String, expectedStatus: String): Boolean {
        val loaded = _state.value as? BoardState.Loaded ?: return false
        val row = loaded.orders.firstOrNull { it.id == orderId } ?: return false
        if (loaded.refreshing || row.busy || row.uncertain || row.order.status != expectedStatus) return false
        if (expectedStatus == "placed" &&
            (row.expired || row.deadlineElapsedMillis == null || elapsedMillis() >= row.deadlineElapsedMillis)
        ) {
            update(orderId) { it.copy(expired = true, localSeconds = 0) }
            return false
        }
        update(orderId) { it.copy(busy = true, note = null) }
        return true
    }

    /** Explicit human acknowledgement; a read of the old status alone proves no outcome. */
    fun acknowledgeUncertain(orderId: String) {
        update(orderId) { if (it.uncertain) it.copy(uncertain = false, note = null) else it }
    }

    private fun fail(orderId: String, error: ApiError) {
        val uncertain = error is ApiError.Offline || error is ApiError.Transient
        update(orderId) { it.copy(
            busy = false,
            uncertain = uncertain,
            note = if (uncertain) "Outcome unknown. Refresh and check the order before allowing another attempt." else error.boardCopy(),
        ) }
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
                // Nothing to count: do not schedule a frame at all. A kitchen with eight
                // accepted orders must not run a one-second timer for the whole shift.
                val anyLive = loaded.orders.any { (it.localSeconds ?: 0) > 0 }
                if (!anyLive) return@launch

                // **Delay first.** The first version decremented before its first
                // `delay`, so a fresh 2:00 window rendered as 1:59 in the same frame it
                // arrived — a bar that is wrong on the one frame a cook actually looks
                // at. The test that caught it asserts 120 after one `runCurrent()`.
                delay(tickMillis)

                val current = _state.value as? BoardState.Loaded ?: return@launch
                _state.value = current.copy(
                    orders = current.orders.map { row ->
                        val seconds = row.localSeconds ?: return@map row
                        if (seconds <= 0) return@map row
                        val deadline = row.deadlineElapsedMillis ?: return@map row
                        val remaining = (deadline - elapsedMillis()).coerceAtLeast(0)
                        val next = ((remaining + 999) / 1_000).toInt()
                        row.copy(localSeconds = next, expired = next <= 0)
                    },
                )
            }
        }
    }

    fun onCleared() {
        ticker?.cancel()
        ticker = null
    }

    private fun VendorOrderDto.toRow(requestedAt: Long): BoardRow {
        val deadline = secondsToAccept?.let { requestedAt + it.coerceAtLeast(0) * 1_000L }
        val seconds = deadline?.let { (((it - elapsedMillis()).coerceAtLeast(0) + 999) / 1_000).toInt() }
        return BoardRow(
            order = this,
            localSeconds = seconds,
            deadlineElapsedMillis = deadline,
            // The server's verdict is authoritative for the *first* frame: an order
            // that arrived already dead must not render as live for one second.
            expired = acceptExpired || seconds == 0,
        )
    }

    private fun ApiError.toState(): BoardState = when (this) {
        is ApiError.Offline -> BoardState.Failed(
            "You are offline. The board could not be loaded.",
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
        "CONFLICT", "GONE" -> message
        "FORBIDDEN" -> "This store is not yours to work."
        else -> message
    }
}
