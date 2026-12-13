package bd.info.undal.app.customer.money

import bd.info.undal.app.customer.data.MoneyApiContract
import bd.info.undal.app.customer.data.OrderDto
import bd.info.undal.app.customer.data.ReorderDto
import bd.info.undal.app.customer.data.SkippedLineDto
import bd.info.undal.app.customer.data.WalletDto
import bd.info.undal.app.customer.data.WalletEntryDto
import bd.info.undal.app.net.ApiError
import bd.info.undal.app.net.ApiResult
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceUntilIdle

/*
 * The wallet the tests run against.
 *
 * One customer with three kinds of credit and one spend, so the balance, the breakdown and the
 * entry list are all exercised by a single fixture. Every figure is real poisha:
 *
 *   referral  +10_000  (৳100)  "invited AFM, who ordered"
 *   goodwill   +5_000  (৳50)   "order #4821 arrived cold"
 *   promo      +2_000  (৳20)   "Eid week"
 *   spend      -6_000  (৳60)   "order #4902"
 *
 * granted 17_000, spent 6_000, balance 11_000 — the same numbers `shared-math`'s
 * `summariseWallet` produces for this list, which is what
 * `undal/test/android-wallet-parity.test.ts` pins.
 */
internal const val WALLET_REFERRAL_POISHA = 10_000L
internal const val WALLET_GOODWILL_POISHA = 5_000L
internal const val WALLET_PROMO_POISHA = 2_000L
internal const val WALLET_SPEND_POISHA = -6_000L
internal const val WALLET_GRANTED_POISHA = 17_000L
internal const val WALLET_SPENT_POISHA = 6_000L
internal const val WALLET_BALANCE_POISHA = 11_000L

internal fun walletEntries(): List<WalletEntryDto> = listOf(
    WalletEntryDto(
        kind = "referral",
        amountPoisha = WALLET_REFERRAL_POISHA,
        memo = "invited AFM, who ordered",
        at = "2026-12-01T09:00:00Z",
    ),
    WalletEntryDto(
        kind = "goodwill",
        amountPoisha = WALLET_GOODWILL_POISHA,
        memo = "order #4821 arrived cold",
        at = "2026-12-02T18:30:00Z",
    ),
    WalletEntryDto(
        kind = "promo",
        amountPoisha = WALLET_PROMO_POISHA,
        memo = "Eid week",
        at = "2026-12-03T08:00:00Z",
    ),
    WalletEntryDto(
        kind = "spend",
        amountPoisha = WALLET_SPEND_POISHA,
        memo = "order #4902",
        at = "2026-12-03T20:15:00Z",
    ),
)

internal fun aWallet(
    balancePoisha: Long = WALLET_BALANCE_POISHA,
    grantedPoisha: Long = WALLET_GRANTED_POISHA,
    spentPoisha: Long = WALLET_SPENT_POISHA,
    byKind: Map<String, Long> = mapOf(
        "referral" to WALLET_REFERRAL_POISHA,
        "goodwill" to WALLET_GOODWILL_POISHA,
        "promo" to WALLET_PROMO_POISHA,
        "spend" to WALLET_SPEND_POISHA,
    ),
    entries: List<WalletEntryDto> = walletEntries(),
): WalletDto = WalletDto(
    balancePoisha = balancePoisha,
    grantedPoisha = grantedPoisha,
    spentPoisha = spentPoisha,
    byKind = byKind,
    entries = entries,
)

/** An empty wallet: what a first-time customer sees, and a case the screen must not treat as an error. */
internal fun anEmptyWallet(): WalletDto = WalletDto(
    balancePoisha = 0,
    grantedPoisha = 0,
    spentPoisha = 0,
    byKind = emptyMap(),
    entries = emptyList(),
)

internal fun aDeliveredOrder(id: String = "order-1", store: String = "Nanna Biryani"): OrderDto =
    OrderDto(
        id = id,
        number = "4902",
        status = "delivered",
        storeName = store,
        itemCount = 3,
        totalPoisha = 62_000,
        createdAt = "2026-12-03T19:40:00Z",
    )

internal fun aCancelledOrder(id: String = "order-2"): OrderDto =
    aDeliveredOrder(id = id, store = "Poush Pietha Ghor").copy(status = "cancelled")

internal fun anOnTheWayOrder(id: String = "order-3"): OrderDto =
    aDeliveredOrder(id = id, store = "Kacchi Bhai").copy(status = "on_the_way")

internal fun someOrders(): List<OrderDto> =
    listOf(aDeliveredOrder(), aCancelledOrder(), anOnTheWayOrder())

internal fun aWholeReorder(added: Int = 3): ReorderDto =
    ReorderDto(added = added, skipped = emptyList())

internal fun aPartialReorder(): ReorderDto = ReorderDto(
    added = 2,
    skipped = listOf(
        SkippedLineDto(name = "Borhani", reason = "the kitchen does not serve it any more"),
    ),
)

internal fun anEmptyReorder(): ReorderDto = ReorderDto(
    added = 0,
    skipped = listOf(
        SkippedLineDto(name = "Borhani", reason = "the kitchen does not serve it any more"),
        SkippedLineDto(name = "Jorda", reason = "sold out today"),
    ),
)

/**
 * Builds a [MoneyViewModel] over a fake, and pumps the scope until it settles.
 *
 * The pump is `advanceUntilIdle` rather than `yield`: every path here is a straight `launch` with
 * one `suspend` call in it, and a coroutine that is idle is a coroutine that has written its state.
 */
internal fun moneyVm(
    scope: TestScope,
    wallet: ApiResult<WalletDto> = ApiResult.Ok(aWallet()),
    orders: ApiResult<List<OrderDto>> = ApiResult.Ok(someOrders()),
    onReorder: suspend (String) -> ApiResult<ReorderDto> = { ApiResult.Ok(aWholeReorder()) },
): MoneyViewModel {
    val vm = MoneyViewModel(FakeMoneyApi(wallet, orders, onReorder), scope)
    vm.load()
    scope.advanceUntilIdle()
    return vm
}

internal class FakeMoneyApi(
    private val walletResult: ApiResult<WalletDto>,
    private val ordersResult: ApiResult<List<OrderDto>>,
    private val reorderHandler: suspend (String) -> ApiResult<ReorderDto>,
) : MoneyApiContract {

    val walletCalls = mutableListOf<Unit>()
    val ordersCalls = mutableListOf<Unit>()
    val reorderCalls = mutableListOf<String>()

    override suspend fun wallet(): ApiResult<WalletDto> {
        walletCalls += Unit
        return walletResult
    }

    override suspend fun orders(): ApiResult<List<OrderDto>> {
        ordersCalls += Unit
        return ordersResult
    }

    override suspend fun reorder(orderId: String): ApiResult<ReorderDto> {
        reorderCalls += orderId
        return reorderHandler(orderId)
    }
}
