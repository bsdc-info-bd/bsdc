package bd.info.undal.app.rider.pickup

import bd.info.undal.app.net.ApiError
import bd.info.undal.app.net.ApiResult
import bd.info.undal.app.rider.data.RiderApiContract
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/**
 * R33 — the QR pickup handshake.
 *
 * The vendor shows a QR at the counter. The rider scans it. That scan is what proves the
 * handover happened in the shop, by the person who is now carrying the food — and it is
 * the reason the platform can tell a rider "you collected this" from "you say you collected
 * this".
 *
 * ### Why the scan is not just a local check
 *
 * The token is 20 characters from a CSPRNG, stored only as a `sha256`, single-use, and
 * valid for 30 minutes (R7). So the phone cannot decide on its own whether a QR is good:
 * the only way to know a token has not been consumed is to ask. The scan therefore always
 * goes to the network, and **the three refusals are the interesting part of this screen**:
 *
 *   - `CONSUMED` — the vendor already marked it picked up. Usually a double-scan at the
 *     counter; occasionally a vendor closing orders from the till.
 *   - `EXPIRED` — more than 30 minutes since the order was placed. The rider should ask the
 *     vendor to re-issue, which is a different action from re-scanning.
 *   - `MISMATCH` — the QR belongs to another order. This is the one that matters: at a
 *     counter with four bags, it is a real and common mistake, and telling the rider
 *     "invalid" instead of "that is the order behind you" wastes a delivery.
 *
 * ### The manual code
 *
 * A camera fails: cracked lens, steam, a phone whose camera permission was denied once and
 * never re-granted. So the same screen accepts the 20 characters typed by hand, and both
 * paths call the same verify. The typist is slower and no less trustworthy.
 */
enum class PickupPhase {
    /** Waiting for a scan. */
    READY,
    VERIFYING,
    /** Accepted — the order is in the rider's hand. */
    VERIFIED,
    /** Refused, with a reason the rider can act on. */
    REFUSED,
    /** The network failed. Retrying is safe; the token is only consumed by a success. */
    OFFLINE,
}

data class PickupUiState(
    val phase: PickupPhase = PickupPhase.READY,
    val orderId: String = "",
    /** The scanned or typed token, kept on screen after a refusal so it can be corrected. */
    val token: String = "",
    /** The sentence shown under the field. */
    val message: String? = null,
    /** True when the refusal is worth retrying with the same code (a network blip). */
    val retryable: Boolean = false,
    /** The vendor's own name, once the platform confirms which order this was. */
    val confirmedOrder: String = "",
)

class PickupViewModel(
    private val api: RiderApiContract,
    private val scope: CoroutineScope,
) {
    private val _state = MutableStateFlow(PickupUiState())
    val state: StateFlow<PickupUiState> = _state.asStateFlow()

    /** Bind to an order — the rider taps "Scan pickup" on a card that already knows which. */
    fun bind(orderId: String) {
        _state.value = _state.value.copy(orderId = orderId, phase = PickupPhase.READY, message = null)
    }

    /**
     * Submit a token.
     *
     * `token` is normalised here rather than at the field, because the QR reader and the
     * keyboard both land in this function and they disagree about case: the QR is upper,
     * the alphabet has no lowercase to confuse, and a rider typing will use either. A
     * 20-character code with a lowercase letter in it is the same code.
     */
    fun submit(rawToken: String) {
        val token = normalise(rawToken)
        if (token.length != TOKEN_LENGTH) {
            _state.value = _state.value.copy(
                phase = PickupPhase.REFUSED,
                token = token,
                retryable = false,
                message = "That code is ${token.length} characters; it should be $TOKEN_LENGTH.",
            )
            return
        }
        if (_state.value.phase == PickupPhase.VERIFYING) return
        val orderId = _state.value.orderId
        if (orderId.isEmpty()) {
            // Nothing to verify against: the screen was opened without an order. Saying so
            // is better than sending a request the Worker will refuse with a 400.
            _state.value = _state.value.copy(phase = PickupPhase.REFUSED, message = "Open this from an order.")
            return
        }

        _state.value = _state.value.copy(phase = PickupPhase.VERIFYING, token = token, message = null)

        scope.launch {
            when (val result = api.verifyPickup(orderId, token)) {
                is ApiResult.Ok -> _state.value = if (result.value.ok) {
                    _state.value.copy(
                        phase = PickupPhase.VERIFIED,
                        confirmedOrder = result.value.orderId,
                        message = "Picked up. The platform knows you have it.",
                        retryable = false,
                    )
                } else {
                    // A 200 with `ok: false` is how the Worker reports a token that is
                    // stale but structurally valid. It is a refusal, not a success.
                    _state.value.copy(
                        phase = PickupPhase.REFUSED,
                        message = result.value.reason.pickupCopy(),
                        retryable = false,
                    )
                }
                is ApiResult.Err -> _state.value = when (val error = result.error) {
                    is ApiError.Offline, is ApiError.Transient -> _state.value.copy(
                        phase = PickupPhase.OFFLINE,
                        // The token is NOT consumed by a failed request: a retry is correct
                        // and the rider must not be told to ask the vendor for a new one.
                        message = "No connection. Scan again when you have signal — the code is still valid.",
                        retryable = true,
                    )
                    else -> _state.value.copy(
                        phase = PickupPhase.REFUSED,
                        message = error.pickupCopy(),
                        retryable = false,
                    )
                }
            }
        }
    }

    fun reset() {
        _state.value = _state.value.copy(phase = PickupPhase.READY, token = "", message = null)
    }

    private companion object {
        /** R7 mints 20 characters. The client validates the length, not the content. */
        const val TOKEN_LENGTH = 20
    }
}

/** Upper-case, and drop the whitespace a paste or a keyboard can introduce. */
internal fun normalise(raw: String): String =
    raw.filterNot { it.isWhitespace() }.uppercase()

/**
 * The Worker's refusal, as a sentence with an action behind it.
 *
 * Each of these asks the rider to do something different — re-scan, ask for a new code,
 * walk to another bag — so a single "invalid code" would be a message that costs a minute
 * at every wrong turn.
 */
internal fun String.pickupCopy(): String = when (uppercase()) {
    "CONSUMED" -> "This was already marked picked up. Check the order before you ride."
    "EXPIRED" -> "This code is more than 30 minutes old. Ask the vendor to re-issue it."
    "MISMATCH" -> "That code is for a different order. Check the bag you are carrying."
    "NOT_READY" -> "The vendor has not marked this ready yet."
    "" -> "The platform refused the code. Try scanning again."
    else -> this
}

internal fun ApiError.pickupCopy(): String = when (this) {
    is ApiError.Refused -> code.pickupCopy().let { if (it == code) message else it }
    is ApiError.Unauthorized -> "Your session has ended. Sign in again."
    is ApiError.Offline, is ApiError.Transient ->
        "No connection. Scan again when you have signal — the code is still valid."
}
