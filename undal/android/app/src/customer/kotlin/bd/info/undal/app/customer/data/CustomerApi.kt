package bd.info.undal.app.customer.data

import bd.info.undal.app.core.Money
import bd.info.undal.app.net.ApiClient
import bd.info.undal.app.net.ApiResult
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/**
 * The customer's half of the platform, in the shapes `core.api` actually sends.
 *
 * Every field name was read from `packages/shared-types/src/{catalog,order,identity}.ts`
 * and from the services that compose them. Three of these — `OrderDetailDto`,
 * `ReviewableOrderDto` and `ReviewDto` — exist because of work in *this* response: the
 * detail endpoint returned a raw row until now, and the reviews table had no route.
 *
 * `ignoreUnknownKeys` on the client means a field added later is ignored rather than
 * fatal; it does **not** mean a renamed field is safe, which is why the DTOs are copied
 * rather than guessed.
 */

/* --------------------------------- catalog -------------------------------- */

@Serializable
data class CategoryDto(
    @SerialName("id") val id: String,
    @SerialName("parentId") val parentId: String? = null,
    @SerialName("slug") val slug: String = "",
    @SerialName("nameBn") val nameBn: String = "",
    @SerialName("nameEn") val nameEn: String = "",
    @SerialName("sort") val sort: Int = 0,
    @SerialName("itemCount") val itemCount: Int = 0,
) {
    /** The name in the customer's language, falling back so a rail is never blank. */
    fun label(bengali: Boolean): String =
        if (bengali) nameBn.ifBlank { nameEn } else nameEn.ifBlank { nameBn }
}

@Serializable
data class CategoriesView(@SerialName("data") val categories: List<CategoryDto> = emptyList())

@Serializable
data class StoreCardDto(
    @SerialName("id") val id: String,
    @SerialName("name") val name: String = "",
    @SerialName("type") val type: String = "restaurant",
    @SerialName("logoUrl") val logoUrl: String = "",
    @SerialName("coverUrl") val coverUrl: String = "",
    @SerialName("rating") val rating: Double = 0.0,
    @SerialName("ratingCount") val ratingCount: Int = 0,
    @SerialName("distanceKm") val distanceKm: Double = 0.0,
    @SerialName("prepMinutes") val prepMinutes: Int = 20,
    @SerialName("deliveryFeePoisha") val deliveryFeePoisha: Long = 0,
    @SerialName("minOrderPoisha") val minOrderPoisha: Long = 0,
    @SerialName("isOpenNow") val isOpenNow: Boolean = false,
    @SerialName("opensInMinutes") val opensInMinutes: Int? = null,
    @SerialName("rankScore") val rankScore: Double = 0.0,
) {
    val deliveryFee: Money get() = Money(deliveryFeePoisha)
    val minOrder: Money get() = Money(minOrderPoisha)

    /** The second line of a store card: what a customer decides on. */
    val meta: String
        get() = buildList {
            if (ratingCount > 0) add("%.1f★ (%d)".format(rating, ratingCount)) else add("New")
            add("${"%.1f".format(distanceKm)} km")
            add("$prepMinutes min")
        }.joinToString(" · ")
}

@Serializable
data class StoresView(@SerialName("data") val stores: List<StoreCardDto> = emptyList())

@Serializable
data class StoreDetailDto(
    @SerialName("id") val id: String,
    @SerialName("name") val name: String = "",
    @SerialName("type") val type: String = "restaurant",
    @SerialName("logoUrl") val logoUrl: String = "",
    @SerialName("coverUrl") val coverUrl: String = "",
    @SerialName("rating") val rating: Double = 0.0,
    @SerialName("ratingCount") val ratingCount: Int = 0,
    @SerialName("distanceKm") val distanceKm: Double = 0.0,
    @SerialName("prepMinutes") val prepMinutes: Int = 20,
    @SerialName("deliveryFeePoisha") val deliveryFeePoisha: Long = 0,
    @SerialName("minOrderPoisha") val minOrderPoisha: Long = 0,
    @SerialName("isOpenNow") val isOpenNow: Boolean = false,
    @SerialName("opensInMinutes") val opensInMinutes: Int? = null,
    @SerialName("description") val description: String = "",
    @SerialName("phone") val phone: String = "",
    @SerialName("address") val address: String = "",
)

@Serializable
data class MenuItemDto(
    @SerialName("id") val id: String,
    @SerialName("storeId") val storeId: String = "",
    @SerialName("name") val name: String = "",
    @SerialName("description") val description: String = "",
    @SerialName("pricePoisha") val pricePoisha: Long = 0,
    @SerialName("imageUrl") val imageUrl: String = "",
    @SerialName("available") val available: Boolean = true,
    @SerialName("categoryIds") val categoryIds: List<String> = emptyList(),
    /**
     * R35: the sizes and portions the vendor offers.
     *
     * Defaulted to empty so every existing screen keeps working for the 90% of items that
     * are a single price — and so a Worker mid-deploy that has not started sending the
     * field cannot fail a decode on a customer's phone.
     */
    @SerialName("variantGroups") val variantGroups: List<VariantGroupDto> = emptyList(),
) {
    val price: Money get() = Money(pricePoisha)

    /**
     * The cheapest way to buy this dish, which is the price the card shows.
     *
     * "From ৳120" is what a customer needs on a list: an item whose cheapest size is ৳120
     * and whose largest is ৳240 must not show ৳240 next to a ৳120 dish on the same page.
     * The base *is* the cheapest size by the delta model, but `minOf` is written out rather
     * than assumed — a vendor who enters a delta on every option including the smallest is
     * doing something legal, and the card must still be honest.
     */
    val fromPrice: Money
        get() {
            val deltas = variantGroups.flatMap { group -> group.variants.map { it.priceDeltaPoisha } }
            return Money(pricePoisha + (deltas.minOrNull() ?: 0))
        }

    /** True when the card should say "From ৳120" rather than "৳120". */
    val hasVariants: Boolean get() = variantGroups.any { it.variants.isNotEmpty() }

    /**
     * The first required group the customer has not answered, or null.
     *
     * The sheet refuses to add an item until every required group has a choice, and names
     * the one it is waiting for — the same rule the database enforces on the cart, asked
     * one step earlier so the customer never sees "choose a portion" *after* adding.
     */
    fun firstUnanswered(selected: Map<String, String>): VariantGroupDto? =
        variantGroups.firstOrNull { it.required && selected[it.id] == null }
}

@Serializable
data class VariantDto(
    @SerialName("id") val id: String,
    @SerialName("name") val name: String = "",
    @SerialName("priceDeltaPoisha") val priceDeltaPoisha: Long = 0,
    @SerialName("available") val available: Boolean = true,
    @SerialName("position") val position: Int = 0,
)

@Serializable
data class VariantGroupDto(
    @SerialName("id") val id: String,
    @SerialName("name") val name: String = "",
    @SerialName("required") val required: Boolean = true,
    @SerialName("position") val position: Int = 0,
    @SerialName("variants") val variants: List<VariantDto> = emptyList(),
) {
    /** The options in display order, sold-out ones last. */
    val ordered: List<VariantDto>
        get() = variants.sortedWith(compareBy({ !it.available }, { it.position }))
}

@Serializable
data class MenuSectionDto(
    @SerialName("category") val category: CategoryDto? = null,
    @SerialName("items") val items: List<MenuItemDto> = emptyList(),
)

@Serializable
data class StorePageDto(
    @SerialName("store") val store: StoreDetailDto,
    @SerialName("sections") val sections: List<MenuSectionDto> = emptyList(),
    @SerialName("unavailableCount") val unavailableCount: Int = 0,
)

/* ---------------------------------- cart ---------------------------------- */

@Serializable
data class CartLineDto(
    @SerialName("itemId") val itemId: String,
    @SerialName("name") val name: String = "",
    @SerialName("imageUrl") val imageUrl: String = "",
    @SerialName("qty") val qty: Int = 1,
    @SerialName("unitPricePoisha") val unitPricePoisha: Long = 0,
    @SerialName("lineTotalPoisha") val lineTotalPoisha: Long = 0,
    @SerialName("available") val available: Boolean = true,
    /** R35: present when this line is a chosen option rather than the item's base. */
    @SerialName("variantId") val variantId: String? = null,
    @SerialName("variantName") val variantName: String? = null,
    /**
     * R35: every option this line carries, with its own delta.
     *
     * Empty for a single-price dish, which is most of them. When it is populated the row
     * lists each choice rather than only the headline, because a total of ৳210 that includes
     * a borhani nobody can see is a total a customer disputes at the door.
     */
    @SerialName("selections") val selections: List<CartSelectionDto> = emptyList(),
    /** The customer's note to the kitchen for this line, or null. */
    @SerialName("note") val note: String? = null,
    /** The line's own id: two sizes of one dish are two lines, and a note needs one. */
    @SerialName("lineId") val lineId: String? = null,
) {
    val unitPrice: Money get() = Money(unitPricePoisha)
    val lineTotal: Money get() = Money(lineTotalPoisha)

    /**
     * What the row's title reads: "Kacchi Biryani · Full", or just the dish.
     *
     * Built here rather than in the composable so the separator and the fallback can be
     * asserted — a row that renders "Kacchi Biryani · null" is a bug that only shows on a
     * device if nothing tests the string.
     */
    val title: String
        get() = if (variantName.isNullOrBlank()) name else "$name · $variantName"

    /** True when the line was configured — i.e. the customer made a choice on this row. */
    val hasSelections: Boolean get() = selections.isNotEmpty()
}

/** One chosen option on a cart line: which group, which option, and what it added. */
@Serializable
data class CartSelectionDto(
    @SerialName("groupId") val groupId: String = "",
    @SerialName("groupName") val groupName: String = "",
    @SerialName("variantId") val variantId: String = "",
    @SerialName("variantName") val variantName: String = "",
    @SerialName("priceDeltaPoisha") val priceDeltaPoisha: Long = 0,
) {
    val priceDelta: Money get() = Money(priceDeltaPoisha)
}

/**
 * The cart, with the server's own verdict on whether it can be checked out.
 *
 * `blockedReason` is a sentence rather than a null: a disabled button with no
 * explanation is a button a customer taps twice and then abandons. The value comes from
 * the same `checkoutBlocker` the checkout route calls, so the disabled button and the
 * refused request always agree.
 */
@Serializable
data class CartDto(
    @SerialName("storeId") val storeId: String? = null,
    @SerialName("storeName") val storeName: String = "",
    @SerialName("lines") val lines: List<CartLineDto> = emptyList(),
    @SerialName("subtotalPoisha") val subtotalPoisha: Long = 0,
    @SerialName("smallOrderFeePoisha") val smallOrderFeePoisha: Long = 0,
    @SerialName("deliveryFeePoisha") val deliveryFeePoisha: Long? = null,
    @SerialName("totalPoisha") val totalPoisha: Long? = null,
    @SerialName("stale") val stale: Boolean = false,
    @SerialName("canCheckout") val canCheckout: Boolean = false,
    @SerialName("blockedReason") val blockedReason: String = "",
) {
    val subtotal: Money get() = Money(subtotalPoisha)
    val smallOrderFee: Money get() = Money(smallOrderFeePoisha)
    /** Null before an address is chosen — that is what makes `total` null too. */
    val deliveryFee: Money? get() = deliveryFeePoisha?.let { Money(it) }
    val total: Money? get() = totalPoisha?.let { Money(it) }
    val isEmpty: Boolean get() = lines.isEmpty()
    val itemCount: Int get() = lines.sumOf { it.qty }
}

@Serializable
data class CartItemRequest(
    @SerialName("itemId") val itemId: String,
    @SerialName("qty") val qty: Int,
    /**
     * The headline option (R35). Absent for a single-price item.
     *
     * Kept on the request even though `selections` supersedes it: a build of the app that
     * has not been updated still sends only this, and the server still prices it.
     */
    @SerialName("variantId") val variantId: String? = null,
    /**
     * The whole choice, when the dish has more than one group (R35).
     *
     * `variantId` alone cannot describe a portion *and* a drink. When this is present the
     * server replaces the line's selections wholesale and ignores `variantId` for pricing.
     */
    @SerialName("selections") val selections: List<CartSelectionRequest>? = null,
    /**
     * This line's note to the kitchen. `null` clears it, absent leaves it alone — which is
     * what makes a quantity change not silently drop "no onions".
     */
    @SerialName("note") val note: String? = null,
)

/** One chosen option, as the picker sends it. */
@Serializable
data class CartSelectionRequest(
    @SerialName("groupId") val groupId: String,
    @SerialName("variantId") val variantId: String,
)

/** The body of the note endpoint, which is separate from a quantity change. */
@Serializable
data class LineNoteRequest(@SerialName("note") val note: String?)

/* --------------------------------- quote ---------------------------------- */

@Serializable
data class FareDto(
    @SerialName("baseFarePoisha") val baseFarePoisha: Long = 0,
    @SerialName("distanceFarePoisha") val distanceFarePoisha: Long = 0,
    @SerialName("surgeMultiplier") val surgeMultiplier: Double = 1.0,
    @SerialName("weatherPremiumPoisha") val weatherPremiumPoisha: Long = 0,
    @SerialName("trafficCompensationPoisha") val trafficCompensationPoisha: Long = 0,
) {
    /** True when anything above the base fare is being charged, so it must be shown. */
    val hasSurcharge: Boolean
        get() = surgeMultiplier > 1.0 || weatherPremiumPoisha > 0 || trafficCompensationPoisha > 0
}

@Serializable
data class QuoteDto(
    @SerialName("subtotalPoisha") val subtotalPoisha: Long = 0,
    @SerialName("discountPoisha") val discountPoisha: Long = 0,
    @SerialName("smallOrderFeePoisha") val smallOrderFeePoisha: Long = 0,
    @SerialName("deliveryFeePoisha") val deliveryFeePoisha: Long = 0,
    @SerialName("totalPoisha") val totalPoisha: Long = 0,
    @SerialName("fare") val fare: FareDto = FareDto(),
    @SerialName("expiresAt") val expiresAt: String = "",
    @SerialName("quoteId") val quoteId: String = "",
    @SerialName("storeId") val storeId: String = "",
) {
    val subtotal: Money get() = Money(subtotalPoisha)
    val deliveryFee: Money get() = Money(deliveryFeePoisha)
    val total: Money get() = Money(totalPoisha)
    val discount: Money get() = Money(discountPoisha)
}

@Serializable
data class QuoteRequest(
    @SerialName("addressId") val addressId: String,
    @SerialName("promoId") val promoId: String? = null,
)

/* -------------------------------- addresses -------------------------------- */

@Serializable
data class AddressDto(
    @SerialName("id") val id: String,
    @SerialName("label") val label: String = "",
    @SerialName("address") val address: String = "",
    @SerialName("lat") val lat: Double = 0.0,
    @SerialName("lng") val lng: Double = 0.0,
    @SerialName("isDefault") val isDefault: Boolean = false,
    @SerialName("phone") val phone: String = "",
)

@Serializable
data class AddressesView(@SerialName("data") val addresses: List<AddressDto> = emptyList())

@Serializable
data class AddressDraft(
    @SerialName("label") val label: String,
    @SerialName("address") val address: String,
    @SerialName("lat") val lat: Double,
    @SerialName("lng") val lng: Double,
    @SerialName("phone") val phone: String,
    @SerialName("isDefault") val isDefault: Boolean = false,
)

/* --------------------------------- orders --------------------------------- */

/**
 * One order card in the history — `OrderDetail` from the schema, which the endpoint now
 * actually returns.
 *
 * `timeline` and `items` are present but often unread on the history list; they are part
 * of the same response because the tracking screen opens from a card and re-requesting
 * the same order to show its items would be a visible flicker.
 */
@Serializable
data class OrderDto(
    @SerialName("id") val id: String,
    @SerialName("number") val number: String = "",
    @SerialName("status") val status: String = "placed",
    @SerialName("storeName") val storeName: String = "",
    @SerialName("storeLogoUrl") val storeLogoUrl: String = "",
    @SerialName("itemCount") val itemCount: Int = 0,
    @SerialName("totalPoisha") val totalPoisha: Long = 0,
    @SerialName("createdAt") val createdAt: String = "",
    @SerialName("riderName") val riderName: String? = null,
    @SerialName("etaMinutes") val etaMinutes: Int? = null,
    @SerialName("items") val items: List<OrderItemDto> = emptyList(),
    @SerialName("subtotalPoisha") val subtotalPoisha: Long = 0,
    @SerialName("discountPoisha") val discountPoisha: Long = 0,
    @SerialName("smallOrderFeePoisha") val smallOrderFeePoisha: Long = 0,
    @SerialName("deliveryFeePoisha") val deliveryFeePoisha: Long = 0,
    @SerialName("paymentMethod") val paymentMethod: String = "cod",
    @SerialName("deliveryAddress") val deliveryAddress: String = "",
    @SerialName("deliveryCoordinate") val deliveryCoordinate: CoordinateDto? = null,
    @SerialName("storeCoordinate") val storeCoordinate: CoordinateDto? = null,
    @SerialName("prepMinutes") val prepMinutes: Int? = null,
    @SerialName("timeline") val timeline: List<TimelineDto> = emptyList(),
    @SerialName("cancelReason") val cancelReason: String? = null,
    @SerialName("riderPhone") val riderPhone: String? = null,
    @SerialName("vendorPhone") val vendorPhone: String? = null,
    /**
     * R42: the four digits the rider will ask for at the door.
     *
     * Empty until the order is out for delivery — the server refuses to answer earlier —
     * and empty for every order placed before the PIN existed.
     */
    @SerialName("deliveryPin") val deliveryPin: String = "",
    /** R42: the customer's own note, so the tracking screen can show it back to them. */
    @SerialName("kitchenNote") val kitchenNote: String = "",
) {
    val total: Money get() = Money(totalPoisha)

    /** True when the rider will ask for four digits at the door. */
    val needsPin: Boolean get() = deliveryPin.isNotBlank()
}

@Serializable
data class CoordinateDto(
    @SerialName("lat") val lat: Double,
    @SerialName("lng") val lng: Double,
)

@Serializable
data class OrderItemDto(
    @SerialName("itemId") val itemId: String? = null,
    @SerialName("name") val name: String = "",
    @SerialName("qty") val qty: Int = 1,
    @SerialName("unitPricePoisha") val unitPricePoisha: Long = 0,
    @SerialName("lineTotalPoisha") val lineTotalPoisha: Long = 0,
) {
    val unitPrice: Money get() = Money(unitPricePoisha)
    val lineTotal: Money get() = Money(lineTotalPoisha)
}

@Serializable
data class TimelineDto(
    @SerialName("status") val status: String = "",
    @SerialName("at") val at: String = "",
    @SerialName("note") val note: String = "",
)

@Serializable
data class OrdersView(@SerialName("data") val orders: List<OrderDto> = emptyList())

@Serializable
data class PlaceRequest(
    @SerialName("storeId") val storeId: String,
    @SerialName("items") val items: List<CartItemRequest>,
    @SerialName("addressId") val addressId: String,
    @SerialName("paymentMethod") val paymentMethod: String = "cod",
    @SerialName("promoId") val promoId: String? = null,
    @SerialName("note") val note: String = "",
    /** Generated per checkout screen; makes a double submit one order. */
    @SerialName("clientToken") val clientToken: String,
)

@Serializable
data class PlaceResponse(
    @SerialName("order") val order: OrderDto,
    @SerialName("qrToken") val qrToken: String = "",
    @SerialName("reused") val reused: Boolean = false,
)

/* --------------------------------- reviews -------------------------------- */

@Serializable
data class ReviewDto(
    @SerialName("id") val id: String,
    @SerialName("orderId") val orderId: String = "",
    @SerialName("storeId") val storeId: String? = null,
    @SerialName("riderId") val riderId: String? = null,
    @SerialName("stars") val stars: Int = 0,
    @SerialName("text") val text: String = "",
    @SerialName("createdAt") val createdAt: String = "",
)

@Serializable
data class ReviewableView(
    @SerialName("data") val orders: List<ReviewableOrderDto> = emptyList(),
)

@Serializable
data class ReviewableOrderDto(
    @SerialName("orderId") val orderId: String,
    @SerialName("orderNumber") val orderNumber: String = "",
    @SerialName("storeId") val storeId: String = "",
    @SerialName("storeName") val storeName: String = "",
    @SerialName("totalPoisha") val totalPoisha: Long = 0,
    @SerialName("deliveredAt") val deliveredAt: String = "",
    @SerialName("riderId") val riderId: String? = null,
    @SerialName("review") val review: ReviewDto? = null,
) {
    val total: Money get() = Money(totalPoisha)
}

@Serializable
data class ReviewRequest(
    @SerialName("orderId") val orderId: String,
    @SerialName("stars") val stars: Int,
    @SerialName("text") val text: String = "",
)

@Serializable
data class ReviewForOrderView(@SerialName("review") val review: ReviewDto? = null)

/* ---------------------------------- inbox --------------------------------- */

/**
 * One inbox row, as `GET /inbox` sends it.
 *
 * The server groups by order and composes the words, so this DTO carries no logic: the
 * app renders what it is given. That is deliberate — the same sentence must appear here
 * and on the tracking screen, and two implementations of one sentence is how they drift.
 */
@Serializable
data class InboxEntryDto(
    @SerialName("orderId") val orderId: String,
    @SerialName("orderNumber") val orderNumber: String = "",
    @SerialName("storeName") val storeName: String = "",
    @SerialName("status") val status: String = "placed",
    @SerialName("title") val title: String = "",
    @SerialName("body") val body: String = "",
    @SerialName("at") val at: String = "",
    @SerialName("count") val count: Int = 1,
    @SerialName("unread") val unread: Boolean = false,
)

@Serializable
data class InboxView(@SerialName("data") val entries: List<InboxEntryDto> = emptyList())

/* -------------------------------- tracking -------------------------------- */

@Serializable
data class RiderTrackDto(
    @SerialName("lat") val lat: Double,
    @SerialName("lng") val lng: Double,
    @SerialName("accuracyM") val accuracyM: Double = 0.0,
    /** Straight-line distance to the destination, computed by the tracking Worker. */
    @SerialName("distanceToDestinationKm") val distanceToDestinationKm: Double? = null,
    @SerialName("reportedAt") val reportedAt: String = "",
)

@Serializable
data class OrderTrackDto(
    @SerialName("orderId") val orderId: String = "",
    @SerialName("status") val status: String = "",
    /** Null while no rider has reported in; the screen says so rather than erroring. */
    @SerialName("rider") val rider: RiderTrackDto? = null,
)

/**
 * What the customer screens need.
 *
 * An interface, as in both other flavours: the cart's arithmetic and the checkout
 * state machine are the parts worth testing, and neither should need OkHttp.
 */
interface CustomerApiContract {
    suspend fun categories(): ApiResult<List<CategoryDto>>
    suspend fun stores(categoryId: String? = null, query: String? = null): ApiResult<List<StoreCardDto>>
    suspend fun storePage(storeId: String): ApiResult<StorePageDto>

    suspend fun cart(): ApiResult<CartDto>
    /**
     * Add a dish, or change one line's quantity.
     *
     * `variantId` is the headline option (R35) and `selections` the whole choice; a dish
     * with two groups needs the second, and the server prefers it when both are sent.
     * `note` is only written when it is non-null — an absent note leaves an existing one
     * alone, so a stepper tap does not delete "no onions".
     */
    suspend fun setItem(
        itemId: String,
        qty: Int,
        variantId: String? = null,
        selections: List<CartSelectionRequest>? = null,
        note: String? = null,
    ): ApiResult<CartDto>

    /** The note on one line, by line id. `null` clears it. */
    suspend fun setLineNote(lineId: String, note: String?): ApiResult<CartDto>

    suspend fun clearCart(): ApiResult<CartDto>

    suspend fun quote(addressId: String, promoId: String? = null): ApiResult<QuoteDto>
    suspend fun place(request: PlaceRequest): ApiResult<PlaceResponse>

    suspend fun orders(): ApiResult<List<OrderDto>>
    suspend fun order(orderId: String): ApiResult<OrderDto>
    suspend fun track(orderId: String): ApiResult<OrderTrackDto>

    suspend fun addresses(): ApiResult<List<AddressDto>>
    suspend fun addAddress(draft: AddressDraft): ApiResult<AddressDto>
    suspend fun makeDefault(addressId: String): ApiResult<AddressDto>

    suspend fun reviewable(): ApiResult<List<ReviewableOrderDto>>
    suspend fun review(orderId: String, stars: Int, text: String): ApiResult<ReviewDto>
    suspend fun reviewFor(orderId: String): ApiResult<ReviewDto?>
    suspend fun inbox(): ApiResult<List<InboxEntryDto>>
}

class CustomerApi(
    private val core: ApiClient,
    private val tracking: ApiClient,
) : CustomerApiContract {

    override suspend fun categories(): ApiResult<List<CategoryDto>> =
        core.get<CategoriesView>("/v1/categories").map(CategoriesView::categories)

    override suspend fun stores(categoryId: String?, query: String?): ApiResult<List<StoreCardDto>> {
        val params = buildList {
            if (categoryId != null) add("categoryId=$categoryId")
            if (!query.isNullOrBlank()) add("q=${java.net.URLEncoder.encode(query, "UTF-8")}")
        }
        val suffix = if (params.isEmpty()) "" else "?${params.joinToString("&")}"
        return core.get<StoresView>("/v1/stores$suffix").map(StoresView::stores)
    }

    override suspend fun storePage(storeId: String): ApiResult<StorePageDto> =
        core.get("/v1/stores/$storeId/page")

    override suspend fun cart(): ApiResult<CartDto> = core.get("/v1/cart")

    override suspend fun setItem(
        itemId: String,
        qty: Int,
        variantId: String?,
        selections: List<CartSelectionRequest>?,
        note: String?,
    ): ApiResult<CartDto> =
        core.put(
            "/v1/cart/items",
            CartItemRequest(
                itemId = itemId,
                qty = qty,
                variantId = variantId,
                selections = selections,
                note = note,
            ),
        )

    override suspend fun setLineNote(lineId: String, note: String?): ApiResult<CartDto> =
        core.put("/v1/cart/lines/$lineId/note", LineNoteRequest(note = note))

    override suspend fun clearCart(): ApiResult<CartDto> = core.delete("/v1/cart")

    override suspend fun quote(addressId: String, promoId: String?): ApiResult<QuoteDto> =
        core.post("/v1/checkout/quote", QuoteRequest(addressId = addressId, promoId = promoId))

    override suspend fun place(request: PlaceRequest): ApiResult<PlaceResponse> =
        core.post("/v1/orders", request)

    override suspend fun orders(): ApiResult<List<OrderDto>> =
        core.get<OrdersView>("/v1/orders").map(OrdersView::orders)

    override suspend fun order(orderId: String): ApiResult<OrderDto> =
        core.get("/v1/orders/$orderId")

    override suspend fun track(orderId: String): ApiResult<OrderTrackDto> =
        tracking.get("/v1/tracking/order/$orderId")

    override suspend fun addresses(): ApiResult<List<AddressDto>> =
        core.get<AddressesView>("/v1/me/addresses").map(AddressesView::addresses)

    override suspend fun addAddress(draft: AddressDraft): ApiResult<AddressDto> =
        core.post("/v1/me/addresses", draft)

    override suspend fun makeDefault(addressId: String): ApiResult<AddressDto> =
        core.postEmpty("/v1/me/addresses/$addressId/default")

    override suspend fun reviewable(): ApiResult<List<ReviewableOrderDto>> =
        core.get<ReviewableView>("/v1/reviews/reviewable").map(ReviewableView::orders)

    override suspend fun review(orderId: String, stars: Int, text: String): ApiResult<ReviewDto> =
        core.post("/v1/reviews", ReviewRequest(orderId = orderId, stars = stars, text = text))

    override suspend fun inbox(): ApiResult<List<InboxEntryDto>> =
        core.get<InboxView>("/v1/inbox").map(InboxView::entries)

    override suspend fun reviewFor(orderId: String): ApiResult<ReviewDto?> =
        when (val result = core.get<ReviewForOrderView>("/v1/orders/$orderId/review")) {
            is ApiResult.Ok -> ApiResult.Ok(result.value.review)
            is ApiResult.Err -> ApiResult.Err(result.error)
        }
}

/**
 * `{ data: [...] }` to the list, without a `when` at every call site.
 *
 * The three list endpoints wrap their rows in `data` (PostgREST-shaped, because the
 * Worker forwards the same envelope the rest of the API uses). Unwrapping here keeps
 * every screen's `when` down to Ok/Err, which is the only distinction it can act on.
 */
private fun <T, W> ApiResult<W>.map(transform: (W) -> List<T>): ApiResult<List<T>> =
    when (this) {
        is ApiResult.Ok -> ApiResult.Ok(transform(value))
        is ApiResult.Err -> this
    }
