package bd.info.bsdc.app.feature.feed

import bd.info.bsdc.app.core.model.FeedPost
import java.time.Instant
import java.time.OffsetDateTime

/**
 * Paging decisions for the community feed.
 *
 * `feed_candidates` (migration 0050) is a cursor routine: it filters `published_at < p_before`
 * and returns rows newest-first. Room timelines already page that way through `ChannelFeed`; the
 * main feed never did - it asked for one page of 45 candidates and stopped, so scrolling to the
 * bottom of the app's most-used list simply ran out.
 *
 * Everything here is pure, because the three ways to get paging wrong are all invisible until a
 * member hits them: a cursor taken from the wrong list silently skips posts, an append that does
 * not deduplicate crashes the LazyColumn (a repeated key in `items(...)` is an exception, not a
 * warning), and a trigger measured against the wrong count either never fires or fires forever.
 */
object FeedPagination {

    /** Candidates asked for per page. The RPC clamps to 120; 45 is what the feed already used. */
    const val PAGE_SIZE = 45

    /** Page size for the kind tabs (Questions, Polls, Snippets), which query `posts` directly. */
    const val KIND_PAGE_SIZE = 35

    /** How many posts before the end the next page starts loading, so the wait is not visible. */
    const val DEFAULT_LEAD = 4

    /** How far down the member has to scroll before jumping back to the top is worth offering. */
    const val DEFAULT_SCROLL_TO_TOP_THRESHOLD = 4

    /**
     * The cursor for the page after this one: the oldest `published_at` in it.
     *
     * Callers must pass the timestamps the *server returned*, not the ones the ranking engine
     * kept. The engine drops and reorders rows, so the oldest surviving post is newer than the
     * oldest candidate, and a cursor taken from the output would skip every post in between -
     * a feed that quietly loses content one page at a time.
     *
     * `null` means stop: there is no timestamp to page below.
     */
    fun cursorFor(publishedAtValues: Collection<String>): String? {
        val values = publishedAtValues.map { it.trim() }.filter { it.isNotEmpty() }
        if (values.isEmpty()) return null
        val timed = values.mapNotNull { raw -> instantOf(raw)?.let { it to raw } }
        // ISO-8601 instants only sort lexicographically when every value carries the same offset,
        // which a PostgREST timestamptz column does not guarantee. Parse when all of them parse;
        // otherwise fall back to string order rather than dropping the cursor and ending the feed.
        return if (timed.size == values.size) timed.minBy { it.first }.second else values.min()
    }

    /** True when a full page came back, which is the only honest hint that another one exists. */
    fun canLoadMore(fetchedOnPage: Int, pageSize: Int): Boolean = fetchedOnPage >= pageSize

    /**
     * The cursor to ask for next, or `null` when the feed is exhausted.
     *
     * `fetchedOnPage` is what the server returned for this page - for the ranked tabs that is the
     * candidate count, not the number of posts that survived ranking, since a page where the
     * engine drops a third of the candidates still has more below it.
     */
    fun nextCursor(fetchedOnPage: Int, pageSize: Int, publishedAtValues: Collection<String>): String? =
        if (canLoadMore(fetchedOnPage, pageSize)) cursorFor(publishedAtValues) else null

    /**
     * Appends a page to the feed, dropping anything already in it.
     *
     * Overlapping pages are normal: a post published while the member scrolled can appear on both
     * sides of the cursor, and the ranked tabs re-rank per page. Duplicates are not cosmetic -
     * `items(key = { it.id })` throws on a repeated key - so the existing list is deduplicated on
     * the way through as well, which also protects against a duplicated id in one stored page.
     */
    fun append(existing: List<FeedPost>, incoming: List<FeedPost>): List<FeedPost> {
        if (incoming.isEmpty()) return existing
        if (existing.isEmpty()) return dedupe(existing = incoming)
        val seen = HashSet<String>(existing.size + incoming.size)
        val merged = ArrayList<FeedPost>(existing.size + incoming.size)
        for (post in existing) {
            if (seen.add(post.id)) merged.add(post)
        }
        for (post in incoming) {
            if (seen.add(post.id)) merged.add(post)
        }
        return merged
    }

    private fun dedupe(existing: List<FeedPost>): List<FeedPost> {
        val seen = HashSet<String>(existing.size)
        val out = ArrayList<FeedPost>(existing.size)
        for (post in existing) {
            if (seen.add(post.id)) out.add(post)
        }
        return out
    }

    /**
     * True when the member is close enough to the end that the next page should already be on its
     * way, so the spinner is never what they scroll into.
     *
     * [itemCount] is the LazyColumn's own `totalItemsCount`, not the number of posts. The list also
     * carries the load-more row and may carry header rows, and an index measured against a post
     * count would be off by however many of those there are - a lead that silently grows or shrinks
     * as the list body changes. Asking the list how long it is keeps the two on the same scale.
     */
    fun shouldRequestNextPage(
        itemCount: Int,
        lastVisibleIndex: Int,
        hasNextPage: Boolean,
        isRequesting: Boolean,
        lead: Int = DEFAULT_LEAD,
    ): Boolean {
        if (!hasNextPage || isRequesting || itemCount <= 0) return false
        return lastVisibleIndex >= itemCount - lead
    }

    /**
     * True once the member has scrolled far enough that walking back to the top is a chore worth
     * offering a button for. Roughly a screen and a half of cards.
     */
    fun shouldOfferScrollToTop(
        firstVisibleIndex: Int,
        threshold: Int = DEFAULT_SCROLL_TO_TOP_THRESHOLD,
    ): Boolean = firstVisibleIndex >= threshold

    /** PostgREST and the RPC both want an instant; a value it cannot place is not a cursor. */
    private fun instantOf(value: String): Instant? =
        runCatching { OffsetDateTime.parse(value).toInstant() }
            .getOrElse { runCatching { Instant.parse(value) }.getOrNull() }
}
