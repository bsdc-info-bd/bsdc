package bd.info.undal.app.rider.shift

import bd.info.undal.app.net.ApiError
import bd.info.undal.app.net.ApiResult
import bd.info.undal.app.rider.data.RiderApiContract
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/**
 * R2 — the shift switch.
 *
 * One control, and the whole of the rider's relationship with the platform hangs off
 * it: offline means no offers, online means offers and a dot on somebody's map that
 * is purged the moment this goes back.
 *
 * The states are deliberately few. A rider in traffic taps this with one thumb and
 * needs to know, at a glance, three things: am I online, is the app talking to the
 * platform, and did my last tap work. So [Phase] is that third thing, and it is never
 * a spinner without a sentence.
 */
enum class ShiftPhase {
    /** Never asked the platform yet. */
    UNKNOWN,

    /** Offline, and the rider can go online. */
    OFFLINE,

    /** Going online. The requests are two (`start_rider_shift` + D1 session). */
    GOING_ONLINE,

    ONLINE,

    /** Going offline, which purges the D1 dot and the Postgres mirror. */
    GOING_OFFLINE,

    /** Ending the shift, which also closes the shift and freezes any COD collected. */
    ENDING,
}

data class ShiftUiState(
    val phase: ShiftPhase = ShiftPhase.UNKNOWN,
    val shiftId: String? = null,
    /** Copy the rider must read: a refusal, an offline banner, or a COD notice. */
    val message: String? = null,
    /**
     * The cash the rider owes, when ending a shift froze it.
     *
     * Not an error and not dismissible — R6's COD lock is built on this number, and a
     * rider who ends a shift holding ৳1,850 must see ৳1,850 rather than "done".
     */
    val codDuePoisha: Long? = null,
)

class ShiftViewModel(
    private val api: RiderApiContract,
    private val scope: CoroutineScope,
) {
    private val _state = MutableStateFlow(ShiftUiState())
    val state: StateFlow<ShiftUiState> = _state.asStateFlow()

    /**
     * The switch.
     *
     * Refuses while a transition is in flight rather than queueing: two taps in the
     * same second would start and then immediately purge a shift, and the rider would
     * see neither outcome. A disabled switch during [GOING_ONLINE] is honest.
     */
    fun toggle() {
        when (_state.value.phase) {
            ShiftPhase.ONLINE -> goOffline()
            ShiftPhase.OFFLINE -> goOnline()
            else -> Unit
        }
    }

    fun goOnline() {
        if (_state.value.phase in BUSY) return
        _state.value = _state.value.copy(phase = ShiftPhase.GOING_ONLINE, message = null)

        scope.launch {
            when (val result = api.goOnline()) {
                is ApiResult.Ok -> _state.value = ShiftUiState(
                    phase = ShiftPhase.ONLINE,
                    shiftId = result.value.shiftId,
                )
                is ApiResult.Err -> _state.value = ShiftUiState(
                    phase = ShiftPhase.OFFLINE,
                    message = result.error.shiftCopy(),
                )
            }
        }
    }

    /** Offline: the dot goes immediately, the shift stays open. */
    fun goOffline() {
        if (_state.value.phase in BUSY) return
        val previous = _state.value
        _state.value = previous.copy(phase = ShiftPhase.GOING_OFFLINE, message = null)

        scope.launch {
            when (val result = api.goOffline()) {
                is ApiResult.Ok -> _state.value = ShiftUiState(
                    phase = ShiftPhase.OFFLINE,
                    shiftId = previous.shiftId,
                )
                is ApiResult.Err -> _state.value = previous.copy(
                    // The rider asked to go offline and we could not do it. Saying
                    // "online" would be a lie — the platform still thinks they are —
                    // so the phase returns to ONLINE with a message, not to OFFLINE.
                    phase = ShiftPhase.ONLINE,
                    message = "Couldn't go offline: ${result.error.shiftCopy()}",
                )
            }
        }
    }

    /**
     * End the shift.
     *
     * Distinct from going offline: this closes the shift row and, if the rider
     * collected cash, freezes it for remittance. The server refuses while an order is
     * still in their hand (0167), and that refusal is copy the rider can act on.
     */
    fun endShift() {
        if (_state.value.phase in BUSY) return
        _state.value = _state.value.copy(phase = ShiftPhase.ENDING, message = null)

        scope.launch {
            when (val result = api.endShift()) {
                is ApiResult.Ok -> _state.value = ShiftUiState(
                    phase = ShiftPhase.OFFLINE,
                    codDuePoisha = result.value.codDuePoisha.takeIf { it > 0 },
                )
                is ApiResult.Err -> _state.value = _state.value.copy(
                    phase = ShiftPhase.ONLINE,
                    message = result.error.shiftCopy(),
                )
            }
        }
    }

    fun clearMessage() {
        _state.value = _state.value.copy(message = null)
    }

    private companion object {
        val BUSY = setOf(ShiftPhase.GOING_ONLINE, ShiftPhase.GOING_OFFLINE, ShiftPhase.ENDING)
    }
}

/**
 * The sentence a rider reads for each failure.
 *
 * Written per-case rather than `error.message`, because "BUSINESS_RULE" is not
 * something a person can act on and "you are still holding an order" is. This is the
 * copy layer the brief insists on: a rule is told to the rider in words.
 */
internal fun ApiError.shiftCopy(): String = when (this) {
    is ApiError.Offline -> "You are offline. Nothing changed."
    is ApiError.Unauthorized -> "Your session ended. Sign in again."
    is ApiError.Transient -> "The platform did not answer. Try again in a moment."
    is ApiError.Refused -> when (code) {
        "BUSINESS_RULE" -> "Finish the delivery you are holding before ending your shift."
        "CONFLICT" -> "That was already done from another device."
        else -> message
    }
}
