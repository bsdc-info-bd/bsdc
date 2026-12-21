package bd.info.bsdc.app.feature.feed

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * Paging for the two collection lists - the tag timeline and the bookmark shelf.
 *
 * They are separate from [FeedPagingContractTest] because they fail differently. The main feed
 * pages a ranked RPC whose cursor must come from the candidate rows; these page plain PostgREST
 * selects, where the classic mistake is asking for a column the table does not have, or paging by
 * a column the query does not order by. Both compile, both render an empty or short list, and
 * neither says what went wrong - which is why the tag timeline's filter is asserted below against
 * the join table it actually reads.
 */
class FeedCollectionsPagingContractTest {

    private val repository = readRepoFile(
        "android-app", "feature", "feed", "src", "main", "kotlin", "bd", "info", "bsdc", "app",
        "feature", "feed", "FeedRepository.kt",
    )
    private val collections = readRepoFile(
        "android-app", "feature", "feed", "src", "main", "kotlin", "bd", "info", "bsdc", "app",
        "feature", "feed", "FeedCollectionsScreens.kt",
    )
    private val models = readRepoFile(
        "android-app", "feature", "feed", "src", "main", "kotlin", "bd", "info", "bsdc", "app",
        "feature", "feed", "FeedModels.kt",
    )
    private val policy = readRepoFile(
        "android-app", "feature", "feed", "src", "main", "kotlin", "bd", "info", "bsdc", "app",
        "feature", "feed", "FeedPagination.kt",
    )

    /** A page type of its own: these lists have no ranking reasons and no offline cache. */
    @Test
    fun aPageCarriesTheRowsAndTheCursorBelowThem() {
        assertTrue(models.contains("data class FeedListPage("))
        assertTrue(models.contains("val posts: List<FeedPost>,"))
        assertTrue(models.contains("val nextCursor: String? = null,"))
        assertEquals(1, occurrences(repository, "suspend fun fetchPostsByTag("))
        assertEquals(1, occurrences(repository, "suspend fun fetchMyBookmarks("))
        assertEquals(2, occurrences(repository, "): FeedListPage = withContext(Dispatchers.IO) {"))
    }

    /**
     * The cursor column has to be the column the query orders by, and the two lists order by
     * different ones: the shelf pages the bookmark row's own `created_at`, the tag timeline pages
     * `published_at`. Neither takes its cursor from the hydrated posts.
     */
    @Test
    fun bothListsPageByTheColumnTheyOrderBy() {
        assertEquals(
            "the shelf orders by the bookmark row's created_at",
            1,
            occurrences(repository, "\"order\" to \"created_at.desc\","),
        )
        assertEquals(
            "and filters the next page by that same column",
            1,
            occurrences(repository, "listOf(\"created_at\" to \"lt.\$it\")"),
        )
        assertTrue("the shelf must select the bookmark row's own timestamp",
            repository.contains("\"select\" to \"post_id,created_at\","))
        assertTrue("the tag timeline must select the column it pages by",
            repository.contains("\"select\" to \"id,published_at,post_tags!inner(tag_slug)\","))
        assertEquals(
            "the tag timeline pages by published_at, matching the column it orders by",
            2,
            occurrences(repository, "listOf(\"published_at\" to \"lt.\$it\")"),
        )
        assertEquals(
            "each page takes its cursor from the raw rows, not from the hydrated posts",
            1,
            occurrences(repository, "el.jsonObject[\"created_at\"]?.jsonPrimitive?.contentOrNull"),
        )
        assertEquals(
            1,
            occurrences(repository, "el.jsonObject[\"published_at\"]?.jsonPrimitive?.contentOrNull"),
        )
    }

    /**
     * `posts` has no `tags` column - tag membership lives in the `post_tags` join created by
     * migration 0003. Filtering `posts?tags=cs.{slug}` made PostgREST answer that it could not find
     * the column, so every tag page in the app failed while the same tag worked on the website,
     * which reads the join and always has.
     */
    @Test
    fun theTagTimelineReadsTheJoinTableNotAColumnThatDoesNotExist() {
        assertFalse(
            "posts.tags does not exist; this filter is what made every tag page fail to load",
            repository.contains("\"tags\" to \"cs.{"),
        )
        assertTrue("the filter goes to the join, and !inner is what makes it narrow the posts",
            repository.contains("\"post_tags.tag_slug\" to \"eq.\$clean\","))
        // Three: the doc, the latest select, and the top select - both orders
        // narrow through the same inner join.
        assertEquals(3, occurrences(repository, "post_tags!inner(tag_slug)"))
        // If a server ever refuses the inner join, the website's own two-query path still answers.
        assertEquals(1, occurrences(repository, "private suspend fun fetchTagPageByIds("))
        assertEquals(1, occurrences(repository, "table = \"post_tags\","))
        assertTrue(repository.contains("\"tag_slug\" to \"eq.\$cleanTag\","))
        assertTrue("the id list carried into in.(...) has to stay bounded",
            repository.contains("TAG_FALLBACK_ID_LIMIT"))
        assertEquals(
            "a cancelled screen must not be answered by any of the three queries that recover",
            3,
            occurrences(repository, "if (error is CancellationException) throw error"),
        )
    }

    @Test
    fun pageSizesComeFromThePolicyAndStayInsideTheServerClamps() {
        assertTrue(repository.contains("limit: Int = FeedPagination.TAG_PAGE_SIZE,"))
        assertTrue(repository.contains("limit: Int = FeedPagination.BOOKMARK_PAGE_SIZE,"))
        assertTrue(repository.contains("val pageSize = limit.coerceIn(1, 50)"))
        assertTrue(repository.contains("val pageSize = limit.coerceIn(1, 60)"))
        assertTrue(policy.contains("const val TAG_PAGE_SIZE = 30"))
        assertTrue(policy.contains("const val BOOKMARK_PAGE_SIZE = 40"))
        // A short page is the end of the list; without that the trigger asks forever.
        assertEquals(2, occurrences(repository, "fetchedOnPage = rows.size,"))
    }

    @Test
    fun aBlankCursorNeverReachesTheServerAsAFilter() {
        // Three: the main feed and the two collection lists. The room timeline takes a cursor too,
        // which is why this is not counted repo-wide.
        assertEquals(
            3,
            occurrences(repository, "val cursor = before?.trim()?.takeIf { it.isNotEmpty() }"),
        )
        assertTrue(repository.contains(
            "limit: Int = FeedPagination.TAG_PAGE_SIZE,\n        before: String? = null,"))
        assertTrue(repository.contains(
            "limit: Int = FeedPagination.BOOKMARK_PAGE_SIZE,\n        before: String? = null,"))
    }

    /**
     * The recovery bin cannot page: `my_deleted_content` takes `p_limit` and no cursor, so a
     * second page would need a new database function. Recorded here so the next reader does not
     * read the omission as an oversight.
     */
    @Test
    fun theTrashBinDoesNotPageAndSaysWhy() {
        assertEquals(1, occurrences(repository, "suspend fun fetchTrash(limit: Int = 40): List<FeedTrashItem>"))
        assertTrue(repository.contains("`my_deleted_content` takes `p_limit` and no cursor"))
        assertFalse(
            "the bin must not grow a cursor parameter the RPC cannot answer",
            repository.contains("fetchTrash(limit: Int = 40, before: String?"),
        )
    }

    /**
     * These three lists show the same cards as the main feed, so they cap their reading width the
     * way the feed does. The cap is `widthIn(max = 760.dp)`, which does nothing at all below
     * 760dp - every phone held in portrait - so it changes only tablets, foldables and landscape.
     *
     * The Scaffold's inner padding belongs on the container and nowhere else: applying it again to
     * the refresh box inside would inset the list by the status bar twice, which compiles and looks
     * like a layout bug nobody can explain.
     */
    @Test
    fun theCollectionListsCapTheirReadingWidthLikeTheFeedDoes() {
        assertEquals(3, occurrences(collections, "BsdcResponsiveContainer("))
        assertEquals(3, occurrences(collections, "maxWidth = 760.dp,"))
        assertEquals(3, occurrences(collections, "PullToRefreshBox("))
        assertEquals(
            "the container takes the Scaffold's padding, once",
            3,
            occurrences(collections, ".padding(padding),\n        ) {"),
        )
        assertEquals(
            "the refresh box inside it must not take that padding again",
            3,
            occurrences(collections, "modifier = Modifier.fillMaxSize(),\n            ) {"),
        )
        assertFalse(
            "padding applied twice insets the list by the status bar twice",
            collections.contains(".fillMaxSize()\n                    .padding(padding),\n            ) {"),
        )
        // The jump-to-top affordance rides the container's BoxScope, so it floats over the capped
        // list rather than over the whole window on a wide screen.
        assertEquals(2, occurrences(collections, "BsdcResponsiveContainer is a BoxScope"))
        assertEquals(2, occurrences(collections, "FeedScrollToTopButton("))
    }

    @Test
    fun bothScreensHoldPagingStateAndDriveTheirOwnLists() {
        assertEquals(2, occurrences(collections, "val paging = rememberFeedPagingState()"))
        assertEquals(2, occurrences(collections, "val listState = rememberLazyListState()"))
        assertEquals(2, occurrences(collections, "state = listState,"))
        assertEquals(2, occurrences(collections, "paging.reset()"))
        // Four: each screen records the cursor once when page one lands and once per continuation.
        assertEquals(4, occurrences(collections, "paging.nextCursor = page.nextCursor"))
    }

    @Test
    fun bothScreensAppendInsteadOfReplacingTheList() {
        assertEquals(2, occurrences(collections, "posts = FeedPagination.append(posts, page.posts)"))
        assertEquals(2, occurrences(collections, "suspend fun loadMore() {"))
        // A repeated key is an exception in items(key = ...), so no plain concatenation.
        assertFalse(collections.contains("posts = posts + page.posts"))
    }

    @Test
    fun bothTriggersMeasureTheListItselfAndNeverAskTwice() {
        assertEquals(2, occurrences(collections, "itemCount = listState.layoutInfo.totalItemsCount"))
        assertEquals(2, occurrences(collections, "FeedPagination.shouldRequestNextPage("))
        assertEquals(2, occurrences(collections, ".distinctUntilChanged()"))
        assertEquals(2, occurrences(collections, "if (paging.isLoadingMore || loading) return"))
        assertEquals(2, occurrences(collections, "catch (cancelled: CancellationException)"))
        assertEquals(
            2,
            occurrences(collections, "} finally {\n            paging.isLoadingMore = false\n        }"),
        )
        // Re-keyed on the list, so an append re-measures instead of paging the whole list at once.
        assertTrue(collections.contains("LaunchedEffect(listState, cleanTag, posts) {"))
        assertTrue(collections.contains("LaunchedEffect(listState, viewerUid, posts, query) {"))
    }

    @Test
    fun bothListsCarryTheSameFooterAndTheSameJumpToTopAffordance() {
        assertEquals(2, occurrences(collections, "item(contentType = \"paging-footer\") {"))
        assertEquals(2, occurrences(collections, "FeedLoadMoreFooter(state = paging, language = language)"))
        assertEquals(2, occurrences(collections, "FeedScrollToTopButton("))
        assertEquals(2, occurrences(collections, ".align(Alignment.BottomEnd)"))
        assertEquals(2, occurrences(collections, "listState.animateScrollToItem(0)"))
        // Neither list grew a manual button; the room timeline keeps its own on purpose.
        assertFalse(collections.contains("Load more"))
    }

    /**
     * The shelf's filter narrows what is on screen, not what is saved. Paging the filtered list
     * would ask the server for bookmarks matching a query it has never seen, so the page appends
     * to `posts` and the filter re-applies.
     */
    @Test
    fun theShelfPagesWhatIsSavedNotWhatIsFiltered() {
        assertTrue(collections.contains("items(filtered, key = { it.id })"))
        assertTrue(collections.contains("val filtered = remember(posts, query) {"))
        assertTrue(collections.contains("A filter narrows what is on screen but not what is saved"))
    }

    @Test
    fun theShelfWillNotPageForASignedOutMember() {
        assertTrue(collections.contains("val uid = viewerUid"))
        assertTrue(collections.contains("if (uid.isNullOrBlank()) return"))
        assertTrue(collections.contains("repository.fetchMyBookmarks(uid, before = cursor)"))
        assertTrue(collections.contains("repository.fetchPostsByTag(cleanTag, before = cursor, sort = sort)"))
    }

    private fun occurrences(haystack: String, needle: String): Int {
        var count = 0
        var from = 0
        while (true) {
            val at = haystack.indexOf(needle, from)
            if (at < 0) return count
            count += 1
            from = at + needle.length
        }
    }

    private fun readRepoFile(vararg parts: String): String {
        // Tests run with the module directory as the working directory, so walk up to the repo
        // root rather than assuming how Gradle was launched.
        var dir: File? = File(System.getProperty("user.dir")).absoluteFile
        repeat(8) {
            val candidate = dir?.let { root -> parts.fold(root) { acc, part -> acc.resolve(part) } }
            if (candidate != null && candidate.isFile) return candidate.readText()
            dir = dir?.parentFile
        }
        error("could not find " + parts.joinToString("/") + " above " + System.getProperty("user.dir"))
    }
}
