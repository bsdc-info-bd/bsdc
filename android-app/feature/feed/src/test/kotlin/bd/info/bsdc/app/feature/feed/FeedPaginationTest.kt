package bd.info.bsdc.app.feature.feed

import bd.info.bsdc.app.core.model.FeedPost
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Feed paging decisions.
 *
 * Three failures here are invisible until a member hits them: a cursor taken from the wrong list
 * silently skips posts, an append that keeps a duplicate id crashes the LazyColumn, and a trigger
 * measured against the wrong count either never fires or pages through the whole feed at once.
 */
class FeedPaginationTest {

    private fun post(id: String, publishedAt: String = "") = FeedPost(id = id, publishedAt = publishedAt)

    // --- cursor -------------------------------------------------------------

    @Test
    fun noCursorWithoutATimestamp() {
        assertNull(FeedPagination.cursorFor(emptyList()))
        assertNull(FeedPagination.cursorFor(listOf("", "   ")))
    }

    @Test
    fun aSingleTimestampIsTheCursor() {
        assertEquals(
            "2026-01-04T09:00:00+00:00",
            FeedPagination.cursorFor(listOf("2026-01-04T09:00:00+00:00")),
        )
    }

    /**
     * The cursor is the OLDEST row, whichever end of the list it landed on. The ranked tabs
     * re-order the page, so "the last one" is not "the oldest one".
     */
    @Test
    fun picksTheOldestWhateverTheOrder() {
        val oldest = "2026-01-01T08:30:00+00:00"
        val page = listOf(
            "2026-01-04T09:00:00+00:00",
            oldest,
            "2026-01-03T09:00:00+00:00",
            "2026-01-02T09:00:00+00:00",
        )
        assertEquals(oldest, FeedPagination.cursorFor(page))
        assertEquals(oldest, FeedPagination.cursorFor(page.reversed()))
        assertEquals(oldest, FeedPagination.cursorFor(page.shuffled()))
    }

    @Test
    fun ignoresBlankTimestamps() {
        assertEquals(
            "2026-01-02T09:00:00+00:00",
            FeedPagination.cursorFor(listOf("", "2026-01-05T09:00:00+00:00", "2026-01-02T09:00:00+00:00")),
        )
    }

    /**
     * A timestamptz column does not guarantee one offset format, and ISO-8601 strings only sort
     * lexicographically when the offsets match. 10:00+06:00 is 04:00Z, so it is the older row -
     * while string order would have picked 05:00Z and skipped an hour of the feed.
     */
    @Test
    fun comparesByInstantNotBySpelling() {
        assertEquals(
            "2026-01-01T10:00:00+06:00",
            FeedPagination.cursorFor(
                listOf("2026-01-01T10:00:00+06:00", "2026-01-01T05:00:00Z"),
            ),
        )
    }

    @Test
    fun acceptsTheZuluSpellingToo() {
        assertEquals(
            "2026-01-01T05:00:00Z",
            FeedPagination.cursorFor(listOf("2026-01-02T05:00:00Z", "2026-01-01T05:00:00Z")),
        )
    }

    /** A cursor is worth more than a perfect one: an unparseable page still pages by string order. */
    @Test
    fun fallsBackToStringOrderWhenATimestampWillNotParse() {
        assertEquals(
            "2026-01-01T05:00:00Z",
            FeedPagination.cursorFor(listOf("2026-01-01T05:00:00Z", "not-a-timestamp")),
        )
    }

    @Test
    fun trimsTheCursorItReturns() {
        assertEquals(
            "2026-01-01T05:00:00Z",
            FeedPagination.cursorFor(listOf("  2026-01-01T05:00:00Z  ", "2026-01-09T05:00:00Z")),
        )
    }

    // --- is there another page ---------------------------------------------

    @Test
    fun aFullPageMeansThereIsProbablyMore() {
        assertTrue(FeedPagination.canLoadMore(45, FeedPagination.PAGE_SIZE))
        assertTrue(FeedPagination.canLoadMore(46, FeedPagination.PAGE_SIZE))
        assertFalse(FeedPagination.canLoadMore(44, FeedPagination.PAGE_SIZE))
        assertFalse(FeedPagination.canLoadMore(0, FeedPagination.PAGE_SIZE))
    }

    /**
     * A short page ends the feed even when it carries timestamps: asking again would return the
     * same rows, and a trigger that cannot be satisfied fires on every scroll event.
     */
    @Test
    fun aShortPageEndsTheFeed() {
        val stamps = listOf("2026-01-02T05:00:00Z", "2026-01-01T05:00:00Z")
        assertNull(FeedPagination.nextCursor(fetchedOnPage = 2, pageSize = 45, orderedTimestamps = stamps))
        assertEquals(
            "2026-01-01T05:00:00Z",
            FeedPagination.nextCursor(fetchedOnPage = 45, pageSize = 45, orderedTimestamps = stamps),
        )
    }

    @Test
    fun aFullPageWithoutTimestampsHasNoCursor() {
        assertNull(FeedPagination.nextCursor(fetchedOnPage = 45, pageSize = 45, orderedTimestamps = emptyList()))
    }

    // --- composite (instant, id) cursor (0234) ------------------------------

    @Test
    fun compositeCursorPicksTheOldestPair() {
        assertEquals(
            "2026-01-02T09:00:00+00:00|b-id",
            FeedPagination.cursorPairFor(
                listOf(
                    "2026-01-04T09:00:00+00:00" to "a-id",
                    "2026-01-02T09:00:00+00:00" to "b-id",
                    "2026-01-03T09:00:00+00:00" to "c-id",
                ),
            ),
        )
    }

    @Test
    fun compositeCursorBreaksTiesOnId() {
        // Same instant three times: the server orders id DESC, so the oldest entry of the
        // page — its continuation cursor — is the SMALLEST id of the tie group.
        assertEquals(
            "2026-01-02T09:00:00+00:00|a-id",
            FeedPagination.cursorPairFor(
                listOf(
                    "2026-01-02T09:00:00+00:00" to "c-id",
                    "2026-01-02T09:00:00+00:00" to "a-id",
                    "2026-01-02T09:00:00+00:00" to "b-id",
                ),
            ),
        )
    }

    @Test
    fun compositeCursorIgnoresPairsWithABlankHalf() {
        assertNull(FeedPagination.cursorPairFor(emptyList()))
        assertNull(FeedPagination.cursorPairFor(listOf("" to "x-id", "2026-01-02T09:00:00+00:00" to "  ")))
        assertEquals(
            "2026-01-02T09:00:00+00:00|x-id",
            FeedPagination.cursorPairFor(listOf("" to "y-id", "2026-01-02T09:00:00+00:00" to "x-id")),
        )
    }

    @Test
    fun compositeCursorRoundTripsThroughParse() {
        val cursor = FeedPagination.cursorPairFor(
            listOf("2026-01-02T09:00:00Z" to "b-id", "2026-01-03T09:00:00Z" to "a-id"),
        )
        assertEquals("2026-01-02T09:00:00Z" to "b-id", FeedPagination.parseCursorPair(cursor))
    }

    @Test
    fun bareTimestampsAreNotPairCursors() {
        // A kind tab's single-timestamp cursor fed to the ranked path reads as page one,
        // never as a guessed pair.
        assertNull(FeedPagination.parseCursorPair("2026-01-02T09:00:00+00:00"))
        assertNull(FeedPagination.parseCursorPair(null))
        assertNull(FeedPagination.parseCursorPair(""))
        assertNull(FeedPagination.parseCursorPair("2026-01-02T09:00:00+00:00|"))
    }

    @Test
    fun compositeNextCursorNeedsAFullPage() {
        val pairs = listOf("2026-01-02T09:00:00+00:00" to "b-id")
        assertNull(FeedPagination.nextCursorPair(fetchedOnPage = 44, pageSize = 45, orderedPairs = pairs))
        assertEquals(
            "2026-01-02T09:00:00+00:00|b-id",
            FeedPagination.nextCursorPair(fetchedOnPage = 45, pageSize = 45, orderedPairs = pairs),
        )
        assertNull(FeedPagination.nextCursorPair(fetchedOnPage = 45, pageSize = 45, orderedPairs = emptyList()))
    }
    }

    // --- merging pages ------------------------------------------------------

    @Test
    fun appendsTheNextPageBelowTheFirst() {
        val merged = FeedPagination.append(
            existing = listOf(post("a"), post("b")),
            incoming = listOf(post("c"), post("d")),
        )
        assertEquals(listOf("a", "b", "c", "d"), merged.map { it.id })
    }

    /**
     * `items(key = { it.id })` throws on a repeated key, so an overlapping page is a crash risk,
     * not a cosmetic one. A post published mid-scroll can sit on both sides of the cursor.
     */
    @Test
    fun dropsIdsThatAreAlreadyInTheFeed() {
        val merged = FeedPagination.append(
            existing = listOf(post("a"), post("b"), post("c")),
            incoming = listOf(post("c"), post("d"), post("a"), post("e")),
        )
        assertEquals(listOf("a", "b", "c", "d", "e"), merged.map { it.id })
    }

    @Test
    fun dropsDuplicatesWithinASinglePageToo() {
        val merged = FeedPagination.append(
            existing = emptyList(),
            incoming = listOf(post("a"), post("a"), post("b")),
        )
        assertEquals(listOf("a", "b"), merged.map { it.id })
    }

    @Test
    fun keepsTheExistingInstanceWhenThereIsNothingToAdd() {
        val existing = listOf(post("a"), post("b"))
        assertSame("an empty page must not rebuild the list", existing, FeedPagination.append(existing, emptyList()))
    }

    @Test
    fun keepsTheFirstCopyOfADuplicateSoTheNewerPageDoesNotReorderTheFeed() {
        val first = post("a", publishedAt = "2026-01-01T00:00:00Z")
        val later = post("a", publishedAt = "2026-01-02T00:00:00Z")
        val merged = FeedPagination.append(listOf(first), listOf(later))
        assertEquals(1, merged.size)
        assertSame(first, merged.first())
    }

    @Test
    fun neverMutatesThePagesItWasGiven() {
        val existing = mutableListOf(post("a"))
        val incoming = mutableListOf(post("b"))
        FeedPagination.append(existing, incoming)
        assertEquals(listOf("a"), existing.map { it.id })
        assertEquals(listOf("b"), incoming.map { it.id })
    }

    // --- the same merge for any list that keys its items --------------------

    @Test
    fun appendByIdWorksForAnyRowTheListKeysByAnId() {
        data class Row(val id: String, val label: String)
        val merged = FeedPagination.appendById(
            existing = listOf(Row("a", "first"), Row("b", "second")),
            incoming = listOf(Row("b", "duplicate"), Row("c", "third")),
            idOf = { it.id },
        )
        assertEquals(listOf("a", "b", "c"), merged.map { it.id })
        assertEquals("the first copy wins", "second", merged[1].label)
    }

    @Test
    fun theFeedAppendIsTheGenericMerge() {
        val existing = listOf(post("a"), post("b"))
        val incoming = listOf(post("b"), post("c"))
        assertEquals(
            FeedPagination.append(existing, incoming).map { it.id },
            FeedPagination.appendById(existing, incoming) { it.id }.map { it.id },
        )
    }

    @Test
    fun appendByIdReturnsTheExistingListUntouchedWhenThePageIsEmpty() {
        data class Row(val id: String)
        val existing = listOf(Row("a"))
        assertSame(existing, FeedPagination.appendById(existing, emptyList()) { it.id })
    }

    @Test
    fun collectionPageSizesStayInsideTheClampsTheQueriesApply() {
        // The tag query clamps to 50 and the bookmark query to 60. A page size beyond the clamp
        // would make canLoadMore true forever and the trigger would never rest.
        assertTrue(FeedPagination.TAG_PAGE_SIZE in 1..50)
        assertTrue(FeedPagination.BOOKMARK_PAGE_SIZE in 1..60)
    }

    // --- when to ask --------------------------------------------------------

    @Test
    fun asksBeforeTheMemberReachesTheEnd() {
        val itemCount = 20
        assertFalse(
            FeedPagination.shouldRequestNextPage(
                itemCount = itemCount,
                lastVisibleIndex = itemCount - FeedPagination.DEFAULT_LEAD - 1,
                hasNextPage = true,
                isRequesting = false,
            ),
        )
        assertTrue(
            FeedPagination.shouldRequestNextPage(
                itemCount = itemCount,
                lastVisibleIndex = itemCount - FeedPagination.DEFAULT_LEAD,
                hasNextPage = true,
                isRequesting = false,
            ),
        )
    }

    /**
     * The count is the list's own `totalItemsCount`, which includes the load-more row, so the last
     * index in the list is `itemCount - 1` and seeing it is the strongest possible signal.
     */
    @Test
    fun seeingTheLastRowInTheListAlwaysAsks() {
        assertTrue(
            FeedPagination.shouldRequestNextPage(
                itemCount = 20,
                lastVisibleIndex = 19,
                hasNextPage = true,
                isRequesting = false,
            ),
        )
    }

    @Test
    fun neverAsksTwiceAtOnceOrAfterTheEnd() {
        assertFalse(
            "a page already in flight must not be requested again",
            FeedPagination.shouldRequestNextPage(20, 19, hasNextPage = true, isRequesting = true),
        )
        assertFalse(
            FeedPagination.shouldRequestNextPage(20, 19, hasNextPage = false, isRequesting = false),
        )
        assertFalse(FeedPagination.shouldRequestNextPage(0, -1, hasNextPage = true, isRequesting = false))
    }

    @Test
    fun aTinyFeedAsksImmediately() {
        // Fewer rows than the lead: the member is already at the end, so page now rather than
        // never. `itemCount - lead` goes negative and every visible index satisfies it.
        assertTrue(FeedPagination.shouldRequestNextPage(2, 1, hasNextPage = true, isRequesting = false))
    }

    // --- when to offer the jump back to the top -----------------------------

    @Test
    fun offersTheJumpToTopOnlyAfterAScreenAndAHalf() {
        assertFalse(FeedPagination.shouldOfferScrollToTop(0))
        assertFalse(FeedPagination.shouldOfferScrollToTop(FeedPagination.DEFAULT_SCROLL_TO_TOP_THRESHOLD - 1))
        assertTrue(FeedPagination.shouldOfferScrollToTop(FeedPagination.DEFAULT_SCROLL_TO_TOP_THRESHOLD))
        assertTrue(FeedPagination.shouldOfferScrollToTop(400))
        assertFalse(FeedPagination.shouldOfferScrollToTop(-1))
    }

    @Test
    fun pageSizeConstantsMatchWhatTheRepositoryAsksFor() {
        // The RPC clamps p_limit to 120 and the kind tabs post their own limit; a page size the
        // server will not honour means canLoadMore is always true and the trigger never rests.
        assertTrue(FeedPagination.PAGE_SIZE in 1..120)
        assertTrue(FeedPagination.KIND_PAGE_SIZE in 1..120)
    }
}
