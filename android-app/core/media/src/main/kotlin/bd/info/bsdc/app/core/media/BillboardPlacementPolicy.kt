package bd.info.bsdc.app.core.media

import bd.info.bsdc.app.core.model.BillboardPlacement

/** Native house inventory is capped independently from paid campaign delivery. */
const val MAX_BILLBOARDS_PER_PAGE: Int = 3
const val MAX_PAID_ADS_PER_PAGE: Int = 3

/**
 * Compact phones carry the feed slots and one modal bottom-sheet placement —
 * the mobile surfaces (pull banner, popup dialog, slide banner) are replaced
 * by the sheet. Wider screens use the feed lead and the two right-rail slots.
 * Post details use the sheet on compact screens and article/author slots
 * otherwise.
 *
 * The returned lists are complete, ordered allocations, not mutable counters.
 * Compose call sites render only placements in the list for the configuration.
 */
fun feedBillboardPlacements(isCompact: Boolean): List<BillboardPlacement> =
    if (isCompact) {
        listOf(
            BillboardPlacement.FEED_FIRST,
            BillboardPlacement.MOBILE_POPUP,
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
        listOf(BillboardPlacement.MOBILE_POPUP)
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
