package bd.info.undal.app.customer.schedule

import bd.info.undal.app.core.ScheduleSlot
import bd.info.undal.app.customer.data.CustomerApiContract
import bd.info.undal.app.customer.data.OrderDto
import bd.info.undal.app.customer.customerCopy
import bd.info.undal.app.net.ApiResult
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import java.time.Instant

/**
 * The delivery-window picker, on an order that has been placed but not started.
 *
 * ### Where it lives in the journey
 *
 * Two entry points, and the second is why this is a screen rather than a checkout field:
 *
 *  1. **After placing.** "Your order is in. Eat it at eight?" A kitchen that receives a
 *     scheduled order while the customer is still on the confirmation screen can start it
 *     early, and a customer who wanted dinner at eight is not surprised by lunch at two.
 *  2. **From the order screen.** `undal.schedule_order` accepts a change while the order is
 *     `placed` or `confirmed`, and a customer who has to cancel and re-order to move dinner
 *     by an hour is a customer who does not move dinner, they cancel.
 *
 * ### What it refuses to do
 *
 *  * **It will not offer an impossible slot.** The week is drawn in full so a customer can
 *    see that dinner exists today, but a window inside the kitchen's notice is disabled with
 *    the reason on it — [ScheduleSlot.refusal] is the same three rules the database applies.
 *  * **It will not send a time the picker would not accept.** [confirm] re-checks the chosen
 *    slot against the clock at the moment of the tap, because a picker opened at 17:55 and
 *    confirmed at 18:02 must not book the 18:00 window it drew as available.
 *  * **It will not claim a slot the server refused.** A `409` from a kitchen that started
 *    cooking while the sheet was open is the most likely refusal, and it is shown as the
 *    sentence it is, not swallowed into a generic failure.
 *  * **It will not report success from a stale answer.** The confirmation quotes the server's
 *    own `releasesAt`; the screen never builds that number itself.
 */
enum class SchedulePhase { PLANNING, SENDING, PLANNED, FAILED }

data class ScheduleUiState(
    val phase: SchedulePhase = SchedulePhase.PLANNING,
    val orderId: String = "",
    /** Every window from today to a week out, available or not. */
    val slots: List<ScheduleSlot.Slot> = emptyList(),
    /** The slot the customer has chosen. Null until they tap one, or until [preferred]. */
    val chosen: ScheduleSlot.Slot? = null,
    /**
     * When this state was last built.
     *
     * Kept for `describe`'s "in 4 hours" and for rebuilding the grid after a refusal, and
     * deliberately *not* what availability is judged against: a screen passes its own
     * ticking clock to [reason] instead, so a sheet left open past 18:00 closes the dinner
     * window rather than offering one that will be refused at the tap.
     */
    val builtAtMillis: Long = 0,
    /** Set from the server's answer: when the kitchen must start for the promise to hold. */
    val releasesAtMillis: Long? = null,
    /** The confirmation sentence after a success. */
    val confirmation: String? = null,
    /** A refusal or failure, in the customer's words. */
    val error: String? = null,
    /** Set when the order was read and already carried a window. Drives [isScheduled]. */
    val hadWindow: Boolean = false,
) {
    /**
     * The windows a customer may pick, in menu order.
     *
     * Filtered against [nowMillis] rather than [ScheduleSlot.Slot.available], because that
     * flag was true when the week was drawn and a sheet can sit open for an hour. The flag
     * still records *why* a window was closed at draw time; the clock decides whether it
     * still is.
     */
    fun openSlots(nowMillis: Long): List<ScheduleSlot.Slot> =
        slots.filter { ScheduleSlot.refusal(it, nowMillis) == null }

    /**
     * Why a window cannot be taken now, or null when it can.
     *
     * [ScheduleSlot.refusal] first and the drawn [ScheduleSlot.Slot.note] second: the note
     * carries the one rule the clock cannot answer — a day beyond the booking horizon — and
     * the refusal carries the two that it can.
     */
    fun reason(slot: ScheduleSlot.Slot, nowMillis: Long): String? =
        ScheduleSlot.refusal(slot, nowMillis) ?: slot.note

    /** The soonest window that can still be cooked, which the picker highlights. */
    fun preferred(nowMillis: Long): ScheduleSlot.Slot? =
        slots.firstOrNull { ScheduleSlot.refusal(it, nowMillis) == null }

    /**
     * What *Book this window* is called, or the reason it is disabled.
     *
     * The chosen slot wins over the recommendation: a customer who deliberately picked
     * Saturday must not be silently overridden by the recommendation.
     */
    fun chosenOrPreferred(nowMillis: Long): ScheduleSlot.Slot? = chosen ?: preferred(nowMillis)

    /** The one sentence under the confirm button. */
    fun summary(nowMillis: Long): String? =
        chosenOrPreferred(nowMillis)?.let { ScheduleSlot.describe(it, nowMillis) }

    /**
     * Whether the button is live.
     *
     * `started` as well as `refusal`, so the button and the row agree: `refusal` tolerates a
     * minute of clock skew, and a button that stays lit for a window the grid is already
     * telling the customer has begun is a button that lies. `confirm()` would still refuse
     * it, which is the safety net — but a net under a live button is a bad screen.
     */
    fun canConfirm(nowMillis: Long): Boolean {
        if (phase != SchedulePhase.PLANNING) return false
        val slot = chosenOrPreferred(nowMillis) ?: return false
        return slot.startsAtMillis >= nowMillis && ScheduleSlot.refusal(slot, nowMillis) == null
    }

    /** The one sentence that decides whether the button is enabled. */
    fun blocker(nowMillis: Long): String? = when {
        phase == SchedulePhase.SENDING -> "Booking your window…"
        phase == SchedulePhase.PLANNED -> "Window booked."
        phase == SchedulePhase.FAILED -> "Could not book that window. Try again."
        slots.isEmpty() -> "No windows are open right now."
        chosenOrPreferred(nowMillis) == null -> "Every window is too soon. Pick a later day."
        chosenOrPreferred(nowMillis)!!.startsAtMillis < nowMillis -> ScheduleSlot.STARTED
        else -> ScheduleSlot.refusal(chosenOrPreferred(nowMillis)!!, nowMillis)
    }

    /**
     * True when the order is on a window already, so the sheet offers `asSoonAsPossible`.
     *
     * Three ways to be true, and the third is the one that was missing: the server just
     * confirmed a booking, the server just cleared one... or the order arrived *already*
     * scheduled. Without [hadWindow] a customer who opened the sheet on an order booked for
     * dinner saw no way back to "as soon as possible" — the one action `0184` added
     * specifically so a mistaken schedule could be undone.
     */
    val isScheduled: Boolean
        get() = releasesAtMillis != null || confirmation != null || hadWindow
}

class ScheduleViewModel(
    private val api: CustomerApiContract,
    private val scope: CoroutineScope,
    /**
     * The clock, as a parameter for the same reason `DropoffViewModel` takes one: a test that
     * walks from 11:00 to 19:00 must not take eight hours.
     */
    private val now: () -> Long = System::currentTimeMillis,
) {
    private val _state = MutableStateFlow(ScheduleUiState())
    val state: StateFlow<ScheduleUiState> = _state.asStateFlow()

    /**
     * Open the picker for an order.
     *
     * The week is drawn immediately from [now], before any call, because the picker's whole
     * content is arithmetic on the clock. The order is read only to learn whether it is
     * already on a window, and a failed read is not a failed picker: a customer can still
     * choose a slot, and the server decides.
     */
    fun open(orderId: String) {
        // Read once, before the launch: the state is drawn from this instant, and a
        // coroutine that re-read the clock would rebuild the grid against a different one
        // than `builtAtMillis` records.
        val at = now()
        _state.value = ScheduleUiState(
            phase = SchedulePhase.PLANNING,
            orderId = orderId,
            slots = ScheduleSlot.week(at, ScheduleSlot.DHAKA_OFFSET_MS),
            builtAtMillis = at,
        )
        scope.launch {
            when (val result = api.order(orderId)) {
                is ApiResult.Ok -> onOrder(result.value, at)
                // Not an error state: the picker is usable without the order. A customer on
                // a bad connection should be able to book a window, not read a retry banner
                // above a grid of perfectly good times.
                is ApiResult.Err -> Unit
            }
        }
    }

    private fun onOrder(order: OrderDto, at: Long) {
        val existing = ScheduleSlot.fromIso(order.scheduledFor)
        val slots = ScheduleSlot.week(at, ScheduleSlot.DHAKA_OFFSET_MS)
        _state.value = _state.value.copy(
            slots = slots,
            builtAtMillis = at,
            hadWindow = existing != null,
            // An order already on a window opens on *that* window, so a customer changing
            // 19:00 to 20:00 does not have to find it again.
            chosen = slots.firstOrNull { existing != null && it.startsAtMillis == existing },
        )
    }

    /**
     * Pick a window.
     *
     * Three refusals, and the middle one is the subtle one:
     *
     *  * a row that was **drawn closed** does nothing — it was never offered;
     *  * a row that has **started**, even inside the database's one-minute skew grace, is
     *    refused. `refusal` tolerates a fast phone clock so the server does not reject a
     *    good request; that tolerance must not be spent letting a customer book a window
     *    the picker is simultaneously telling them has begun;
     *  * a row whose `refusal` is non-null for notice or horizon is refused with the reason.
     */
    fun choose(slot: ScheduleSlot.Slot) {
        if (!slot.available) return
        val at = now()
        val started = slot.startsAtMillis < at
        val refusal = ScheduleSlot.refusal(slot, at)
        if (started || refusal != null) {
            // The picker was drawn minutes ago; the clock has moved. Say so instead of
            // accepting a window the server will refuse with a `22007`.
            //
            // `chosen` is *cleared* here and the grid is rebuilt from the same read of the
            // clock. Keeping the old choice would leave the screen holding a `Slot` from a
            // list it has just replaced: the row would no longer be drawn as selected, and
            // the summary under the button would describe a window that is gone.
            _state.value = _state.value.copy(
                // Two different refusals wearing one message would be a lie: a row that has
                // begun has passed, and a row still in the future is too soon to cook. Both
                // sentences come from `ScheduleSlot`, so the banner and the row's note are
                // never two wordings of one fact.
                error = if (started) ScheduleSlot.STARTED else refusal,
                builtAtMillis = at,
                chosen = null,
                slots = ScheduleSlot.week(at, ScheduleSlot.DHAKA_OFFSET_MS),
            )
            return
        }
        _state.value = _state.value.copy(chosen = slot, error = null)
    }

    /**
     * Book [chosen][ScheduleUiState.chosen], or the recommendation if nothing was picked.
     *
     * One request, one screen state. The chosen slot is re-validated here because this is the
     * last moment before a promise is made: between drawing the grid and tapping the button a
     * customer may have read the address twice and eleven minutes may have passed.
     */
    fun confirm() {
        val current = _state.value
        if (current.phase == SchedulePhase.SENDING) return
        val at = now()
        val slot = current.chosenOrPreferred(at) ?: run {
            _state.value = current.copy(error = current.blocker(at))
            return
        }

        /*
         * Refuse a window that has begun, and **do not re-target to the recommendation**.
         *
         * That was the bug this check exists to prevent: `chosenOrPreferred` falls back to
         * the recommendation only when nothing is chosen, so a chosen-but-dead window must
         * be refused rather than quietly replaced. Booking 12:00 tomorrow because the
         * customer's 18:00 today elapsed would be the platform promising a delivery they
         * never asked for — and a promise the kitchen cooks.
         */
        val started = slot.startsAtMillis < at
        val refusal = ScheduleSlot.refusal(slot, at)
        if (started || refusal != null) {
            _state.value = current.copy(
                error = if (started) ScheduleSlot.STARTED else refusal,
                builtAtMillis = at,
                // Cleared so the recommendation takes over and the button has something
                // live to book on the next tap, while the row that died is redrawn closed.
                chosen = null,
                slots = ScheduleSlot.week(at, ScheduleSlot.DHAKA_OFFSET_MS),
            )
            return
        }

        _state.value = current.copy(
            phase = SchedulePhase.SENDING,
            builtAtMillis = at,
            error = null,
        )
        scope.launch {
            val iso = Instant.ofEpochMilli(slot.startsAtMillis).toString()
            when (val result = api.schedule(current.orderId, iso)) {
                is ApiResult.Ok -> succeeded(slot, result.value, at)
                is ApiResult.Err -> _state.value = _state.value.copy(
                    phase = SchedulePhase.FAILED,
                    error = result.error.customerCopy(),
                )
            }
        }
    }

    /** Go back to as soon as possible. `when = null` is the request the database defines. */
    fun asSoonAsPossible() {
        val current = _state.value
        if (current.phase == SchedulePhase.SENDING || current.orderId.isBlank()) return
        _state.value = current.copy(phase = SchedulePhase.SENDING, error = null)
        scope.launch {
            when (val result = api.schedule(current.orderId, null)) {
                is ApiResult.Ok -> _state.value = _state.value.copy(
                    phase = SchedulePhase.PLANNED,
                    releasesAtMillis = null,
                    confirmation = "Back to as soon as possible. The kitchen will start when the order comes in.",
                    error = null,
                )
                is ApiResult.Err -> _state.value = _state.value.copy(
                    phase = SchedulePhase.FAILED,
                    error = result.error.customerCopy(),
                )
            }
        }
    }

    private fun succeeded(slot: ScheduleSlot.Slot, answer: ScheduleAnswerDto, at: Long) {
        val releases = ScheduleSlot.fromIso(answer.releasesAt)
        _state.value = _state.value.copy(
            phase = SchedulePhase.PLANNED,
            releasesAtMillis = releases,
            // The sentence is rebuilt from the *server's* order rather than the slot the
            // phone sent, so a kitchen that narrowed the window is what the customer reads.
            confirmation = sentence(slot, releases, at),
            error = null,
        )
    }

    /** Clear a message so a retry does not re-read the last refusal. */
    fun dismissError() {
        _state.value = _state.value.copy(error = null)
    }

    private companion object {
        /**
         * "Tomorrow · Dinner · 18:00–22:00 — the kitchen starts at 16:30."
         *
         * The second half is the platform's own answer and the reason this screen is worth
         * having: a customer who knows the kitchen starts at 16:30 understands why the order
         * cannot be moved to 17:00. When the server sends no release time the first half
         * stands alone rather than showing an empty promise.
         */
        fun sentence(slot: ScheduleSlot.Slot, releasesAtMillis: Long?, at: Long): String {
            val base = ScheduleSlot.describe(slot, at)
            if (releasesAtMillis == null) return "$base booked."
            val local = Instant.ofEpochMilli(releasesAtMillis + ScheduleSlot.DHAKA_OFFSET_MS)
                .atOffset(java.time.ZoneOffset.UTC)
            val hh = local.hour.toString().padStart(2, '0')
            val mm = local.minute.toString().padStart(2, '0')
            return "$base — the kitchen starts at $hh:$mm."
        }
    }
}
