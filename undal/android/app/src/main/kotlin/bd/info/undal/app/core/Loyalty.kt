package bd.info.undal.app.core

/**
 * The two clocks the customer is shown, and the one already-tested rule they share.
 *
 * The rider app's `Countdown` rounds **up** and turns urgent at one third. A quote
 * expiry is the same problem (a server instant, a handset clock that cannot be trusted),
 * so it is the same object — but the *copy* is not, and the customer's screen says
 * something different from a rider's card. Keeping the wording here, next to the
 * arithmetic that decides it, is what stops the two drifting apart.
 */
object QuoteWindow {

    /** How long a quote is good for. Stated in the copy, so it lives with the copy. */
    const val QUOTE_TTL_SECONDS = 15 * 60

    /**
     * The line under the total on the checkout screen.
     *
     * A delivery fee recomputed for a stale rider count is not a promise, and a
     * customer who taps *Place order* on an expired quote is told the price changed —
     * which is exactly the confusion this line exists to prevent. Seconds are shown
     * below five minutes and minutes above, because "14 minutes left" is calmer than
     * "14:32 left" and "4:58 left" is more honest than "5 minutes left".
     */
    fun line(secondsRemaining: Int): String {
        val safe = if (secondsRemaining < 0) 0 else secondsRemaining
        return when {
            safe == 0 -> "This price has expired. Refresh to see the current total."
            safe <= 300 -> "${Duration.mmss(safe)} left at this price"
            else -> "${safe / 60} minutes left at this price"
        }
    }

    /** True once there is no time to act: the Place button must be disabled. */
    fun expired(secondsRemaining: Int): Boolean = secondsRemaining <= 0
}

/**
 * What a customer's order history says about one order, in one line.
 *
 * Written once, here, because three screens show it — the history card, the tracking
 * header and the review prompt — and three copies of a status sentence is how a
 * "delivered" order ends up described as "on the way" on one of them.
 */
object OrderCopy {

    fun statusHeadline(status: String): String = when (status) {
        "placed" -> "Waiting for the kitchen"
        "confirmed" -> "Accepted — cooking soon"
        "preparing" -> "Cooking now"
        "ready" -> "Ready and waiting for a rider"
        "rider_assigned" -> "A rider is on the way"
        "picked_up" -> "On the way to you"
        "on_the_way" -> "Almost there"
        "delivered" -> "Delivered"
        "cancelled" -> "Cancelled"
        "refunded" -> "Refunded"
        else -> status.replace('_', ' ')
    }

    /** True when the order is still moving, so a map is worth opening. */
    fun isLive(status: String): Boolean =
        status !in setOf("delivered", "cancelled", "refunded")

    /** True when the customer can say something about it. Mirrors 0169's guard. */
    fun isReviewable(status: String): Boolean = status == "delivered" || status == "refunded"

    /** A one-line explanation under a cancelled order; null for anything else. */
    fun cancelLine(reason: String?): String? = when (reason) {
        null -> null
        "customer" -> "You cancelled this order."
        "vendor" -> "The kitchen cancelled this order."
        "rider" -> "The rider could not complete this delivery."
        "vendor_device_unreachable" ->
            "The kitchen could not be reached in time, so we cancelled it for you."
        "rider_unavailable" -> "No rider was available, so we cancelled it for you."
        "payment_failed" -> "The payment did not go through."
        "admin" -> "Support cancelled this order."
        "timeout" -> "The order timed out before the kitchen accepted it."
        else -> "This order was cancelled."
    }
}
