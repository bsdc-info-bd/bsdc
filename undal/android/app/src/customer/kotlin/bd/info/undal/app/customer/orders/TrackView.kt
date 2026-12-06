package bd.info.undal.app.customer.orders

import bd.info.undal.app.core.Money
import bd.info.undal.app.core.MoneyFormat
import bd.info.undal.app.core.OrderCopy
import bd.info.undal.app.core.ScheduleSlot
import bd.info.undal.app.customer.data.OrderDto
import bd.info.undal.app.customer.data.OrderTrackDto
import bd.info.undal.app.customer.data.ReviewDto

/**
 * The live tracking screen — `07` §4.1 C8 — and the three silences it must break.
 *
 * The tracking Worker answers `{orderId, status, rider}` and `rider` is `null` for as
 * long as no rider has reported a position. That null is the whole difficulty of this
 * screen, and the doc names the three cases:
 *
 *  * **rider offline** — after two seconds the dot stops pulsing and the screen says
 *    "finding your rider". Waiting for a position that is not coming, silently, is what
 *    makes a customer kill the app and call the shop.
 *  * **vendor unreachable** — at two minutes the order is admin-cancelled server-side;
 *    the screen explains it rather than showing a spinner forever.
 *  * **cancelled** — the reason line, from `OrderCopy.cancelLine`, in the customer's
 *    terms, with the map closed.
 *
 * Everything here is a pure function of the last poll and the time since it, so the
 * screen's honesty can be tested without a network or a clock.
 */
data class TrackState(
    val order: OrderDto? = null,
    val track: OrderTrackDto? = null,
    /** Milliseconds since the last successful poll; drives the three silences. */
    val staleForMillis: Long = 0,
    val loading: Boolean = true,
    val error: String? = null,
    val review: ReviewDto? = null,
) {
    val status: String get() = track?.status ?: order?.status ?: ""
    val isLive: Boolean get() = OrderCopy.isLive(status)
    val riderFix: RiderView? get() = track?.rider?.let { RiderView(it.lat, it.lng, it.accuracyM) }

    /** True from the first poll of an order no rider has reported on yet. */
    val awaitingFirstFix: Boolean get() = isLive && riderFix == null && staleForMillis > RIDER_SILENT_MS

    val headline: String get() = OrderCopy.statusHeadline(status)

    /**
     * The line under the headline.
     *
     * Deliberately one sentence, chosen in priority order: a cancellation outranks
     * everything, then the missing rider, then the ETA. Two sentences on this screen
     * read as two problems.
     */
    val detailLine: String
        get() = when {
            status == "cancelled" || status == "refunded" ->
                OrderCopy.cancelLine(order?.cancelReason) ?: OrderCopy.statusHeadline(status)
            awaitingFirstFix ->
                "We are finding your rider — this will update on its own."
            riderFix != null && track?.rider?.distanceToDestinationKm != null ->
                "${fmtKm(track!!.rider!!.distanceToDestinationKm!!)} away"
            // A booked window outranks the ETA. `etaMinutes` on a scheduled order is the
            // kitchen's prep promise counted from *now*, which would tell a customer waiting
            // for dinner that their food is twenty-five minutes away — true of the cooking,
            // false of the delivery.
            scheduledLine != null -> scheduledLine!!
            order?.etaMinutes != null && order.etaMinutes > 0 -> "About ${order.etaMinutes} minutes"
            else -> "This will update on its own."
        }

    /**
     * "Booked for today, 18:00–22:00" — or null when the order is as soon as possible.
     *
     * This is the sentence that was impossible before: `scheduled_for` was on the row and in
     * the scheduling endpoint, and absent from the detail projection the app reads, so a
     * customer who booked dinner saw an order with no time on it at all.
     */
    val scheduledLine: String?
        get() {
            val millis = ScheduleSlot.fromIso(order?.scheduledFor) ?: return null
            if (!isLive) return null
            val at = System.currentTimeMillis()
            val window = ScheduleSlot.week(at, ScheduleSlot.DHAKA_OFFSET_MS)
                // The booked instant belongs to one of the windows the picker draws; find it
                // rather than re-deriving "which segment is 19:00" a second time.
                .firstOrNull { millis >= it.startsAtMillis && millis < it.endsAtMillis }
            if (window != null) {
                return "Booked for ${window.label().replaceFirstChar { it.lowercase() }}"
            }
            val day = ScheduleSlot.dayStart(millis, ScheduleSlot.DHAKA_OFFSET_MS)
            val offset = ((day - ScheduleSlot.dayStart(at, ScheduleSlot.DHAKA_OFFSET_MS)) /
                (24 * 60 * 60 * 1000L)).toInt()
            val dayWord = when (offset) {
                0 -> "today"
                1 -> "tomorrow"
                else -> "soon"
            }
            val local = java.time.Instant.ofEpochMilli(millis + ScheduleSlot.DHAKA_OFFSET_MS)
                .atOffset(java.time.ZoneOffset.UTC)
            val hh = local.hour.toString().padStart(2, '0')
            val mm = local.minute.toString().padStart(2, '0')
            return "Booked for $dayWord at $hh:$mm"
        }

    /**
     * True while the window may still be moved: before the kitchen starts.
     *
     * `0184` allows a change on `placed` and `confirmed` and nothing later, so the button is
     * drawn on exactly those two states rather than being offered and then refused.
     */
    val canChangeWindow: Boolean get() = status == "placed" || status == "confirmed"

    /** What the button says, since "Change window" reads oddly on a plain order. */
    val windowActionLabel: String get() = if (order?.isScheduled == true) "Change window" else "Choose a time"

    /** True when the map is worth drawing at all. */
    val showMap: Boolean get() = isLive && order?.storeCoordinate != null && order.deliveryCoordinate != null

    /** True when the customer may still say something about this order. */
    val canReview: Boolean get() = OrderCopy.isReviewable(status) && review == null

    /** The receipt's headline number; the screen must not hide it even when cancelled. */
    val totalLabel: String get() = order?.let { MoneyFormat.format(it.total) } ?: "—"

    /** The saving, when a voucher was used — a receipt that omits it is a receipt a
     *  customer cannot check (`GET /orders/:id` returned `discountPoisha: 0` until R42). */
    val discountLabel: String?
        get() = order?.takeIf { it.discountPoisha > 0 }?.let { MoneyFormat.format(Money(it.discountPoisha)) }

    /**
     * The four digits the rider will ask for, shown only while that is true.
     *
     * `null` before pickup and after delivery: a PIN on a screen a customer leaves open
     * at a café table is a PIN somebody else reads.
     */
    val pinToReadOut: String?
        get() = order?.deliveryPin?.takeIf { pin ->
            pin.isNotBlank() && status in setOf("rider_assigned", "picked_up", "on_the_way")
        }

    /** The sentence above the digits, in the customer's own terms. */
    val pinHint: String? get() = pinToReadOut?.let { "Read these four digits to your rider: $it" }

    companion object {
        /** Two seconds without a fix is enough to stop pretending the dot is live. */
        const val RIDER_SILENT_MS = 2_000L

        /** The server cancels an order whose kitchen never answered at two minutes. */
        const val VENDOR_SILENCE_MS = 120_000L
    }
}

data class RiderView(val lat: Double, val lng: Double, val accuracyM: Double)

/** Kilometres, at the precision that is honest for a phone fix. */
fun fmtKm(km: Double): String = when {
    km < 1.0 -> "${(km * 1000).toInt()} m"
    km < 10.0 -> "%.1f km".format(km)
    else -> "${km.toInt()} km"
}

/**
 * The poll interval for a live order.
 *
 * Fifteen seconds while the food is moving, sixty once it is delivered — the screen
 * stops needing to be current, and a customer who leaves it open on the table should
 * not drain their battery polling a finished order. `0` means stop.
 */
fun pollIntervalMillis(status: String, appVisible: Boolean): Long = when {
    !appVisible -> 0L
    !OrderCopy.isLive(status) -> 0L
    status == "placed" || status == "confirmed" -> 20_000L
    else -> 15_000L
}

/**
 * The review prompt's state, for C10.
 *
 * "Already reviewed" is not an error: the screen shows what they said, with the stars
 * read-only, because a customer who forgot they reviewed an order and cannot find their
 * words assumes the review was lost.
 */
data class ReviewState(
    /** The order being reviewed; null before the form is opened. */
    val orderId: String? = null,
    val stars: Int = 0,
    val text: String = "",
    val submitting: Boolean = false,
    val submitted: ReviewDto? = null,
    val error: String? = null,
    val existing: ReviewDto? = null,
) {
    /** The prompt is worth showing only for a delivered order the customer has not rated. */
    val showable: Boolean get() = existing == null && submitted == null

    val canSubmit: Boolean get() = stars in 1..5 && !submitting && showable

    /** The sentence under the stars while they are being chosen. */
    val starsHint: String
        get() = when (stars) {
            0 -> "Tap a star to rate your order."
            1 -> "Sorry to hear that. What went wrong?"
            2 -> "Not great. Tell us what to fix."
            3 -> "Okay. What would have made it better?"
            4 -> "Good. Anything we could improve?"
            else -> "Wonderful. What did you enjoy?"
        }
}
