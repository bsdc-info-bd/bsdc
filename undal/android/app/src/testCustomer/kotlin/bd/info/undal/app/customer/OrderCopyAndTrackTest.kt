package bd.info.undal.app.customer

import bd.info.undal.app.core.OrderCopy
import bd.info.undal.app.customer.data.CoordinateDto
import bd.info.undal.app.customer.data.OrderDto
import bd.info.undal.app.customer.data.OrderTrackDto
import bd.info.undal.app.customer.data.RiderTrackDto
import bd.info.undal.app.customer.orders.TrackState
import bd.info.undal.app.customer.orders.fmtKm
import bd.info.undal.app.customer.orders.pollIntervalMillis
import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * The tracking screen's three silences — `07` §4.1 C8.
 *
 * `rider` is `null` on the tracking endpoint until a rider reports. The screen's job is
 * to stop pretending: at two seconds say we are looking, when the fix arrives say how
 * far, and when the order is cancelled say why and close the map.
 */
class OrderCopyAndTrackTest {

    private fun order(
        status: String = "on_the_way",
        cancelReason: String? = null,
        eta: Int? = 8,
        store: CoordinateDto? = CoordinateDto(23.81, 90.36),
        drop: CoordinateDto? = CoordinateDto(23.8069, 90.3687),
    ) = OrderDto(
        id = "order-1",
        number = "UND-2026-000123",
        status = status,
        storeName = "Bismillah Biryani",
        itemCount = 3,
        totalPoisha = 64_500,
        createdAt = "2026-12-04T10:00:00Z",
        etaMinutes = eta,
        cancelReason = cancelReason,
        storeCoordinate = store,
        deliveryCoordinate = drop,
    )

    private fun track(
        status: String = "on_the_way",
        rider: RiderTrackDto? = null,
    ) = OrderTrackDto(orderId = "order-1", status = status, rider = rider)

    @Test
    fun `an order with no rider fix says we are still looking after two seconds`() {
        val state = TrackState(
            order = order(),
            track = track(rider = null),
            staleForMillis = TrackState.RIDER_SILENT_MS + 1,
            loading = false,
        )
        assertThat(state.awaitingFirstFix).isTrue()
        assertThat(state.detailLine).isEqualTo("We are finding your rider — this will update on its own.")
        assertThat(state.showMap).isTrue()
    }

    @Test
    fun `one second without a fix is still normal, not a warning`() {
        val state = TrackState(
            order = order(),
            track = track(),
            staleForMillis = 1_000,
            loading = false,
        )
        assertThat(state.awaitingFirstFix).isFalse()
    }

    @Test
    fun `the two silences are two seconds and two minutes, as the doc states`() {
        assertThat(TrackState.RIDER_SILENT_MS).isEqualTo(2_000)
        assertThat(TrackState.VENDOR_SILENCE_MS).isEqualTo(120_000)
    }

    @Test
    fun `a fix converts the distance into the one useful sentence`() {
        val state = TrackState(
            order = order(),
            track = track(
                rider = RiderTrackDto(
                    lat = 23.808,
                    lng = 90.367,
                    accuracyM = 12.0,
                    distanceToDestinationKm = 1.4,
                    reportedAt = "2026-12-04T10:20:00Z",
                ),
            ),
            staleForMillis = 500,
            loading = false,
        )
        assertThat(state.riderFix).isNotNull()
        assertThat(state.detailLine).isEqualTo("1.4 km away")
    }

    @Test
    fun `a cancelled order explains itself and closes the map`() {
        val state = TrackState(
            order = order(status = "cancelled", cancelReason = "vendor_device_unreachable"),
            track = track(status = "cancelled"),
            staleForMillis = 0,
            loading = false,
        )
        assertThat(state.isLive).isFalse()
        assertThat(state.showMap).isFalse()
        assertThat(state.detailLine)
            .isEqualTo("The kitchen could not be reached in time, so we cancelled it for you.")
        // The total is never hidden, even on a cancelled order.
        assertThat(state.totalLabel).isEqualTo("৳645")
    }

    @Test
    fun `a cancelled order with no reason still says something`() {
        assertThat(OrderCopy.cancelLine(null)).isNull()
        val state = TrackState(
            order = order(status = "cancelled", cancelReason = null),
            track = track(status = "cancelled"),
            loading = false,
        )
        assertThat(state.detailLine).isEqualTo("Cancelled")
    }

    @Test
    fun `review is offered only once delivered or refunded`() {
        assertThat(OrderCopy.isReviewable("delivered")).isTrue()
        assertThat(OrderCopy.isReviewable("refunded")).isTrue()
        assertThat(OrderCopy.isReviewable("on_the_way")).isFalse()
        // 0169's guard refuses a cancelled order, and the app must not offer it.
        assertThat(OrderCopy.isReviewable("cancelled")).isFalse()
    }

    @Test
    fun `an already reviewed order does not offer the form again`() {
        val state = TrackState(order = order(status = "delivered"), loading = false)
        assertThat(state.canReview).isTrue()
        assertThat(
            state.copy(review = bd.info.undal.app.customer.data.ReviewDto(id = "r", stars = 5)).canReview,
        ).isFalse()
    }

    @Test
    fun `polling stops when the app is hidden or the order is finished`() {
        assertThat(pollIntervalMillis("on_the_way", appVisible = true)).isEqualTo(15_000)
        assertThat(pollIntervalMillis("placed", appVisible = true)).isEqualTo(20_000)
        assertThat(pollIntervalMillis("delivered", appVisible = true)).isEqualTo(0)
        assertThat(pollIntervalMillis("on_the_way", appVisible = false)).isEqualTo(0)
    }

    @Test
    fun `distances read at the precision a phone fix deserves`() {
        assertThat(fmtKm(0.42)).isEqualTo("420 m")
        assertThat(fmtKm(1.44)).isEqualTo("1.4 km")
        assertThat(fmtKm(12.6)).isEqualTo("12 km")
    }

    @Test
    fun `headlines never show a raw status token`() {
        val statuses = listOf("placed", "confirmed", "preparing", "ready", "rider_assigned", "picked_up", "on_the_way", "delivered", "cancelled", "refunded")
        for (status in statuses) {
            assertThat(OrderCopy.statusHeadline(status)).doesNotContain("_")
        }
    }

    /* --------------------------------------------------- R42: receipt + PIN */

    private fun receipt(
        status: String = "on_the_way",
        discountPoisha: Long = 0,
        deliveryPin: String = "",
    ) = OrderDto(
        id = "order-1",
        number = "UND-2026-000123",
        status = status,
        storeName = "Bismillah Biryani",
        itemCount = 3,
        totalPoisha = 64_500,
        discountPoisha = discountPoisha,
        deliveryPin = deliveryPin,
    )

    @Test
    fun `a voucher is on the receipt, because an order that omits it cannot be checked`() {
        val state = TrackState(order = receipt(discountPoisha = 4_000))
        assertThat(state.discountLabel).isEqualTo("৳40")
    }

    @Test
    fun `no voucher means no line at all, not a zero`() {
        assertThat(TrackState(order = receipt()).discountLabel).isNull()
    }

    @Test
    fun `the four digits appear only while the food is with a rider`() {
        for (status in listOf("rider_assigned", "picked_up", "on_the_way")) {
            val state = TrackState(order = receipt(status = status, deliveryPin = "4821"))
            assertThat(state.pinToReadOut).isEqualTo("4821")
            assertThat(state.pinHint).contains("4821")
        }
        // Before a rider has it, the PIN is not on the screen — and a customer who screenshots
        // an order at `placed` must not be holding the code that completes it.
        assertThat(TrackState(order = receipt(status = "placed", deliveryPin = "4821")).pinToReadOut).isNull()
        assertThat(TrackState(order = receipt(status = "delivered", deliveryPin = "4821")).pinToReadOut).isNull()
    }

    @Test
    fun `an order with no PIN never renders a hint`() {
        val state = TrackState(order = receipt(status = "on_the_way", deliveryPin = ""))
        assertThat(state.pinToReadOut).isNull()
        assertThat(state.pinHint).isNull()
    }
}
