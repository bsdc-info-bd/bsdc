package bd.info.undal.app.rider.shifts

import bd.info.undal.app.core.ShiftSlots
import bd.info.undal.app.core.WallClock
import bd.info.undal.app.net.ApiError
import bd.info.undal.app.net.ApiResult
import bd.info.undal.app.rider.data.RiderApiContract
import bd.info.undal.app.rider.data.ShiftSlotDto
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/**
 * The week a rider books — R42.
 *
 * The shift switch answers "am I online now". This screen answers "when will I be", which is
 * the only form of the question a dispatcher can plan against. Two things make it a real
 * feature rather than a calendar:
 *
 *  1. **A slot has a capacity, and it is counted by the database.** A rider who books the
 *     last place is guaranteed work for those hours; a rider who is told "7 places left"
 *     and then arrives to a full street is a rider who stops believing the app.
 *  2. **A booking is a commitment that is scored.** A missed slot becomes a row, and
 *     `reliabilityPct` is what the dispatcher sees beside an offer. That is why this screen
 *     shows the score next to the button: agreeing to a shift is a decision with a cost.
 *
 * The phase machine is small and total. There is no "unknown" state after [load], because a
 * screen that cannot say whether it has data is the screen a rider taps a dead button on.
 */
enum class ShiftsPhase {
    LOADING,
    LOADED,
    /** The read failed; the message says whether a retry is worth it. */
    FAILED,
}

data class SlotView(
    val slot: ShiftSlots.Slot,
    /** The server's own verdict, refined locally for the lead-time rule. */
    val verdict: ShiftSlots.Verdict,
    /** The shift the rider already holds that this one clashes with, if any. */
    val clashesWith: ShiftSlots.Slot?,
) {
    /** A rider may tap only an open slot with no clash. */
    val enabled: Boolean
        get() = verdict == ShiftSlots.Verdict.Open && clashesWith == null

    /** The sentence under the row, or null when the row needs none. */
    val note: String?
        get() = when {
            clashesWith != null -> "Clashes with your ${clashesWith.label()} shift."
            verdict is ShiftSlots.Verdict.AlreadyBooked -> "You are booked on this one."
            verdict is ShiftSlots.Verdict.Full -> "Full."
            verdict is ShiftSlots.Verdict.Finished -> "Finished."
            verdict is ShiftSlots.Verdict.TooSoon -> "Starts in ${verdict.minutesAway} minutes — too soon to book."
            slot.bonusPoisha > 0 -> "৳${slot.bonusPoisha / 100} bonus for this window."
            else -> null
        }
}

data class ShiftsUiState(
    val phase: ShiftsPhase = ShiftsPhase.LOADING,
    val slots: List<SlotView> = emptyList(),
    /** The rider's own bookings, which is what a clash is measured against. */
    val mine: List<ShiftSlots.Slot> = emptyList(),
    /** The slot currently being booked, so its row can show a spinner. */
    val bookingId: String? = null,
    /** A one-line confirmation, cleared by the next action. */
    val message: String? = null,
    val failed: String? = null,
    /** The next unstarted slot, offered at the top of the screen. */
    val next: ShiftSlots.Slot? = null,
) {
    val isEmpty: Boolean get() = phase == ShiftsPhase.LOADED && slots.isEmpty()
}

class ShiftsViewModel(
    private val api: RiderApiContract,
    private val scope: CoroutineScope,
    private val nowMillis: () -> Long = System::currentTimeMillis,
) {
    private val _state = MutableStateFlow(ShiftsUiState())
    val state: StateFlow<ShiftsUiState> = _state.asStateFlow()

    fun load(days: Int = 7) {
        _state.value = _state.value.copy(phase = ShiftsPhase.LOADING, failed = null)
        scope.launch {
            when (val result = api.shifts(days)) {
                is ApiResult.Ok -> {
                    val now = nowMillis()
                    val slots = result.value.slots.map { it.toSlot() }
                    val mine = slots.filter { it.mine }
                    _state.value = ShiftsUiState(
                        phase = ShiftsPhase.LOADED,
                        slots = slots.map { view(it, mine, now) }.sortedBy { it.slot.startsAtMillis },
                        mine = mine,
                        next = ShiftSlots.next(slots, now),
                        message = _state.value.message,
                    )
                }
                is ApiResult.Err -> _state.value = _state.value.copy(
                    phase = ShiftsPhase.FAILED,
                    failed = describe(result.error),
                )
            }
        }
    }

    /**
     * Book a slot.
     *
     * The local refusal comes first and is *total*: a full row, a clashing row and a row
     * starting in ten minutes are all refused without a request, because the answer would
     * be the same and the round trip is a second the rider spends staring at a spinner.
     */
    fun book(slotId: String) {
        val view = _state.value.slots.firstOrNull { it.slot.id == slotId } ?: return
        if (!view.enabled) {
            _state.value = _state.value.copy(
                message = view.note ?: "That shift cannot be booked right now.",
            )
            return
        }
        _state.value = _state.value.copy(bookingId = slotId, message = null)
        scope.launch {
            when (val result = api.bookShift(slotId)) {
                is ApiResult.Ok -> {
                    val booked = view.slot.copy(mine = true, booked = view.slot.booked + 1)
                    val slots = _state.value.slots.map {
                        if (it.slot.id == slotId) {
                            it.copy(slot = booked, verdict = ShiftSlots.Verdict.AlreadyBooked)
                        } else {
                            it
                        }
                    }
                    val mine = _state.value.mine + booked
                    _state.value = _state.value.copy(
                        slots = slots.map { it.copy(clashesWith = ShiftSlots.clash(it.slot, mine)) },
                        mine = mine,
                        bookingId = null,
                        message = "Booked. ${booked.label()} · ${booked.zoneLabel()}.",
                    )
                }
                is ApiResult.Err -> _state.value = _state.value.copy(
                    bookingId = null,
                    message = describe(result.error),
                )
            }
        }
    }

    fun clearMessage() {
        _state.value = _state.value.copy(message = null, failed = null)
    }

    private fun view(slot: ShiftSlots.Slot, mine: List<ShiftSlots.Slot>, now: Long): SlotView =
        SlotView(
            slot = slot,
            // The database's `mine` is a fact; the lead-time and capacity rules are this
            // screen's, so a slot the server would accept but this app refuses (a start in
            // ten minutes) is refused before the tap.
            verdict = if (slot.mine) ShiftSlots.Verdict.AlreadyBooked else slot.bookable(now),
            clashesWith = ShiftSlots.clash(slot, mine),
        )

    private fun describe(error: ApiError): String = when (error) {
        is ApiError.Offline -> "No signal. Your bookings are still there — pull to retry."
        is ApiError.Refused -> error.message.ifBlank { "That shift is not available." }
        is ApiError.Unauthorized -> "Your session expired. Sign in again."
        is ApiError.Transient -> "The platform is busy. Try again in a moment."
    }
}

/**
 * The wire row as the domain type.
 *
 * Timestamps arrive as ISO-8601 strings and are parsed here, once, rather than in a
 * composable: a screen that parses its own dates is a screen with an `IllegalArgumentException`
 * in a `remember` block on a handset whose clock is set to 1970.
 */
private fun ShiftSlotDto.toSlot(): ShiftSlots.Slot = ShiftSlots.Slot(
    id = id,
    zoneName = zoneName,
    startsAtMillis = parseInstant(startsAt),
    endsAtMillis = parseInstant(endsAt),
    capacity = capacity,
    booked = booked,
    bonusPoisha = bonusPoisha,
    mine = mine,
)

/**
 * An ISO-8601 instant to epoch millis, or `0` when it cannot be read.
 *
 * `0` rather than an exception: a slot whose timestamp the phone cannot parse is a slot
 * with a booking window in 1970, which the lead-time rule already refuses, and a crash on
 * the shifts screen would take the whole tab with it.
 */
internal fun parseInstant(value: String): Long {
    if (value.isBlank()) return 0
    return try {
        java.time.Instant.parse(value).toEpochMilli()
    } catch (_: java.time.format.DateTimeParseException) {
        0L
    }
}

/** "18:00–22:00" for a slot, without a formatter that needs a locale. */
internal fun windowLabel(startMillis: Long, endMillis: Long): String =
    "${WallClock.timeOf(startMillis)}–${WallClock.timeOf(endMillis)}"
