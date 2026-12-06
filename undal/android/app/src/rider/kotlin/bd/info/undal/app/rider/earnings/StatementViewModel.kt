package bd.info.undal.app.rider.earnings

import bd.info.undal.app.core.RiderMoney
import bd.info.undal.app.net.ApiError
import bd.info.undal.app.net.ApiResult
import bd.info.undal.app.rider.data.RiderMoneyApiContract
import bd.info.undal.app.rider.data.StatementDto
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/**
 * The rider's statement screen — R44, `0196`.
 *
 * `Earnings` (Response 3) computes a *running* total from the orders on the phone, so a rider
 * in a basement can see the evening add up. This screen is the other half and the opposite
 * kind of number: what the platform says has actually moved, which requires the network and
 * is therefore allowed to fail.
 *
 * ### The three decisions
 *
 *  1. **A failure keeps the last statement on screen.** A rider who opened the screen at
 *     breakfast and lost signal at lunch must not see an empty page where their money was;
 *     the message sits above the numbers it could not refresh.
 *  2. **A dispute moves the row, it does not reload the page.** The RPC answers with the new
 *     status, so the local row is updated from the answer — a full refresh on a bad
 *     connection is how a rider taps twice and files nothing.
 *  3. **"How much can I lose" is on the screen.** The cap is shown before it bites, because a
 *     limit a rider learns about from a shortfall is a limit they will not believe next time.
 */
enum class StatementPhase { IDLE, LOADING, READY, FAILED }

data class StatementUiState(
    val phase: StatementPhase = StatementPhase.IDLE,
    val balancePoisha: Int = 0,
    val weekStart: String = "",
    val weekEarnedPoisha: Int = 0,
    val weekCapPoisha: Int = 0,
    val weekPenalisedPoisha: Int = 0,
    val openPenalties: Int = 0,
    val penalties: List<RiderMoney.Penalty> = emptyList(),
    val disputes: List<DisputeRow> = emptyList(),
    val payouts: List<PayoutRow> = emptyList(),
    val serverLine: String = "",
    /** Set when the last read failed; the numbers above are the last known ones. */
    val message: String? = null,
    /** The penalty a dispute is being written against, or empty. */
    val disputingPenaltyId: String = "",
    val disputeBody: String = "",
    val sending: Boolean = false,
) {
    val balanceLine: String get() = RiderMoney.balanceLine(balancePoisha)

    val capLine: String get() = RiderMoney.capLine(weekEarnedPoisha, weekPenalisedPoisha, weekCapPoisha)

    val capPercent: Int get() = RiderMoney.capUsedPercent(weekPenalisedPoisha, weekCapPoisha)

    val headerLine: String
        get() = RiderMoney.headerLine(
            serverLine,
            openPenalties,
        )

    val openDisputes: Int get() = disputes.count { it.status == "open" }

    val actionLine: String get() = RiderMoney.actionLine(openPenalties, openDisputes)

    /** The ids a rider may dispute right now. */
    val disputable: List<RiderMoney.Penalty> get() = penalties.filter { it.canDispute }

    val disputeProblem: String get() = RiderMoney.disputeProblem(disputeBody)

    val canSendDispute: Boolean
        get() = !sending && disputingPenaltyId.isNotBlank() && disputeProblem.isEmpty()

    val empty: Boolean get() = phase == StatementPhase.READY && penalties.isEmpty() && payouts.isEmpty()
}

data class DisputeRow(
    val id: String,
    val penaltyId: String,
    val status: String,
    val body: String,
    val decision: String,
) {
    val label: String get() = when (status) {
        "open" -> "Under review"
        "waived" -> "Waived"
        "upheld" -> "Stands"
        "withdrawn" -> "Withdrawn"
        else -> status
    }
}

data class PayoutRow(val id: String, val amountPoisha: Int, val memo: String, val at: String) {
    val money: String get() = bd.info.undal.app.core.MoneyFormat.plain(amountPoisha.toLong())
}

class StatementViewModel(
    private val api: RiderMoneyApiContract,
    private val scope: CoroutineScope,
) {
    private val _state = MutableStateFlow(StatementUiState())
    val state: StateFlow<StatementUiState> = _state.asStateFlow()

    fun refresh() {
        _state.value = _state.value.copy(phase = StatementPhase.LOADING, message = null)
        scope.launch {
            when (val result = api.earnings()) {
                is ApiResult.Ok -> _state.value = apply(result.value)
                is ApiResult.Err -> _state.value = _state.value.copy(
                    phase = StatementPhase.FAILED,
                    // The numbers stay: they are the last thing the platform said, and an
                    // empty screen would say something different and much worse.
                    message = describe(result.error),
                )
            }
        }
    }

    private fun apply(dto: StatementDto): StatementUiState = _state.value.copy(
        phase = StatementPhase.READY,
        balancePoisha = dto.balancePoisha,
        weekStart = dto.weekStart,
        weekEarnedPoisha = dto.weekEarnedPoisha,
        weekCapPoisha = dto.weekCapPoisha,
        weekPenalisedPoisha = dto.weekPenalisedPoisha,
        openPenalties = dto.openPenalties,
        penalties = dto.penalties.map {
            RiderMoney.Penalty(
                id = it.id,
                rule = it.rule,
                amountPoisha = it.amountPoisha,
                status = it.status,
                reason = it.reason,
                sentence = it.sentence,
                weekStart = it.weekStart,
                orderId = it.orderId,
                appealable = it.appealable,
                createdAt = it.createdAt,
            )
        },
        disputes = dto.disputes.map { DisputeRow(it.id, it.penaltyId, it.status, it.body, it.decision) },
        payouts = dto.payouts.map { PayoutRow(it.id, it.amountPoisha, it.memo, it.at) },
        serverLine = dto.line,
        message = null,
    )

    fun beginDispute(penaltyId: String) {
        _state.value = _state.value.copy(disputingPenaltyId = penaltyId, disputeBody = "", message = null)
    }

    fun cancelDispute() {
        _state.value = _state.value.copy(disputingPenaltyId = "", disputeBody = "")
    }

    fun setDisputeBody(body: String) {
        _state.value = _state.value.copy(disputeBody = body)
    }

    fun sendDispute() {
        val current = _state.value
        if (!current.canSendDispute) return
        _state.value = current.copy(sending = true)
        scope.launch {
            when (val result = api.dispute(current.disputingPenaltyId, current.disputeBody.trim())) {
                is ApiResult.Ok -> {
                    // The row moves from `active` to `disputed` from the answer, not from a
                    // second read: the RPC already told us, and a refresh here is a round trip
                    // that can fail after the dispute succeeded.
                    val moved = _state.value.penalties.map {
                        if (it.id == current.disputingPenaltyId) it.copy(status = "disputed") else it
                    }
                    _state.value = _state.value.copy(
                        sending = false,
                        disputingPenaltyId = "",
                        disputeBody = "",
                        message = RiderMoney.disputeConfirmation(),
                        penalties = moved,
                        disputes = _state.value.disputes + DisputeRow(
                            id = result.value.disputeId,
                            penaltyId = result.value.penaltyId,
                            status = result.value.status,
                            body = current.disputeBody.trim(),
                            decision = "",
                        ),
                    )
                }
                is ApiResult.Err -> _state.value = _state.value.copy(
                    sending = false,
                    message = describe(result.error),
                )
            }
        }
    }

    fun dismissMessage() {
        _state.value = _state.value.copy(message = null)
    }

    private fun describe(error: ApiError): String = when (error) {
        is ApiError.Offline -> "No connection. These are the last numbers we sent you."
        is ApiError.Refused -> error.message.ifBlank { "That request was refused." }
        is ApiError.Unauthorized -> "Your session expired. Sign in again."
        is ApiError.Transient -> "The server is busy. These numbers may be a few minutes old."
    }
}
