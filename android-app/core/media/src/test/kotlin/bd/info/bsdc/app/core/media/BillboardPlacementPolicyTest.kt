package bd.info.bsdc.app.core.media

import bd.info.bsdc.app.core.model.BillboardPlacement
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class BillboardPlacementPolicyTest {
    @Test
    fun `compact and wide feed allocations stay within three unique units`() {
        val compact = feedBillboardPlacements(true)
        val wide = feedBillboardPlacements(false)
        assertEquals(
            listOf(
                BillboardPlacement.FEED_FIRST,
                BillboardPlacement.MOBILE_POPUP,
                BillboardPlacement.FEED_SECOND,
            ),
            compact,
        )
        assertEquals(
            listOf(
                BillboardPlacement.FEED_FIRST,
                BillboardPlacement.SIDEBAR_RIGHT_1,
                BillboardPlacement.SIDEBAR_RIGHT_2,
            ),
            wide,
        )
        assertTrue(allocationIsWithinBudget(compact))
        assertTrue(allocationIsWithinBudget(wide))
    }

    @Test
    fun `post and profile allocations use the same hard budget`() {
        val allocations = listOf(
            postBillboardPlacements(true),
            postBillboardPlacements(false),
            profileBillboardPlacements(true),
            profileBillboardPlacements(false),
        )
        allocations.forEach { allocation ->
            assertTrue(allocation.size <= MAX_BILLBOARDS_PER_PAGE)
            assertTrue(allocationIsWithinBudget(allocation))
        }
        assertEquals(MAX_PAID_ADS_PER_PAGE, 3)
    }

    @Test
    fun `budget guard rejects duplicates and overflow`() {
        assertTrue(!allocationIsWithinBudget(listOf(BillboardPlacement.FEED_FIRST, BillboardPlacement.FEED_FIRST)))
        assertTrue(
            !allocationIsWithinBudget(
                listOf(
                    BillboardPlacement.FEED_FIRST,
                    BillboardPlacement.FEED_SECOND,
                    BillboardPlacement.POST_FOOTER,
                    BillboardPlacement.POST_COMMENTS_TOP,
                ),
            ),
        )
    }
}
