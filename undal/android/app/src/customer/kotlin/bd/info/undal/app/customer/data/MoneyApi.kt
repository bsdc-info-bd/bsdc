package bd.info.undal.app.customer.data

import bd.info.undal.app.net.ApiClient
import bd.info.undal.app.net.ApiError
import bd.info.undal.app.net.ApiResult
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/**
 * The customer's money — R49: `GET /me/wallet` and `POST /orders/:id/reorder`.
 *
 * Both routes have been served by the core Worker since R40 and neither had ever been called from
 * a phone. The wallet is the one place a customer can answer "where did this ৳150 come from"
 * without opening a support thread, and reorder is the shortest path back to a basket they have
 * already paid for once.
 *
 * Money stays in **poisha** end to end and is never parsed out of a formatted string: a currency
 * string is a locale waiting to be wrong on a device set to Arabic numerals. The same rule
 * `VoucherApi` follows.
 */
@Serializable
data class WalletEntryDto(
    @SerialName("kind") val kind: String,
    @SerialName("amountPoisha") val amountPoisha: Long,
    /** Why the row exists, in the platform's own words: "invited by AFM", "order #4821 refund". */
    @SerialName("memo") val memo: String,
    @SerialName("at") val at: String,
) {
    val creditKind: CreditKind get() = CreditKind.of(kind)

    /** True when the row put money in; a `spend` row is negative and took it out. */
    val isGrant: Boolean get() = amountPoisha > 0
}

/**
 * The five kinds of ledger row `shared-math`'s `CreditEntry` allows.
 *
 * Pinned against the TypeScript by `undal/test/android-wallet-parity.test.ts`, which reads this
 * enum's wire names back out of the Kotlin and compares them with `CreditEntry['kind']`. A sixth
 * kind added on the server and missing here would decode as [Unknown] and render as a row with no
 * explanation — which is the support ticket the wallet exists to prevent.
 */
enum class CreditKind(val wire: String, val label: String, val labelBn: String, val sentence: String) {
    Referral(
        "referral",
        "Referrals",
        "রেফারেল",
        "For inviting somebody who ordered",
    ),
    Goodwill(
        "goodwill",
        "Goodwill",
        "সদয়তা",
        "Added by the platform when something went wrong",
    ),
    Refund(
        "refund",
        "Refunds",
        "ফেরত",
        "Money returned for an order",
    ),
    Promo(
        "promo",
        "Promotions",
        "প্রচার",
        "From an offer the platform ran",
    ),
    Spend(
        "spend",
        "Spent",
        "ব্যয়",
        "Credit used on an order",
    ),

    /**
     * A kind this build has never heard of.
     *
     * It has a label rather than a blank one: an unexplained row of money is worse than a row
     * labelled "Other", because the customer cannot tell whether the app is hiding something.
     */
    Unknown(
        "",
        "Other",
        "অন্যান্য",
        "Added by the platform",
    ),
    ;

    companion object {
        fun of(wire: String?): CreditKind = entries.firstOrNull { it.wire == wire } ?: Unknown
    }
}

/**
 * The wallet, as `summariseWallet` computed it.
 *
 * `byKind` is carried rather than recomputed: grouping the entries is arithmetic the server has
 * already done, and a second implementation of it on the phone is a second place for the balance
 * and its own breakdown to disagree. The phone adds *labels*, which are presentation, and never
 * totals.
 */
@Serializable
data class WalletDto(
    @SerialName("balancePoisha") val balancePoisha: Long,
    @SerialName("grantedPoisha") val grantedPoisha: Long,
    @SerialName("spentPoisha") val spentPoisha: Long,
    @SerialName("byKind") val byKind: Map<String, Long>,
    @SerialName("entries") val entries: List<WalletEntryDto>,
) {
    /** True when there is credit to spend at checkout. */
    val hasCredit: Boolean get() = balancePoisha > 0
}

/**
 * What came back from a reorder.
 *
 * `skipped` is the part that matters. A basket that silently dropped two lines would be a
 * customer paying for a delivery they did not expect and a kitchen cooking an order they did not
 * recognise, so every line the platform could not add arrives with its name and the reason — and
 * the screen shows both.
 */
@Serializable
data class SkippedLineDto(
    @SerialName("name") val name: String,
    @SerialName("reason") val reason: String,
)

@Serializable
data class ReorderDto(
    @SerialName("added") val added: Int,
    @SerialName("skipped") val skipped: List<SkippedLineDto>,
) {
    /** True when nothing at all could be added, so the basket is not worth opening. */
    val addedNothing: Boolean get() = added <= 0
}

interface MoneyApiContract {
    /** The balance, its breakdown and the rows behind it. */
    suspend fun wallet(): ApiResult<WalletDto>

    /** Put an old order's lines back in the basket. The server decides what still exists. */
    suspend fun reorder(orderId: String): ApiResult<ReorderDto>

    /**
     * The customer's own order history.
     *
     * Unfiltered on purpose: *which* orders a reorder may be offered for is a rule, and a rule
     * belongs in the presenter where a test can hold it, not in a network call where it is
     * invisible. [MoneyPresenter.reorderable] is that rule.
     */
    suspend fun orders(): ApiResult<List<OrderDto>>
}

class MoneyApi(private val core: ApiClient) : MoneyApiContract {

    override suspend fun wallet(): ApiResult<WalletDto> = core.get("/v1/me/wallet")

    override suspend fun reorder(orderId: String): ApiResult<ReorderDto> =
        core.postEmpty("/v1/orders/$orderId/reorder")

    override suspend fun orders(): ApiResult<List<OrderDto>> =
        when (val result = core.get<OrdersView>("/v1/orders")) {
            is ApiResult.Ok -> ApiResult.Ok(result.value.orders)
            is ApiResult.Err -> when (val error = result.error) {
                // No history yet is not a failure: a first-time customer has an empty wallet and
                // no orders, and both are normal.
                is ApiError.Refused ->
                    if (error.status == 404) ApiResult.Ok(emptyList()) else ApiResult.Err(error)
                else -> ApiResult.Err(error)
            }
        }
}
