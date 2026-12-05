package bd.info.undal.app.customer.cart

import bd.info.undal.app.core.MoneyFormat
import bd.info.undal.app.customer.data.CartDto
import bd.info.undal.app.customer.data.CartLineDto

/**
 * The cart screen's state, and the two decisions that belong to it rather than the server.
 *
 * The server owns the money. It owns whether the cart can be checked out, because that
 * verdict depends on the shop's hours, the basket's size and the delivery distance — all
 * of which it knows and this screen does not. What the screen owns is:
 *
 *  1. **The optimistic quantity.** A tap on `+` must move the number under the finger
 *     before the round trip finishes, or the button feels broken on a 3G connection.
 *     If the request fails the quantity snaps back and the row shows why.
 *  2. **The stale banner.** `stale` means a price changed or an item went unavailable
 *     since the cart was built. The total is still shown — it is the *old* total — with a
 *     line saying so, because hiding the number while telling somebody it changed is the
 *     worst of both.
 *
 * A missing line is not an error: `qty = 0` removes it, which is what a customer means
 * by tapping `−` down to nothing.
 */
data class CartState(
    val cart: CartDto? = null,
    val loading: Boolean = true,
    /** Non-null while a write is in flight, so the row can show a spinner. */
    val busyItemId: String? = null,
    /** The last refused write, as the server worded it. */
    val error: String? = null,
    /** Quantities the customer has tapped but the server has not confirmed yet. */
    val pending: Map<String, Int> = emptyMap(),
) {
    val lines: List<CartLineDto> get() = cart?.lines.orEmpty()
    val isEmpty: Boolean get() = cart?.isEmpty ?: true

    /**
     * What the row shows: the pending number if there is one, else the server's.
     *
     * Keyed on the *line*, not the dish (R35). Half and full of one biryani are two rows,
     * and a lookup by `itemId` alone would make both show whichever quantity was tapped
     * last — the classic "I added one full and it changed my half" bug.
     */
    fun qtyOf(itemId: String, variantId: String? = null): Int {
        val key = if (variantId == null) itemId else "$itemId#$variantId"
        return pending[key]
            ?: lines.firstOrNull { it.itemId == itemId && it.variantId == variantId }?.qty
            ?: 0
    }

    /**
     * How many of one dish in total, across every line and option.
     *
     * What a store card shows beside a dish; `qtyOf` is what a *row* shows. Summing the
     * lines rather than reading one is what makes "2" honest when the customer has a half
     * and a full.
     */
    fun totalQtyOf(itemId: String): Int =
        lines.filter { it.itemId == itemId }.sumOf { line ->
            pending[if (line.variantId == null) itemId else "$itemId#${line.variantId}"] ?: line.qty
        }

    val canCheckout: Boolean get() = cart?.canCheckout == true && pending.isEmpty()

    /** The sentence under a disabled *Checkout* button; null when it is enabled. */
    val blocker: String?
        get() = when {
            isEmpty -> null
            pending.isNotEmpty() -> "Updating your cart…"
            cart?.canCheckout == true -> null
            !cart?.blockedReason.isNullOrBlank() -> cart?.blockedReason
            else -> "This cart cannot be checked out right now."
        }

    val staleNotice: String?
        get() = if (cart?.stale == true) {
            "A price changed or an item ran out since you added it. Check the total before paying."
        } else {
            null
        }

    /**
     * The total, or a dash.
     *
     * A cart with no delivery fee yet — before an address is chosen — genuinely has no
     * total, and showing `৳0` for it would be a lie the customer reads as "free".
     */
    val totalLabel: String get() = cart?.total?.let(MoneyFormat::format) ?: "—"
}

/**
 * The quantity a tap produces, clamped to the range the server accepts.
 *
 * `1..99` is `CartItemInputSchema`'s range. Zero is legal and means "remove"; the clamp
 * is on the way *up* only. A `+` that silently stops at 99 is better than a 400 the
 * customer has to read.
 */
fun tappedQty(current: Int, delta: Int): Int = (current + delta).coerceIn(0, 99)
