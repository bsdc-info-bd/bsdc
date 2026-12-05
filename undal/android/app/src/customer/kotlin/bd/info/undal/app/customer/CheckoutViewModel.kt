package bd.info.undal.app.customer

import bd.info.undal.app.customer.cart.CheckoutState
import bd.info.undal.app.customer.cart.QuoteRules
import bd.info.undal.app.customer.data.AddressDto
import bd.info.undal.app.customer.data.CartDto
import bd.info.undal.app.customer.data.CustomerApiContract
import bd.info.undal.app.customer.data.PlaceRequest
import bd.info.undal.app.customer.data.CartItemRequest
import bd.info.undal.app.net.ApiError
import bd.info.undal.app.net.ApiResult
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/**
 * The cart and checkout screens, and the state machine behind C4, C6 and C7.
 *
 * The split of responsibility is the one the services already established: `core` computes
 * every poisha and decides whether the cart may be checked out; this class holds what the
 * *screen* needs and nothing else.
 *
 * **A placed order is placed exactly once.** `clientToken` is generated when the checkout
 * screen opens and reused on every retry, which is what `POST /orders` uses to answer a
 * double submit with the same order instead of a second one. Without it, a customer on a
 * slow connection taps twice and pays twice in cash.
 */
class CheckoutViewModel(
    private val api: CustomerApiContract,
    private val scope: CoroutineScope,
) {
    private val _cart = MutableStateFlow(CartUi())
    val cart: StateFlow<CartUi> = _cart.asStateFlow()

    private val _checkout = MutableStateFlow(CheckoutState())
    val checkout: StateFlow<CheckoutState> = _checkout.asStateFlow()

    /** One token per checkout screen, so a retry is the same order. */
    private var clientToken: String = newClientToken()

    /** Where the customer is, for the stores list; set by onboarding later. */
    var addressForBrowse: AddressDto? = null

    /* ---------------------------------- cart -------------------------------- */

    fun loadCart() {
        _cart.value = _cart.value.copy(loading = _cart.value.cart == null)
        scope.launch {
            when (val result = api.cart()) {
                is ApiResult.Ok -> _cart.value = CartUi(cart = result.value, loading = false)
                is ApiResult.Err -> _cart.value = _cart.value.copy(
                    loading = false,
                    error = result.error.customerCopy(),
                )
            }
        }
    }

    /**
     * `+` or `−` on a line.
     *
     * The number moves first and the request follows: on a 3G connection a button that
     * waits for a round trip feels broken. `qty = 0` removes the line, which is what a
     * customer means by tapping `−` down to nothing.
     */
    fun setItem(itemId: String, qty: Int) {
        val current = _cart.value
        _cart.value = current.copy(pending = current.pending + (itemId to qty), error = null)

        scope.launch {
            when (val result = api.setItem(itemId, qty)) {
                is ApiResult.Ok -> _cart.value = CartUi(cart = result.value, loading = false)
                is ApiResult.Err -> {
                    // Snap back: the number under the finger was never true.
                    _cart.value = _cart.value.copy(
                        pending = _cart.value.pending - itemId,
                        busyItemId = null,
                        error = result.error.customerCopy(),
                    )
                }
            }
        }
    }

    fun clearCart() {
        scope.launch {
            when (val result = api.clearCart()) {
                is ApiResult.Ok -> {
                    _cart.value = CartUi(cart = result.value, loading = false)
                    _checkout.value = CheckoutState()
                }
                is ApiResult.Err -> _cart.value = _cart.value.copy(error = result.error.customerCopy())
            }
        }
    }

    fun dismissCartError() {
        _cart.value = _cart.value.copy(error = null)
    }

    /* -------------------------------- checkout ------------------------------ */

    /**
     * Open the checkout screen: cart, addresses and the first quote, in that order.
     *
     * Sequential rather than parallel because the quote *needs* an address: quoting
     * before one is chosen is a request that can only fail. A default address skips the
     * first tap, which is the whole point of having a default.
     */
    fun openCheckout() {
        clientToken = newClientToken()
        _checkout.value = _checkout.value.copy(placing = false, placedOrderId = null, error = null)

        scope.launch {
            val cart = (api.cart() as? ApiResult.Ok)?.value
            val addresses = (api.addresses() as? ApiResult.Ok)?.value.orEmpty()
            val chosen = addresses.firstOrNull { it.isDefault } ?: addresses.firstOrNull()

            _checkout.value = _checkout.value.copy(
                cart = cart,
                addresses = addresses,
                selectedAddressId = chosen?.id,
            )
            if (chosen != null) repriced(chosen.id) else _checkout.value = _checkout.value.copy(quoting = false)
        }
    }

    fun chooseAddress(addressId: String) {
        val previous = _checkout.value.selectedAddressId
        if (!QuoteRules.invalidatedByAddressChange(previous, addressId)) return
        // A different address is a different delivery fee, so the old total is not a
        // promise for this address.
        _checkout.value = _checkout.value.copy(selectedAddressId = addressId, quote = null, quoting = true)
        repriced(addressId)
    }

    fun choosePayment(method: String) {
        _checkout.value = _checkout.value.copy(paymentMethod = method)
    }

    fun setNote(note: String) {
        _checkout.value = _checkout.value.copy(note = note.take(300))
    }

    fun applyPromo(raw: String) {
        val code = QuoteRules.normalisePromo(raw)
        _checkout.value = _checkout.value.copy(promoId = code)
        val addressId = _checkout.value.chosenAddress?.id ?: return
        repriced(addressId)
    }

    /**
     * Re-quote after the quote expired.
     *
     * The screen must never silently re-quote and place: a customer who saw ৳480 must not
     * be charged ৳520. Refreshing is an explicit act, and the new total is drawn before
     * the button becomes enabled again.
     */
    fun refreshQuote() {
        val addressId = _checkout.value.chosenAddress?.id ?: return
        _checkout.value = _checkout.value.copy(quote = null, quoting = true, error = null)
        repriced(addressId)
    }

    private fun repriced(addressId: String) {
        scope.launch {
            when (val result = api.quote(addressId, _checkout.value.promoId)) {
                is ApiResult.Ok -> {
                    val quote = result.value
                    _checkout.value = _checkout.value.copy(
                        quote = quote,
                        quoting = false,
                        // The server's expiry instant is the whole truth; the screen
                        // counts down from it rather than comparing handset clocks.
                        quoteSecondsLeft = QuoteRules.secondsLeft(
                            expiresAt = quote.expiresAt,
                            serverNowMillis = System.currentTimeMillis(),
                        ),
                    )
                }
                is ApiResult.Err -> _checkout.value = _checkout.value.copy(
                    quoting = false,
                    error = result.error.customerCopy(),
                )
            }
        }
    }

    /** The countdown. Called once a second by the screen's ticker. */
    fun tick() {
        val current = _checkout.value
        if (current.quote == null) return
        _checkout.value = current.copy(quoteSecondsLeft = (current.quoteSecondsLeft - 1).coerceAtLeast(0))
    }

    /**
     * Place the order.
     *
     * Refuses locally as well as on the server, with the same sentence the disabled
     * button shows, so a stale-tap on an expired quote cannot become a charge at a price
     * the customer never agreed to.
     */
    fun place() {
        val state = _checkout.value
        if (!state.canPlace) {
            _checkout.value = state.copy(error = state.blocker)
            return
        }
        val address = state.chosenAddress ?: return
        val cart = state.cart ?: return

        _checkout.value = state.copy(placing = true, error = null)
        scope.launch {
            val request = PlaceRequest(
                storeId = cart.storeId ?: return@launch,
                items = cart.lines.map { CartItemRequest(itemId = it.itemId, qty = it.qty) },
                addressId = address.id,
                paymentMethod = state.paymentMethod,
                promoId = state.promoId,
                note = state.note,
                clientToken = clientToken,
            )
            when (val result = api.place(request)) {
                is ApiResult.Ok -> {
                    _checkout.value = _checkout.value.copy(
                        placing = false,
                        placedOrderId = result.value.order.id,
                    )
                    // The cart is the server's now; reloading it is what makes the tab's
                    // badge go back to zero without a second source of truth.
                    loadCart()
                }
                is ApiResult.Err -> _checkout.value = _checkout.value.copy(
                    placing = false,
                    // A quote that went stale between the tap and the request is the one
                    // refusal worth a different sentence: it is not the customer's fault
                    // and refreshing fixes it.
                    error = if (result.error.isExpiredQuote()) {
                        "The price changed while you were paying. Refresh to see the new total."
                    } else {
                        result.error.customerCopy()
                    },
                    quote = if (result.error.isExpiredQuote()) null else _checkout.value.quote,
                )
            }
        }
    }

    private fun newClientToken(): String =
        java.util.UUID.randomUUID().toString().replace("-", "").take(32)
}

/** The cart screen's state, as a flow value. */
data class CartUi(
    val cart: CartDto? = null,
    val loading: Boolean = true,
    val busyItemId: String? = null,
    val error: String? = null,
    val pending: Map<String, Int> = emptyMap(),
) {
    /** The state object the screen renders, derived rather than duplicated. */
    val screen: bd.info.undal.app.customer.cart.CartState
        get() = bd.info.undal.app.customer.cart.CartState(
            cart = cart,
            loading = loading,
            busyItemId = busyItemId,
            error = error,
            pending = pending,
        )
}

/** A quote that expired between the tap and the server's answer. */
internal fun ApiError.isExpiredQuote(): Boolean =
    this is ApiError.Refused && (code == "GONE" || code == "CONFLICT") && message.contains("quote", ignoreCase = true)

/**
 * The sentence a customer reads for each failure.
 *
 * Written per case, because a customer cannot act on `BUSINESS_RULE`: offline means their
 * taps are queued nowhere, an ended session means sign in, and a refusal's own message is
 * usually already a sentence written for them.
 */
internal fun ApiError.customerCopy(): String = when (this) {
    is ApiError.Offline -> "You are offline. Check your connection and try again."
    is ApiError.Unauthorized -> "Your session ended. Sign in again."
    is ApiError.Transient -> "We could not reach Undal. Try again in a moment."
    is ApiError.Refused -> message
}
