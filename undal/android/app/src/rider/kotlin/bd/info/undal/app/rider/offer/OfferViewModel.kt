package bd.info.undal.app.rider.offer

import bd.info.undal.app.core.Countdown
import bd.info.undal.app.core.RejectReason
import bd.info.undal.app.net.ApiError
import bd.info.undal.app.net.ApiResult
import bd.info.undal.app.rider.data.OfferDto
import bd.info.undal.app.rider.data.RiderApiContract
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/**
 * R3 — the offer card, and the sixty seconds it lives for.
 *
 * The whole screen is one state machine, and the states are the brief's: loading,
 * loaded (with a live countdown), accepting, rejecting (reason sheet), refused (the
 * no-alternative rule), expired, empty. Modelling it as a sealed class rather than a
 * handful of booleans is what makes "an offer cannot be accepted after it expired" a
 * fact the compiler sees rather than a race the rider loses.
 *
 * The clock is injected. `nowMillis` is a parameter so the tests drive sixty seconds
 * in three lines instead of waiting for them, and the *server's* expiry is the only
 * authority on when the offer dies.
 */
sealed interface OfferUiState {
    /** Fetching. A skeleton, never a spinner over an empty page (§6). */
    data object Loading : OfferUiState

    /** No offer right now. The honest state for most of a shift. */
    data object Empty : OfferUiState

    data class Live(
        val offer: OfferDto,
        val tick: Countdown.Tick,
        val accepting: Boolean = false,
        val rejectSheetOpen: Boolean = false,
    ) : OfferUiState

    /** The window closed. The card is replaced by "the offer expired" and a refresh. */
    data object Expired : OfferUiState

    /** The decline was refused because nobody else could take it. */
    data class RejectRefused(val message: String, val messageBn: String) : OfferUiState

    /** Accepted. The screen moves to the active delivery. */
    data class Accepted(val orderId: String, val address: String) : OfferUiState

    /** A network or server failure with copy the rider can act on. */
    data class Failed(val message: String, val retryable: Boolean) : OfferUiState
}

class OfferViewModel(
    private val api: RiderApiContract,
    private val scope: CoroutineScope,
    private val nowMillis: () -> Long = System::currentTimeMillis,
    private val totalSeconds: Int = 60,
) {
    private val _state = MutableStateFlow<OfferUiState>(OfferUiState.Loading)
    val state: StateFlow<OfferUiState> = _state.asStateFlow()

    private var ticker: Job? = null

    /** Load the live offer. Safe to call on every resume: a rider who backgrounded the
     * app returns to the same offer, or to "none", never to a stale card. */
    fun refresh() {
        _state.value = OfferUiState.Loading
        scope.launch {
            when (val result = api.offerOrNothing()) {
                is ApiResult.Ok -> {
                    val offer = result.value
                    if (offer == null) {
                        stopTicker()
                        _state.value = OfferUiState.Empty
                    } else {
                        showOffer(offer)
                    }
                }
                is ApiResult.Err -> {
                    stopTicker()
                    _state.value = result.error.toState()
                }
            }
        }
    }

    /**
     * Accept.
     *
     * The countdown is checked *before* the call as well as after it: tapping Accept
     * at 0.2 s remaining is a race the server would win, and a rider who sees "accepted"
     * then "expired" believes the app lied. The server is still the authority — its
     * `409` on a dead offer is handled — but the local check removes the common case.
     */
    fun accept() {
        val live = _state.value as? OfferUiState.Live ?: return
        if (!live.tick.actionable || live.accepting) return

        _state.value = live.copy(accepting = true)
        scope.launch {
            when (val result = api.accept(live.offer.assignmentId)) {
                is ApiResult.Ok -> {
                    stopTicker()
                    _state.value = OfferUiState.Accepted(
                        orderId = result.value.orderId.ifBlank { live.offer.orderId },
                        // The full address only exists after the accept — that is the
                        // reward for taking the bag (§5.3), and the reason this field
                        // is read from the accept response rather than the offer.
                        address = result.value.address,
                    )
                }
                is ApiResult.Err -> {
                    stopTicker()
                    _state.value = result.error.toState()
                }
            }
        }
    }

    /** Open the reason sheet. Nothing is sent until a reason is chosen. */
    fun openRejectSheet() {
        val live = _state.value as? OfferUiState.Live ?: return
        _state.value = live.copy(rejectSheetOpen = true)
    }

    fun dismissRejectSheet() {
        val live = _state.value as? OfferUiState.Live ?: return
        _state.value = live.copy(rejectSheetOpen = false)
    }

    /**
     * Decline, with the reason the rider chose.
     *
     * Three outcomes that are *not* errors: accepted (the decline landed), refused
     * (no alternative rider — the platform's rule, in words), and expired (the offer
     * died while the sheet was open). Only a transport failure is a failure.
     */
    fun reject(reason: RejectReason) {
        val live = _state.value as? OfferUiState.Live ?: return
        _state.value = live.copy(rejectSheetOpen = false)
        scope.launch {
            when (val result = api.reject(live.offer.assignmentId, reason.code)) {
                is ApiResult.Ok -> {
                    stopTicker()
                    // The decline landed. The next offer arrives on its own; the card
                    // returns to "waiting" rather than pretending to know what is next.
                    _state.value = OfferUiState.Empty
                }
                is ApiResult.Err -> _state.value = when (val error = result.error) {
                    is ApiError.Refused -> when (error.code) {
                        "BUSINESS_RULE" -> OfferUiState.RejectRefused(
                            message = error.message.ifBlank {
                                "Another rider must be available before you can decline."
                            },
                            messageBn = bd.info.undal.app.core.RejectOutcome.Refused.fallback().messageBn,
                        )
                        "CONFLICT", "GONE" -> OfferUiState.Expired
                        else -> OfferUiState.Failed(error.message, retryable = false)
                    }
                    is ApiError.Unauthorized -> OfferUiState.Failed(
                        "Your session ended. Sign in again to see offers.",
                        retryable = false,
                    )
                    is ApiError.Offline -> OfferUiState.Failed(
                        "You are offline. The offer is still live for ${live.tick.secondsRemaining}s.",
                        retryable = true,
                    )
                    is ApiError.Transient -> OfferUiState.Failed(
                        "The platform did not answer. Try again.",
                        retryable = true,
                    )
                }
            }
        }
    }

    /**
     * Start rendering the countdown.
     *
     * A `Job` that re-renders at [Countdown.nextFrameMillis] and stops itself when the
     * offer expires — the state becomes [OfferUiState.Expired] exactly once, not once
     * per frame.
     */
    private fun showOffer(offer: OfferDto) {
        val expiresAt = offer.expiresAt?.let(::parseIsoMillis)
        if (expiresAt == null) {
            // An offer with no expiry (or one we cannot read) is not one we can honour:
            // a card with no clock would let a rider tap Accept on a dead offer, and
            // the server would answer 409 — after they had already told a customer
            // they were coming.
            _state.value = OfferUiState.Failed("This offer has no timer. Refresh.", true)
            return
        }
        if (Countdown.remainingSeconds(expiresAt, nowMillis()) <= 0) {
            _state.value = OfferUiState.Expired
            return
        }

        _state.value = OfferUiState.Live(
            offer = offer,
            tick = Countdown.tick(expiresAt, nowMillis(), totalSeconds),
        )
        stopTicker()
        ticker = scope.launch {
            while (true) {
                val current = _state.value as? OfferUiState.Live ?: return@launch
                val tick = Countdown.tick(expiresAt, nowMillis(), totalSeconds)
                if (!tick.actionable) {
                    _state.value = OfferUiState.Expired
                    return@launch
                }
                _state.value = current.copy(tick = tick)
                delay(Countdown.nextFrameMillis(tick.secondsRemaining))
            }
        }
    }

    private fun stopTicker() {
        ticker?.cancel()
        ticker = null
    }

    /** Screen left. A ticker outliving its screen is a battery complaint. */
    fun onCleared() = stopTicker()

    private fun ApiError.toState(): OfferUiState = when (this) {
        is ApiError.Offline -> OfferUiState.Failed(
            "You are offline. Showing the last data we had.",
            retryable = true,
        )
        is ApiError.Unauthorized -> OfferUiState.Failed(
            "Your session ended. Sign in again to see offers.",
            retryable = false,
        )
        is ApiError.Transient -> OfferUiState.Failed("The platform did not answer.", retryable = true)
        is ApiError.Refused -> if (status == 404) OfferUiState.Empty
        else OfferUiState.Failed(message, retryable = false)
    }
}

/**
 * `2026-12-04T10:00:00Z` (or with `.sss` / a `+06:00` offset) to epoch millis.
 *
 * `java.time.Instant` would be the obvious choice and is *not* used: it exists on
 * API 26 uncompiled, but this parser also has to run under a plain JVM unit test, and
 * one implementation that is exercised by the tests is worth more than a platform
 * class that is not. The format is deliberately narrow — strict on the date and time,
 * forgiving only on fractional seconds and the offset — because a lenient date parser
 * is how an offer ends up displayed as sixty seconds when it had three.
 */
fun parseIsoMillis(value: String): Long? {
    // Indexed, not destructured: `List` only defines component1..component5, and a
    // destructuring declaration of eight would not compile.
    val parts = scanIso(value) ?: return null
    val year = parts[0]
    val month = parts[1]
    val day = parts[2]
    val hour = parts[3]
    val minute = parts[4]
    val second = parts[5]
    val fraction = parts[6]
    val offset = parts[7]

    val y = year.toInt()
    val mo = month.toInt()
    val d = day.toInt()
    val h = hour.toInt()
    val mi = minute.toInt()
    val s = second.toInt()
    if (mo !in 1..12 || d !in 1..31 || h !in 0..23 || mi !in 0..59 || s !in 0..60) return null
    if (d > daysInMonth(y, mo)) return null

    var millis = daysFromCivil(y, mo, d) * 86_400_000L
    millis += (h * 3600L + mi * 60L + s) * 1000L
    millis += if (fraction.isEmpty()) 0L else fraction.padEnd(3, '0').take(3).toLong()

    // `+06:00` means local time; UTC is that instant minus the offset.
    if (offset.isNotEmpty() && offset != "Z" && offset != "z") {
        val sign = if (offset[0] == '-') -1 else 1
        val offsetHours = offset.substring(1, 3).toInt()
        val offsetMinutes = offset.substring(4, 6).toInt()
        millis -= sign * (offsetHours * 3600L + offsetMinutes * 60L) * 1000L
    }
    return millis
}

/**
 * The shape Postgres sends: `yyyy-MM-ddTHH:mm:ss[.fffffff](Z|±hh:mm)`.
 *
 * A **manual scanner** rather than a `Regex`. Two reasons, and the second is the one
 * that decided it: 3,000-digit strings — a hostile `expires_at` — make `java.util.regex`
 * recurse and throw `StackOverflowError`, which is an `Error` and therefore escapes
 * every `runCatching` in this file; and a destructured match allocates a list of
 * strings per tick, on a screen that re-renders four times a second.
 */
private fun scanIso(value: String): List<String>? {
    val text = value.trim()
    var at = 0

    fun digits(count: Int): String? {
        if (at + count > text.length) return null
        for (index in at until at + count) {
            if (!text[index].isDigit()) return null
        }
        val slice = text.substring(at, at + count)
        at += count
        return slice
    }

    fun literal(char: Char): Boolean {
        if (at >= text.length || text[at] != char) return false
        at += 1
        return true
    }

    val year = digits(4) ?: return null
    if (!literal('-')) return null
    val month = digits(2) ?: return null
    if (!literal('-')) return null
    val day = digits(2) ?: return null
    if (!literal('T') && !literal('t') && !literal(' ')) return null
    val hour = digits(2) ?: return null
    if (!literal(':')) return null
    val minute = digits(2) ?: return null
    if (!literal(':')) return null
    val second = digits(2) ?: return null

    var fraction = ""
    if (at < text.length && text[at] == '.') {
        at += 1
        val overflow = StringBuilder()
        while (at < text.length && text[at].isDigit()) {
            if (overflow.length < 9) overflow.append(text[at])
            at += 1
        }
        // `.`, then nothing: not a timestamp we can honour.
        if (overflow.isEmpty()) return null
        fraction = overflow.toString()
    }

    val rest = text.substring(at)
    val offset = when {
        rest == "Z" || rest == "z" -> rest
        rest.length == 6 && (rest[0] == '+' || rest[0] == '-') &&
            rest[1].isDigit() && rest[2].isDigit() && rest[3] == ':' &&
            rest[4].isDigit() && rest[5].isDigit() -> rest
        else -> return null
    }

    return listOf(year, month, day, hour, minute, second, fraction, offset)
}

private fun daysInMonth(year: Int, month: Int): Int = when (month) {
    1, 3, 5, 7, 8, 10, 12 -> 31
    4, 6, 9, 11 -> 30
    2 -> if (isLeap(year)) 29 else 28
    else -> 0
}

private fun isLeap(year: Int): Boolean =
    (year % 4 == 0 && year % 100 != 0) || year % 400 == 0

/**
 * Days since 1970-01-01, Howard Hinnant's civil-from-days inverse.
 *
 * Arithmetic rather than a lookup table: it is exact for every proleptic Gregorian
 * date, including the leap years a table gets wrong once a century.
 */
private fun daysFromCivil(year: Int, month: Int, day: Int): Long {
    val y = if (month <= 2) year - 1 else year
    val era = (if (y >= 0) y else y - 399) / 400
    val yoe = y - era * 400
    val doy = (153 * (if (month > 2) month - 3 else month + 9) + 2) / 5 + day - 1
    val doe = yoe * 365 + yoe / 4 - yoe / 100 + doy
    return era.toLong() * 146_097L + doe - 719_468L
}
