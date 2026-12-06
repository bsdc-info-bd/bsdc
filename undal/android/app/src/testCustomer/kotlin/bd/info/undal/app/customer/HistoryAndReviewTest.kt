package bd.info.undal.app.customer

import bd.info.undal.app.customer.orders.HistoryRules
import bd.info.undal.app.customer.orders.ReviewState
import bd.info.undal.app.customer.data.OrderDto
import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * The history's grouping and the review prompt's copy — C9 and C10.
 *
 * C12's inbox is **not** tested here: its grouping and its words belong to `GET /inbox`,
 * which reads the order status history server-side, and `workers/core/test/inbox.test.ts`
 * asserts it — including that twelve updates about one order become one row. Duplicating
 * that logic on the handset would have meant two places to drift.
 */
class HistoryAndReviewTest {

    private fun order(
        id: String,
        status: String = "delivered",
        createdAt: String = "2026-12-01T10:00:00Z",
        cancelReason: String? = null,
        number: String = "UND-2026-000001",
        itemCount: Int = 2,
    ) = OrderDto(
        id = id,
        number = number,
        status = status,
        storeName = "Bismillah Biryani",
        itemCount = itemCount,
        totalPoisha = 54_500,
        createdAt = createdAt,
        cancelReason = cancelReason,
    )

    /* -------------------------------- C9 history ---------------------------- */

    @Test
    fun `live orders are pinned above past ones`() {
        val groups = HistoryRules.group(
            listOf(
                order("done-1", status = "delivered", createdAt = "2026-12-03T10:00:00Z"),
                order("live-1", status = "on_the_way", createdAt = "2026-12-01T10:00:00Z"),
                order("done-2", status = "delivered", createdAt = "2026-12-02T10:00:00Z"),
            ),
        )

        // Older, but arriving — so it comes first.
        assertThat(groups.live.map { it.id }).containsExactly("live-1")
        assertThat(groups.past.map { it.id }).containsExactly("done-1", "done-2").inOrder()
        assertThat(groups.total).isEqualTo(3)
    }

    @Test
    fun `a cancelled order stays in the history with its reason`() {
        val groups = HistoryRules.group(
            listOf(order("c", status = "cancelled", cancelReason = "vendor_device_unreachable")),
        )
        assertThat(groups.past).hasSize(1)
        assertThat(HistoryRules.trailingLine(groups.past.first(), reviewed = false))
            .isEqualTo("The kitchen could not be reached in time, so we cancelled it for you.")
    }

    @Test
    fun `a delivered order invites a review on the card itself`() {
        // C10's form is reached from here: a prompt inside the order is one the customer
        // never opens again.
        val delivered = order("d")
        assertThat(HistoryRules.trailingLine(delivered, reviewed = false)).isEqualTo("Rate your order")
        assertThat(HistoryRules.trailingLine(delivered, reviewed = true)).isEqualTo("Reviewed")
    }

    @Test
    fun `a live order has no trailing line to distract from tracking`() {
        assertThat(HistoryRules.trailingLine(order("l", status = "preparing"), reviewed = false)).isNull()
    }

    @Test
    fun `the meta line carries the number and what is arriving`() {
        assertThat(HistoryRules.metaLine(order("o", itemCount = 3)))
            .isEqualTo("UND-2026-000001 · 3 items")
        assertThat(HistoryRules.metaLine(order("o", itemCount = 1)))
            .isEqualTo("UND-2026-000001 · 1 item")
    }

    @Test
    fun `an empty history is empty, not merely a list without live orders`() {
        assertThat(HistoryRules.isEmpty(emptyList())).isTrue()
        assertThat(HistoryRules.group(emptyList()).isEmpty).isTrue()
        assertThat(HistoryRules.isEmpty(listOf(order("x")))).isFalse()
    }

    /* ----------------------------- C10 review prompt ------------------------ */

    @Test
    fun `the prompt explains what a star means as it is chosen`() {
        assertThat(ReviewState().starsHint).isEqualTo("Tap a star to rate your order.")
        assertThat(ReviewState(stars = 5).starsHint).isEqualTo("Wonderful. What did you enjoy?")
        assertThat(ReviewState(stars = 1).starsHint).isEqualTo("Sorry to hear that. What went wrong?")
    }

    @Test
    fun `a review needs a star, and only one submit`() {
        assertThat(ReviewState().canSubmit).isFalse()
        assertThat(ReviewState(stars = 4).canSubmit).isTrue()
        assertThat(ReviewState(stars = 4, submitting = true).canSubmit).isFalse()
    }

    @Test
    fun `an already reviewed order shows what was said rather than the form`() {
        val existing = bd.info.undal.app.customer.data.ReviewDto(id = "r", stars = 3, text = "Fine.")
        val state = ReviewState(existing = existing)
        assertThat(state.showable).isFalse()
        assertThat(state.canSubmit).isFalse()
    }

    @Test
    fun `a submitted review is not offered again`() {
        val submitted = bd.info.undal.app.customer.data.ReviewDto(id = "r2", stars = 5)
        assertThat(ReviewState(submitted = submitted).showable).isFalse()
    }
}
