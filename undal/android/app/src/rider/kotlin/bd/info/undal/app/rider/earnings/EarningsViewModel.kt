package bd.info.undal.app.rider.earnings

import bd.info.undal.app.core.Earnings
import bd.info.undal.app.core.Money
import bd.info.undal.app.net.ApiError
import bd.info.undal.app.net.ApiResult
import bd.info.undal.app.rider.data.EarningRowDto
import bd.info.undal.app.rider.data.RiderApiContract
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/**
 * R33 — the earnings screen.
 *
 * Two numbers, and they answer different questions:
 *
 *  - **This week** is the running total from settled orders. It is what a rider refreshes
 *    while deciding whether to take one more. It is *not* the invoice.
 *  - **Last invoice** is what the platform actually issued on Friday. It is the number a
 *    rider can argue with, and it is the only one that counts.
 *
 * The screen shows both, because a rider who sees only a running total and then a smaller
 * invoice believes — reasonably — that money was taken. The difference is explained on the
 * screen by the lines that produce it, not by a footnote.
 *
 * ### The offline rule
 *
 * The running total is computed on the phone from whatever rows are cached. When there is
 * no network the screen keeps the last total and marks it stale rather than emptying
 * itself: a number that vanishes in a basement is worse than a number that is an hour old,
 * because the second one is still useful for the decision in front of the rider.
 */
enum class EarningsPhase {
    /** Nothing fetched yet. */
    IDLE,
    LOADING,
    /** Fresh from the platform. */
    LOADED,
    /** Shown from cache because the last fetch failed. Not an error state. */
    STALE,
    /** Fetched, and the platform refused — a real problem, with a retry. */
    FAILED,
}

data class EarningsUiState(
    val phase: EarningsPhase = EarningsPhase.IDLE,
    /** Per-order lines, newest first, as the list renders them. */
    val rows: List<Earnings.OrderEarning> = emptyList(),
    val period: Earnings.Period = Earnings.Period(
        Money.ZERO, Money.ZERO, Money.ZERO, Money.ZERO, Money.ZERO, 0,
    ),
    val periodStart: String = "",
    val periodEnd: String = "",
    /** The explanation for a failed fetch, in words a rider can act on. */
    val message: String? = null,
    /**
     * True when the rows came from a previous successful fetch. The screen marks the total
     * with the fetch time rather than pretending it is live.
     */
    val stale: Boolean = false,
    /** The open shift's cash position, when the platform reports one. */
    val codDue: Money? = null,
)

class EarningsViewModel(
    private val api: RiderApiContract,
    private val scope: CoroutineScope,
) {
    private val _state = MutableStateFlow(EarningsUiState())
    val state: StateFlow<EarningsUiState> = _state.asStateFlow()

    /**
     * Fetch. Safe to call on every resume: a fetch already in flight is not duplicated,
     * because two identical requests on a resumed screen are a waste of a rider's data.
     */
    fun refresh() {
        if (_state.value.phase == EarningsPhase.LOADING) return
        _state.value = _state.value.copy(phase = EarningsPhase.LOADING, message = null)

        scope.launch {
            when (val result = api.earnings()) {
                is ApiResult.Ok -> _state.value = stateFrom(result.value).copy(phase = EarningsPhase.LOADED)
                is ApiResult.Err -> _state.value = if (result.error.keepsCache()) {
                    // The rider is offline, or the platform is briefly unavailable. The
                    // rows we already have are still true; they are just old.
                    _state.value.copy(
                        phase = EarningsPhase.STALE,
                        stale = true,
                        message = result.error.earningsCopy(),
                    )
                } else {
                    _state.value.copy(
                        phase = EarningsPhase.FAILED,
                        message = result.error.earningsCopy(),
                    )
                }
            }
        }
    }

    /** The open shift's cash, refreshed alongside the total — it is the same trip. */
    fun refreshCash() {
        scope.launch {
            val result = api.cod()
            if (result is ApiResult.Ok) {
                _state.value = _state.value.copy(codDue = Money(result.value.duePoisha))
            }
            // A failed cash fetch changes nothing: the number on screen is the last known
            // one, and an uncollected shortfall is not improved by hiding it.
        }
    }

    /**
     * Turn the wire page into the screen's state.
     *
     * The conversion is where the two implementations of the money rules meet, so it is a
     * named function with its own tests rather than a lambda: the period is summed with
     * `Earnings.Period`, not by hand, and the rows are mapped with the same five buckets.
     */
    internal fun stateFrom(page: bd.info.undal.app.rider.data.EarningsPage): EarningsUiState =
        earningsStateFrom(page, codDue = _state.value.codDue)

    fun clearMessage() {
        _state.value = _state.value.copy(message = null)
    }
}

/**
 * The wire page, as the screen's state.
 *
 * A top-level function, not a method, because it is pure: the conversion is the one place
 * the two implementations of the money rules meet, and a test should be able to call it
 * without a coroutine scope, a lifecycle, or a ViewModel that exists only to be discarded.
 */
internal fun earningsStateFrom(
    page: bd.info.undal.app.rider.data.EarningsPage,
    codDue: Money?,
): EarningsUiState {
    val rows = page.rows.map { it.toEarning() }
    val period = Earnings.Period(
        deliveryPayout = Money(rows.sumOf { it.deliveryPay.poisha }),
        bonuses = Money(rows.sumOf { it.bonus.poisha }),
        smallFeeShare = Money(rows.sumOf { it.smallFeeShare.poisha }),
        penalties = Money(rows.sumOf { it.penalty.poisha }),
        adjustments = Money(rows.sumOf { it.adjustment.poisha }),
        // The server's count wins when it disagrees with the page, because the page is
        // paginated and the count is not. Falling back to the row count only when the
        // server sends none keeps the average honest either way.
        orderCount = if (page.orderCount > 0) page.orderCount else rows.size,
    )
    return EarningsUiState(
        phase = EarningsPhase.LOADED,
        rows = rows,
        period = period,
        periodStart = page.periodStart,
        periodEnd = page.periodEnd,
        codDue = codDue,
    )
}

/** Wire row to domain row. The only place the snake_case names meet the Kotlin ones. */
internal fun EarningRowDto.toEarning(): Earnings.OrderEarning = Earnings.OrderEarning(
    orderId = orderId,
    deliveryPay = Money(deliveryPoisha),
    bonus = Money(bonusPoisha),
    smallFeeShare = Money(smallFeeSharePoisha),
    penalty = Money(penaltyPoisha),
    adjustment = Money(adjustmentPoisha),
)

/**
 * Whether a failure leaves the cached number on screen.
 *
 * Offline and transient failures do — the data is still true, only old. A refusal and an
 * expired session do not, because in both cases what is on screen may belong to somebody
 * else or to a rider who no longer has access.
 */
internal fun ApiError.keepsCache(): Boolean = when (this) {
    is ApiError.Offline -> true
    is ApiError.Transient -> true
    is ApiError.Refused -> false
    is ApiError.Unauthorized -> false
}

/** What a rider reads. "TRANSIENT_UPSTREAM" is not a sentence. */
internal fun ApiError.earningsCopy(): String = when (this) {
    is ApiError.Offline -> "You are offline. These figures are from your last connection."
    is ApiError.Unauthorized -> "Your session ended. Sign in to see this week's earnings."
    is ApiError.Transient -> "The platform did not answer. Showing your last figures."
    is ApiError.Refused -> when (code) {
        "NOT_FOUND" -> "No earnings have been settled for this week yet."
        "FORBIDDEN" -> "This account is not a rider."
        else -> message
    }
}
