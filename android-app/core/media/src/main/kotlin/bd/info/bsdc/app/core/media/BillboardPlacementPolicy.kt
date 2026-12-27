package bd.info.bsdc.app.core.media

import bd.info.bsdc.app.core.model.BillboardPlacement

/** Native house inventory is capped independently from paid campaign delivery. */
const val MAX_BILLBOARDS_PER_PAGE: Int = 3
const val MAX_PAID_ADS_PER_PAGE: Int = 3

/**
 * Compact phones use the mobile surfaces plus the first two feed slots. Wider
 * screens use the feed lead and the two right-rail slots. Post details use
 * mobile surfaces on compact screens and article/author slots otherwise.
 *
 * The returned lists are complete, ordered allocations, not mutable counters.
 * Compose call sites render only placements in the list for the configuration.
 */
fun feedBillboardPlacements(isCompact: Boolean): List<BillboardPlacement> =
    if (isCompact) {
        listOf(
            BillboardPlacement.MOBILE_PULL,
            BillboardPlacement.FEED_FIRST,
            BillboardPlacement.FEED_SECOND,
        )
    } else {
        listOf(
            BillboardPlacement.FEED_FIRST,
            BillboardPlacement.SIDEBAR_RIGHT_1,
            BillboardPlacement.SIDEBAR_RIGHT_2,
        )
    }

fun postBillboardPlacements(isCompact: Boolean): List<BillboardPlacement> =
    if (isCompact) {
        listOf(
            BillboardPlacement.MOBILE_PULL,
            BillboardPlacement.MOBILE_POPUP,
            BillboardPlacement.MOBILE_SLIDE,
        )
    } else {
        listOf(
            BillboardPlacement.POST_FOOTER,
            BillboardPlacement.POST_COMMENTS_TOP,
            BillboardPlacement.SIDEBAR_RIGHT_1,
        )
    }

fun profileBillboardPlacements(isCompact: Boolean): List<BillboardPlacement> =
    if (isCompact) postBillboardPlacements(true)
    else listOf(
        BillboardPlacement.FEED_FIRST,
        BillboardPlacement.SIDEBAR_RIGHT_1,
        BillboardPlacement.SIDEBAR_RIGHT_2,
    )

fun allocationIsWithinBudget(placements: Iterable<BillboardPlacement>): Boolean {
    val values = placements.toList()
    return values.size <= MAX_BILLBOARDS_PER_PAGE && values.distinct().size == values.size
}
