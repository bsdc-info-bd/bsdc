package bd.info.undal.app.vendor.menu

import bd.info.undal.app.core.VoucherPerformance
import bd.info.undal.app.vendor.data.PromoDto
import bd.info.undal.app.vendor.data.VoucherLifeDto
import bd.info.undal.app.vendor.data.VendorApiContract
import bd.info.undal.app.net.ApiResult
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/**
 * The voucher console — R44e, `0197`.
 *
 * A shop that runs a promotion asks three questions, in this order: **is the code right**,
 * **is it being used**, and **how much is it costing me**. Before this screen existed, the
 * vendor console answered the first (a list with codes) and neither of the others: the
 * promotion row has no redemption count, so "how many left" was a number nobody could see.
 *
 * ### Three decisions
 *
 *  1. **The list and the performance are one screen, two reads.** They are different tables —
 *     `undal_promos` and the redemptions — and either can fail alone. A shop with no network
 *     still sees its codes; a shop whose list failed still sees the numbers it loaded last.
 *  2. **The warning is computed in `:core`, not here.** "3 left of 100" and "40% of the carts
 *     that held it went through" are sentences with arithmetic in them, and arithmetic belongs
 *     in the module that has tests rather than in the screen's state class.
 *  3. **Nothing on this screen changes a voucher's money.** Editing a percentage after
 *     customers have seen a poster is how a ৳100 discount becomes ৳250; pausing and widening
 *     the limit are the two safe adjustments, and both are on `0190`'s existing route.
 */
enum class VoucherConsolePhase { IDLE, LOADING, READY, FAILED }

data class VoucherConsoleState(
    val phase: VoucherConsolePhase = VoucherConsolePhase.IDLE,
    val storeId: String = "",
    val promotions: List<PromoDto> = emptyList(),
    val performance: Map<String, VoucherPerformance> = emptyMap(),
    /** The list's own error, kept apart from the numbers'. */
    val listError: String? = null,
    val performanceError: String? = null,
    val message: String? = null,
) {
    /** The rows, in the order a manager scans them: running first, then the rest. */
    val rows: List<Row>
        get() = promotions
            .map { promo ->
                Row(
                    promo = promo,
                    performance = performance[promo.code],
                )
            }
            .sortedWith(compareBy({ !it.promo.active }, { it.performance?.remaining ?: Int.MAX_VALUE }))

    /** The one sentence at the top: what is running and whether anything is about to run out. */
    val summary: String
        get() {
            if (promotions.isEmpty()) return "No vouchers yet. Create one to start a campaign."
            val running = promotions.count { it.active }
            val warnings = rows.mapNotNull { it.performance?.runningOut }
            return when {
                warnings.isNotEmpty() -> warnings.first()
                running == 0 -> "You have ${promotions.size} voucher(s) and none of them are running."
                running == 1 -> "1 voucher is running."
                else -> "$running vouchers are running."
            }
        }

    /** The total the shop has given away, from the per-code numbers. Only meaningful when loaded. */
    val givenAwayLine: String
        get() {
            val spent = performance.values.sumOf { it.spent }
            if (spent == 0) return "No one has used a code yet."
            val customers = performance.values.sumOf { it.customers }
            return "$spent use${if (spent == 1) "" else "s"} across $customers customer${if (customers == 1) "" else "s"}."
        }

    val busy: Boolean get() = phase == VoucherConsolePhase.LOADING

    data class Row(val promo: PromoDto, val performance: VoucherPerformance?) {
        /** The percentage and the window, as one line: what a poster would have said. */
        val headline: String
            get() = "${promo.code} · ${promo.discountPct.toInt()}% off"

        val stateLabel: String
            get() {
                val warn = performance?.runningOut
                return when {
                    !promo.active -> "Paused"
                    warn != null -> warn
                    performance == null -> "Running"
                    else -> performance.line
                }
            }

        /** The conversion line, or nothing until there is something to convert. */
        val detail: String
            get() = performance?.conversionLine ?: "Waiting for the first use."
    }
}

class VoucherConsoleViewModel(
    private val api: VendorApiContract,
    private val scope: CoroutineScope,
) {
    private val _state = MutableStateFlow(VoucherConsoleState())
    val state: StateFlow<VoucherConsoleState> = _state.asStateFlow()

    fun load(storeId: String) {
        _state.value = _state.value.copy(
            storeId = storeId,
            phase = VoucherConsolePhase.LOADING,
            listError = null,
            performanceError = null,
        )
        scope.launch {
            // Two independent reads. `when` twice rather than `Promise.all`-style coupling: a
            // console that showed nothing because the *numbers* failed would hide the codes a
            // shop needs to answer a customer on the phone.
            when (val list = api.promos(storeId)) {
                is ApiResult.Ok -> _state.value = _state.value.copy(promotions = list.value)
                is ApiResult.Err -> _state.value = _state.value.copy(
                    listError = "Could not load the vouchers. Pull to try again.",
                )
            }
            when (val life = api.voucherLife(storeId)) {
                is ApiResult.Ok -> _state.value = _state.value.copy(
                    performance = life.value.vouchers.associate { dto -> dto.code to dto.toModel() },
                )
                is ApiResult.Err -> _state.value = _state.value.copy(
                    performanceError = "The counters have not loaded. The codes below are still correct.",
                )
            }
            _state.value = _state.value.copy(phase = VoucherConsolePhase.READY)
        }
    }

    /**
     * Rename a voucher.
     *
     * The only editor on this screen, and deliberately so: `set_promo_code` is the SQL that
     * owns the shape and the uniqueness, and it is the one change that cannot alter what a
     * customer is charged. Everything else — a percentage, a cap, a window — is an admin act
     * on the panel, where a change is audited.
     */
    fun rename(promoId: String, code: String) {
        val normalised = code.trim().uppercase()
        if (normalised.length < 3 || normalised.length > 24) {
            _state.value = _state.value.copy(message = "A code is 3 to 24 characters.")
            return
        }
        scope.launch {
            when (val result = api.setPromoCode(promoId, _state.value.storeId, normalised)) {
                is ApiResult.Ok -> {
                    // Read the saved code from the answer, not from what was typed: the server
                    // upper-cases and trims, and a list that showed the typed version would
                    // disagree with the receipt for the rest of the session.
                    val saved = result.value.code
                    _state.value = _state.value.copy(
                        message = "The code is now $saved.",
                        promotions = _state.value.promotions.map { promo ->
                            if (promo.id == promoId) promo.copy(code = saved) else promo
                        },
                    )
                }
                // The duplicate case is the common one: two campaigns called EID25 in one shop.
                // The server's sentence says which, so it is passed through.
                is ApiResult.Err -> _state.value = _state.value.copy(
                    message = (result.error as? bd.info.undal.app.net.ApiError.Refused)?.message
                        ?: "The code was not saved.",
                )
            }
        }
    }

    fun dismissMessage() {
        _state.value = _state.value.copy(message = null)
    }
}

/** The wire row, as the pure model. Lives here so the DTO file stays a data file. */
fun VoucherLifeDto.toModel(): VoucherPerformance = VoucherPerformance(
    code = code,
    spent = spent,
    reserved = reserved,
    released = released,
    customers = customers,
    totalLimit = totalLimit,
    perCustomerLimit = perCustomerLimit,
)
