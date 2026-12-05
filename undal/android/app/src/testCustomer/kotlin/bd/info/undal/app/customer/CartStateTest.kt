package bd.info.undal.app.customer

import bd.info.undal.app.customer.cart.CartState
import bd.info.undal.app.customer.cart.tappedQty
import bd.info.undal.app.customer.data.CartDto
import bd.info.undal.app.customer.data.CartLineDto
import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * The cart's arithmetic and its refusals.
 *
 * The money is the server's; what is tested here is what the *screen* decides — the
 * optimistic quantity, the disabled button's sentence, and the stale banner that must
 * never hide the old total while announcing it changed.
 */
class CartStateTest {

    private fun cart(
        canCheckout: Boolean = true,
        blockedReason: String = "",
        stale: Boolean = false,
        total: Long? = 64_500,
        lines: List<CartLineDto> = listOf(line("i1", 2), line("i2", 1)),
    ) = CartDto(
        storeId = "store-1",
        storeName = "Bismillah Biryani",
        lines = lines,
        subtotalPoisha = 60_000,
        smallOrderFeePoisha = 0,
        deliveryFeePoisha = 4_500,
        totalPoisha = total,
        stale = stale,
        canCheckout = canCheckout,
        blockedReason = blockedReason,
    )

    private fun line(id: String, qty: Int) = CartLineDto(
        itemId = id,
        name = "Item $id",
        qty = qty,
        unitPricePoisha = 25_000,
        lineTotalPoisha = 25_000L * qty,
    )

    @Test
    fun `a tap moves the number before the server confirms it`() {
        val state = CartState(cart = cart(), loading = false, pending = mapOf("i1" to 3))
        assertThat(state.qtyOf("i1")).isEqualTo(3)
        assertThat(state.qtyOf("i2")).isEqualTo(1)
    }

    @Test
    fun `a pending write disables checkout with a sentence, not a dead button`() {
        val state = CartState(cart = cart(), loading = false, pending = mapOf("i1" to 3))
        assertThat(state.canCheckout).isFalse()
        assertThat(state.blocker).isEqualTo("Updating your cart…")
    }

    @Test
    fun `the server's own refusal is shown verbatim`() {
        // The shop closed while the customer was shopping. A client-side guess at
        // opening hours would be a second, possibly different, answer.
        val state = CartState(
            cart = cart(canCheckout = false, blockedReason = "This shop closed at 10:00 pm."),
            loading = false,
        )
        assertThat(state.canCheckout).isFalse()
        assertThat(state.blocker).isEqualTo("This shop closed at 10:00 pm.")
    }

    @Test
    fun `a stale cart warns but still shows the total it has`() {
        val state = CartState(cart = cart(stale = true), loading = false)
        assertThat(state.staleNotice).isNotNull()
        assertThat(state.totalLabel).isEqualTo("৳645")
    }

    @Test
    fun `a cart with no delivery fee yet shows a dash, never zero`() {
        // Before an address is chosen there is no total. `৳0` would read as "free".
        val state = CartState(cart = cart(total = null), loading = false)
        assertThat(state.totalLabel).isEqualTo("—")
    }

    @Test
    fun `an empty cart has no blocker because there is nothing to block`() {
        val state = CartState(cart = cart(lines = emptyList(), canCheckout = false), loading = false)
        assertThat(state.isEmpty).isTrue()
        assertThat(state.blocker).isNull()
    }

    @Test
    fun `quantity clamps to zero and ninety-nine`() {
        assertThat(tappedQty(current = 1, delta = -1)).isEqualTo(0)
        assertThat(tappedQty(current = 0, delta = -1)).isEqualTo(0)
        assertThat(tappedQty(current = 99, delta = 1)).isEqualTo(99)
        assertThat(tappedQty(current = 98, delta = 1)).isEqualTo(99)
    }

    @Test
    fun `the item count is what arrives, not how many rows there are`() {
        val state = CartState(cart = cart(), loading = false)
        assertThat(state.cart?.itemCount).isEqualTo(3)
    }
}
