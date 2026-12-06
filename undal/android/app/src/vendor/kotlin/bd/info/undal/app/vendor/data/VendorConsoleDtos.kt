package bd.info.undal.app.vendor.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/**
 * The kitchen console's wire shapes — R43.
 *
 * A separate file from `VendorApi.kt` because the console's contract is its own surface: one
 * route family, one screen set, and a change to it should not touch the order board. The shapes
 * mirror `workers/core/src/routes/vendor-console.ts` field for field; money is `Long` poisha
 * and a `Double` here would round a taka.
 */

/* R43 — the console's wire shapes                                           */
/* ------------------------------------------------------------------------- */

/**
 * The kitchen's state, as `GET /vendor/console/state` answers it.
 *
 * `acceptingOrders` is the server's verdict, not `mode == "open"`: a shop that is open but
 * whose platform approval was withdrawn is not accepting orders, and the two facts have to
 * come down the wire together or the screen will contradict the database.
 */
@Serializable
data class StoreStateDto(
    @SerialName("storeId") val storeId: String = "",
    @SerialName("mode") val mode: String = "open",
    @SerialName("rushExtraMinutes") val rushExtraMinutes: Int = 0,
    @SerialName("resumesAt") val resumesAt: String? = null,
    @SerialName("note") val note: String = "",
    @SerialName("acceptingOrders") val acceptingOrders: Boolean = false,
)

@Serializable
data class StoreStateRequest(
    @SerialName("mode") val mode: String,
    @SerialName("rushExtraMinutes") val rushExtraMinutes: Int? = null,
    @SerialName("resumesAt") val resumesAt: String? = null,
    @SerialName("note") val note: String? = null,
)

/** One dish with whether it can actually be sold, which is the column the kitchen acts on. */
@Serializable
data class MenuStatusDto(
    @SerialName("itemId") val itemId: String,
    @SerialName("name") val name: String = "",
    @SerialName("pricePoisha") val pricePoisha: Long = 0,
    @SerialName("available") val available: Boolean = true,
    @SerialName("blackoutId") val blackoutId: String? = null,
    @SerialName("blackoutReason") val blackoutReason: String = "",
    @SerialName("comesBackAt") val comesBackAt: String? = null,
    @SerialName("sellable") val sellable: Boolean = true,
) {
    val soldOut: Boolean get() = blackoutId != null || !available
}

@Serializable
data class MenuStatusPage(
    @SerialName("data") val data: List<MenuStatusDto> = emptyList(),
    @SerialName("count") val count: Int = 0,
    @SerialName("soldOut") val soldOut: Int = 0,
)

@Serializable
data class BlackoutRequest(
    @SerialName("reason") val reason: String? = null,
    @SerialName("endsAt") val endsAt: String? = null,
)

@Serializable
data class BlackoutResult(
    @SerialName("ok") val ok: Boolean = false,
    @SerialName("blackoutId") val blackoutId: String = "",
    @SerialName("itemId") val itemId: String = "",
)

@Serializable
data class UnblackoutResult(
    @SerialName("ok") val ok: Boolean = false,
    @SerialName("cleared") val cleared: Boolean = false,
)

@Serializable
data class ReviewRowDto(
    @SerialName("reviewId") val reviewId: String,
    @SerialName("orderId") val orderId: String = "",
    @SerialName("orderNumber") val orderNumber: String = "",
    @SerialName("stars") val stars: Int = 0,
    @SerialName("body") val body: String = "",
    @SerialName("createdAt") val createdAt: String = "",
    @SerialName("replyBody") val replyBody: String = "",
    @SerialName("replyAt") val replyAt: String? = null,
    @SerialName("answered") val answered: Boolean = false,
)

@Serializable
data class ReviewsPage(
    @SerialName("reviews") val reviews: List<ReviewRowDto> = emptyList(),
    @SerialName("unanswered") val unanswered: Int = 0,
    @SerialName("lowStars") val lowStars: Int = 0,
)

@Serializable
data class ReplyRequest(
    @SerialName("body") val body: String,
)

@Serializable
data class ReplyResult(
    @SerialName("ok") val ok: Boolean = false,
    @SerialName("reviewId") val reviewId: String = "",
    @SerialName("body") val body: String = "",
)

/** One day of the ledger. Money is `Long` poisha: a `Double` here would round a taka. */
@Serializable
data class LedgerDayDto(
    @SerialName("day") val day: String = "",
    @SerialName("orders") val orders: Int = 0,
    @SerialName("salePoisha") val salePoisha: Long = 0,
    @SerialName("commissionPoisha") val commissionPoisha: Long = 0,
    @SerialName("taxPoisha") val taxPoisha: Long = 0,
    @SerialName("smallFeeSharePoisha") val smallFeeSharePoisha: Long = 0,
    @SerialName("netPoisha") val netPoisha: Long = 0,
)

@Serializable
data class LedgerTotalDto(
    @SerialName("orders") val orders: Int = 0,
    @SerialName("salePoisha") val salePoisha: Long = 0,
    @SerialName("commissionPoisha") val commissionPoisha: Long = 0,
    @SerialName("taxPoisha") val taxPoisha: Long = 0,
    @SerialName("smallFeeSharePoisha") val smallFeeSharePoisha: Long = 0,
    @SerialName("netPoisha") val netPoisha: Long = 0,
)

@Serializable
data class LedgerPage(
    @SerialName("days") val days: List<LedgerDayDto> = emptyList(),
    @SerialName("total") val total: LedgerTotalDto = LedgerTotalDto(),
)

@Serializable
data class ItemSaleDto(
    @SerialName("itemName") val itemName: String = "",
    @SerialName("qty") val qty: Int = 0,
    @SerialName("grossPoisha") val grossPoisha: Long = 0,
    @SerialName("orders") val orders: Int = 0,
)

@Serializable
data class ItemSalesPage(
    @SerialName("data") val data: List<ItemSaleDto> = emptyList(),
    @SerialName("count") val count: Int = 0,
)

@Serializable
data class PromoDto(
    @SerialName("id") val id: String,
    @SerialName("code") val code: String = "",
    @SerialName("discountPct") val discountPct: Double = 0.0,
    @SerialName("startsAt") val startsAt: String = "",
    @SerialName("endsAt") val endsAt: String = "",
    @SerialName("maxDiscountPoisha") val maxDiscountPoisha: Long? = null,
    @SerialName("active") val active: Boolean = true,
    @SerialName("live") val live: Boolean = false,
)

@Serializable
data class PromosPage(
    @SerialName("data") val data: List<PromoDto> = emptyList(),
    @SerialName("count") val count: Int = 0,
)

@Serializable
data class PromoCodeRequest(
    @SerialName("code") val code: String,
)

@Serializable
data class PromoCodeResult(
    @SerialName("ok") val ok: Boolean = false,
    @SerialName("code") val code: String = "",
)

/**
 * One code's performance — R44e, `0197`.
 *
 * The four counts are the redemption table's, not the promotion's: `undal_promos` records what
 * a voucher *is* and the redemptions record what it *did*. Kept apart because a promotion row
 * is edited by an admin and a count that lived beside the percentage would be editable too.
 */
@Serializable
data class VoucherLifeDto(
    @SerialName("code") val code: String = "",
    @SerialName("spent") val spent: Int = 0,
    @SerialName("reserved") val reserved: Int = 0,
    @SerialName("released") val released: Int = 0,
    @SerialName("customers") val customers: Int = 0,
    @SerialName("totalLimit") val totalLimit: Int = 0,
    @SerialName("perCustomerLimit") val perCustomerLimit: Int = 0,
)

@Serializable
data class VoucherLifePage(
    @SerialName("vouchers") val vouchers: List<VoucherLifeDto> = emptyList(),
    @SerialName("count") val count: Int = 0,
)
