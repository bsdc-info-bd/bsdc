package bd.info.undal.app.vendor

import bd.info.undal.app.net.ApiError
import bd.info.undal.app.net.ApiResult
import bd.info.undal.app.vendor.data.KycView
import bd.info.undal.app.vendor.data.MenuItemDto
import bd.info.undal.app.vendor.data.PrepStatsDto
import bd.info.undal.app.vendor.data.PrepSuggestionView
import bd.info.undal.app.vendor.data.ReadyResult
import bd.info.undal.app.vendor.data.StepView
import bd.info.undal.app.vendor.data.StatementDto
import bd.info.undal.app.vendor.data.StoreDto
import bd.info.undal.app.vendor.data.VendorApiContract
import bd.info.undal.app.vendor.data.VariantGroupDto
import bd.info.undal.app.vendor.data.VariantGroupsDraftDto
import bd.info.undal.app.vendor.data.VendorOrderDto

/**
 * A [VendorApiContract] whose every call a test supplies.
 *
 * Deliberately not a mock library: every default throws, so a test that forgets to
 * supply the one call it needs fails with a message naming that call, rather than
 * silently receiving `null` and passing for the wrong reason.
 */
/**
 * Top-level, not a member.
 *
 * A constructor's default arguments are evaluated before the instance exists, so they
 * cannot call one of its methods — the compiler refuses, which is how this function came
 * to sit outside the class.
 */
private fun notStubbed(name: String): Nothing =
    throw IllegalStateException("$name was not stubbed for this test")

class FakeVendorApi(
    var boardOrders: suspend () -> ApiResult<List<VendorOrderDto>> = { notStubbed("board") },
    var acceptOrder: suspend (String) -> ApiResult<VendorOrderDto> = { notStubbed("accept") },
    var startOrder: suspend (String, Int) -> ApiResult<VendorOrderDto> = { _, _ -> notStubbed("start") },
    var readyOrder: suspend (String) -> ApiResult<ReadyResult> = { notStubbed("ready") },
    var prepOf: suspend (String) -> ApiResult<PrepSuggestionView> = { notStubbed("prepSuggestion") },
    var stepOf: suspend (Int, Int) -> ApiResult<StepView> = { _, _ -> notStubbed("stepPrep") },
    var menuItems: suspend () -> ApiResult<List<MenuItemDto>> = { notStubbed("menu") },
    var availability: suspend (String, Boolean) -> ApiResult<MenuItemDto> = { _, _ ->
        notStubbed("setAvailable")
    },
    var store: suspend () -> ApiResult<StoreDto> = { notStubbed("store") },
    var kycStatus: suspend () -> ApiResult<KycView> = { ApiResult.Ok(KycView()) },
    var statementOf: suspend (String, String?) -> ApiResult<StatementDto> = { _, _ ->
        notStubbed("statement")
    },
    var scheduleSave: suspend (String, Map<String, bd.info.undal.app.core.Hours.Day>) -> ApiResult<StoreDto> =
        { _, _ -> notStubbed("updateSchedule") },
    var variantsOf: suspend (String) -> ApiResult<List<VariantGroupDto>> = { notStubbed("variants") },
    var saveVariantsOf: suspend (String, VariantGroupsDraftDto) -> ApiResult<List<VariantGroupDto>> =
        { _, _ -> notStubbed("saveVariants") },
) : VendorApiContract {

    /** The last body sent to `saveVariants`, so a test can assert what the editor produced. */
    var lastVariantDraft: VariantGroupsDraftDto? = null
        private set

    var acceptCalls: Int = 0
        private set
    var stepCalls: MutableList<Pair<Int, Int>> = mutableListOf()
        private set

    override suspend fun stores(): ApiResult<List<StoreDto>> = ApiResult.Ok(listOf())
    override suspend fun store(storeId: String): ApiResult<StoreDto> = store()
    override suspend fun updateSchedule(
        storeId: String,
        week: Map<String, bd.info.undal.app.core.Hours.Day>,
    ): ApiResult<StoreDto> = scheduleSave(storeId, week)

    override suspend fun board(storeId: String, includeClosed: Boolean): ApiResult<List<VendorOrderDto>> =
        boardOrders()

    override suspend fun prepSuggestion(orderId: String): ApiResult<PrepSuggestionView> = prepOf(orderId)

    override suspend fun stepPrep(from: Int, delta: Int): ApiResult<StepView> {
        stepCalls += from to delta
        return stepOf(from, delta)
    }

    override suspend fun accept(orderId: String): ApiResult<VendorOrderDto> {
        acceptCalls += 1
        return acceptOrder(orderId)
    }

    override suspend fun start(orderId: String, prepMinutes: Int): ApiResult<VendorOrderDto> =
        startOrder(orderId, prepMinutes)

    override suspend fun ready(orderId: String): ApiResult<ReadyResult> = readyOrder(orderId)

    override suspend fun menu(storeId: String): ApiResult<List<MenuItemDto>> = menuItems()

    override suspend fun setAvailable(itemId: String, available: Boolean): ApiResult<MenuItemDto> =
        availability(itemId, available)

    override suspend fun kyc(): ApiResult<KycView> = kycStatus()

    override suspend fun prepStats(storeId: String): ApiResult<PrepStatsDto> = ApiResult.Ok(PrepStatsDto())

    override suspend fun statement(storeId: String, saturday: String?): ApiResult<StatementDto> =
        statementOf(storeId, saturday)

    override suspend fun variants(itemId: String): ApiResult<List<VariantGroupDto>> = variantsOf(itemId)

    override suspend fun saveVariants(
        itemId: String,
        body: VariantGroupsDraftDto,
    ): ApiResult<List<VariantGroupDto>> {
        lastVariantDraft = body
        return saveVariantsOf(itemId, body)
    }

}

/** An order as the board receives it: the Worker's decorated card. */
fun orderDto(
    id: String = "order-1",
    orderNumber: String = "UND-2026-000123",
    status: String = "placed",
    secondsToAccept: Int? = 120,
    acceptExpired: Boolean = false,
    prepMinutes: Int? = null,
    totalPoisha: Long = 64_500,
) = VendorOrderDto(
    id = id,
    orderNumber = orderNumber,
    status = status,
    subtotalPoisha = 60_000,
    totalPoisha = totalPoisha,
    deliveryFeePoisha = 4_500,
    paymentMethod = "cod",
    deliveryAddress = "House 12, Road 5, Mirpur 10",
    prepMinutes = prepMinutes,
    acceptBy = null,
    createdAt = "2026-12-04T10:00:00Z",
    secondsToAccept = secondsToAccept,
    acceptExpired = acceptExpired,
)

fun menuItem(
    id: String = "item-1",
    name: String = "Chicken Biryani",
    pricePoisha: Long = 28_000,
    available: Boolean = true,
) = MenuItemDto(id = id, storeId = "store-1", name = name, pricePoisha = pricePoisha, available = available)

fun refusal(status: Int = 409, code: String = "CONFLICT", message: String = "the accept window closed") =
    ApiResult.Err(ApiError.Refused(status = status, code = code, message = message))
