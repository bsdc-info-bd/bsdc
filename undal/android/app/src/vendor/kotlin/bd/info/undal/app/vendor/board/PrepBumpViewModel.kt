package bd.info.undal.app.vendor.board

import bd.info.undal.app.core.PrepClock
import bd.info.undal.app.net.ApiResult
import bd.info.undal.app.vendor.data.ClockView
import bd.info.undal.app.vendor.data.LateOrderDto
import bd.info.undal.app.vendor.data.PrepBumpResult
import bd.info.undal.app.vendor.data.VendorClockApi
import bd.info.undal.app.vendor.data.bumpConfirmationFor
import bd.info.undal.app.vendor.data.describeBumpFailure
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/**
 * The kitchen's clock and the bump sheet — R44, `0194`.
 *
 * `PrepViewModel` (V4) already lets a cook choose the time *before* accepting. This is the
 * other half: the promise has been made, the customer is watching a countdown, and the food
 * will be late. The differences are the whole design:
 *
 *  1. **A bump needs a reason and a cap.** The reason is what the customer is told; the cap
 *     (three in two hours) is what stops a kitchen from bumping instead of refusing. Both are
 *     enforced by the database; this class mirrors them so the sheet can disable the button
 *     and say why, instead of letting a cook tap into a refusal.
 *  2. **The board and the sheet share one refresh.** `clock(storeId)` is the only read, and a
 *     successful bump re-reads it rather than patching the local list — the late count and the
 *     ordering are the server's, and a local edit would drift within one tick.
 *  3. **A failure never blanks the board.** The last known clock stays on screen with the
 *     refusal beside it: a kitchen with no signal still needs to know which bags are late.
 */
data class BumpSheetState(
    val orderId: String = "",
    val currentMinutes: Int = 0,
    /** What the cook is proposing, seeded from the current promise. */
    val minutes: Int = 0,
    val reason: String = "",
    val bumpsUsed: Int = 0,
    val status: String = "",
    val sending: Boolean = false,
    /** The server's or `:core`'s sentence after a successful change. */
    val confirmation: String? = null,
) {
    val visible: Boolean get() = orderId.isNotBlank()

    /** Why the form cannot be sent, or empty. Shown live under the field. */
    val problem: String
        get() = PrepClock.validate(minutes, currentMinutes, reason)

    val canSend: Boolean get() = !sending && problem.isEmpty() && confirmation == null

    val blockedReason: String get() = PrepClock.bumpBlockedReason(status, bumpsUsed)

    /** What the customer's new estimate will read. */
    val preview: String get() = "The customer will see ${minutes} minutes."
}

data class ClockState(
    val loading: Boolean = true,
    val storeId: String = "",
    val late: Int = 0,
    val orders: List<LateOrderDto> = emptyList(),
    val serverLine: String = "",
    val maxBumps: Int = PrepClock.MAX_BUMPS,
    val notifyFrom: Int = PrepClock.NOTIFY_FROM_MINUTES,
    /** A refusal or a status sentence; cleared by the next action. */
    val message: String? = null,
    val sheet: BumpSheetState = BumpSheetState(),
) {
    /** The header; the server's sentence wins because it knows the live order count. */
    val line: String
        get() = serverLine.ifBlank { PrepClock.boardLine(orders.size, late) }

    val hasLate: Boolean get() = late > 0
}

class PrepBumpViewModel(
    private val api: VendorClockApi,
    private val scope: CoroutineScope,
) {
    private val _state = MutableStateFlow(ClockState())
    val state: StateFlow<ClockState> = _state.asStateFlow()

    /** Load the clock. Called on open and after every bump. */
    fun refresh(storeId: String) {
        _state.value = _state.value.copy(loading = true, storeId = storeId, message = null)
        scope.launch {
            when (val result = api.clock(storeId)) {
                is ApiResult.Ok -> apply(result.value)
                is ApiResult.Err -> _state.value = _state.value.copy(
                    loading = false,
                    // The board keeps its last contents: a shop with no signal still needs to
                    // know which bags are late, and an empty list would say the opposite.
                    message = describeBumpFailure(result.error),
                )
            }
        }
    }

    private fun apply(view: ClockView) {
        _state.value = _state.value.copy(
            loading = false,
            late = view.late,
            orders = view.orders,
            serverLine = view.line,
            maxBumps = view.limits.maxBumps,
            notifyFrom = view.limits.notifyFromMinutes,
        )
    }

    /** Open the sheet for one order, seeded with the promise it currently has. */
    fun openSheet(order: LateOrderDto) {
        val blocked = PrepClock.bumpBlockedReason(order.status, order.bumps)
        _state.value = _state.value.copy(
            message = blocked.ifBlank { null },
            sheet = BumpSheetState(
                orderId = order.orderId,
                currentMinutes = order.prepMinutes,
                // Seed the proposal at the promise plus what is already late, rounded up to
                // five minutes: the sheet opens on the number that would actually fix it.
                minutes = suggest(order),
                reason = "",
                bumpsUsed = order.bumps,
                status = order.status,
            ),
        )
    }

    /**
     * The proposal that would make the order on time again.
     *
     * Rounded up to the next five minutes because a kitchen cannot plate to the minute, and
     * clamped into the database's window so the opening value is never one the form would
     * refuse.
     */
    fun suggest(order: LateOrderDto): Int {
        val needed = order.prepMinutes + order.minutesLate.coerceAtLeast(0) + 5
        val rounded = ((needed + 4) / 5) * 5
        return rounded.coerceIn(PrepClock.ALLOWED_MINUTES.first, PrepClock.ALLOWED_MINUTES.last)
    }

    fun setMinutes(minutes: Int) {
        _state.value = _state.value.copy(
            sheet = _state.value.sheet.copy(minutes = minutes, confirmation = null),
        )
    }

    fun setReason(reason: String) {
        _state.value = _state.value.copy(
            sheet = _state.value.sheet.copy(reason = reason, confirmation = null),
        )
    }

    /** Send the bump. The button is already disabled unless `canSend`. */
    fun send() {
        val sheet = _state.value.sheet
        if (!sheet.canSend) return
        _state.value = _state.value.copy(
            sheet = sheet.copy(sending = true),
            message = null,
        )
        scope.launch {
            val result = api.bumpPrep(sheet.orderId, sheet.minutes, sheet.reason.trim())
            when (result) {
                is ApiResult.Ok -> {
                    val confirmation = confirmationFor(result.value)
                    _state.value = _state.value.copy(
                        sheet = _state.value.sheet.copy(
                            sending = false,
                            confirmation = confirmation,
                            bumpsUsed = sheet.bumpsUsed + 1,
                            currentMinutes = result.value.minutes,
                        ),
                    )
                    // Re-read: the late count changed, and the ordering is the server's.
                    refresh(_state.value.storeId)
                }
                is ApiResult.Err -> _state.value = _state.value.copy(
                    sheet = _state.value.sheet.copy(sending = false),
                    message = describeBumpFailure(result.error),
                )
            }
        }
    }

    fun closeSheet() {
        _state.value = _state.value.copy(sheet = BumpSheetState())
    }

    fun dismissMessage() {
        _state.value = _state.value.copy(message = null)
    }

    private fun confirmationFor(result: PrepBumpResult): String {
        val base = bumpConfirmationFor(result)
        // Say whether the customer was told, which is the fact a shop actually cares about
        // and the one the sheet must not leave it to guess.
        val told = when {
            result.customerNotified -> " The customer has been told."
            result.deltaMinutes >= _state.value.notifyFrom -> ""
            else -> ""
        }
        return base + told
    }
}
