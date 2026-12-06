package bd.info.undal.app.rider.data

import bd.info.undal.app.net.ApiClient
import bd.info.undal.app.net.ApiResult
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/* --------------------------- the statement's shapes --------------------------- */

@Serializable
data class PenaltyDto(
    @SerialName("id") val id: String = "",
    @SerialName("rule") val rule: String = "",
    @SerialName("amountPoisha") val amountPoisha: Int = 0,
    @SerialName("status") val status: String = "active",
    @SerialName("reason") val reason: String = "",
    @SerialName("sentence") val sentence: String = "",
    @SerialName("weekStart") val weekStart: String = "",
    @SerialName("orderId") val orderId: String? = null,
    @SerialName("appealable") val appealable: Boolean = true,
    @SerialName("createdAt") val createdAt: String = "",
)

@Serializable
data class PenaltyDisputeDto(
    @SerialName("id") val id: String = "",
    @SerialName("penaltyId") val penaltyId: String = "",
    @SerialName("status") val status: String = "open",
    @SerialName("body") val body: String = "",
    @SerialName("decision") val decision: String = "",
    @SerialName("createdAt") val createdAt: String = "",
)

@Serializable
data class StatementPayoutDto(
    @SerialName("id") val id: String = "",
    @SerialName("amountPoisha") val amountPoisha: Int = 0,
    @SerialName("memo") val memo: String = "",
    @SerialName("at") val at: String = "",
)

/**
 * `GET /me/earnings` — R44, `0196`.
 *
 * Every field is the database's. `weekCapPoisha` is a third of `weekEarnedPoisha` and is sent
 * rather than derived, so the number the screen shows beside the cap is the same number the
 * refusal names when a penalty would exceed it.
 */
@Serializable
data class StatementDto(
    @SerialName("balancePoisha") val balancePoisha: Int = 0,
    @SerialName("weekStart") val weekStart: String = "",
    @SerialName("weekEarnedPoisha") val weekEarnedPoisha: Int = 0,
    @SerialName("weekCapPoisha") val weekCapPoisha: Int = 0,
    @SerialName("weekPenalisedPoisha") val weekPenalisedPoisha: Int = 0,
    @SerialName("openPenalties") val openPenalties: Int = 0,
    @SerialName("penalties") val penalties: List<PenaltyDto> = emptyList(),
    @SerialName("disputes") val disputes: List<PenaltyDisputeDto> = emptyList(),
    @SerialName("payouts") val payouts: List<StatementPayoutDto> = emptyList(),
    @SerialName("line") val line: String = "",
)

@Serializable
data class PenaltyRuleDto(
    @SerialName("code") val code: String = "",
    @SerialName("title") val title: String = "",
    @SerialName("sentence") val sentence: String = "",
    @SerialName("minPoisha") val minPoisha: Int = 0,
    @SerialName("maxPoisha") val maxPoisha: Int = 0,
    @SerialName("automatic") val automatic: Boolean = false,
    @SerialName("appealable") val appealable: Boolean = true,
)

@Serializable
data class PenaltyRulesView(
    @SerialName("rules") val rules: List<PenaltyRuleDto> = emptyList(),
    @SerialName("count") val count: Int = 0,
    @SerialName("line") val line: String = "",
)

@Serializable
data class DisputeRequest(@SerialName("body") val body: String)

@Serializable
data class DisputeResult(
    @SerialName("disputeId") val disputeId: String = "",
    @SerialName("penaltyId") val penaltyId: String = "",
    @SerialName("status") val status: String = "disputed",
    @SerialName("line") val line: String = "",
)

/**
 * The rider's money on the dispatch worker — R44, `0196`.
 *
 * A separate class from `RiderApi` because it is a separate deployment *and* a separate
 * concern: `RiderApi` is the work (offers, pickups, cash), this is the pay (the ledger, the
 * penalties, the arguments about them). The two share a session and nothing else.
 *
 * ### Why the reads have no rider id
 *
 * There is no `riderUid` parameter anywhere here, and there must never be one: the worker
 * reads the statement for the uid in the token. A path like `/riders/{id}/earnings` compiles
 * just as easily and is the exact shape of the bug where one rider reads another's fines.
 */
interface RiderMoneyApiContract {
    suspend fun earnings(): ApiResult<StatementDto>
    suspend fun penaltyRules(): ApiResult<PenaltyRulesView>
    suspend fun dispute(penaltyId: String, body: String): ApiResult<DisputeResult>
}

class RiderMoneyApi(private val dispatch: ApiClient) : RiderMoneyApiContract {

    override suspend fun earnings(): ApiResult<StatementDto> = dispatch.get("/v1/me/earnings")

    override suspend fun penaltyRules(): ApiResult<PenaltyRulesView> =
        dispatch.get("/v1/penalty-rules")

    override suspend fun dispute(penaltyId: String, body: String): ApiResult<DisputeResult> =
        dispatch.post("/v1/penalties/$penaltyId/dispute", DisputeRequest(body = body))
}
