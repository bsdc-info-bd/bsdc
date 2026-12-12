package bd.info.undal.app.rider.sheet

import bd.info.undal.app.net.ApiError
import bd.info.undal.app.net.ApiResult
import bd.info.undal.app.rider.data.BatchProgressDto
import bd.info.undal.app.rider.data.MyRunSheetResponse
import bd.info.undal.app.rider.data.RunSheetApiContract
import bd.info.undal.app.rider.data.RunSheetLegDto
import bd.info.undal.app.rider.data.RunSheetRefusal
import bd.info.undal.app.rider.data.RunSheetViewDto
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/**
 * R47 — the run sheet: which stop is next, and what happened when the rider tapped it.
 *
 * ### The state machine
 *
 * One sealed state rather than a handful of booleans, because the interesting cases are not
 * errors. [RunSheetUiState.Empty] is most of a shift, and [RunSheetUiState.Refused] with reason
 * [RunSheetRefusal.AlreadyDone] is a *success* the rider has to be told about rather than shown
 * a red banner for.
 *
 * ### The three decisions worth stating
 *
 *  1. **"Already done" is progress, not failure.** A rider in a lift taps, the request lands,
 *     the response does not. They tap again and the server says the stop is closed. Rendering
 *     that as an error teaches a rider to distrust the button; reloading the sheet shows them
 *     the stop is green and the next one is waiting. So [complete] treats it as success and
 *     re-reads, and says what it did in the banner.
 *  2. **A stale sheet is reloaded, never patched locally.** [RunSheetRefusal.OutOfSequence]
 *     means the phone's copy and the database's copy disagree — a cancellation closed the
 *     sequence, or another tap landed first. The answer is to fetch the truth, not to compute a
 *     guess about what the truth now is.
 *  3. **A tap with no signal is kept.** [RunSheetUiState.PendingOffline] holds the stop number,
 *     because losing it means the rider arrives, taps, sees nothing happen, and drives on with
 *     an open stop that a payout is later read from. It is retried on the next [complete] or
 *     [refresh], and it is *shown*, so a rider can see one stop is waiting on a signal rather
 *     than wondering whether the tap counted.
 *
 * The clock is not injected here because nothing on this screen counts down: an arrival time is
 * a number of minutes the server computed, and re-deriving it locally would be a third copy of
 * the arithmetic that `0210` and `shared-math` already agree on.
 */
sealed interface RunSheetUiState {

    /** Fetching. A skeleton, never a spinner over an empty page. */
    data object Loading : RunSheetUiState

    /** Not driving a batch. The honest state for most of a shift, and not an error. */
    data class Empty(val line: String) : RunSheetUiState

    /** The sheet, with whatever the last action had to say about itself. */
    data class Live(
        val sheet: RunSheetViewDto,
        val banner: Banner? = null,
        val closing: Int? = null,
        val pendingOffline: Int? = null,
    ) : RunSheetUiState

    /** The sheet could not be read at all, and a retry is the only thing on offer. */
    data class Unreachable(val message: String, val messageBn: String) : RunSheetUiState
}

/** One line under the header: what just happened, in the two languages the app ships. */
data class Banner(
    val text: String,
    val textBn: String,
    val tone: Tone,
) {
    enum class Tone { Progress, Refusal, Waiting }
}

class RunSheetViewModel(
    private val api: RunSheetApiContract,
    private val scope: CoroutineScope,
) {

    private val _state = MutableStateFlow<RunSheetUiState>(RunSheetUiState.Loading)
    val state: StateFlow<RunSheetUiState> = _state.asStateFlow()

    private var loadJob: Job? = null

    /**
     * Read the sheet this rider is driving.
     *
     * Called on open, on resume, and after any refusal whose meaning is "your copy is stale".
     * A pending offline completion is carried across the reload rather than dropped, because
     * the reload is exactly what a rider does after walking back into signal.
     */
    fun refresh() {
        loadJob?.cancel()
        loadJob = scope.launch {
            val pending = pendingOfflineSeq()
            when (val result = api.mine()) {
                is ApiResult.Ok -> render(result.value, pending)
                is ApiResult.Err -> _state.value = unreachable(result.error)
            }
            pending?.let { retry(it) }
        }
    }

    /**
     * Close one stop.
     *
     * The stop number comes from the sheet the rider is looking at, and the server decides
     * whether it may be closed. Nothing here predicts the answer.
     */
    fun complete(seq: Int) {
        val current = _state.value
        if (current !is RunSheetUiState.Live) return
        if (current.closing != null) return
        val batchId = current.sheet.batchId

        _state.value = current.copy(closing = seq, banner = null)
        scope.launch { submit(batchId, seq) }
    }

    private suspend fun submit(batchId: String, seq: Int) {
        when (val result = api.complete(batchId, seq)) {
            is ApiResult.Ok -> {
                val response = result.value
                _state.value = liveAfter(
                    seq = seq,
                    closed = true,
                    nextSeq = response.nextSeq,
                    finished = response.finished,
                    banner = Banner(
                        text = response.line.ifBlank { "Stop $seq closed." },
                        textBn = if (response.finished) "এই ব্যাচের শেষ স্টপটি বন্ধ হয়েছে।"
                            else "স্টপ $seq বন্ধ হয়েছে।",
                        tone = Banner.Tone.Progress,
                    ),
                )
            }

            is ApiResult.Err -> when (val error = result.error) {
                is ApiError.Offline -> holdOffline(seq)
                is ApiError.Transient -> holdOffline(seq)
                is ApiError.Refused -> refused(seq, error)
                is ApiError.Unauthorized -> _state.value = RunSheetUiState.Unreachable(
                    message = error.message,
                    messageBn = "আপনার সেশন শেষ হয়েছে; আবার সাইন ইন করুন।",
                )
            }
        }
    }

    /**
     * A refusal, handled by name.
     *
     * Two of these are not failures. [RunSheetRefusal.AlreadyDone] means the stop *is* closed
     * and the rider should be shown the sheet as it now stands; [RunSheetRefusal.Skipped] means
     * the door they were about to walk to was cancelled, which is information they need before
     * they knock.
     */
    private suspend fun refused(seq: Int, error: ApiError.Refused) {
        when (RunSheetRefusal.of(error.reason)) {
            RunSheetRefusal.AlreadyDone -> {
                // The stop is closed. Reload so the screen says so, and say why it changed.
                reloadWith(
                    Banner(
                        text = "Stop $seq was already closed.",
                        textBn = "স্টপ $seq আগেই বন্ধ হয়ে গেছে।",
                        tone = Banner.Tone.Progress,
                    ),
                )
            }

            RunSheetRefusal.OutOfSequence,
            RunSheetRefusal.BeforePickup,
            -> reloadWith(
                Banner(
                    text = error.message,
                    textBn = "আগের স্টপগুলো আগে বন্ধ করুন।",
                    tone = Banner.Tone.Refusal,
                ),
            )

            RunSheetRefusal.Skipped -> reloadWith(
                Banner(
                    text = "That order was cancelled, so it is not a stop any more.",
                    textBn = "অর্ডারটি বাতিল হয়েছে, তাই এটি আর কোনো স্টপ নয়।",
                    tone = Banner.Tone.Refusal,
                ),
            )

            RunSheetRefusal.OrderNotDelivered -> liveAfter(
                seq = seq,
                closed = false,
                nextSeq = null,
                finished = false,
                banner = Banner(
                    text = error.message,
                    textBn = "স্টপ বন্ধ করার আগে ডেলিভারি রেকর্ড করুন।",
                    tone = Banner.Tone.Refusal,
                ),
            )

            RunSheetRefusal.NoLeg,
            RunSheetRefusal.NotAccepted,
            RunSheetRefusal.Unknown,
            -> liveAfter(
                seq = seq,
                closed = false,
                nextSeq = null,
                finished = false,
                banner = Banner(
                    text = error.message,
                    textBn = "এই স্টপটি বন্ধ করা যায়নি।",
                    tone = Banner.Tone.Refusal,
                ),
            )
        }
    }

    /** Keep the tap and say it is being kept. */
    private fun holdOffline(seq: Int) {
        _state.value = liveAfter(
            seq = seq,
            closed = false,
            nextSeq = null,
            finished = false,
            banner = Banner(
                text = "No signal — stop $seq is waiting to be sent.",
                textBn = "সিগন্যাল নেই — স্টপ $seq পাঠানোর জন্য অপেক্ষা করছে।",
                tone = Banner.Tone.Waiting,
            ),
            pendingOffline = seq,
        )
    }

    /** Send a stop that was held while the device had no signal. */
    private fun retry(seq: Int) {
        val current = _state.value
        if (current !is RunSheetUiState.Live) return
        val batchId = current.sheet.batchId
        _state.value = current.copy(pendingOffline = null, closing = seq)
        scope.launch { submit(batchId, seq) }
    }

    private fun pendingOfflineSeq(): Int? =
        (_state.value as? RunSheetUiState.Live)?.pendingOffline

    /** Re-read the sheet and put one line under the header. */
    private suspend fun reloadWith(banner: Banner) {
        when (val result = api.mine()) {
            is ApiResult.Ok -> render(result.value, pendingOfflineSeq(), banner)
            is ApiResult.Err -> _state.value = unreachable(result.error)
        }
    }

    private fun render(
        response: MyRunSheetResponse,
        pending: Int?,
        banner: Banner? = null,
    ) {
        val sheet = response.sheet
        if (sheet == null) {
            _state.value = RunSheetUiState.Empty(
                line = response.line.ifBlank { "You are not driving a batch right now." },
            )
            return
        }
        _state.value = RunSheetUiState.Live(
            sheet = sheet,
            banner = banner,
            pendingOffline = if (pending != null && sheet.nextSeq == pending) pending else null,
        )
    }

    /**
     * Apply one action's outcome to the sheet in hand.
     *
     * A closed stop is marked locally *and* the numbers are recomputed from the legs, because
     * waiting for a reload would leave the header saying "2 of 4" for the second it takes to
     * fetch. The sequence itself is never recomputed here: if the server says the sheet moved,
     * [reloadWith] fetches it.
     */
    private fun liveAfter(
        seq: Int,
        closed: Boolean,
        nextSeq: Int?,
        finished: Boolean,
        banner: Banner?,
        pendingOffline: Int? = null,
    ) {
        val current = _state.value
        if (current !is RunSheetUiState.Live) return
        val stopped = current.sheet.legs.map { leg ->
            if (closed && leg.seq == seq) leg.copy(state = "done") else leg
        }
        val done = stopped.count { it.isDone }
        // Stops, not rows: a cancelled door keeps its row and leaves the count.
        val total = stopped.count { !it.isSkipped }
        val closedSheet = finished || stopped.none { !it.isDone && !it.isSkipped }
        // The server's answer wins; the local scan is only for a response that named no stop.
        val resolvedNext =
            if (closedSheet) null else (nextSeq ?: stopped.firstOrNull { !it.isDone && !it.isSkipped }?.seq)
        // Every `isNext` flag is rewritten, not just the closed one's cleared: a flag left on the
        // row that was just closed is a card still offering a button for a stop that is done.
        val legs = stopped.map { leg -> leg.copy(isNext = leg.seq != null && leg.seq == resolvedNext) }
        _state.value = current.copy(
            sheet = current.sheet.copy(
                legs = legs,
                stopsDone = done,
                stopsTotal = total,
                nextSeq = resolvedNext,
                finished = closedSheet,
            ),
            banner = banner,
            closing = null,
            pendingOffline = pendingOffline ?: current.pendingOffline,
        )
    }

    private fun unreachable(error: ApiError): RunSheetUiState = when (error) {
        is ApiError.Offline -> RunSheetUiState.Unreachable(
            message = "No signal. The sheet will load when the phone is back online.",
            messageBn = "সিগন্যাল নেই। ফোন আবার অনলাইনে এলে শিটটি লোড হবে।",
        )
        is ApiError.Unauthorized -> RunSheetUiState.Unreachable(
            message = error.message,
            messageBn = "আপনার সেশন শেষ হয়েছে; আবার সাইন ইন করুন।",
        )
        is ApiError.Transient -> RunSheetUiState.Unreachable(
            message = "The sheet could not be loaded. Pull to try again.",
            messageBn = "শিটটি লোড করা যায়নি। আবার চেষ্টা করুন।",
        )
        is ApiError.Refused -> RunSheetUiState.Unreachable(
            message = error.message,
            messageBn = "শিটটি পড়া যায়নি।",
        )
    }
}

/**
 * The sheet as the screen renders it: which stop is next, what is behind it, and what is left.
 *
 * Split out of the composable so the ordering rule is testable without a device — a screen that
 * sorts its own legs is a screen that can put a cold bag last.
 */
object RunSheetPresenter {

    /**
     * The stop the rider is being asked to drive, or null when the sheet is closed.
     *
     * `finished` is checked first because the fallback would otherwise invent a next stop on a
     * sheet the server has already closed — and a screen showing a live button for a closed sheet
     * is how a rider taps "delivered" on a bag they handed over ten minutes ago.
     */
    fun next(sheet: RunSheetViewDto): RunSheetLegDto? =
        if (sheet.finished) {
            null
        } else {
            sheet.legs.firstOrNull { it.isNext } ?: sheet.legs.firstOrNull { !it.isDone && !it.isSkipped }
        }

    /** Everything after the next stop, in driving order. Cancelled doors are not stops. */
    fun remaining(sheet: RunSheetViewDto): List<RunSheetLegDto> {
        val from = next(sheet)?.seq ?: return emptyList()
        return sheet.legs
            .filter { it.seq != null && it.seq >= from && !it.isSkipped }
            .sortedBy { it.seq }
    }

    /** The kitchen, which is where the bags are and is never a cancelled door. */
    fun pickup(sheet: RunSheetViewDto): RunSheetLegDto? = sheet.legs.firstOrNull { it.isPickup }

    /**
     * Doors that were cancelled while the rider was carrying them.
     *
     * Shown, not hidden: a rider who was told to carry three bags and is now carrying two needs
     * to know which one went, or they will stand at a gate waiting for a customer who is not
     * coming. The row is kept in the database for the same reason.
     */
    fun cancelled(sheet: RunSheetViewDto): List<RunSheetLegDto> =
        sheet.legs.filter { it.isSkipped }.sortedBy { it.plannedSeq }

    /** Minutes until the next stop is reached, from the sheet's own arithmetic. */
    fun minutesToNext(sheet: RunSheetViewDto): Double? = next(sheet)?.arriveByMinutes

    /** "2 of 4" — and the cancelled doors are named separately, never folded into either. */
    fun headline(sheet: RunSheetViewDto): String =
        if (sheet.stopsSkipped > 0) {
            "${sheet.stopsDone} of ${sheet.stopsTotal} stops closed · ${sheet.stopsSkipped} cancelled"
        } else {
            "${sheet.stopsDone} of ${sheet.stopsTotal} stops closed"
        }

    /** How far along the sheet is, 0f..1f, for the progress bar. */
    fun fraction(sheet: RunSheetViewDto): Float =
        if (sheet.stopsTotal <= 0) 0f else sheet.stopsDone.toFloat() / sheet.stopsTotal.toFloat()

    /**
     * Minutes as a rider reads them: `5.6` becomes "6 min", and anything already reached is "now".
     *
     * Rounded **up**, never to nearest. Telling a rider they have five minutes when they have 5.6
     * is telling them to speed, and the arrive-by number is a promise the platform made to a
     * customer — the copy has to be the generous side of it.
     */
    fun minutesLabel(minutes: Double): String {
        if (minutes <= 0) return "now"
        val whole = kotlin.math.ceil(minutes).toInt()
        return if (whole <= 1) "1 min" else "$whole min"
    }

    /** Distance with one decimal, which is the precision a rider can act on. */
    fun kmLabel(km: Double): String =
        if (km <= 0) "0.0 km" else "${kotlin.math.round(km * 10) / 10} km"
}

/** What the progress read adds to the sheet, when the rider wants the payout beside it. */
data class ProgressPanel(
    val stopsDone: Int,
    val stopsTotal: Int,
    val stopsSkipped: Int,
    val payoutPoisha: Long,
    val finished: Boolean,
) {
    companion object {
        fun of(dto: BatchProgressDto?): ProgressPanel? = dto?.let {
            ProgressPanel(
                stopsDone = it.stopsDone,
                stopsTotal = it.stopsTotal,
                stopsSkipped = it.stopsSkipped,
                payoutPoisha = it.payoutPoisha,
                finished = it.finished,
            )
        }
    }
}
