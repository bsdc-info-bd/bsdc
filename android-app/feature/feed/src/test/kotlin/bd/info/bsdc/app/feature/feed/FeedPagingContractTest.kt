package bd.info.bsdc.app.feature.feed

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * The wiring that turns the paging policy into a feed that keeps loading.
 *
 * Every rule here is a failure that unit tests cannot see, because each one is about how the
 * pieces are connected rather than what any piece computes: a cursor taken from the ranked output
 * instead of the candidate set, a continuation that wipes the offline cache, a footer composed
 * only when it has something to say, a trigger that reads scroll state in composition.
 */
class FeedPagingContractTest {

    private val repository = readRepoFile(
        "android-app", "feature", "feed", "src", "main", "kotlin", "bd", "info", "bsdc", "app",
        "feature", "feed", "FeedRepository.kt",
    )
    private val screen = readRepoFile(
        "android-app", "feature", "feed", "src", "main", "kotlin", "bd", "info", "bsdc", "app",
        "feature", "feed", "FeedScreen.kt",
    )
    private val chrome = readRepoFile(
        "android-app", "feature", "feed", "src", "main", "kotlin", "bd", "info", "bsdc", "app",
        "feature", "feed", "FeedPagingChrome.kt",
    )
    private val models = readRepoFile(
        "android-app", "feature", "feed", "src", "main", "kotlin", "bd", "info", "bsdc", "app",
        "feature", "feed", "FeedModels.kt",
    )
    private val daos = readRepoFile(
        "android-app", "core", "database", "src", "main", "kotlin", "bd", "info", "bsdc", "app",
        "core", "database", "BsdcDaos.kt",
    )
    private val pager = readRepoFile(
        "android-app", "feature", "feed", "src", "main", "kotlin", "bd", "info", "bsdc", "app",
        "feature", "feed", "FeedPagingSource.kt",
    )

    @Test
    fun loadFeedAcceptsACursorAndForwardsItToBothQueryShapes() {
        assertTrue("loadFeed must take a before cursor", repository.contains("before: String? = null"))
        // Ranked tabs go through feed_candidates. Since 0234 its cursor is the composite
        // (instant, id) pair — p_before_at / p_before_id — split out of the opaque pair
        // cursor the caller carries; the bare-timestamp form now reaches only the kind tabs.
        assertTrue(
            "the ranked branch must split the pair cursor before calling the RPC",
            repository.contains("val cursorPair = FeedPagination.parseCursorPair(cursor)"),
        )
        assertTrue(
            "the ranked branch must send the cursor as p_before_at + p_before_id (0234)",
            repository.contains("put(\"p_before_at\", cursorPair?.first?.let { JsonPrimitive(it) } ?: JsonNull)") &&
                repository.contains("put(\"p_before_id\", cursorPair?.second?.let { JsonPrimitive(it) } ?: JsonNull)"),
        )
        assertFalse(
            "the retired single-timestamp p_before argument must not return",
            repository.contains("put(\"p_before\","),
        )
        // The kind tabs are plain PostgREST selects, where the same rule is a `lt.` filter.
        assertTrue(
            "the kind tabs must filter published_at below the cursor",
            repository.contains("\"published_at\" to \"lt.\$it\""),
        )
        // Blank and whitespace-only cursors must not reach the server as a filter value.
        assertTrue(
            repository.contains("val cursor = before?.trim()?.takeIf { it.isNotEmpty() }"),
        )
    }

    /**
     * The ranking engine drops rows and reorders the page, so its output is not a window over the
     * table. A cursor taken from it skips every post the engine set aside - the feed loses content
     * a page at a time and nobody sees an error.
     */
    @Test
    fun theCursorComesFromTheCandidateSetNotTheRankedOutput() {
        assertTrue(
            "the cursor must be built from candidateRows",
            repository.contains("orderedPairs = candidateRows.map { it.publishedAt.orEmpty() to it.postId }"),
        )
        assertFalse(
            "the ranked outcome must not be used as a paging window",
            repository.contains("outcome.ranked.last()"),
        )
        assertFalse(
            repository.contains("ranked.map { it.candidate.publishedAt }"),
        )
        // A page shorter than the request size is the end of the feed, not another cursor.
        assertTrue(
            repository.contains("fetchedOnPage = candidateRows.size"),
        )
    }

    @Test
    fun theFirstPageOwnsTheCacheAndAContinuationNeverWipesIt() {
        // clearAlgorithm deletes every row of an algorithm's offline cache. Running it while
        // appending would throw away page one the moment page two lands.
        assertEquals(
            "clearAlgorithm must appear exactly once, on the first-page branch",
            1,
            occurrences(repository, "clearAlgorithm(cacheKey)"),
        )
        assertEquals(1, occurrences(repository, "if (cursor == null) {"))
        assertTrue(
            "continuation pages must be written below the rows already cached",
            repository.contains("database.postDao().countFeed(cacheKey)"),
        )
        assertTrue(
            repository.contains("val positionOffset = if (cursor == null) {"),
        )
        assertTrue(
            "cached rows must be ordered by the offset the page was written at",
            repository.contains("BsdcDatabaseMappers.toEntity(post, cacheKey, positionOffset + idx, now)"),
        )
        assertEquals(
            "the cache offset needs a count query",
            1,
            occurrences(daos, "fun countFeed(algorithm: String): Int"),
        )
    }

    @Test
    fun aRemoteFailureReturnsRoomRowsAndMarksTheBundleAsOffline() {
        assertTrue(
            "the offline path must read the requested tab's Room timeline",
            repository.contains("database.postDao().listFeed(cacheKey, 45)"),
        )
        assertTrue(
            "empty per-tab cache may fall back to the cached latest feed",
            repository.contains(".ifEmpty { database.postDao().listFeed(\"latest\", 45) }"),
        )
        assertTrue(repository.contains("isFromOfflineCache = true"))
        assertTrue(
            "a continuation must not turn the first Room snapshot into a second page",
            repository.contains("if (cursor != null) {\n            return@withContext FeedLoadBundle("),
        )
        assertTrue(screen.contains("status.fromCache = bundle.isFromOfflineCache"))
        assertTrue(screen.contains("if (bundle.isFromOfflineCache) {"))
        assertTrue(screen.contains("paging.reachedEnd = false"))
        assertFalse(
            "the floating new-posts refresh pill is removed from the feed; pagination and " +
                "pull-to-refresh are the update paths",
            screen.contains("newPostCount"),
        )
        assertTrue(screen.contains("orderPinnedFirst("))
        assertTrue(screen.contains("paging.reachedEnd = !bundle.isFromOfflineCache &&"))
    }

    @Test
    fun thePagingAdapterDoesNotTurnAnOfflineSnapshotIntoATerminalPage() {
        assertTrue(pager.contains("if (bundle.isFromOfflineCache) {"))
        assertTrue(pager.contains("throw IllegalStateException(\"Offline cache is not a remote cursor page\")"))
        assertTrue(pager.contains("CursorPage(items = bundle.posts, nextCursor = bundle.nextCursor)"))
    }

    @Test
    fun everyPageReportsItsOwnCursorToTheScreen() {
        assertTrue(models.contains("val nextCursor: String? = null"))
        assertEquals(1, occurrences(repository, "nextCursor = page.nextCursor"))
        assertTrue(repository.contains("private data class RemoteFeedPage("))
        assertTrue(repository.contains("val nextCursor: String?,"))
        // Both remote branches must supply it, or that tab would page once and then stop. Counted
        // per branch rather than repo-wide: the room timeline pages too, and its own cursor
        // assignment is none of this test's business.
        assertEquals(
            "the ranked branch must hand its page cursor on",
            1,
            occurrences(repository, "RemoteFeedPage(hydrated, reasonsMap, outcome.emptyReason, pageCursor)"),
        )
        assertEquals(
            "every list that pages derives its cursor the same way",
            3,
            occurrences(repository, "nextCursor = FeedPagination.nextCursor("),
        )
        assertTrue(repository.contains("pageSize = FeedPagination.KIND_PAGE_SIZE,"))
    }

    @Test
    fun theNewPostsPollerIsGoneAndAdminPinningIsWiredThroughTheRpc() {
        assertFalse(
            "the feed must not poll feed_new_count anymore",
            repository.contains("feed_new_count"),
        )
        assertFalse(
            "the pill-side polling loop must be gone from the screen",
            screen.contains("fetchNewPostCount"),
        )
        // Admin pinning: the screen goes through the repository, the repository
        // through admin_pin_post, and the feed reloads after a successful pin.
        assertTrue(repository.contains("admin_pin_post"))
        assertTrue(repository.contains("suspend fun setPostPin(postId: String, rank: Int?): Boolean"))
        assertTrue(screen.contains("repository.setPostPin(target.id, rank)"))
        assertTrue(screen.contains("repository.setPostPin(target.id, null)"))
        assertTrue(screen.contains("viewerIsAdmin"))
    }

    @Test
    fun theScreenAppendsPagesInsteadOfReplacingTheFeed() {
        assertTrue(screen.contains("posts = FeedPagination.append(posts, bundle.posts)"))
        // A repeated key crashes LazyColumn, so the merge cannot be a plain concatenation.
        assertFalse(
            "a page must not be appended with + (duplicate ids crash items(key = ...))",
            screen.contains("posts = posts + bundle.posts"),
        )
        assertFalse(
            "a failed or offline page is not proof that the feed ended",
            screen.contains("paging.reachedEnd = posts.isNotEmpty()"),
        )
        assertTrue(screen.contains("paging.reachedEnd = false"))
        assertTrue(
            "the in-flight flag must be cleared even when the effect is cancelled",
            screen.contains("} finally {\n            paging.isLoadingMore = false\n        }"),
        )
        assertTrue(screen.contains("catch (cancelled: CancellationException)"))
        // A continuation must never be appended while page one is still being fetched.
        assertTrue(screen.contains("if (isLoading || isRefreshing) return"))
    }

    @Test
    fun theTriggerReadsScrollStateInsideSnapshotFlowNotInComposition() {
        assertTrue(
            "paging must be driven by a snapshotFlow",
            screen.contains(
                "snapshotFlow {\n" +
                    "                    FeedPagination.shouldRequestNextPage(",
            ),
        )
        assertEquals(
            "the page size and the request threshold belong to the policy object",
            1,
            occurrences(screen, "FeedPagination.shouldRequestNextPage("),
        )
        // The list also carries the footer row, so both numbers must come from the list itself:
        // an index measured against a post count is off by one, and off by more if a header is
        // ever added above the posts.
        assertTrue(
            screen.contains("itemCount = listState.layoutInfo.totalItemsCount"),
        )
        assertFalse(
            "the trigger must not measure the last index against the post count",
            screen.contains("postCount = visiblePosts.size"),
        )
        assertTrue(screen.contains(".distinctUntilChanged()"))
        // Re-keying on the visible list is what stops the flow paging the whole feed at once:
        // without it the flow keeps the pre-append item count and fires again immediately.
        assertTrue(screen.contains("LaunchedEffect(listState, selectedTab, visiblePosts) {"))
    }

    /**
     * A footer composed only when it has something to say changes the list's item count as it
     * appears and disappears, which is a relayout and a scroll jump for the member. The item is
     * always in the list; `AnimatedVisibility` animates its height to zero when there is nothing
     * to report.
     */
    @Test
    fun theFooterIsAlwaysInTheListAndCollapsesWhenIdle() {
        assertTrue(screen.contains("item(contentType = \"paging-footer\") {"))
        assertTrue(screen.contains("FeedLoadMoreFooter(state = paging, language = language)"))
        assertFalse(
            "the body must not decide whether to emit the footer",
            screen.contains("if (paging.isLoadingMore) {\n                            item"),
        )
        // Both banners live in one always-composed item, so paging never restructures the list;
        // the third AnimatedVisibility is the floating jump-to-top affordance in the same file.
        assertEquals(3, occurrences(chrome, "AnimatedVisibility("))
        assertTrue(chrome.contains("AnimatedVisibility(visible = isLoadingMore, enter = enter, exit = exit) {"))
        assertTrue(
            "the end-of-feed line must not show while a page is still arriving",
            chrome.contains("visible = !isLoadingMore && reachedEnd,"),
        )
        assertTrue(chrome.contains("CircularProgressIndicator("))
        assertTrue(
            "the footer must explain itself in both languages",
            chrome.contains("আরও পোস্ট আনা হচ্ছে") &&
                chrome.contains("Loading more posts") &&
                chrome.contains("You are all caught up") &&
                chrome.contains("এই মুহূর্তে এতটুকুই"),
        )
        // Reduced motion means no animation, not a different layout.
        assertTrue(chrome.contains("val reduced = BsdcThemeTokens.reducedMotion"))
        assertTrue(chrome.contains("if (reduced) fadeIn(tween(0)) else fadeIn(tween(140))"))
    }

    @Test
    fun theJumpToTopAffordanceIsFloatingAndOnlyReadsScrollThroughDerivedState() {
        assertTrue(screen.contains("FeedScrollToTopButton("))
        assertTrue(
            "the button rides the responsive container's BoxScope",
            screen.contains(".align(Alignment.BottomEnd)"),
        )
        assertTrue(screen.contains("listState.animateScrollToItem(0)"))
        assertTrue(chrome.contains("remember {\n        derivedStateOf {"))
        assertTrue(
            "the offer must come from the policy object, not a second threshold in the UI",
            chrome.contains("FeedPagination.shouldOfferScrollToTop(listState.firstVisibleItemIndex)"),
        )
        assertTrue(chrome.contains("scaleIn(tween(240), initialScale = 0.82f)"))
        assertTrue(chrome.contains("scaleOut(tween(200), targetScale = 0.86f)"))
        // The house icon button carries the haptic tick, the press bounce and the ripple, so this
        // affordance behaves like every other control instead of a bare IconButton.
        assertTrue(chrome.contains("BsdcIconPillButton("))
        assertTrue(chrome.contains("shape = CircleShape"))
        // The holder must survive tab switches with the cursor cleared, or a new tab would resume
        // the previous tab's pagination.
        assertTrue(chrome.contains("nextCursor = null"))
        assertTrue(chrome.contains("isLoadingMore = false"))
        assertTrue(chrome.contains("reachedEnd = false"))
        assertTrue(chrome.contains("@Stable\nclass FeedPagingState"))
    }

    @Test
    fun thePagingHolderIsSnapshotBackedSoOnlyTheFooterAndTheButtonReadIt() {
        assertEquals(3, occurrences(chrome, "by mutableStateOf("))
        assertTrue(chrome.contains("var nextCursor: String? by mutableStateOf(null)"))
        assertTrue(chrome.contains("var isLoadingMore: Boolean by mutableStateOf(false)"))
        assertTrue(chrome.contains("var reachedEnd: Boolean by mutableStateOf(false)"))
        assertTrue(chrome.contains("import androidx.compose.runtime.Stable"))
        // The screen keeps the holder beside the status strip it behaves like.
        assertTrue(screen.contains("val paging = rememberFeedPagingState()"))
        assertTrue(screen.contains("paging.nextCursor = bundle.nextCursor"))
        // A cached page is not an exhausted feed, so it must not claim the end of the list.
        assertTrue(screen.contains("paging.reachedEnd = !bundle.isFromOfflineCache &&"))
        // A page-one load must drop the outgoing tab's cursor before it awaits, or the trigger can
        // start a continuation for a feed that is being replaced.
        assertTrue(screen.contains("paging.reset()"))
    }

    @Test
    fun pagingNeverUsesTheManualLoadMoreButtonTheRoomTimelineStillNeeds() {
        // The main feed pages on its own; the room timeline keeps its explicit button because a
        // channel is read a screen at a time. This asserts the two did not get crossed.
        assertFalse(
            "the main feed must not offer a manual load-more button",
            screen.contains("onClick = { scope.launch { loadMore() } }"),
        )
        assertEquals(1, occurrences(screen, "suspend fun loadMore(tab: FeedTab) {"))
        assertEquals(1, occurrences(screen, "loadMore(selectedTab)"))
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
