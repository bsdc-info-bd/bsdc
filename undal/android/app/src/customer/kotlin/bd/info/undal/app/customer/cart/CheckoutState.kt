package bd.info.undal.app.customer.cart

import bd.info.undal.app.core.MoneyFormat
import bd.info.undal.app.core.QuoteWindow
import bd.info.undal.app.customer.data.AddressDto
import bd.info.undal.app.customer.data.CartDto
import bd.info.undal.app.customer.data.QuoteDto

/**
 * The checkout screen — `07` §4.1 C7, whose three named failures are the whole point.
 *
 * The doc lists them explicitly: **no address**, **the shop closed while you were
 * checking out**, and **the quote expired**. Each is a state the machine below can be
 * in, and each has a distinct answer:
 *
 *  * *No address* — the screen asks for one. A checkout with no address has no delivery
 *    fee and therefore no total, so it cannot be paid for; the button says so.
 *  * *Shop closed* — the blocker comes from the server, in the cart's `blockedReason`,
 *    and is shown verbatim. A client-side guess at opening hours would be a different
 *    answer to the same question, and the server refreshes its clock every request.
 *  * *Quote expired* — the price is no longer a promise. The button is disabled with
 *    "Refresh to see the current total", never a silent re-quote: a customer who taps
 *    *Place order* at ৳480 must not be charged ৳520 because the quote rolled over.
 *
 * **COD is the default, and ৳0 is never hidden.** Cash on delivery is how most of this
 * market pays; the wallet methods are offered but never preselected. The total is
 * always drawn, even when it equals the subtotal, because a customer comparing two
 * apps compares the number at the bottom.
 */
data class CheckoutState(
    val cart: CartDto? = null,
    val addresses: List<AddressDto> = emptyList(),
    val selectedAddressId: String? = null,
    val quote: QuoteDto? = null,
    /** Seconds until the quote stops being valid, refreshed from the server instant. */
    val quoteSecondsLeft: Int = 0,
    val paymentMethod: String = "cod",
    val promoId: String? = null,
    val note: String = "",
    val quoting: Boolean = false,
    val placing: Boolean = false,
    /** Set once the order exists, so the screen cannot place a second one. */
    val placedOrderId: String? = null,
    val error: String? = null,
) {
    val chosenAddress: AddressDto?
        get() = addresses.firstOrNull { it.id == selectedAddressId } ?: addresses.firstOrNull { it.isDefault }

    val hasAddress: Boolean get() = chosenAddress != null

    /** True when the quote has been superseded by data the customer has not seen. */
    val quoteExpired: Boolean get() = quote != null && QuoteWindow.expired(quoteSecondsLeft)

    /**
     * The one sentence that decides whether *Place order* is enabled.
     *
     * Ordered by what to fix first: an address before a price, a price before a
     * payment method. Returns null when everything is in order.
     */
    val blocker: String?
        get() = when {
            placedOrderId != null -> "Order placed."
            placing -> "Placing your order…"
            cart == null || cart.isEmpty -> "Your cart is empty."
            !cart.canCheckout -> cart.blockedReason.ifBlank { "This shop cannot take orders right now." }
            !hasAddress -> "Add a delivery address first."
            quote == null && !quoting -> "Working out your total…"
            quoteExpired -> QuoteWindow.line(0)
            else -> null
        }

    val canPlace: Boolean get() = blocker == null && !quoting && !placing

    val totalLabel: String get() = quote?.total?.let(MoneyFormat::format) ?: "—"

    /** The payment methods, with COD first because it is the one most orders use. */
    val methods: List<PaymentMethodOption> get() = PAYMENT_METHODS

    companion object {
        val PAYMENT_METHODS = listOf(
            PaymentMethodOption(
                id = "cod",
                label = "Cash on delivery",
                hint = "Pay the rider when your food arrives.",
            ),
            PaymentMethodOption(
                id = "bkash",
                label = "bKash",
                hint = "You will be asked to approve the payment in the bKash app.",
            ),
            PaymentMethodOption(
                id = "nagad",
                label = "Nagad",
                hint = "You will be asked to approve the payment in the Nagad app.",
            ),
        )
    }
}

data class PaymentMethodOption(
    val id: String,
    val label: String,
    val hint: String,
)

/**
 * How a quote is born, and when it must be thrown away.
 *
 * The quote is a promise made by the server with an expiry instant on it. A handset's
 * clock can be minutes out, so the screen must count down from **the server's** instant
 * rather than comparing the handset's clock to the expiry — `QuoteWindow` in the core
 * does the arithmetic, and this function is only the decision about *when to re-quote*.
 */
object QuoteRules {

    /** Seconds left, from the server's expiry and the server's own "now". */
    fun secondsLeft(expiresAt: String, serverNowMillis: Long): Int {
        val expiry = runCatching { java.time.Instant.parse(expiresAt).toEpochMilli() }.getOrNull()
            ?: return 0
        return ((expiry - serverNowMillis) / 1000).toInt().coerceAtLeast(0)
    }

    /**
     * Whether changing the address invalidates the quote.
     *
     * It always does: the delivery fee is a function of the distance, so a different
     * address is a different total. Re-quoting on every keystroke would be a request
     * per character; re-quoting on selection is one per decision.
     */
    fun invalidatedByAddressChange(oldAddressId: String?, newAddressId: String): Boolean =
        oldAddressId != newAddressId

    /** A promo code is uppercase, and the server trims it too — the app just matches. */
    fun normalisePromo(raw: String): String? {
        val trimmed = raw.trim().uppercase()
        return if (trimmed.isEmpty()) null else trimmed
    }
}
