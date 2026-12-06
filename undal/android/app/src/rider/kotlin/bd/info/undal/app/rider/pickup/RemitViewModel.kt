package bd.info.undal.app.rider.pickup

import bd.info.undal.app.core.Earnings
import bd.info.undal.app.core.Money
import bd.info.undal.app.core.MoneyFormat
import bd.info.undal.app.net.ApiError
import bd.info.undal.app.net.ApiResult
import bd.info.undal.app.rider.data.RiderApiContract
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/**
 * R33 — the remittance screen: handing the day's cash back.
 *
 * A COD rider collects cash all day and owes it to the platform. The submission is a
 * *claim* — "I am handing over ৳1,850" — and the server reconciles it against what the
 * ledger says was collected. Two things follow, and they are why this screen is more than
 * a number field:
 *
 *   1. **The expected amount is shown, not guessed at.** The rider types the amount, and
 *      the difference from expected is computed locally with the same arithmetic the server
 *      uses, so a shortfall is visible *before* submission rather than as a refusal after.
 *   2. **An explanation is mandatory when it does not balance.** In either direction. A
 *      shortfall is money missing; an excess is money that is not theirs, usually an order
 *      closed twice on a second phone. Both need a note, and a note that is never asked for
 *      is a note that is never written.
 *
 * The amounts are in poisha as integers throughout. A rider never types a decimal into this
 * field: they type taka, and the parser converts — which is where `fromTaka` earns its
 * place, because "1850.5" typed by a thumb must not become a `Double`.
 */
enum class RemitPhase {
    IDLE,
    /** The expected cash has been fetched. */
    READY,
    SUBMITTING,
    /** Accepted, and the server's new due is shown. */
    SUBMITTED,
    /** Refused — by the guard, or by the parser. */
    REFUSED,
    /** The network failed. Nothing was submitted; retrying is safe. */
    OFFLINE,
}

data class RemitUiState(
    val phase: RemitPhase = RemitPhase.IDLE,
    val shiftId: String = "",
    /** What the ledger says the rider collected. */
    val expected: Money = Money.ZERO,
    /** What the rider has typed, in taka, as a string — so a half-typed number survives. */
    val amountInput: String = "",
    val note: String = "",
    /** What the platform still says is due after a successful submission. */
    val remainingDue: Money? = null,
    val message: String? = null,
    /** Live reconciliation of the typed amount against expected. Null until it parses. */
    val check: Earnings.CashCheck? = null,
)

class RemitViewModel(
    private val api: RiderApiContract,
    private val scope: CoroutineScope,
) {
    private val _state = MutableStateFlow(RemitUiState())
    val state: StateFlow<RemitUiState> = _state.asStateFlow()

    /** Load the shift and the expected cash. Call once when the screen opens. */
    fun load(shiftId: String) {
        _state.value = _state.value.copy(phase = RemitPhase.IDLE, shiftId = shiftId)
        scope.launch {
            when (val result = api.cod()) {
                is ApiResult.Ok -> _state.value = _state.value.copy(
                    phase = RemitPhase.READY,
                    shiftId = result.value.shiftId.ifEmpty { shiftId },
                    expected = Money(result.value.duePoisha),
                )
                is ApiResult.Err -> _state.value = _state.value.copy(
                    phase = RemitPhase.OFFLINE,
                    message = result.error.remitCopy(),
                )
            }
        }
    }

    /**
     * The amount field.
     *
     * Rejects characters rather than sanitising them silently: a rider who types "1,850"
     * and sees "1850" is fine, one who types "18.5.0" and sees "185" has been lied to. The
     * input is kept as a string so a trailing decimal point mid-typing does not become a
     * zero.
     */
    fun onAmountChange(input: String) {
        val cleaned = input.filter { it.isDigit() || it == '.' }
        if (!cleaned.isParsableTaka()) {
            // Not an error yet — the field is simply not finished. The message is cleared.
            _state.value = _state.value.copy(amountInput = cleaned, message = null, check = null)
            return
        }
        val amount = Money.fromTaka(cleaned) ?: return
        _state.value = _state.value.copy(
            amountInput = cleaned,
            message = null,
            check = Earnings.CashCheck(collected = amount, expected = _state.value.expected),
        )
    }

    fun onNoteChange(note: String) {
        _state.value = _state.value.copy(note = note.take(200))
    }

    /**
     * Submit.
     *
     * Refuses locally in the three cases the server would refuse anyway, because a round
     * trip that ends in "you owe us an explanation" is a minute of a rider's day spent on
     * a message this screen could have shown immediately.
     */
    fun submit() {
        val state = _state.value
        if (state.phase == RemitPhase.SUBMITTING || state.phase == RemitPhase.SUBMITTED) return
        val amount = Money.fromTaka(state.amountInput)
        if (amount == null) {
            _state.value = state.copy(
                phase = RemitPhase.REFUSED,
                message = "Enter the amount you are handing over.",
            )
            return
        }
        if (amount.isZero) {
            _state.value = state.copy(phase = RemitPhase.REFUSED, message = "The amount cannot be zero.")
            return
        }
        val check = Earnings.CashCheck(collected = amount, expected = state.expected)
        if (check.needsExplanation && state.note.isBlank()) {
            _state.value = state.copy(
                phase = RemitPhase.REFUSED,
                check = check,
                message = if (check.shortfall.poisha > 0) {
                    "You are ${MoneyFormat.format(check.shortfall)} short. Say why."
                } else {
                    "That is ${MoneyFormat.format(check.excess)} more than expected. Say why."
                },
            )
            return
        }

        _state.value = state.copy(phase = RemitPhase.SUBMITTING, check = check, message = null)

        scope.launch {
            when (val result = api.remit(state.shiftId, amount.poisha, state.note)) {
                is ApiResult.Ok -> _state.value = _state.value.copy(
                    phase = RemitPhase.SUBMITTED,
                    remainingDue = Money(result.value.duePoisha),
                    message = if (result.value.duePoisha == 0L) {
                        "Handed over. You owe nothing."
                    } else {
                        "Handed over. ${MoneyFormat.format(Money(result.value.duePoisha))} still due."
                    },
                )
                is ApiResult.Err -> _state.value = _state.value.copy(
                    phase = if (result.error is ApiError.Offline || result.error is ApiError.Transient) {
                        RemitPhase.OFFLINE
                    } else {
                        RemitPhase.REFUSED
                    },
                    message = result.error.remitCopy(),
                )
            }
        }
    }
}

/**
 * Taka as a rider types it, to integer poisha — or null when it is not a finished number.
 *
 * Deliberately not `toDouble()`: `"1850.555".toDouble()` parses, and then the poisha are a
 * floating-point approximation of money. The string is split at the decimal point and the
 * fraction is padded or refused, which makes "1850.5" mean 185050 and "1850.555" mean
 * nothing at all.
 */
internal fun Money.Companion.fromTaka(input: String): Money? {
    if (input.isEmpty() || input.count { it == '.' } > 1) return null
    val parts = input.split('.')
    val taka = parts[0].ifEmpty { "0" }.toLongOrNull() ?: return null
    val fraction = if (parts.size == 2) parts[1] else ""
    if (fraction.length > 2) return null
    val poisha = when (fraction.length) {
        0 -> 0
        1 -> (fraction.toIntOrNull() ?: return null) * 10
        else -> fraction.toIntOrNull() ?: return null
    }
    return Money(taka * 100 + poisha)
}

/** Whether a half-typed amount is worth parsing yet. */
internal fun String.isParsableTaka(): Boolean = isNotEmpty() && this != "."

internal fun ApiError.remitCopy(): String = when (this) {
    is ApiError.Offline -> "You are offline. Nothing was submitted."
    is ApiError.Unauthorized -> "Your session ended. Sign in again."
    is ApiError.Transient -> "The platform did not answer. Try again — nothing was submitted."
    is ApiError.Refused -> when (code) {
        "BUSINESS_RULE" -> "Finish the orders in your hand before handing over cash."
        "CONFLICT" -> "This shift was already closed from another device."
        else -> message
    }
}
