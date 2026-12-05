package bd.info.undal.app.customer

import bd.info.undal.app.core.QuoteWindow
import bd.info.undal.app.customer.cart.CheckoutState
import bd.info.undal.app.customer.cart.QuoteRules
import bd.info.undal.app.customer.data.AddressDto
import bd.info.undal.app.customer.data.CartDto
import bd.info.undal.app.customer.data.CartLineDto
import bd.info.undal.app.customer.data.QuoteDto
import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * Checkout's three named failures — `07` §4.1 C7.
 *
 * The doc lists them: no address, the shop closed mid-checkout, the quote expired. Each
 * has its own test, because each is a different sentence and a different button, and a
 * single "something went wrong" for all three is what the screen exists to avoid.
 */
class CheckoutStateTest {

    private val home = AddressDto(
        id = "addr-1",
        label = "Home",
        address = "House 12, Road 5, Mirpur 10",
        lat = 23.8069,
        lng = 90.3687,
        isDefault = true,
        phone = "01712345678",
    )

    private fun cart(canCheckout: Boolean = true, blockedReason: String = "") = CartDto(
        storeId = "store-1",
        storeName = "Bismillah Biryani",
        lines = listOf(
            CartLineDto(itemId = "i1", name = "Biryani", qty = 2, unitPricePoisha = 25_000, lineTotalPoisha = 50_000),
        ),
        subtotalPoisha = 50_000,
        deliveryFeePoisha = 4_500,
        totalPoisha = 54_500,
        canCheckout = canCheckout,
        blockedReason = blockedReason,
    )

    private fun quote(total: Long = 54_500) = QuoteDto(
        subtotalPoisha = 50_000,
        deliveryFeePoisha = 4_500,
        totalPoisha = total,
        expiresAt = "2026-12-04T12:15:00Z",
        quoteId = "q-1",
        storeId = "store-1",
    )

    private fun ready() = CheckoutState(
        cart = cart(),
        addresses = listOf(home),
        selectedAddressId = home.id,
        quote = quote(),
        quoteSecondsLeft = 600,
        loading = false,
    )

    @Test
    fun `a complete checkout can be placed, and cash is the default`() {
        val state = ready()
        assertThat(state.canPlace).isTrue()
        assertThat(state.blocker).isNull()
        assertThat(state.paymentMethod).isEqualTo("cod")
        assertThat(state.methods.first().id).isEqualTo("cod")
    }

    /* ------------------------- failure 1: no address ------------------------ */

    @Test
    fun `no address blocks placing and asks for one`() {
        val state = ready().copy(addresses = emptyList(), selectedAddressId = null)
        assertThat(state.canPlace).isFalse()
        assertThat(state.blocker).isEqualTo("Add a delivery address first.")
    }

    @Test
    fun `the default address is chosen without a tap`() {
        val state = ready().copy(selectedAddressId = null)
        assertThat(state.chosenAddress?.id).isEqualTo("addr-1")
        assertThat(state.hasAddress).isTrue()
    }

    /* -------------------- failure 2: the shop closed mid-way ----------------- */

    @Test
    fun `a shop that closed while checking out blocks with the server's sentence`() {
        val state = ready().copy(cart = cart(canCheckout = false, blockedReason = "This shop is closed now."))
        assertThat(state.canPlace).isFalse()
        assertThat(state.blocker).isEqualTo("This shop is closed now.")
    }

    @Test
    fun `a blank blocker from the server still yields a sentence`() {
        val state = ready().copy(cart = cart(canCheckout = false, blockedReason = ""))
        assertThat(state.blocker).isEqualTo("This shop cannot take orders right now.")
    }

    /* ---------------------- failure 3: the quote expired --------------------- */

    @Test
    fun `an expired quote disables placing and says to refresh`() {
        val state = ready().copy(quoteSecondsLeft = 0)
        assertThat(state.quoteExpired).isTrue()
        assertThat(state.canPlace).isFalse()
        assertThat(state.blocker).isEqualTo("This price has expired. Refresh to see the current total.")
    }

    @Test
    fun `a quote still alive shows its remaining time under the total`() {
        val soon = QuoteWindow.line(240)
        val calm = QuoteWindow.line(12 * 60)
        // Below five minutes the seconds are honest; above, minutes are calmer.
        assertThat(soon).isEqualTo("4:00 left at this price")
        assertThat(calm).isEqualTo("12 minutes left at this price")
    }

    @Test
    fun `one second left is not expired, zero is`() {
        assertThat(QuoteWindow.expired(1)).isFalse()
        assertThat(QuoteWindow.expired(0)).isTrue()
        assertThat(QuoteWindow.expired(-5)).isTrue()
    }

    @Test
    fun `the quote window matches the server's fifteen minutes`() {
        assertThat(QuoteWindow.QUOTE_TTL_SECONDS).isEqualTo(900)
    }

    /* ------------------------- the remaining safeguards ---------------------- */

    @Test
    fun `a placed order cannot be placed twice`() {
        val state = ready().copy(placedOrderId = "order-1")
        assertThat(state.canPlace).isFalse()
        assertThat(state.blocker).isEqualTo("Order placed.")
    }

    @Test
    fun `placing stops a second tap while the first is in flight`() {
        val state = ready().copy(placing = true)
        assertThat(state.canPlace).isFalse()
        assertThat(state.blocker).isEqualTo("Placing your order…")
    }

    @Test
    fun `no quote yet is a wait, not a refusal`() {
        val state = ready().copy(quote = null, quoting = true)
        assertThat(state.blocker).isNull()
        // Still not placeable while the total is unknown — you cannot agree to a price
        // the screen has not shown you.
        assertThat(state.canPlace).isFalse()
    }

    @Test
    fun `the total is drawn from the quote, and a dash when there is none`() {
        assertThat(ready().totalLabel).isEqualTo("৳545")
        assertThat(ready().copy(quote = null).totalLabel).isEqualTo("—")
    }

    @Test
    fun `changing the address invalidates the quote because the fee depends on it`() {
        assertThat(QuoteRules.invalidatedByAddressChange("addr-1", "addr-2")).isTrue()
        assertThat(QuoteRules.invalidatedByAddressChange("addr-1", "addr-1")).isFalse()
    }

    @Test
    fun `seconds left are counted from the server instant, not the handset clock`() {
        val left = QuoteRules.secondsLeft(
            expiresAt = "2026-12-04T12:15:00Z",
            serverNowMillis = java.time.Instant.parse("2026-12-04T12:05:00Z").toEpochMilli(),
        )
        assertThat(left).isEqualTo(600)
    }

    @Test
    fun `an unparseable expiry is treated as expired, never as endless`() {
        assertThat(QuoteRules.secondsLeft("not-a-date", 0)).isEqualTo(0)
    }

    @Test
    fun `a promo code is normalised, and blank is no code`() {
        assertThat(QuoteRules.normalisePromo("  eid50 ")).isEqualTo("EID50")
        assertThat(QuoteRules.normalisePromo("   ")).isNull()
    }
}
