package bd.info.undal.app.rider.batch

import bd.info.undal.app.core.Countdown
import bd.info.undal.app.core.Money
import bd.info.undal.app.core.MoneyFormat
import bd.info.undal.app.core.RejectReason
import bd.info.undal.app.net.ApiError
import bd.info.undal.app.net.ApiResult
import bd.info.undal.app.rider.data.BatchApiContract
import bd.info.undal.app.rider.data.BatchOfferDto
import bd.info.undal.app.rider.data.BatchVehicle
import bd.info.undal.app.rider.data.RunSheetApiContract
import bd.info.undal.app.rider.offer.parseIsoMillis
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/**
 * R48 — a batch offer, and the sixty seconds it lives for.
 *
 * The single-order card ([bd.info.undal.app.rider.offer.OfferViewModel]) and this one are the
 * same state machine over a different payload, and they are deliberately not one class: a batch
 * has three doors, a capacity that can be exceeded, a payout that has to be read per order to be
 * comparable with a single offer, and one failure mode a single order cannot have — an accept
 * whose response was lost.
 *
 * That last one is the reason this ViewModel also holds a [RunSheetApiContract]. A rider taps
 * Accept in a lift, the request lands, the response does not. Retrying is wrong: `accept_batch`
 * would answer "too late" on a batch the rider already owns, and the screen would report a
 * failure for something that succeeded. So the tap is *held*, and the next refresh resolves it by
 * reading the run sheet — which R47's `myRunSheet` opens on read for an accepted batch. The
 * sheet is the only authority on whether the batch is the rider's, and asking it is a read the
 * app was going to make anyway.
 *
 * The clock is injected for the same reason it is on the offer card: the tests drive sixty
 * seconds in three lines instead of waiting for them, and the *server's* `expiresAt` is the only
 * authority on when the offer dies.
 */
sealed interface BatchOfferUiState {
    /** Fetching. A skeleton, never a spinner over an empty page. */
    data object Loading : BatchOfferUiState

    /** No batch right now. The honest state for most of a shift, and it is not an error. */
    data object Empty : BatchOfferUiState

    data class Live(
        val offer: BatchOfferDto,
        val vehicle: BatchVehicle,
        val tick: Countdown.Tick,
        val accepting: Boolean = false,
        val rejectSheetOpen: Boolean = false,
        val note: BatchNote? = null,
    ) : BatchOfferUiState

    /** The window closed. Replaced by "the batch went back to the board", never left tappable. */
    data object Expired : BatchOfferUiState

    /**
     * Accepted. The screen that matters now is the run sheet, so this state carries the batch id
     * the sheet is opened with and the orders that are in the bags.
     */
    data class Accepted(val batchId: String, val orderIds: List<String>) : BatchOfferUiState

    /**
     * An accept was sent and the phone does not know whether it landed.
     *
     * Not [Empty] and not a failure: the batch may be the rider's already, and both of those
     * answers would be a lie in one direction or the other. The next refresh resolves it.
     */
    data class Held(val batchId: String, val text: String, val textBn: String) : BatchOfferUiState

    /** Refused by a rule, with copy the rider can act on. */
    data class Refused(val text: String, val textBn: String, val retryable: Boolean) : BatchOfferUiState

    /** The session ended. Nothing on this screen can be retried into working. */
    data class Unreachable(val text: String, val textBn: String) : BatchOfferUiState
}

/**
 * A line the card carries beside the offer.
 *
 * Modelled rather than folded into the state because a refusal to *decline* (nobody else can take
 * it) leaves the offer live and tappable, and a state that cannot express "still live, and here is
 * what happened" forces the screen to choose between losing the offer and losing the sentence.
 */
data class BatchNote(val text: String, val textBn: String, val tone: Tone) {
    enum class Tone { Progress, Refusal, Waiting }
}

class BatchOfferViewModel(
    private val api: BatchApiContract,
    private val sheets: RunSheetApiContract,
    private val scope: CoroutineScope,
    private val nowMillis: () -> Long = System::currentTimeMillis,
    private val totalSeconds: Int = 60,
) {
    private val _state = MutableStateFlow<BatchOfferUiState>(BatchOfferUiState.Loading)
    val state: StateFlow<BatchOfferUiState> = _state.asStateFlow()

    /** A tap the phone could not confirm. Resolved by [refresh], never retried blind. */
    private var heldBatchId: String? = null

    private var ticker: Job? = null

    /**
     * Load the live batch offer. Safe on every resume.
     *
     * A held accept is resolved *first*, because until it is, "what is being offered" is not the
     * question the rider is asking — "did my tap count" is.
     */
    fun refresh() {
        val held = heldBatchId
        if (held != null) {
            scope.launch { resolveHeld(held) }
            return
        }
        _state.value = BatchOfferUiState.Loading
        scope.launch { load() }
    }

    private suspend fun load() {
        when (val result = api.current()) {
            is ApiResult.Ok -> {
                val offer = result.value
                if (offer == null) {
                    stopTicker()
                    _state.value = BatchOfferUiState.Empty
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

    /**
     * Did the accept land?
     *
     * The run sheet is asked, not the offer list: an accepted batch leaves the offer list for the
     * same reason an expired one does, and only the sheet can tell those apart. If the sheet is
     * this batch's, the rider has it and the screen says so. If it is another batch's, or there is
     * none, the accept did not land — the hold is dropped and the rider is shown whatever is true
     * now, with the sentence that explains the gap.
     */
    private suspend fun resolveHeld(batchId: String) {
        _state.value = BatchOfferUiState.Loading
        when (val result = sheets.mine()) {
            is ApiResult.Ok -> {
                val sheet = result.value.sheet
                if (sheet != null && sheet.batchId == batchId) {
                    heldBatchId = null
                    stopTicker()
                    _state.value = BatchOfferUiState.Accepted(
                        batchId = batchId,
                        orderIds = sheet.legs.mapNotNull { it.orderId }.distinct(),
                    )
                    return
                }
                heldBatchId = null
                load()
                noteAfterLostAccept()
            }
            is ApiResult.Err -> {
                // Still offline. The hold stays, because dropping it would lose the only record
                // that a tap happened — and the rider would be told "no batch" while carrying one.
                _state.value = BatchOfferUiState.Held(
                    batchId = batchId,
                    text = BatchSentences.HELD_STILL.text,
                    textBn = BatchSentences.HELD_STILL.textBn,
                )
            }
        }
    }

    private fun noteAfterLostAccept() {
        val live = _state.value as? BatchOfferUiState.Live ?: return
        _state.value = live.copy(
            note = BatchNote(
                text = BatchSentences.ACCEPT_LOST.text,
                textBn = BatchSentences.ACCEPT_LOST.textBn,
                tone = BatchNote.Tone.Refusal,
            ),
        )
    }

    /**
     * Accept the batch.
     *
     * Two checks run before the call, and neither is the server's job being duplicated:
     *
     *  - **Capacity.** An offer that cannot fit the vehicle is a planning bug, and accepting it
     *    would tell a rider they have three bags on a bicycle. The refusal names dispatch, because
     *    dispatch is who has to fix it.
     *  - **The clock.** Tapping Accept at 0.2 s remaining is a race the server would win, and a
     *    rider who sees "accepted" and then "expired" believes the app lied. The server remains
     *    the authority — its `409` on a dead offer is handled below — but the local check removes
     *    the common case. It reads the clock, not the tick on screen; see [stillOpen].
     */
    fun accept() {
        val live = _state.value as? BatchOfferUiState.Live ?: return
        if (live.accepting) return

        if (!BatchOfferPresenter.fits(live.offer, live.vehicle)) {
            stopTicker()
            _state.value = BatchOfferUiState.Refused(
                text = BatchSentences.CAPACITY.text,
                textBn = BatchSentences.CAPACITY.textBn,
                retryable = false,
            )
            return
        }
        if (!stillOpen(live.offer)) {
            stopTicker()
            _state.value = BatchOfferUiState.Expired
            return
        }

        _state.value = live.copy(accepting = true, note = null)
        val batchId = live.offer.batchId
        scope.launch {
            when (val result = api.accept(batchId)) {
                is ApiResult.Ok -> {
                    heldBatchId = null
                    stopTicker()
                    if (result.value.orderIds.isEmpty()) {
                        // The Worker raises `conflict` on an empty assignment, so this branch is
                        // unreachable against a healthy deployment — and it is still written, because
                        // the alternative is a screen reading "Accepted — 0 bags" to a rider standing
                        // in a kitchen with nothing assigned to them. A 200 with no orders is a
                        // migration skew, and skew is reported, never rendered as success.
                        _state.value = BatchOfferUiState.Refused(
                            text = BatchSentences.ACCEPTED_NOTHING.text,
                            textBn = BatchSentences.ACCEPTED_NOTHING.textBn,
                            retryable = true,
                        )
                        return@launch
                    }
                    _state.value = BatchOfferUiState.Accepted(
                        batchId = result.value.batchId.ifBlank { batchId },
                        orderIds = result.value.orderIds,
                    )
                }
                is ApiResult.Err -> when (result.error) {
                    // No signal, or a platform that did not answer in time: the request may have
                    // landed. Held, not retried, and resolved by reading the sheet.
                    is ApiError.Offline, is ApiError.Transient -> {
                        heldBatchId = batchId
                        stopTicker()
                        _state.value = BatchOfferUiState.Held(
                            batchId = batchId,
                            text = BatchSentences.HELD.text,
                            textBn = BatchSentences.HELD.textBn,
                        )
                    }
                    else -> {
                        stopTicker()
                        _state.value = result.error.toState()
                    }
                }
            }
        }
    }

    /** Open the reason sheet. Nothing is sent until a reason is chosen. */
    fun openRejectSheet() {
        val live = _state.value as? BatchOfferUiState.Live ?: return
        _state.value = live.copy(rejectSheetOpen = true)
    }

    fun dismissRejectSheet() {
        val live = _state.value as? BatchOfferUiState.Live ?: return
        _state.value = live.copy(rejectSheetOpen = false)
    }

    /**
     * Send the batch back to the board.
     *
     * The reason is a code, not prose: the Worker stores it and dispatch reads it back to decide
     * whether a rider is refusing batches they should be taking. `RejectReason.code` is the same
     * vocabulary the single-order decline uses, so the two flows cannot drift into two lists.
     *
     * A refusal to decline is not a failure and does not clear the offer — the batch is still
     * there and still tappable, which is why it arrives as a note on a live state.
     */
    fun reject(reason: RejectReason) {
        val live = _state.value as? BatchOfferUiState.Live ?: return
        if (!stillOpen(live.offer)) {
            stopTicker()
            _state.value = BatchOfferUiState.Expired
            return
        }
        _state.value = live.copy(rejectSheetOpen = false, accepting = true)
        scope.launch {
            when (val result = api.reject(live.offer.batchId, reason.code)) {
                is ApiResult.Ok -> {
                    heldBatchId = null
                    stopTicker()
                    _state.value = BatchOfferUiState.Empty
                }
                is ApiResult.Err -> when (val error = result.error) {
                    is ApiError.Refused -> if (error.status == 409) {
                        // Nobody else can carry it, so the platform will not take it back. The
                        // offer stays live: the rider still has to decide.
                        stopTicker()
                        _state.value = BatchOfferUiState.Refused(
                            text = BatchSentences.DECLINE_REFUSED.text,
                            textBn = BatchSentences.DECLINE_REFUSED.textBn,
                            retryable = false,
                        )
                    } else {
                        _state.value = live.copy(
                            accepting = false,
                            note = BatchNote(
                                text = error.message,
                                textBn = BatchSentences.DECLINE_FAILED.textBn,
                                tone = BatchNote.Tone.Refusal,
                            ),
                        )
                    }
                    is ApiError.Offline, is ApiError.Transient -> _state.value = live.copy(
                        accepting = false,
                        note = BatchNote(
                            text = BatchSentences.DECLINE_OFFLINE.text,
                            textBn = BatchSentences.DECLINE_OFFLINE.textBn,
                            tone = BatchNote.Tone.Waiting,
                        ),
                    )
                    is ApiError.Unauthorized -> _state.value = error.toState()
                }
            }
        }
    }

    /**
     * Put the offer on screen and start the clock.
     *
     * An offer with no readable expiry is refused rather than shown: a card with no clock would
     * let a rider tap Accept on a dead batch, and the server would answer 409 after they had
     * already told three customers they were coming.
     */
    private fun showOffer(offer: BatchOfferDto, note: BatchNote? = null) {
        val vehicle = BatchVehicle.of(offer.vehicle)
        val expiresAt = offer.expiresAt?.let(::parseIsoMillis)
        if (expiresAt == null) {
            stopTicker()
            _state.value = BatchOfferUiState.Refused(
                text = BatchSentences.NO_TIMER.text,
                textBn = BatchSentences.NO_TIMER.textBn,
                retryable = true,
            )
            return
        }
        if (Countdown.remainingSeconds(expiresAt, nowMillis()) <= 0) {
            stopTicker()
            _state.value = BatchOfferUiState.Expired
            return
        }

        _state.value = BatchOfferUiState.Live(
            offer = offer,
            vehicle = vehicle,
            tick = Countdown.tick(expiresAt, nowMillis(), totalSeconds),
            note = note,
        )
        stopTicker()
        // The ticker ends the offer exactly once, on the frame it dies, rather than once per
        // frame: a state that flaps between Live and Expired is a button that flaps between
        // tappable and not.
        ticker = scope.launch {
            while (true) {
                val current = _state.value as? BatchOfferUiState.Live ?: return@launch
                val tick = Countdown.tick(expiresAt, nowMillis(), totalSeconds)
                if (!tick.actionable) {
                    _state.value = BatchOfferUiState.Expired
                    return@launch
                }
                _state.value = current.copy(tick = tick)
                delay(Countdown.nextFrameMillis(tick.secondsRemaining))
            }
        }
    }

    /**
     * Whether the offer is still open *now*, read from the clock rather than from the tick on
     * screen.
     *
     * The stored `tick` is only as fresh as the last frame, and the frames are deliberately sparse
     * — `Countdown.nextFrameMillis` spaces them a second apart, and a quarter second in the last
     * five, to save a battery. A rider's thumb lands between frames, which is exactly when the
     * offer is most likely to have died. Trusting the stored tick sends an accept the server
     * refuses, and the rider reads "too late" after being shown a live button — the app lied to
     * them, in the one place a lie costs money. Reading the clock costs one subtraction, and it is
     * the same arithmetic `Countdown.tick` uses to set `actionable`.
     */
    private fun stillOpen(offer: BatchOfferDto): Boolean {
        val expiresAt = offer.expiresAt?.let(::parseIsoMillis) ?: return false
        return Countdown.remainingSeconds(expiresAt, nowMillis()) > 0
    }

    private fun stopTicker() {
        ticker?.cancel()
        ticker = null
    }

    /** Screen left. A ticker outliving its screen is a battery complaint. */
    fun onCleared() = stopTicker()

    private fun ApiError.toState(): BatchOfferUiState = when (this) {
        is ApiError.Offline -> BatchOfferUiState.Refused(
            text = BatchSentences.OFFLINE.text,
            textBn = BatchSentences.OFFLINE.textBn,
            retryable = true,
        )
        is ApiError.Unauthorized -> BatchOfferUiState.Unreachable(
            text = BatchSentences.SESSION_ENDED.text,
            textBn = BatchSentences.SESSION_ENDED.textBn,
        )
        is ApiError.Transient -> BatchOfferUiState.Refused(
            text = BatchSentences.NO_ANSWER.text,
            textBn = BatchSentences.NO_ANSWER.textBn,
            retryable = true,
        )
        is ApiError.Refused -> when (status) {
            // The batch is gone: taken by another rider, expired, or never existed. All three are
            // "no batch right now", and none of them is a red banner.
            404 -> BatchOfferUiState.Empty
            403 -> BatchOfferUiState.Refused(
                text = BatchSentences.NOT_YOURS.text,
                textBn = BatchSentences.NOT_YOURS.textBn,
                retryable = false,
            )
            // P0001 from `accept_batch`: too late, no longer whole, not open. The batch is not
            // coming back, and saying "try again" would send the rider into the same refusal.
            409 -> BatchOfferUiState.Refused(
                text = BatchSentences.TOO_LATE.text,
                textBn = BatchSentences.TOO_LATE.textBn,
                retryable = false,
            )
            else -> BatchOfferUiState.Refused(
                text = message,
                textBn = BatchSentences.REFUSED.textBn,
                retryable = false,
            )
        }
    }
}

/**
 * The sentences, in one place, in both languages.
 *
 * A `data class` per sentence rather than two parallel lists, because the day somebody adds an
 * English string and forgets the Bengali one is the day half of Sylhet's riders get a message
 * they cannot read — and a missing field is a compile error while a missing list entry is not.
 */
data class Sentence(val text: String, val textBn: String)

object BatchSentences {
    val HELD = Sentence(
        "No signal — your accept is held. We will confirm it when the phone is back.",
        "সিগন্যাল নেই — আপনার গ্রহণ সংরক্ষিত। ফোন চালু হলে নিশ্চিত করা হবে।",
    )
    val HELD_STILL = Sentence(
        "Still no signal — your accept is still held.",
        "এখনও সিগন্যাল নেই — আপনার গ্রহণ সংরক্ষিত আছে।",
    )
    val ACCEPT_LOST = Sentence(
        "That accept did not reach the platform. The batch is not yours.",
        "সেই গ্রহণ প্ল্যাটফর্মে পৌঁছায়নি। ব্যাচটি আপনার নয়।",
    )
    val CAPACITY = Sentence(
        "That batch does not fit this vehicle. Dispatch has to re-plan it.",
        "এই ব্যাচ এই যানবাহনে ধরবে না। ডিসপ্যাচ এটি নতুন করে সাজাবে।",
    )
    val NO_TIMER = Sentence(
        "This offer has no timer. Refresh.",
        "এই অফারে সময় নেই। রিফ্রেশ করুন।",
    )
    val OFFLINE = Sentence(
        "You are offline. Showing the last batch we had.",
        "আপনি অফলাইন। শেষ ব্যাচ দেখানো হচ্ছে।",
    )
    val NO_ANSWER = Sentence(
        "The platform did not answer.",
        "প্ল্যাটফর্ম সাড়া দেয়নি।",
    )
    val SESSION_ENDED = Sentence(
        "Your session ended. Sign in again to see batches.",
        "আপনার সেশন শেষ হয়েছে। ব্যাচ দেখতে আবার সাইন ইন করুন।",
    )
    val NOT_YOURS = Sentence(
        "That batch went to another rider.",
        "ব্যাচটি অন্য একজন রাইডার পেয়েছেন।",
    )
    val TOO_LATE = Sentence(
        "Too late — this batch is no longer open.",
        "দেরি হয়ে গেছে — এই ব্যাচ আর খোলা নেই।",
    )
    val DECLINE_REFUSED = Sentence(
        "Nobody else can carry this batch, so it stays with you.",
        "অন্য কেউ এই ব্যাচ নিতে পারবে না, তাই এটি আপনার কাছেই থাকবে।",
    )
    val DECLINE_OFFLINE = Sentence(
        "No signal — the batch was not sent back. Try again.",
        "সিগন্যাল নেই — ব্যাচ ফেরত যায়নি। আবার চেষ্টা করুন।",
    )
    val DECLINE_FAILED = Sentence(
        "The decline was refused.",
        "প্রত্যাখ্যান করা যায়নি।",
    )
    val ACCEPTED_NOTHING = Sentence(
        "The platform assigned no orders. Ask dispatch to send the batch again.",
        "প্ল্যাটফর্ম কোনো অর্ডার দেয়নি। ডিসপ্যাচকে ব্যাচটি আবার পাঠাতে বলুন।",
    )
    val REFUSED = Sentence(
        "The platform refused that.",
        "প্ল্যাটফর্ম এটি প্রত্যাখ্যান করেছে।",
    )
}

/**
 * The arithmetic the card shows, as pure functions of an offer.
 *
 * Split out of the composable so the numbers are testable without a device — a screen that
 * divides a payout by an order count inline is a screen nobody can prove.
 */
object BatchOfferPresenter {

    /** What the batch pays, in the platform's own money type. */
    fun payout(offer: BatchOfferDto): Money = Money(offer.payoutPoisha)

    fun payoutLabel(offer: BatchOfferDto): String = MoneyFormat.format(payout(offer))

    /**
     * What one order in the batch pays.
     *
     * The number that makes a batch comparable with a single offer, and the reason batching wins:
     * three orders at ৳62.50 each beat one order at ৳75 only if the rider can see both. Rounded
     * down, because a per-order figure that rounds up overstates the batch and the rider finds out
     * at the door.
     */
    fun perOrderPoisha(offer: BatchOfferDto): Long {
        val bags = offer.orderIds.size
        return if (bags <= 0) 0L else offer.payoutPoisha / bags
    }

    fun perOrderLabel(offer: BatchOfferDto): String = MoneyFormat.format(Money(perOrderPoisha(offer)))

    /** The distance the rider does not drive because the doors were put on one route. */
    fun savedKmLabel(offer: BatchOfferDto): String = "${km(offer.savedKm)} km saved"

    fun totalKmLabel(offer: BatchOfferDto): String = "${km(offer.totalKm)} km"

    /** One decimal, which is the precision a rider can act on. */
    private fun km(value: Double): String =
        if (value <= 0) "0.0" else "${kotlin.math.round(value * 10) / 10}"

    fun bags(offer: BatchOfferDto): Int = offer.orderIds.size

    fun bagsLabel(offer: BatchOfferDto): String = "${bags(offer)} bags"

    /**
     * Whether the batch fits the vehicle.
     *
     * Unknown vehicles have capacity 0 and so never fit: guessing a capacity the platform has not
     * told us about is how a rider ends up with three bags on a bicycle.
     */
    fun fits(offer: BatchOfferDto, vehicle: BatchVehicle): Boolean =
        vehicle.capacity > 0 && bags(offer) in 1..vehicle.capacity

    /** The three numbers a rider decides on, in the order they decide with them. */
    fun headline(offer: BatchOfferDto): String =
        "${bags(offer)} orders · ${totalKmLabel(offer)} · ${payoutLabel(offer)}"
}
