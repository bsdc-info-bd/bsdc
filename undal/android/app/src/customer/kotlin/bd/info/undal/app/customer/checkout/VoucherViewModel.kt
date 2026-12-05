package bd.info.undal.app.customer.checkout

import bd.info.undal.app.core.AppliedVoucher
import bd.info.undal.app.core.CodeLookup
import bd.info.undal.app.core.Voucher
import bd.info.undal.app.core.VoucherCode
import bd.info.undal.app.customer.data.VoucherApiContract
import bd.info.undal.app.customer.data.VoucherDto
import bd.info.undal.app.net.ApiError
import bd.info.undal.app.net.ApiResult
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/**
 * The voucher sheet on the checkout screen — R44e, `0197`.
 *
 * ### The four decisions worth reading
 *
 *  1. **The field is not checked while the customer is typing.** A code is 3–24 characters,
 *     and validating on every keystroke turns `E`, `EI`, `EID` into three red sentences. The
 *     shape check runs when the field loses focus or the button is tapped; the button's
 *     enabled state is the only live feedback.
 *  2. **A refusal is state, not an error.** [CodeLookup.Refused] carries the server's own
 *     sentence — "this offer has expired", "you have already used this offer 1 time(s)" — and
 *     the field shows it in place. An error banner that appears over a sheet the customer is
 *     still typing into is a banner they dismiss without reading.
 *  3. **Applying a voucher is two steps.** `resolve` proves the code is worth something on
 *     this basket; `reserve` holds it. If the sheet is closed between them nothing is held,
 *     which is what makes the reserve step safe to skip when the customer backs out.
 *  4. **The basket total is re-sent on every resolve.** A customer can add a dish with the
 *     sheet open, and a voucher resolved against the old total could be one the *new* total
 *     no longer qualifies for. The total is passed in by the caller rather than held here.
 *
 * What this class does **not** do: compute a discount. The poisha come from the server, which
 * got them from `promo_discount` — one implementation, so the preview and the charge agree.
 */
enum class VoucherPhase { IDLE, LOADING, CHECKING, READY, RESERVING, APPLIED, FAILED }

data class VoucherUiState(
    val phase: VoucherPhase = VoucherPhase.IDLE,
    /** What the customer has typed. Never normalised in place — the caret would jump. */
    val codeInput: String = "",
    val lookup: CodeLookup = CodeLookup.Idle,
    /** Everything that applies at this shop for this basket, including the spent ones. */
    val vouchers: List<Voucher> = emptyList(),
    val listLine: String = "",
    val usable: Int = 0,
    /** The one that is applied to this checkout, if any. */
    val applied: AppliedVoucher = AppliedVoucher(),
    val message: String? = null,
) {
    /** The field's inline problem, or null. Live, because the button needs it. */
    val inputProblem: String? get() = VoucherCode.problem(codeInput)

    val canApply: Boolean
        get() = phase != VoucherPhase.CHECKING &&
            phase != VoucherPhase.RESERVING &&
            VoucherCode.isAcceptable(codeInput)

    /** What the "Apply" button says, in the four states it is in. */
    val applyLabel: String
        get() = when (phase) {
            VoucherPhase.CHECKING -> "Checking…"
            VoucherPhase.RESERVING -> "Holding…"
            else -> "Apply"
        }

    val busy: Boolean
        get() = phase == VoucherPhase.CHECKING || phase == VoucherPhase.RESERVING ||
            phase == VoucherPhase.LOADING

    /** The refusal under the field: the server's sentence, or the local shape problem. */
    val problemLine: String?
        get() = (lookup as? CodeLookup.Refused)?.message ?: inputProblem

    /**
     * The sheet's own headline.
     *
     * Three states, in the order a customer experiences them: something is applied, something
     * could be, or nothing can. "No vouchers" is a sentence and not an empty list, because an
     * empty list on a checkout reads as a loading failure.
     */
    val headline: String
        get() = when {
            applied.applied -> "Voucher applied"
            usable > 0 -> "$usable voucher${if (usable == 1) "" else "s"} you can use"
            vouchers.isNotEmpty() -> "No voucher applies to this basket"
            else -> "No vouchers at this shop right now"
        }

    /** Rows, best first: usable ones above spent ones, shortest minimum above. */
    val rows: List<RowState>
        get() = vouchers
            .sortedWith(compareBy({ !it.appliesTo(0, canUseOf(it)) }, { it.minSubtotalPoisha }))
            .map { voucher ->
                RowState(
                    voucher = voucher,
                    line = voucher.line(0, canUseOf(voucher)),
                    selected = applied.voucher?.promoId == voucher.promoId,
                )
            }

    /**
     * The `canUse` the server sent, recovered from the row's `whyNot`.
     *
     * Kept as a helper rather than a field on [Voucher] because `:core`'s model deliberately
     * carries the server's verdict *and* recomputes it from the basket: the server's answer is
     * authoritative for caps, the recomputation is for the basket total, and merging them in
     * two places would make them disagree.
     */
    private fun canUseOf(voucher: Voucher): Boolean = voucher.whyNot.isEmpty()

    data class RowState(val voucher: Voucher, val line: String, val selected: Boolean)
}

class VoucherViewModel(
    private val api: VoucherApiContract,
    private val scope: CoroutineScope,
    /** The cart's store; empty until the cart loads, and nothing is listed without it. */
    private var storeId: String = "",
) {
    private val _state = MutableStateFlow(VoucherUiState())
    val state: StateFlow<VoucherUiState> = _state.asStateFlow()

    private var checkJob: Job? = null

    fun setStore(store: String) {
        if (store == storeId) return
        storeId = store
        _state.value = _state.value.copy(vouchers = emptyList(), listLine = "")
    }

    fun onCodeChange(raw: String) {
        // Cap at the column's length instead of letting the field scroll: a 40-character paste
        // is a screenshot of a share line, and the customer needs to see the whole field.
        val trimmed = raw.take(VoucherCode.MAX_LENGTH)
        _state.value = _state.value.copy(codeInput = trimmed, lookup = CodeLookup.Idle)
    }

    /** Load what applies here. Cheap enough to call on every sheet open. */
    fun load(subtotalPoisha: Long) {
        if (storeId.isBlank()) return
        _state.value = _state.value.copy(phase = VoucherPhase.LOADING, message = null)
        scope.launch {
            when (val result = api.list(storeId, subtotalPoisha)) {
                is ApiResult.Ok -> _state.value = _state.value.copy(
                    phase = VoucherPhase.READY,
                    vouchers = result.value.vouchers.map(VoucherDto::toModel),
                    listLine = result.value.line,
                    usable = result.value.usable,
                )
                is ApiResult.Err -> _state.value = _state.value.copy(
                    phase = VoucherPhase.FAILED,
                    // The list failing is not the sheet failing: the typed field still works,
                    // and a customer with a code from a poster does not need the list at all.
                    message = null,
                    listLine = "Could not load the vouchers here. You can still type a code.",
                )
            }
        }
    }

    /**
     * Check the typed code, then hold it.
     *
     * Two calls in one function because the customer's act is one act — "use this voucher" —
     * and splitting it into two buttons would ask them to confirm something they already said.
     * The reserve only happens when the resolve found something usable, so an expired code
     * never touches the redemption table.
     */
    fun applyCode(subtotalPoisha: Long) {
        val problem = VoucherCode.problem(_state.value.codeInput)
        if (problem != null) {
            _state.value = _state.value.copy(lookup = CodeLookup.Refused(problem))
            return
        }
        if (storeId.isBlank()) {
            _state.value = _state.value.copy(
                lookup = CodeLookup.Refused("The basket has no shop yet. Add a dish first."),
            )
            return
        }

        checkJob?.cancel()
        _state.value = _state.value.copy(phase = VoucherPhase.CHECKING, message = null)
        checkJob = scope.launch {
            when (val resolved = api.resolve(storeId, _state.value.codeInput, subtotalPoisha)) {
                is ApiResult.Ok -> hold(resolved.value, subtotalPoisha)
                is ApiResult.Err -> _state.value = _state.value.copy(
                    phase = VoucherPhase.READY,
                    lookup = CodeLookup.Refused(resolved.error.voucherCopy()),
                )
            }
        }
    }

    /** Hold a voucher the customer tapped in the list. Same two steps, minus the typing. */
    fun applyVoucher(voucher: Voucher, subtotalPoisha: Long) {
        if (storeId.isBlank()) return
        _state.value = _state.value.copy(phase = VoucherPhase.RESERVING, message = null)
        scope.launch {
            when (val result = api.reserve(storeId, voucher.promoId, subtotalPoisha)) {
                is ApiResult.Ok -> _state.value = _state.value.copy(
                    phase = VoucherPhase.APPLIED,
                    applied = AppliedVoucher(voucher = voucher, code = voucher.code),
                    codeInput = voucher.code,
                    lookup = CodeLookup.Found(voucher, voucher.line(subtotalPoisha)),
                    message = "Held for 1 hour. It comes off the total when you place the order.",
                )
                is ApiResult.Err -> _state.value = _state.value.copy(
                    phase = VoucherPhase.READY,
                    lookup = CodeLookup.Refused(result.error.voucherCopy()),
                )
            }
        }
    }

    private suspend fun hold(dto: VoucherDto, subtotalPoisha: Long) {
        _state.value = _state.value.copy(phase = VoucherPhase.RESERVING)
        val voucher = dto.toModel()
        when (val reserved = api.reserve(storeId, dto.promoId, subtotalPoisha)) {
            is ApiResult.Ok -> _state.value = _state.value.copy(
                phase = VoucherPhase.APPLIED,
                applied = AppliedVoucher(voucher = voucher, code = dto.code),
                lookup = CodeLookup.Found(voucher, dto.line.ifBlank { voucher.line(subtotalPoisha) }),
                message = dto.line.ifBlank { "৳${voucher.discountPoisha / 100} comes off this order." },
            )
            is ApiResult.Err -> _state.value = _state.value.copy(
                phase = VoucherPhase.READY,
                lookup = CodeLookup.Refused(reserved.error.voucherCopy()),
            )
        }
    }

    /** Remove it from the checkout. The server releases the hold when the cart is abandoned. */
    fun remove() {
        _state.value = _state.value.copy(
            applied = AppliedVoucher(),
            lookup = CodeLookup.Idle,
            codeInput = "",
            phase = VoucherPhase.READY,
            message = null,
        )
    }

    fun dismissMessage() {
        _state.value = _state.value.copy(message = null)
    }

    /**
     * Settle after the order is placed.
     *
     * Deliberately fire-and-forget: the order exists and the discount is on it, and a failure
     * here leaves a reservation the hourly sweep releases. Awaiting it would make a placed
     * order look unplaced.
     */
    fun settle(orderId: String) {
        if (!_state.value.applied.applied || orderId.isBlank()) return
        scope.launch {
            api.settle(orderId)
            // No state change on either path: the checkout screen is already gone.
            delay(0)
        }
    }
}

/**
 * A voucher refusal, in the words the field shows.
 *
 * `ApiError.Refused` is the server's sentence and is passed through untouched — that is the
 * whole point of the mapping in `0197`: "this offer has expired" is worth more than "that
 * didn't work". The three generic cases exist for transport failures, where there is no
 * sentence from the server to use.
 */
internal fun ApiError.voucherCopy(): String = when (this) {
    is ApiError.Refused -> message
    else -> "We could not check that code. Check your connection and try again."
}
