package bd.info.undal.app.customer.data

import bd.info.undal.app.customer.schedule.ScheduleApi
import bd.info.undal.app.net.ApiClient
import bd.info.undal.app.net.ApiResult
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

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

    /* R44 — the order thread, on the dispatch worker. */

    /** One order's conversation. Marks the other side's messages read as a side effect. */
    suspend fun thread(orderId: String): ApiResult<bd.info.undal.app.customer.chat.ThreadViewDto>
    /**
     * Say something. `created = false` in the answer means this was a retry that the
     * server had already accepted — success, not a duplicate.
     */
    suspend fun say(
        orderId: String,
        body: String,
        clientToken: String,
        quickKey: String? = null,
    ): ApiResult<bd.info.undal.app.customer.chat.SendMessageResult>
    /** Every conversation this customer has written in. */
    suspend fun threads(): ApiResult<List<bd.info.undal.app.customer.chat.InboxEntry>>
    /** The tab badge, drawn before an inbox is loaded. */
    suspend fun unreadMessages(): ApiResult<Int>
    /** The canned lines for the customer role. */
    suspend fun quickReplies(): ApiResult<List<bd.info.undal.app.customer.chat.QuickReply>>
    /** Clear a thread's badge without re-reading it. */
    suspend fun markThreadRead(orderId: String): ApiResult<Int>

    /* R44 — substitution offers, on the core worker. */

    /** The offers on an order, with `live` naming the one waiting for an answer. */
    suspend fun substitutions(
        orderId: String,
    ): ApiResult<bd.info.undal.app.customer.substitution.SubstitutionsView>
    /** Agree to the swap. The database applies it through 0184's one implementation. */
    suspend fun acceptSubstitution(
        offerId: String,
        note: String? = null,
    ): ApiResult<bd.info.undal.app.customer.substitution.SubstitutionAnswerDto>
    /** Refuse. The line is untouched. */
    suspend fun declineSubstitution(
        offerId: String,
        note: String? = null,
    ): ApiResult<bd.info.undal.app.customer.substitution.SubstitutionAnswerDto>

    /* R44 — the invitation programme (`0193`). */

    /** The card: code, campaign, counters and the server's own share sentence. */
    suspend fun referralCard(): ApiResult<bd.info.undal.app.customer.invite.ReferralCardDto>
    /** Invitations the customer is still waiting on. */
    suspend fun pendingInvitations(): ApiResult<bd.info.undal.app.customer.invite.PendingInvitationsView>
    /** Consecutive weeks with a delivered order, plus the lifetime totals. */
    suspend fun streak(): ApiResult<bd.info.undal.app.customer.invite.StreakDto>
    /** Somebody else's code, at sign-up. A held invitation is an answer, not an error. */
    suspend fun redeemInvitation(
        rawCode: String,
    ): ApiResult<bd.info.undal.app.customer.invite.RedeemResult>

    /* R44e — the voucher a customer types (0197). */

    /** Resolve a code against this basket. The refusal is the useful half. */
    suspend fun resolveVoucher(
        storeId: String,
        code: String,
        subtotalPoisha: Long,
    ): ApiResult<VoucherDto>

    /** Everything that applies at this shop, spent ones included and marked. */
    suspend fun shopVouchers(storeId: String, subtotalPoisha: Long): ApiResult<VoucherList>

    /** Hold a voucher between the confirm screen and the payment step. */
    suspend fun reserveVoucher(
        storeId: String,
        promoId: String,
        subtotalPoisha: Long,
    ): ApiResult<ReservationDto>

    /** Spend the order's voucher. Best-effort: the discount is already on the order. */
    suspend fun settleVoucher(orderId: String): ApiResult<SettleResult>

    /* R37 — the delivery window, `0184`. */

    /**
     * Book the order onto a window, change the window, or clear it.
     *
     * `whenIso = null` means as soon as possible and is a real instruction, not a no-op. The
     * answer carries `releasesAt`, which is the kitchen's own start time — the only number on
     * the confirmation screen the phone did not work out for itself.
     */
    suspend fun schedule(
        orderId: String,
        whenIso: String?,
    ): ApiResult<bd.info.undal.app.customer.schedule.ScheduleAnswerDto>
}

class CustomerApi(
    private val core: ApiClient,
    private val tracking: ApiClient,
    /** The dispatch worker, where the order thread lives (R44). */
    dispatch: ApiClient = core,
) : CustomerApiContract {

    /** R44's six thread calls, over the dispatch worker. See `CustomerThreadApi.kt`. */
    private val thread = CustomerThreadApi(dispatch)

    /** R44's three substitution calls, over `core`: an offer is an order fact. */
    private val subs = CustomerSubstitutionApi(core)

    /** R44's invitation programme, over `core`: a campaign is a platform fact. */
    private val invites = CustomerInviteApi(core)

    /** R44e's vouchers, over `core`: a promotion is priced by checkout, next to the cart. */
    private val vouchers = VoucherApi(core)

    /** R37's delivery windows, over `core`: a slot is an order fact, like a voucher. */
    private val scheduling = ScheduleApi(core)

    override suspend fun schedule(orderId: String, whenIso: String?) =
        scheduling.schedule(orderId, whenIso)

    override suspend fun resolveVoucher(storeId: String, code: String, subtotalPoisha: Long) =
        vouchers.resolve(storeId, code, subtotalPoisha)

    override suspend fun shopVouchers(storeId: String, subtotalPoisha: Long) =
        vouchers.list(storeId, subtotalPoisha)

    override suspend fun reserveVoucher(storeId: String, promoId: String, subtotalPoisha: Long) =
        vouchers.reserve(storeId, promoId, subtotalPoisha)

    override suspend fun settleVoucher(orderId: String) = vouchers.settle(orderId)

    override suspend fun thread(orderId: String) = thread.thread(orderId)

    override suspend fun referralCard() = invites.card()

    override suspend fun pendingInvitations() = invites.pending()

    override suspend fun streak() = invites.streak()

    override suspend fun redeemInvitation(rawCode: String) = invites.redeem(rawCode)

    override suspend fun say(
        orderId: String,
        body: String,
        clientToken: String,
        quickKey: String?,
    ) = thread.say(orderId, body, clientToken, quickKey)

    override suspend fun threads() = thread.threads()

    override suspend fun unreadMessages() = thread.unreadMessages()

    override suspend fun quickReplies() = thread.quickReplies()

    override suspend fun markThreadRead(orderId: String) = thread.markThreadRead(orderId)

    override suspend fun substitutions(orderId: String) = subs.substitutions(orderId)

    override suspend fun acceptSubstitution(offerId: String, note: String?) =
        subs.accept(offerId, note)

    override suspend fun declineSubstitution(offerId: String, note: String?) =
        subs.decline(offerId, note)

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
