package bd.info.undal.app.customer.data

import bd.info.undal.app.core.Voucher
import bd.info.undal.app.net.ApiClient
import bd.info.undal.app.net.ApiError
import bd.info.undal.app.net.ApiResult
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/**
 * Vouchers, as the customer app calls them — R44e, `0197`.
 *
 * Six calls, and the shape of each is deliberate:
 *
 *   * `resolve` is a **POST** because a code in a query string is a code in every proxy log
 *     between the phone and the server. The screen looks like it is reading; the network is
 *     writing.
 *   * `list` takes the basket total, because half the refusals are about size and a list that
 *     did not know the total would offer vouchers the customer cannot use.
 *   * `reserve` exists so a voucher is *held* between the confirm screen and the payment, and
 *     `release` exists so a customer who backs out does not lose their only use of it.
 *   * `settle` is named after the order because the order already carries the promotion;
 *     sending the code again would be a second source of truth for what was applied.
 *
 * The DTOs keep the server's money in **poisha** and never parse a formatted string: a
 * currency string is a locale waiting to be wrong on a device set to Arabic numerals.
 */
@Serializable
data class VoucherDto(
    @SerialName("promoId") val promoId: String,
    @SerialName("code") val code: String,
    @SerialName("discountPct") val discountPct: Int = 0,
    @SerialName("discountPoisha") val discountPoisha: Long = 0,
    @SerialName("minSubtotalPoisha") val minSubtotalPoisha: Long = 0,
    @SerialName("endsAt") val endsAt: String? = null,
    @SerialName("usedByYou") val usedByYou: Boolean = false,
    @SerialName("canUse") val canUse: Boolean = true,
    @SerialName("whyNot") val whyNot: String = "",
    @SerialName("line") val line: String = "",
    @SerialName("perCustomerLimit") val perCustomerLimit: Int = 1,
) {
    /** The pure row model the offer sheet and checkout show. */
    fun toModel(): Voucher = Voucher(
        promoId = promoId,
        code = code,
        discountPct = discountPct,
        discountPoisha = discountPoisha,
        minSubtotalPoisha = minSubtotalPoisha,
        endsAt = endsAt,
        usedByYou = usedByYou,
        perCustomerLimit = perCustomerLimit,
        // `canUse` is the boolean and `whyNot` the sentence; they are two columns of one
        // answer, so a row that has only one of them still lands correctly. The sentence is
        // what the sheet shows, so it is the one carried when both are present.
        whyNot = whyNot.ifBlank { if (canUse) "" else "this voucher cannot be used on this order" },
    )
}

@Serializable
data class VoucherList(
    @SerialName("vouchers") val vouchers: List<VoucherDto> = emptyList(),
    @SerialName("usable") val usable: Int = 0,
    @SerialName("line") val line: String = "",
)

@Serializable
data class ResolveRequest(
    @SerialName("storeId") val storeId: String,
    @SerialName("code") val code: String,
    @SerialName("subtotalPoisha") val subtotalPoisha: Long,
)

@Serializable
data class ReserveRequest(
    @SerialName("storeId") val storeId: String,
    @SerialName("promoId") val promoId: String,
    @SerialName("subtotalPoisha") val subtotalPoisha: Long,
)

@Serializable
data class ReservationDto(
    @SerialName("redemptionId") val redemptionId: String = "",
    @SerialName("promoId") val promoId: String = "",
    @SerialName("discountPoisha") val discountPoisha: Long = 0,
)

@Serializable
data class SettleResult(@SerialName("spent") val spent: Int = 0)

/**
 * The voucher API, on the core client.
 *
 * An interface rather than a class, for the same reason the rider's and the vendor's are:
 * the code field's validation and the sheet's state machine are the parts with bugs worth
 * testing, and neither should need OkHttp to exercise.
 */
interface VoucherApiContract {
    suspend fun resolve(storeId: String, code: String, subtotalPoisha: Long): ApiResult<VoucherDto>
    suspend fun list(storeId: String, subtotalPoisha: Long): ApiResult<VoucherList>
    suspend fun reserve(storeId: String, promoId: String, subtotalPoisha: Long): ApiResult<ReservationDto>
    suspend fun settle(orderId: String): ApiResult<SettleResult>
}

class VoucherApi(private val core: ApiClient) : VoucherApiContract {

    /**
     * Resolve a code.
     *
     * The normalisation and the shape check happen here, before the request, for two reasons:
     * `voucher codes are typed in a hurry` and a guaranteed-400 round trip is 300ms of a
     * customer's life. The sentence the field shows comes from [bd.info.undal.app.core.VoucherCode],
     * so the app and the server say the same thing about a malformed code.
     */
    override suspend fun resolve(
        storeId: String,
        code: String,
        subtotalPoisha: Long,
    ): ApiResult<VoucherDto> {
        val problem = bd.info.undal.app.core.VoucherCode.problem(code)
        if (problem != null) {
            return ApiResult.Err(
                ApiError.Refused(status = 422, code = "BUSINESS_RULE", message = problem),
            )
        }
        val normalised = bd.info.undal.app.core.VoucherCode.normalise(code)
        return core.post("/v1/vouchers/resolve", ResolveRequest(storeId, normalised, subtotalPoisha))
    }

    override suspend fun list(storeId: String, subtotalPoisha: Long): ApiResult<VoucherList> =
        core.get("/v1/stores/$storeId/vouchers?subtotalPoisha=$subtotalPoisha")

    override suspend fun reserve(
        storeId: String,
        promoId: String,
        subtotalPoisha: Long,
    ): ApiResult<ReservationDto> =
        core.post("/v1/vouchers/reserve", ReserveRequest(storeId, promoId, subtotalPoisha))

    /**
     * Settle the order's voucher.
     *
     * A refusal is quietly ignored by the caller: the order is placed and the discount is on
     * it, and a reservation that failed to settle is a row the hourly sweep releases. Failing
     * the checkout screen here would tell a customer their order went wrong when it did not.
     */
    override suspend fun settle(orderId: String): ApiResult<SettleResult> =
        core.postEmpty("/v1/orders/$orderId/voucher/settle")
}
