package bd.info.undal.app.customer.substitution

import bd.info.undal.app.core.MoneyFormat
import bd.info.undal.app.core.Substitution
import bd.info.undal.app.customer.data.CustomerApiContract
import bd.info.undal.app.net.ApiError
import bd.info.undal.app.net.ApiResult
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/**
 * The substitution sheet on the tracking screen — R44.
 *
 * ### Why this is its own ViewModel and not a field on `TrackViewModel`
 *
 * The offer arrives on the tracking screen, but the sheet outlives a refresh: a customer
 * staring at a five-minute question must not lose it because the rider moved and the ETA
 * redrew. Keeping it separate means the tracking poll can replace the whole track state
 * without touching an unanswered question.
 *
 * ### What it will not do
 *
 *  * **It will not answer a dead offer.** `canAnswer` needs the status *and* the clock, and
 *    the countdown is recomputed per render from `expiresAtMillis` so a phone that slept
 *    through the expiry sees the timed-out line rather than a live button.
 *  * **It will not decline silently.** The consequence sentence is part of the sheet, before
 *    the tap, because the outcome of a decline is a dish leaving the bill.
 *  * **It will not retry a double tap.** `answering` gates the buttons, because the second
 *    tap on "Send Rui instead" is a second RPC the platform would refuse with a sentence
 *    about a closed offer — and a customer should never see that sentence.
 */
enum class SubstitutionPhase { IDLE, LOADING, READY, ANSWERING, DONE, FAILED }

data class SubstitutionUiState(
    val phase: SubstitutionPhase = SubstitutionPhase.IDLE,
    val orderId: String = "",
    val offerId: String = "",
    val status: Substitution.Status = Substitution.Status.OFFERED,
    val originalName: String = "",
    val replacementName: String = "",
    val perUnitPoisha: Long = 0,
    val qty: Int = 1,
    val reason: String = "",
    val expiresAtMillis: Long = 0,
    /** The new order total after an acceptance, so the track screen can redraw. */
    val newTotalPoisha: Long? = null,
    /** A one-line confirmation or refusal, cleared by the next action. */
    val message: String? = null,
) {
    val money: Substitution.Money get() = Substitution.Money(perUnitPoisha, qty)

    val headline: String get() = Substitution.headline(originalName, replacementName, money)

    val reasonLine: String? get() = Substitution.reasonLine(reason)

    val declineConsequence: String get() = Substitution.declineConsequence(originalName, qty)

    /** The outcome chip once the question is settled; null while it is live. */
    val outcome: String? get() = Substitution.outcomeLine(status, replacementName)

    fun remaining(nowMillis: Long): Long =
        Substitution.remaining(expiresAtMillis, nowMillis)

    fun countdown(nowMillis: Long): String? = Substitution.countdown(remaining(nowMillis))

    fun canAnswer(nowMillis: Long): Boolean =
        Substitution.canAnswer(status, remaining(nowMillis)) && phase != SubstitutionPhase.ANSWERING

    /** True when the sheet has an offer to draw at all. */
    val visible: Boolean get() = phase != SubstitutionPhase.IDLE && offerId.isNotBlank()
}

class SubstitutionViewModel(
    private val api: CustomerApiContract,
    private val scope: CoroutineScope,
) {
    private val _state = MutableStateFlow(SubstitutionUiState())
    val state: StateFlow<SubstitutionUiState> = _state.asStateFlow()

    /**
     * Load the offers on an order and show the live one, if any.
     *
     * Called when the tracking screen opens and after every refresh. If there is no live
     * offer the sheet goes back to `IDLE` — an offer answered on another device must not
     * linger as a button here.
     */
    fun load(orderId: String) {
        _state.value = _state.value.copy(phase = SubstitutionPhase.LOADING, orderId = orderId)
        scope.launch {
            when (val result = api.substitutions(orderId)) {
                is ApiResult.Ok -> {
                    val live = result.value.offers.firstOrNull {
                        it.id == result.value.live
                    } ?: result.value.offers.firstOrNull {
                        it.status == "offered"
                    }
                    _state.value = if (live == null) {
                        _state.value.copy(phase = SubstitutionPhase.IDLE, offerId = "")
                    } else {
                        SubstitutionUiState(
                            phase = SubstitutionPhase.READY,
                            orderId = orderId,
                            offerId = live.id,
                            status = Substitution.Status.of(live.status),
                            originalName = live.originalName,
                            replacementName = live.replacementName,
                            perUnitPoisha = live.deltaPoisha,
                            qty = live.qty,
                            reason = live.reason,
                            expiresAtMillis = parseMillisOr(live.expiresAt, 0L),
                        )
                    }
                }
                is ApiResult.Err -> _state.value = _state.value.copy(
                    phase = SubstitutionPhase.FAILED,
                    message = describe(result.error),
                )
            }
        }
    }

    /** Accept: the swap is applied by the database, through 0184's one implementation. */
    fun accept(note: String? = null) {
        answer(accept = true, note = note)
    }

    /** Decline: the line is untouched and the dish stays. */
    fun decline(note: String? = null) {
        answer(accept = false, note = note)
    }

    private fun answer(accept: Boolean, note: String?) {
        val current = _state.value
        if (current.offerId.isBlank()) return
        _state.value = current.copy(phase = SubstitutionPhase.ANSWERING, message = null)

        scope.launch {
            val result = if (accept) {
                api.acceptSubstitution(current.offerId, note)
            } else {
                api.declineSubstitution(current.offerId, note)
            }
            when (result) {
                is ApiResult.Ok -> _state.value = _state.value.copy(
                    phase = SubstitutionPhase.DONE,
                    status = Substitution.Status.of(result.value.status),
                    newTotalPoisha = result.value.newTotalPoisha,
                    message = if (accept) {
                        "Done — ${current.replacementName} is on its way."
                    } else {
                        "${current.originalName} is off the bill."
                    },
                )
                is ApiResult.Err -> _state.value = _state.value.copy(
                    // Back to READY, not FAILED: the question is still open unless the
                    // server said otherwise, and a customer should be able to try again.
                    phase = SubstitutionPhase.READY,
                    message = describe(result.error),
                )
            }
        }
    }

    /** Close the sheet after an outcome has been read. */
    fun dismiss() {
        _state.value = SubstitutionUiState()
    }

    fun dismissMessage() {
        _state.value = _state.value.copy(message = null)
    }

    /** The total after an acceptance, consumed once by the track screen. */
    fun takeNewTotal(): Long? {
        val total = _state.value.newTotalPoisha
        if (total != null) _state.value = _state.value.copy(newTotalPoisha = null)
        return total
    }

    private fun describe(error: ApiError): String = when (error) {
        is ApiError.Offline -> "No connection. The question is still waiting."
        is ApiError.Refused -> error.message.ifBlank { "That answer was refused." }
        is ApiError.Unauthorized -> "Your session expired. Sign in again."
        is ApiError.Transient -> "The server is busy. Try again in a moment."
    }
}

/** An ISO timestamp to millis, or the fallback — the sheet must never crash on a clock. */
internal fun parseMillisOr(value: String, fallback: Long): Long = try {
    java.time.Instant.parse(value).toEpochMilli()
} catch (_: java.time.format.DateTimeParseException) {
    fallback
}

/** The amount for the sentence: the whole line, signed, formatted without a double sign. */
internal fun lineAmount(perUnitPoisha: Long, qty: Int): String =
    MoneyFormat.plain(perUnitPoisha * qty)
