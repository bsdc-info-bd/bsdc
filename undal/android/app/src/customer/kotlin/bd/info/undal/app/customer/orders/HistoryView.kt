package bd.info.undal.app.customer.orders

import bd.info.undal.app.core.OrderCopy
import bd.info.undal.app.customer.data.OrderDto

/**
 * The order history — `07` §4.1 C9.
 *
 * A customer opens this screen for one of two reasons: to find a live order, or to
 * reorder something. So it **groups** rather than lists: anything still moving is pinned
 * above a "Past orders" heading, because scrolling past six delivered orders to find the
 * one arriving in ten minutes is the failure the doc calls out.
 *
 * A cancelled order stays in the history. It is a fact the customer remembers, and an
 * app that hides it makes the customer wonder whether it ever happened — so it appears,
 * in the past, with its reason available on the card.
 */
object HistoryRules {

    /** Live orders newest-first, then finished ones newest-first. */
    fun group(orders: List<OrderDto>): HistoryGroups {
        val (live, past) = orders.partition { OrderCopy.isLive(it.status) }
        return HistoryGroups(
            live = live.sortedByDescending { it.createdAt },
            past = past.sortedByDescending { it.createdAt },
        )
    }

    /**
     * What the card's trailing line says.
     *
     * A delivered order that can still be reviewed says so *here*, on the card, because
     * a review prompt inside the order is one the customer never opens again — C10's
     * form is reached from this line.
     */
    fun trailingLine(order: OrderDto, reviewed: Boolean): String? = when {
        OrderCopy.isReviewable(order.status) && !reviewed -> "Rate your order"
        order.status == "delivered" && reviewed -> "Reviewed"
        order.status == "cancelled" -> OrderCopy.cancelLine(order.cancelReason)
        else -> null
    }

    /** The sub-line on the card: when, how many things, how much. */
    fun metaLine(order: OrderDto): String = buildList {
        add(order.number.ifBlank { order.id.take(8) })
        if (order.itemCount > 0) add(if (order.itemCount == 1) "1 item" else "${order.itemCount} items")
    }.joinToString(" · ")

    /** True when the history is genuinely empty; the C9 empty state says "order something". */
    fun isEmpty(orders: List<OrderDto>): Boolean = orders.isEmpty()
}

data class HistoryGroups(
    val live: List<OrderDto>,
    val past: List<OrderDto>,
) {
    val isEmpty: Boolean get() = live.isEmpty() && past.isEmpty()
    val total: Int get() = live.size + past.size
}
