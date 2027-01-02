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

    /**
     * Posts actually rendered per pageful — the first screenful and every append after it.
     * Candidates are fetched [PAGE_SIZE] deep because ranking discards a share, but the member
     * sees twenty at a time on web and Android alike (0234), so the first paint, the data bill
     * and the scroll rhythm match across platforms.
     */
    const val DISPLAY_PAGE_SIZE = 20

    /** Page size for the kind tabs (Questions, Polls, Snippets), which query `posts` directly. */
    const val KIND_PAGE_SIZE = 35

    /** Page size for a tag timeline. The query clamps to 50; 30 is what the screen already asked. */
    const val TAG_PAGE_SIZE = 30

    /** Page size for the bookmark shelf. The query clamps to 60; 40 is what it already asked. */
    const val BOOKMARK_PAGE_SIZE = 40

    /** How many posts before the end the next page starts loading, so the wait is not visible. */
    const val DEFAULT_LEAD = 4

    /** How far down the member has to scroll before jumping back to the top is worth offering. */
    const val DEFAULT_SCROLL_TO_TOP_THRESHOLD = 4

    /**
     * The cursor for the page after this one: the oldest timestamp in it.
     *
     * [orderedTimestamps] must be the values of the column the query actually ordered by, taken
     * from the rows the *server returned*. Two ways to get this wrong, both silent:
     *
     * - passing the timestamps of a re-ranked or filtered list. The feed's ranking engine drops and
     *   reorders rows, so the oldest survivor is newer than the oldest row the server sent, and a
     *   cursor taken from it skips every post in between;
     * - passing the wrong column. The ranked tabs order by `published_at`, the tag timeline and the
     *   bookmark shelf order by `created_at`. A cursor from one column filtering the other pages a
     *   list nobody is looking at.
     *
     * `null` means stop: there is no timestamp to page below.
     */
    fun cursorFor(orderedTimestamps: Collection<String>): String? {
        val values = orderedTimestamps.map { it.trim() }.filter { it.isNotEmpty() }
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
    fun nextCursor(fetchedOnPage: Int, pageSize: Int, orderedTimestamps: Collection<String>): String? =
        if (canLoadMore(fetchedOnPage, pageSize)) cursorFor(orderedTimestamps) else null

    /**
     * The composite cursor for the ranked tabs (0234): the oldest `(instant, id)` pair the
     * server returned, encoded `"instant|id"`.
     *
     * `feed_candidates` now keyset-pages on `(coalesce(published_at, created_at), id)`, so a
     * page boundary falling inside a same-instant tie neither repeats nor skips a post — the
     * failure a bare-timestamp cursor has exactly where imports and scheduled posts pile up.
     * Same rules as [cursorFor]: the pairs come from the rows the server returned (never the
     * re-ranked survivors), instants compare by value when all parse, and a pair with a blank
     * half is not a cursor.
     */
    fun cursorPairFor(orderedPairs: List<Pair<String, String>>): String? {
        val values = orderedPairs
            .map { it.first.trim() to it.second.trim() }
            .filter { it.first.isNotEmpty() && it.second.isNotEmpty() }
        if (values.isEmpty()) return null
        val timed = values.mapNotNull { (at, id) -> instantOf(at)?.let { instant -> instant to (at to id) } }
        val oldest: Pair<String, String> = if (timed.size == values.size) {
            timed.minWithOrNull(
                compareBy<Pair<Instant, Pair<String, String>>> { it.first }.thenBy { it.second.second },
            )?.second ?: return null
        } else {
            values.minWithOrNull(compareBy<Pair<String, String>> { it.first }.thenBy { it.second }) ?: return null
        }
        return "${oldest.first}|${oldest.second}"
    }

    /** The composite cursor to ask for next, or `null` when the feed is exhausted. */
    fun nextCursorPair(
        fetchedOnPage: Int,
        pageSize: Int,
        orderedPairs: List<Pair<String, String>>,
    ): String? = if (canLoadMore(fetchedOnPage, pageSize)) cursorPairFor(orderedPairs) else null

    /**
     * Splits a [cursorPairFor] cursor back into its `(instant, id)` halves. Anything else —
     * a bare timestamp from a table-query tab, a blank, garbage — is not a pair cursor and
     * parses to `null`, which the ranked path treats as page one rather than guessing.
     */
    fun parseCursorPair(cursor: String?): Pair<String, String>? {
        val parts = cursor?.split('|') ?: return null
        if (parts.size != 2) return null
        val at = parts[0].trim()
        val id = parts[1].trim()
        return if (at.isEmpty() || id.isEmpty()) null else at to id
    }

    /**
     * Appends a page to the feed, dropping anything already in it.
     *
     * Overlapping pages are normal: a post published while the member scrolled can appear on both
     * sides of the cursor, and the ranked tabs re-rank per page. Duplicates are not cosmetic -
     * `items(key = { it.id })` throws on a repeated key - so the existing list is deduplicated on
     * the way through as well, which also protects against a duplicated id in one stored page.
     */
    fun append(existing: List<FeedPost>, incoming: List<FeedPost>): List<FeedPost> =
        appendById(existing, incoming) { it.id }

    /**
     * [append] for any row a `LazyColumn` keys by an id.
     *
     * The rule is the same whatever the row type is, and every list in this app keys its items:
     * a repeated key is an exception, not a warning.
     */
    fun <T> appendById(existing: List<T>, incoming: List<T>, idOf: (T) -> String): List<T> {
        if (incoming.isEmpty()) return existing
        val seen = HashSet<String>(existing.size + incoming.size)
        val merged = ArrayList<T>(existing.size + incoming.size)
        for (item in existing) {
            if (seen.add(idOf(item))) merged.add(item)
        }
        for (item in incoming) {
            if (seen.add(idOf(item))) merged.add(item)
        }
        return merged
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
