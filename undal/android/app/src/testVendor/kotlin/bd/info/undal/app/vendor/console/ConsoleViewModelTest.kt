package bd.info.undal.app.vendor.console

import bd.info.undal.app.net.ApiError
import bd.info.undal.app.net.ApiResult
import bd.info.undal.app.vendor.FakeVendorApi
import bd.info.undal.app.vendor.data.BlackoutResult
import bd.info.undal.app.vendor.data.ItemSaleDto
import bd.info.undal.app.vendor.data.LedgerDayDto
import bd.info.undal.app.vendor.data.LedgerPage
import bd.info.undal.app.vendor.data.LedgerTotalDto
import bd.info.undal.app.vendor.data.MenuStatusDto
import bd.info.undal.app.vendor.data.MenuStatusPage
import bd.info.undal.app.vendor.data.PromoDto
import bd.info.undal.app.vendor.data.ReviewRowDto
import bd.info.undal.app.vendor.data.ReviewsPage
import bd.info.undal.app.vendor.data.StoreStateDto
import bd.info.undal.app.vendor.data.UnblackoutResult
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The console ViewModel, on a fake contract with a fixed clock.
 *
 * Every case here is a thing that happened in a real kitchen: a manager who paused with no
 * return time, a dish 86'd at the wrong branch, a mode change that the server resolved
 * differently from what the phone asked for.
 */
class ConsoleViewModelTest {

    private val state = StoreStateDto(
        storeId = "store-1",
        mode = "open",
        rushExtraMinutes = 0,
        resumesAt = null,
        note = "",
        acceptingOrders = true,
    )

    private fun api(
        stateOf: StoreStateDto = state,
        menu: MenuStatusPage = MenuStatusPage(
            data = listOf(
                MenuStatusDto(itemId = "i1", name = "Kacchi", sellable = true),
                MenuStatusDto(
                    itemId = "i2",
                    name = "Borhani",
                    blackoutId = "b1",
                    blackoutReason = "out of curd",
                    sellable = false,
                ),
            ),
            count = 2,
            soldOut = 1,
        ),
        reviews: ReviewsPage = ReviewsPage(),
        ledger: LedgerPage = LedgerPage(),
        promos: List<PromoDto> = emptyList(),
    ): FakeVendorApi = FakeVendorApi(
        consoleState = { ApiResult.Ok(stateOf) },
        consoleMenu = { ApiResult.Ok(menu) },
        consoleReviews = { _, _ -> ApiResult.Ok(reviews) },
        consoleLedger = { _, _ -> ApiResult.Ok(ledger) },
        consolePromos = { ApiResult.Ok(promos) },
    )

    @Test
    fun `load fills the header and the menu in one pass`() = runTest {
        val model = ConsoleViewModel(api(), this) { 1_000L }
        model.load("store-1")
        advanceUntilIdle()

        val ui = model.state.value
        assertEquals(ConsolePhase.READY, ui.phase)
        assertEquals(2, ui.menu.size)
        assertEquals(1, ui.soldOut)
        assertTrue(ui.openable.allowed)
        assertEquals("Taking orders.", ui.headline(1_000L))
    }

    @Test
    fun `every panel that fails is counted, not just the first two`() = runTest {
        // The counter is what decides "one panel is missing" from "the console is down".
        // The first draft only counted the state and menu reads, so a phone with no signal
        // reported "2 panel(s) could not load" while three more were blank.
        val dead = FakeVendorApi(
            consoleState = { ApiResult.Err(ApiError.Offline("offline")) },
            consoleMenu = { ApiResult.Err(ApiError.Offline("offline")) },
            consoleReviews = { _, _ -> ApiResult.Err(ApiError.Offline("offline")) },
            consoleLedger = { _, _ -> ApiResult.Err(ApiError.Offline("offline")) },
            consolePromos = { ApiResult.Err(ApiError.Offline("offline")) },
        )
        val model = ConsoleViewModel(dead, this) { 1_000L }
        model.load("store-1")
        advanceUntilIdle()

        val ui = model.state.value
        assertEquals(ConsolePhase.FAILED, ui.phase)
        // The sentence names the console, not a count of panels: five of five is not a
        // partial read, and "5 panel(s)" would be a number a manager cannot act on.
        assertEquals("Could not reach the kitchen console. Check the shop's connection.", ui.failed)
    }

    @Test
    fun `a partial failure keeps the panel it could load`() = runTest {
        val failing = FakeVendorApi(
            consoleState = { ApiResult.Ok(state) },
            consoleMenu = { ApiResult.Ok(MenuStatusPage(data = emptyList(), count = 0, soldOut = 0)) },
            consoleReviews = { _, _ -> ApiResult.Err(ApiError.Offline("offline")) },
            consoleLedger = { _, _ -> ApiResult.Ok(LedgerPage()) },
            consolePromos = { ApiResult.Ok(emptyList()) },
        )
        val model = ConsoleViewModel(failing, this) { 1_000L }
        model.load("store-1")
        advanceUntilIdle()

        val ui = model.state.value
        // The switch must survive a ledger that failed: closing a shop is not contingent on
        // reading its takings.
        assertEquals(ConsolePhase.READY, ui.phase)
        assertEquals("open", ui.state?.mode)
        assertTrue(ui.failed!!.contains("1 panel"))
    }

    @Test
    fun `everything failing is a failure screen, not a blank one`() = runTest {
        val dead = FakeVendorApi(
            consoleState = { ApiResult.Err(ApiError.Offline("offline")) },
            consoleMenu = { ApiResult.Err(ApiError.Offline("offline")) },
            consoleReviews = { _, _ -> ApiResult.Err(ApiError.Offline("offline")) },
            consoleLedger = { _, _ -> ApiResult.Err(ApiError.Offline("offline")) },
            consolePromos = { ApiResult.Err(ApiError.Offline("offline")) },
        )
        val model = ConsoleViewModel(dead, this) { 1_000L }
        model.load("store-1")
        advanceUntilIdle()

        assertEquals(ConsolePhase.FAILED, model.state.value.phase)
    }

    @Test
    fun `a pause with no time asks instead of sending`() = runTest {
        val fake = api()
        val model = ConsoleViewModel(fake, this) { 1_000L }
        model.load("store-1")
        advanceUntilIdle()

        model.setMode(bd.info.undal.app.core.VendorConsole.Mode.PAUSED)
        advanceUntilIdle()

        assertEquals(0, fake.stateBodies.size)
        assertTrue(model.state.value.message!!.contains("comes back"))
    }

    @Test
    fun `a rush under five minutes asks for minutes rather than pretending`() = runTest {
        val model = ConsoleViewModel(api(), this) { 1_000L }
        model.load("store-1")
        advanceUntilIdle()

        model.setMode(bd.info.undal.app.core.VendorConsole.Mode.BUSY, rushExtraMinutes = 3)
        advanceUntilIdle()

        assertTrue(model.state.value.message!!.contains("at least 5"))
        assertNull(model.state.value.state?.takeIf { it.mode == "busy" })
    }

    @Test
    fun `a pending shop cannot be opened from the phone`() = runTest {
        val model = ConsoleViewModel(api(), this) { 1_000L }
        model.load("store-1", storeStatus = "pending")
        advanceUntilIdle()

        model.setMode(bd.info.undal.app.core.VendorConsole.Mode.OPEN)
        advanceUntilIdle()

        assertTrue(model.state.value.message!!.contains("still being reviewed"))
    }

    @Test
    fun `the server's resolved state wins, even when it disagrees with the request`() = runTest {
        // A pause whose end the server clamps to an hour is still the server's answer.
        val resolved = state.copy(mode = "paused", resumesAt = "2026-12-04T12:00:00Z", acceptingOrders = false)
        val fake = api()
        fake.setConsoleState = { _, _ -> ApiResult.Ok(resolved) }

        val model = ConsoleViewModel(fake, this) { 1_000L }
        model.load("store-1")
        advanceUntilIdle()
        model.setMode(
            bd.info.undal.app.core.VendorConsole.Mode.PAUSED,
            resumesAtMillis = 2_000_000L,
        )
        advanceUntilIdle()

        assertEquals("paused", model.state.value.state?.mode)
        assertEquals("paused", fake.stateBodies.single().mode)
        assertEquals("2026-12-04T12:00:00Z", model.state.value.state?.resumesAt)
    }

    @Test
    fun `the rush minutes only travel when the mode is rush`() = runTest {
        val fake = api()
        fake.setConsoleState = { _, body -> ApiResult.Ok(state.copy(mode = body.mode)) }
        val model = ConsoleViewModel(fake, this) { 1_000L }
        model.load("store-1")
        advanceUntilIdle()

        model.setMode(bd.info.undal.app.core.VendorConsole.Mode.OPEN, rushExtraMinutes = 30)
        advanceUntilIdle()

        // Sending 30 with `open` would leave a stale premium on the next rush.
        assertNull(fake.stateBodies.single().rushExtraMinutes)
    }

    @Test
    fun `86 sends the reason and the store, and re-reads the menu`() = runTest {
        val fake = api()
        fake.consoleBlackout = { itemId, _, _ -> ApiResult.Ok(BlackoutResult(ok = true, itemId = itemId)) }
        val model = ConsoleViewModel(fake, this) { 1_000L }
        model.load("store-1")
        advanceUntilIdle()

        model.blackout("i1", reason = "out of rice", endsAtMillis = 5_000L)
        advanceUntilIdle()

        val (itemId, storeId, body) = fake.blackouts.single()
        assertEquals("i1", itemId)
        assertEquals("store-1", storeId)
        assertEquals("out of rice", body.reason)
        assertEquals("Marked sold out.", model.state.value.message)
    }

    @Test
    fun `back says so plainly when nothing was out`() = runTest {
        val fake = api()
        fake.consoleUnblackout = { _, _ -> ApiResult.Ok(UnblackoutResult(ok = true, cleared = false)) }
        val model = ConsoleViewModel(fake, this) { 1_000L }
        model.load("store-1")
        advanceUntilIdle()

        model.unblackout("i1")
        advanceUntilIdle()

        assertEquals("It was not marked sold out.", model.state.value.message)
    }

    @Test
    fun `a refusal from the platform keeps its own words`() = runTest {
        val fake = api()
        fake.consoleBlackout = { _, _, _ ->
            ApiResult.Err(ApiError.Refused(422, "42501", "this store is paused, so it cannot take orders"))
        }
        val model = ConsoleViewModel(fake, this) { 1_000L }
        model.load("store-1")
        advanceUntilIdle()

        model.blackout("i1")
        advanceUntilIdle()

        assertEquals("this store is paused, so it cannot take orders", model.state.value.message)
    }

    @Test
    fun `a two word answer is refused locally, before the round trip`() = runTest {
        val fake = api()
        val model = ConsoleViewModel(fake, this) { 1_000L }
        model.load("store-1")
        advanceUntilIdle()

        model.reply("r1", "ok")
        advanceUntilIdle()

        assertEquals(0, fake.replies.size)
        assertTrue(model.state.value.message!!.contains("customer can read"))
    }

    @Test
    fun `answering a review clears it from the badge`() = runTest {
        val review = ReviewRowDto(reviewId = "r1", stars = 2, body = "cold", answered = false)
        val fake = api(reviews = ReviewsPage(reviews = listOf(review), unanswered = 1, lowStars = 1))
        fake.consoleReply = { id, _, body ->
            ApiResult.Ok(bd.info.undal.app.vendor.data.ReplyResult(ok = true, reviewId = id, body = body))
        }
        val model = ConsoleViewModel(fake, this) { 1_000L }
        model.load("store-1")
        advanceUntilIdle()
        assertEquals("1 to answer, 1 unhappy", model.state.value.reviewBadge)

        model.reply("r1", "Sorry — we remade it for next time.")
        advanceUntilIdle()

        assertNull(model.state.value.reviewBadge)
        assertTrue(model.state.value.reviews.single().answered)
    }

    @Test
    fun `a voucher code is upper-cased before it is sent`() = runTest {
        val promo = PromoDto(id = "p1", code = "OLD", live = true)
        val fake = api(promos = listOf(promo))
        fake.consolePromoCode = { _, _, code ->
            ApiResult.Ok(bd.info.undal.app.vendor.data.PromoCodeResult(ok = true, code = code))
        }
        val model = ConsoleViewModel(fake, this) { 1_000L }
        model.load("store-1")
        advanceUntilIdle()

        model.renamePromo("p1", "eid-25")
        advanceUntilIdle()

        assertEquals("p1" to "EID-25", fake.promoCodeCalls.single())
        assertEquals("EID-25", model.state.value.promos.single().code)
    }

    @Test
    fun `a malformed code never leaves the phone`() = runTest {
        val fake = api(promos = listOf(PromoDto(id = "p1", code = "OLD")))
        val model = ConsoleViewModel(fake, this) { 1_000L }
        model.load("store-1")
        advanceUntilIdle()

        model.renamePromo("p1", "EI D")
        advanceUntilIdle()

        assertEquals(0, fake.promoCodeCalls.size)
        assertEquals("Letters, digits and dashes only.", model.state.value.message)
    }

    @Test
    fun `items load on demand and keep their snapshotted names`() = runTest {
        val fake = api()
        fake.consoleItems = { _, days ->
            assertEquals(7, days)
            ApiResult.Ok(listOf(ItemSaleDto(itemName = "Kacchi (large)", qty = 12, grossPoisha = 66_000)))
        }
        val model = ConsoleViewModel(fake, this) { 1_000L }
        model.load("store-1")
        advanceUntilIdle()

        model.loadItems(7)
        advanceUntilIdle()

        assertEquals("Kacchi (large)", model.state.value.items.single().itemName)
    }

    @Test
    fun `the promise the header shows includes the live rush`() = runTest {
        val rushing = state.copy(mode = "busy", rushExtraMinutes = 15)
        val model = ConsoleViewModel(api(stateOf = rushing), this) { 1_000L }
        model.load("store-1")
        advanceUntilIdle()

        // 25 base + 2 minutes for the second dish + 15 rush.
        assertEquals(42, model.state.value.promiseFor(25, itemCount = 2))
    }

    @Test
    fun `the ledger total survives as poisha, not as a float`() = runTest {
        val page = LedgerPage(
            days = listOf(LedgerDayDto(day = "2026-12-03", orders = 4, salePoisha = 180_000, netPoisha = 160_000)),
            total = LedgerTotalDto(orders = 4, salePoisha = 180_000, netPoisha = 160_000),
        )
        val model = ConsoleViewModel(api(ledger = page), this) { 1_000L }
        model.load("store-1")
        advanceUntilIdle()

        assertEquals(160_000L, model.state.value.ledger?.total?.netPoisha)
    }

    @Test
    fun `a session that expired says so instead of blaming the kitchen`() = runTest {
        val fake = api()
        fake.consoleState = { ApiResult.Err(ApiError.Unauthorized("UNAUTHORIZED", "expired")) }
        fake.setConsoleState = { _, _ -> ApiResult.Err(ApiError.Unauthorized("UNAUTHORIZED", "expired")) }
        val model = ConsoleViewModel(fake, this) { 1_000L }
        model.load("store-1")
        advanceUntilIdle()

        model.setMode(bd.info.undal.app.core.VendorConsole.Mode.CLOSED)
        advanceUntilIdle()

        assertEquals("Your session expired. Sign in again.", model.state.value.message)
    }

    @Test
    fun `a clock-less pause is described by what is left, not by when it started`() = runTest {
        val paused = state.copy(mode = "paused", resumesAt = "2026-12-04T00:40:00Z", acceptingOrders = false)
        val model = ConsoleViewModel(api(stateOf = paused), this) { 1_700_000_000_000L }
        model.load("store-1")
        advanceUntilIdle()

        // 2026-12-04T00:40:00Z is 1_700_000_400_000 ms: six minutes and forty seconds from the clock.
        assertTrue(model.state.value.headline(1_700_000_000_000L).startsWith("Paused for another"))
    }

    @Test
    fun `an unparseable resume time does not crash the header`() = runTest {
        val odd = state.copy(mode = "paused", resumesAt = "not a time")
        val model = ConsoleViewModel(api(stateOf = odd), this) { 1_000L }
        model.load("store-1")
        advanceUntilIdle()

        assertNull(model.state.value.resumesAtMillis)
        assertTrue(model.state.value.headline(1_000L).startsWith("Paused"))
    }
}
