package bd.info.undal.app.vendor.data

import bd.info.undal.app.core.Hours
import bd.info.undal.app.core.Money
import bd.info.undal.app.core.MoneyFormat
import bd.info.undal.app.net.ApiClient
import bd.info.undal.app.net.ApiResult
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/**
 * The vendor's half of the platform, in the exact shapes `core.api` sends.
 *
 * Every field name here was read from the Worker, not invented: the board answers
 * `{ data, count }` of decorated order cards; a store answers `StoreRow` plus the
 * `categories` Response 16 added; KYC answers `{ latest, history }`. A DTO that
 * disagrees with the Worker compiles perfectly and fails on a cook's phone, so the
 * names are copied rather than guessed.
 */

@Serializable
data class BoardView(
    @SerialName("data") val orders: List<VendorOrderDto> = emptyList(),
    @SerialName("count") val count: Int = 0,
)

/**
 * One order on the board.
 *
 * `orderNumber` is the camelCase twin of `order_number` that `decorate()` emits, and it
 * is what the vendor and the rider say out loud on the phone — the string Response 14
 * put on a customer's lock screen.
 */
@Serializable
data class VendorOrderDto(
    @SerialName("id") val id: String,
    @SerialName("orderNumber") val orderNumber: String = "",
    @SerialName("status") val status: String,
    @SerialName("subtotal_poisha") val subtotalPoisha: Long = 0,
    @SerialName("total_poisha") val totalPoisha: Long = 0,
    @SerialName("delivery_fee_poisha") val deliveryFeePoisha: Long = 0,
    @SerialName("payment_method") val paymentMethod: String = "cod",
    @SerialName("delivery_address") val deliveryAddress: String = "",
    @SerialName("prep_minutes") val prepMinutes: Int? = null,
    @SerialName("accept_by") val acceptBy: String? = null,
    @SerialName("created_at") val createdAt: String = "",
    /** Server-computed: whole seconds left to accept; null once accepted. */
    @SerialName("secondsToAccept") val secondsToAccept: Int? = null,
    @SerialName("acceptExpired") val acceptExpired: Boolean = false,
    /** `accept` / `start` / `ready` / `hand over`, or null when nothing is owed. */
    @SerialName("nextAction") val nextAction: String? = null,
) {
    val total: Money get() = Money(totalPoisha)
    val isLive: Boolean
        get() = status !in setOf("delivered", "cancelled", "refunded")
}

/** The server's floor, mirrored only as a fallback for a body that omits it. */
const val PREP_FLOOR_MINUTES = 5

@Serializable
data class PrepSuggestionView(
    @SerialName("suggested") val suggested: Int,
    @SerialName("current") val current: Int? = null,
    @SerialName("itemCount") val itemCount: Int = 0,
    @SerialName("min") val min: Int = PREP_FLOOR_MINUTES,
    @SerialName("max") val max: Int = 200,
)

@Serializable
data class StepView(
    @SerialName("minutes") val minutes: Int,
)

@Serializable
data class StartRequest(
    @SerialName("prepMinutes") val prepMinutes: Int,
)

@Serializable
data class StoreView(
    @SerialName("data") val stores: List<StoreDto> = emptyList(),
)

@Serializable
data class StoreDto(
    @SerialName("id") val id: String,
    @SerialName("name") val name: String = "",
    @SerialName("type") val type: String = "restaurant",
    @SerialName("status") val status: String = "pending",
    @SerialName("address") val address: String = "",
    @SerialName("phone") val phone: String = "",
    @SerialName("prep_base_min") val prepBaseMinutes: Int = 20,
    @SerialName("schedule") val schedule: ScheduleDto? = null,
    @SerialName("categories") val categories: List<CategoryRefDto> = emptyList(),
)

@Serializable
data class CategoryRefDto(
    @SerialName("id") val id: String,
    @SerialName("name") val name: String = "",
)

@Serializable
data class ScheduleDto(
    @SerialName("sat") val sat: DayHoursDto? = null,
    @SerialName("sun") val sun: DayHoursDto? = null,
    @SerialName("mon") val mon: DayHoursDto? = null,
    @SerialName("tue") val tue: DayHoursDto? = null,
    @SerialName("wed") val wed: DayHoursDto? = null,
    @SerialName("thu") val thu: DayHoursDto? = null,
    @SerialName("fri") val fri: DayHoursDto? = null,
) {
    /** The week in the app's own model, so the editor and the verdict share one type. */
    fun toWeek(): Map<String, Hours.Day> = buildMap {
        for (day in Hours.DAYS) {
            val hours = hoursOf(day) ?: continue
            put(day, Hours.Day(open = hours.open, from = hours.from, to = hours.to))
        }
    }

    private fun hoursOf(day: String): DayHoursDto? = when (day) {
        "sat" -> sat
        "sun" -> sun
        "mon" -> mon
        "tue" -> tue
        "wed" -> wed
        "thu" -> thu
        "fri" -> fri
        else -> null
    }
}

/** `Map<String, Hours.Day>` to the wire's fixed seven-key object. */
fun Map<String, Hours.Day>.toScheduleDto(): ScheduleDto = ScheduleDto(
    sat = this["sat"]?.toDto(),
    sun = this["sun"]?.toDto(),
    mon = this["mon"]?.toDto(),
    tue = this["tue"]?.toDto(),
    wed = this["wed"]?.toDto(),
    thu = this["thu"]?.toDto(),
    fri = this["fri"]?.toDto(),
)

/** A closed day keeps its typed hours, so re-opening it is one tap. */
private fun Hours.Day.toDto(): DayHoursDto = DayHoursDto(open = open, from = from, to = to)

@Serializable
data class DayHoursDto(
    @SerialName("open") val open: Boolean = false,
    @SerialName("from") val from: String = "10:00",
    @SerialName("to") val to: String = "22:00",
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
) {
    val price: Money get() = Money(pricePoisha)
}

@Serializable
data class MenuView(
    @SerialName("data") val items: List<MenuItemDto> = emptyList(),
)

/**
 * The one field a menu toggle changes.
 *
 * `PATCH /vendor/menu/:itemId` takes a **partial** draft, so sending only `available`
 * is the whole request — and the only field a cook can change with one thumb while
 * plating. Sending the whole item back would let a stale screen overwrite a price
 * changed on the tablet behind the counter.
 */
@Serializable
data class AvailabilityPatch(
    @SerialName("available") val available: Boolean,
)

@Serializable
data class KycView(
    @SerialName("latest") val latest: KycRowDto? = null,
    @SerialName("history") val history: List<KycRowDto> = emptyList(),
)

@Serializable
data class KycRowDto(
    @SerialName("kind") val kind: String = "",
    @SerialName("status") val status: String = "pending",
    @SerialName("reason") val reason: String = "",
    @SerialName("created_at") val createdAt: String = "",
)

/**
 * The weekly statement — `GET /vendor/stores/:id/statement`.
 *
 * Every line is a *stated* number, not a rate to be recomputed: the service sums the
 * ledger, so the app's job is to draw the deductions under a heading, not to subtract
 * anything. `residualPoisha` is the platform's own proof that the statement adds up, and
 * the screen refuses to show a non-zero one — a statement that does not reconcile is a
 * support ticket, not a figure to render.
 */
@Serializable
data class StatementDto(
    @SerialName("kind") val kind: String = "vendor_saturday",
    @SerialName("storeId") val storeId: String = "",
    @SerialName("grossPoisha") val grossPoisha: Long = 0,
    @SerialName("commissionPoisha") val commissionPoisha: Long = 0,
    @SerialName("taxPoisha") val taxPoisha: Long = 0,
    @SerialName("discountPoisha") val discountPoisha: Long = 0,
    @SerialName("smallFeeSharePoisha") val smallFeeSharePoisha: Long = 0,
    @SerialName("adjustmentsPoisha") val adjustmentsPoisha: Long = 0,
    @SerialName("netPoisha") val netPoisha: Long = 0,
    @SerialName("orderCount") val orderCount: Int = 0,
    @SerialName("residualPoisha") val residualPoisha: Long = 0,
    @SerialName("periodStartDate") val periodStartDate: String = "",
    @SerialName("periodEndDate") val periodEndDate: String = "",
) {
    val net: Money get() = Money(netPoisha)
    val gross: Money get() = Money(grossPoisha)

    /**
     * The lines to draw, each already positive, in the order an accountant reads them:
     * takings, then what was withheld, then what was added back.
     */
    val lines: List<StatementLine>
        get() = buildList {
            add(StatementLine("Your sales", grossPoisha, tone = Tone.PLAIN))
            add(StatementLine("Platform commission (15%)", -commissionPoisha, Tone.DEDUCTION))
            add(StatementLine("VAT withheld (5%)", -taxPoisha, Tone.DEDUCTION))
            if (discountPoisha != 0L) {
                add(StatementLine("Discounts you funded", -discountPoisha, Tone.DEDUCTION))
            }
            if (smallFeeSharePoisha != 0L) {
                add(StatementLine("Small-order fee share", smallFeeSharePoisha, Tone.CREDIT))
            }
            if (adjustmentsPoisha != 0L) {
                add(StatementLine("Adjustments", adjustmentsPoisha, Tone.PLAIN))
            }
        }

    /** The one thing that must be true before this is shown to anybody. */
    val reconciles: Boolean
        get() = residualPoisha == 0L
}

enum class Tone { PLAIN, DEDUCTION, CREDIT }

data class StatementLine(val label: String, val poisha: Long, val tone: Tone) {
    /**
     * Deductions are drawn with a leading minus and in the danger colour, because a
     * vendor scanning a statement for "why is this less than my sales" is looking for
     * exactly those two lines.
     */
    val amount: String
        get() {
            // `formatFixed`, not `format`: `MoneyFormat`'s own contract says a break-
            // down that must always read with two decimals is an invoice line, and a
            // column of statement figures that sometimes shows `৳150` and sometimes
            // `৳150.50` does not line up under the net figure it is adding to.
            val magnitude = Money(if (poisha < 0) -poisha else poisha)
            val sign = if (poisha < 0) "−" else ""
            return "$sign${MoneyFormat.formatFixed(magnitude)}"
        }
}

@Serializable
data class PrepStatsDto(
    @SerialName("totalPreps") val totalPreps: Int = 0,
    @SerialName("onTimePreps") val onTimePreps: Int = 0,
    /** Null until five preps: a new kitchen is neutral, not bad. */
    @SerialName("onTimeRatio") val onTimeRatio: Double? = null,
    @SerialName("avgPrepMinutes") val avgPrepMinutes: Int? = null,
)

/**
 * What the vendor screens need.
 *
 * An interface for the same reason the rider's is one: the board's clock and the prep
 * stepper are the parts with bugs worth testing, and neither should need OkHttp to
 * exercise. [VendorApi] is the real implementation.
 */
interface VendorApiContract {
    suspend fun stores(): ApiResult<List<StoreDto>>
    suspend fun store(storeId: String): ApiResult<StoreDto>
    suspend fun updateSchedule(storeId: String, week: Map<String, Hours.Day>): ApiResult<StoreDto>
    suspend fun board(storeId: String, includeClosed: Boolean = false): ApiResult<List<VendorOrderDto>>
    suspend fun prepSuggestion(orderId: String): ApiResult<PrepSuggestionView>
    suspend fun stepPrep(from: Int, delta: Int): ApiResult<StepView>
    suspend fun accept(orderId: String): ApiResult<VendorOrderDto>
    suspend fun start(orderId: String, prepMinutes: Int): ApiResult<VendorOrderDto>
    suspend fun ready(orderId: String): ApiResult<ReadyResult>
    suspend fun menu(storeId: String): ApiResult<List<MenuItemDto>>
    suspend fun setAvailable(itemId: String, available: Boolean): ApiResult<MenuItemDto>
    suspend fun kyc(): ApiResult<KycView>
    suspend fun prepStats(storeId: String): ApiResult<PrepStatsDto>
    suspend fun statement(storeId: String, saturday: String? = null): ApiResult<StatementDto>

    /** R34: the options of one dish, as the editor loads them. */
    suspend fun variants(itemId: String): ApiResult<List<VariantGroupDto>>
    /** R34: replace the whole set. An option the body omits is deleted. */
    suspend fun saveVariants(itemId: String, body: VariantGroupsDraftDto): ApiResult<List<VariantGroupDto>>

    /* R43 — the kitchen console. */

    /** Open, rush, paused or closed, with the reason it will not open when it will not. */
    suspend fun storeState(storeId: String): ApiResult<StoreStateDto>
    /** `PUT`: the mode is a whole value, not a patch. */
    suspend fun setStoreState(storeId: String, body: StoreStateRequest): ApiResult<StoreStateDto>
    /** Every dish, with `sellable` as checkout sees it. */
    suspend fun menuStatus(storeId: String): ApiResult<MenuStatusPage>
    /** 86 a dish. */
    suspend fun blackout(itemId: String, storeId: String, body: BlackoutRequest): ApiResult<BlackoutResult>
    /** The delivery arrived. */
    suspend fun unblackout(itemId: String, storeId: String): ApiResult<UnblackoutResult>
    /** The review queue, unanswered first. */
    suspend fun reviews(storeId: String, limit: Int = 50): ApiResult<ReviewsPage>
    /** One answer, once. */
    suspend fun replyToReview(reviewId: String, storeId: String, body: String): ApiResult<ReplyResult>
    /** Day-by-day money from the ledger, with a total. */
    suspend fun ledger(storeId: String, days: Int = 30): ApiResult<LedgerPage>
    /** What sold. */
    suspend fun itemSales(storeId: String, days: Int = 30): ApiResult<List<ItemSaleDto>>
    /** The vouchers, with codes and whether each is live. */
    suspend fun promos(storeId: String): ApiResult<List<PromoDto>>
    /** Name a voucher. */
    suspend fun setPromoCode(promoId: String, storeId: String, code: String): ApiResult<PromoCodeResult>

    /** R44e: how each code is doing — spent, held, customers, and what is left. */
    suspend fun voucherLife(storeId: String): ApiResult<VoucherLifePage>
}

/**
 * `POST /vendor/orders/:id/ready` answers `{ order, dispatched }`.
 *
 * Response 15 gave the route its dispatch call, so the shape is no longer the bare
 * card — and the vendor's screen is the one place the difference *matters*, because it
 * is where "nobody was free to carry it" has to be said out loud rather than leaving a
 * cook wondering why no rider arrived.
 */
@Serializable
data class ReadyResult(
    @SerialName("order") val order: VendorOrderDto,
    @SerialName("dispatched") val dispatched: DispatchOutcomeDto = DispatchOutcomeDto(),
)

@Serializable
data class DispatchOutcomeDto(
    @SerialName("dispatched") val dispatched: Boolean = false,
    /** `no_rider` / `unavailable` / `no_secret`, absent when dispatched is true. */
    @SerialName("reason") val reason: String? = null,
    @SerialName("riderId") val riderId: String? = null,
) {
    /**
     * The sentence a cook reads.
     *
     * Deliberately never an error state: the food is ready, the order is `ready`, and
     * the platform will offer it again within a minute. Saying "failed" would send a
     * cook to ring support about a minute they do not need to spend.
     */
    val sentence: String
        get() = when {
            dispatched -> "A rider has been offered this order."
            reason == "no_rider" -> "No rider is free right now. We will keep trying."
            reason == "no_secret" -> "Dispatch is misconfigured. Support has been notified."
            else -> "Dispatch is unreachable. We will keep trying."
        }
}

class VendorApi(private val core: ApiClient) : VendorApiContract {

    /* ------------------------------------------------------------------ */
    /* R43 — the console. Every path carries `?storeId=` because a vendor   */
    /* may own several branches and a default would silently pick one.      */
    /* ------------------------------------------------------------------ */

    override suspend fun storeState(storeId: String): ApiResult<StoreStateDto> =
        core.get("/v1/vendor/console/state?storeId=$storeId")

    override suspend fun setStoreState(storeId: String, body: StoreStateRequest): ApiResult<StoreStateDto> =
        core.put("/v1/vendor/console/state?storeId=$storeId", body)

    override suspend fun menuStatus(storeId: String): ApiResult<MenuStatusPage> =
        core.get("/v1/vendor/console/menu?storeId=$storeId")

    override suspend fun blackout(
        itemId: String,
        storeId: String,
        body: BlackoutRequest,
    ): ApiResult<BlackoutResult> =
        core.post("/v1/vendor/console/menu/$itemId/86?storeId=$storeId", body)

    override suspend fun unblackout(itemId: String, storeId: String): ApiResult<UnblackoutResult> =
        // `postEmpty`: the route takes no body, and minting one would be a lie about its shape.
        core.postEmpty("/v1/vendor/console/menu/$itemId/back?storeId=$storeId")

    override suspend fun reviews(storeId: String, limit: Int): ApiResult<ReviewsPage> =
        core.get("/v1/vendor/console/reviews?storeId=$storeId&limit=$limit")

    override suspend fun replyToReview(reviewId: String, storeId: String, body: String): ApiResult<ReplyResult> =
        core.post(
            "/v1/vendor/console/reviews/$reviewId/reply?storeId=$storeId",
            ReplyRequest(body = body),
        )

    override suspend fun ledger(storeId: String, days: Int): ApiResult<LedgerPage> =
        core.get("/v1/vendor/console/ledger?storeId=$storeId&days=$days")

    override suspend fun itemSales(storeId: String, days: Int): ApiResult<List<ItemSaleDto>> =
        when (val result = core.get<ItemSalesPage>("/v1/vendor/console/items?storeId=$storeId&days=$days")) {
            is ApiResult.Ok -> ApiResult.Ok(result.value.data)
            is ApiResult.Err -> ApiResult.Err(result.error)
        }

    override suspend fun promos(storeId: String): ApiResult<List<PromoDto>> =
        when (val result = core.get<PromosPage>("/v1/vendor/console/promos?storeId=$storeId")) {
            is ApiResult.Ok -> ApiResult.Ok(result.value.data)
            is ApiResult.Err -> ApiResult.Err(result.error)
        }

    override suspend fun setPromoCode(
        promoId: String,
        storeId: String,
        code: String,
    ): ApiResult<PromoCodeResult> =
        core.put("/v1/vendor/console/promos/$promoId/code?storeId=$storeId", PromoCodeRequest(code = code))

    override suspend fun voucherLife(storeId: String): ApiResult<VoucherLifePage> =
        core.get("/v1/vendor/stores/$storeId/vouchers")


    override suspend fun stores(): ApiResult<List<StoreDto>> =
        when (val result = core.get<StoreView>("/v1/vendor/stores")) {
            is ApiResult.Ok -> ApiResult.Ok(result.value.stores)
            is ApiResult.Err -> ApiResult.Err(result.error)
        }

    override suspend fun store(storeId: String): ApiResult<StoreDto> =
        core.get("/v1/vendor/stores/$storeId")

    /**
     * Save the opening hours — one field, a partial `PATCH`.
     *
     * Sending only `schedule` is deliberate: `PATCH /vendor/stores/:id` merges a partial
     * draft, and a full body from a stale screen would overwrite a name or a coordinate
     * that somebody changed on the tablet behind the counter.
     */
    override suspend fun updateSchedule(
        storeId: String,
        week: Map<String, Hours.Day>,
    ): ApiResult<StoreDto> =
        core.patch("/v1/vendor/stores/$storeId", SchedulePatch(schedule = week.toScheduleDto()))

    override suspend fun board(storeId: String, includeClosed: Boolean): ApiResult<List<VendorOrderDto>> =
        when (val result = core.get<BoardView>("/v1/vendor/orders?storeId=$storeId${if (includeClosed) "&all=1" else ""}")) {
            is ApiResult.Ok -> ApiResult.Ok(result.value.orders)
            is ApiResult.Err -> ApiResult.Err(result.error)
        }

    override suspend fun prepSuggestion(orderId: String): ApiResult<PrepSuggestionView> =
        core.get("/v1/vendor/orders/$orderId/prep")

    override suspend fun stepPrep(from: Int, delta: Int): ApiResult<StepView> =
        core.post("/v1/vendor/orders/prep/step", StepRequest(from = from, delta = delta))

    override suspend fun accept(orderId: String): ApiResult<VendorOrderDto> =
        core.postEmpty("/v1/vendor/orders/$orderId/accept")

    override suspend fun start(orderId: String, prepMinutes: Int): ApiResult<VendorOrderDto> =
        core.post("/v1/vendor/orders/$orderId/start", StartRequest(prepMinutes))

    override suspend fun ready(orderId: String): ApiResult<ReadyResult> =
        core.postEmpty("/v1/vendor/orders/$orderId/ready")

    override suspend fun menu(storeId: String): ApiResult<List<MenuItemDto>> =
        when (val result = core.get<MenuView>("/v1/vendor/stores/$storeId/menu")) {
            is ApiResult.Ok -> ApiResult.Ok(result.value.items)
            is ApiResult.Err -> ApiResult.Err(result.error)
        }

    override suspend fun setAvailable(itemId: String, available: Boolean): ApiResult<MenuItemDto> =
        core.patch("/v1/vendor/menu/$itemId", AvailabilityPatch(available))

    override suspend fun kyc(): ApiResult<KycView> = core.get("/v1/vendor/kyc")

    override suspend fun prepStats(storeId: String): ApiResult<PrepStatsDto> =
        core.get("/v1/vendor/stores/$storeId/prep-stats")

    /**
     * The statement for a week.
     *
     * No date means "the most recent one": the Worker resolves the Saturday, so the app
     * does not need a second copy of the Dhaka-midnight rule that `mostRecentSaturday()`
     * implements and tests.
     */
    override suspend fun statement(storeId: String, saturday: String?): ApiResult<StatementDto> =
        core.get("/v1/vendor/stores/$storeId/statement${saturday?.let { "?date=$it" } ?: ""}")

    override suspend fun variants(itemId: String): ApiResult<List<VariantGroupDto>> =
        when (val result = core.get<VariantsView>("/v1/vendor/menu/$itemId/variants")) {
            is ApiResult.Ok -> ApiResult.Ok(result.value.groups)
            is ApiResult.Err -> ApiResult.Err(result.error)
        }

    override suspend fun saveVariants(
        itemId: String,
        body: VariantGroupsDraftDto,
    ): ApiResult<List<VariantGroupDto>> =
        // `PUT`, not `PATCH`: the body is the complete set and an omitted option is deleted.
        // The response is the bare item, which is why this decodes `ItemWithVariants` and
        // not the `{ data }` envelope the read uses.
        when (val result = core.put<VariantGroupsDraftDto, ItemWithVariants>(
            "/v1/vendor/menu/$itemId/variants",
            body,
        )) {
            is ApiResult.Ok -> ApiResult.Ok(result.value.variantGroups)
            is ApiResult.Err -> ApiResult.Err(result.error)
        }
}

@Serializable
data class SchedulePatch(
    @SerialName("schedule") val schedule: ScheduleDto,
)

@Serializable
data class StepRequest(
    @SerialName("from") val from: Int,
    @SerialName("delta") val delta: Int,
)

/* ------------------------------------------------------------------------- */
/* R34 — menu variants                                                       */
/* ------------------------------------------------------------------------- */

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
)

/** `GET /vendor/menu/:itemId/variants` wraps the list in `data`, like the other reads. */
@Serializable
data class VariantsView(
    @SerialName("data") val groups: List<VariantGroupDto> = emptyList(),
)

/**
 * The editor's save body.
 *
 * `id` is nullable on both drafts: absent means "create this", present means "update it".
 * An option the body omits is deleted, which is why the editor sends every group every
 * time — a partial save is how a dish ends up with three sizes of which two survived.
 */
@Serializable
data class VariantDraftDto(
    @SerialName("id") val id: String? = null,
    @SerialName("name") val name: String,
    @SerialName("priceDeltaPoisha") val priceDeltaPoisha: Long,
    @SerialName("available") val available: Boolean = true,
    @SerialName("position") val position: Int = 0,
)

@Serializable
data class VariantGroupDraftDto(
    @SerialName("id") val id: String? = null,
    @SerialName("name") val name: String,
    @SerialName("required") val required: Boolean = true,
    @SerialName("position") val position: Int = 0,
    @SerialName("variants") val variants: List<VariantDraftDto> = emptyList(),
)

@Serializable
data class VariantGroupsDraftDto(
    @SerialName("groups") val groups: List<VariantGroupDraftDto> = emptyList(),
)

/**
 * `PUT /vendor/menu/:itemId/variants` answers the item with its groups.
 *
 * It answers a bare item, not `{ data }` — the route returns the service's `MenuItem`
 * directly, which is the same shape `PATCH /vendor/menu/:itemId` answers. Decoding it as
 * `VariantsView` would work in a unit test against my own DTO and fail against the Worker.
 */
@Serializable
data class ItemWithVariants(
    @SerialName("id") val id: String,
    @SerialName("variantGroups") val variantGroups: List<VariantGroupDto> = emptyList(),
)
