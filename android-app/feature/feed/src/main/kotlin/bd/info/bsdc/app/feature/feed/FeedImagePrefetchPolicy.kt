package bd.info.bsdc.app.feature.feed

import bd.info.bsdc.app.core.media.BsdcImageUrlResolver
import bd.info.bsdc.app.core.media.ImgbbUrlAllowlist
import bd.info.bsdc.app.core.model.FeedPost

/**
 * Decides which pictures to warm in the image cache before they scroll into view.
 *
 * A feed that decodes an image only once its slot is already on screen shows an empty frame
 * first: on a fling that reads as flicker, and it is the single most visible difference between
 * a list that feels instantaneous and one that feels like it is catching up. Warming the next
 * few posts removes it, as long as the URL warmed is the URL the card will request - which is
 * why the choice goes through [BsdcImageUrlResolver] rather than reaching for `post.coverUrl`.
 *
 * The policy is pure: list in, window in, URLs out. Enqueueing stays in `FeedScreen`, so the
 * decision is testable on the JVM without Compose, Coil or a device.
 */
object FeedImagePrefetchPolicy {

    /**
     * How many posts past the last visible one to warm.
     *
     * Three covers a fast fling without competing with the pictures already on screen: feed
     * cards are roughly a third of a viewport tall, so this reaches about a screen ahead.
     */
    const val DEFAULT_AHEAD = 3

    /**
     * The URLs to warm for a list scrolled to [firstVisibleIndex] showing [visibleCount] items.
     *
     * Returns an empty list when there is nothing left below the viewport, when the list has not
     * been laid out yet, or when none of the upcoming posts carry a picture.
     */
    fun urlsToWarm(
        posts: List<FeedPost>,
        firstVisibleIndex: Int,
        visibleCount: Int,
        ahead: Int = DEFAULT_AHEAD,
    ): List<String> {
        if (posts.isEmpty() || visibleCount <= 0 || ahead <= 0) return emptyList()
        val start = (firstVisibleIndex.coerceAtLeast(0) + visibleCount)
        if (start >= posts.size) return emptyList()
        val end = (start + ahead).coerceAtMost(posts.size)
        return posts.subList(start, end)
            .mapNotNull { cardUrl(it) }
            .distinct()
    }

    /**
     * The URL `FeedPostCard` will request for this post, or `null` when it has no picture.
     *
     * Mirrors the card exactly: the first media item's URL, falling back to the cover, with the
     * thumbnail preferred at feed width. Anything else would warm a cache key the painter never
     * asks for.
     */
    fun cardUrl(post: FeedPost): String? {
        val media = post.media.firstOrNull()
        val primary = media?.url?.takeIf { it.isNotBlank() }
            ?: post.coverUrl.takeIf { it.isNotBlank() }
            ?: return null
        val thumb = media?.thumbUrl?.takeIf { it.isNotBlank() } ?: primary
        val preferred = BsdcImageUrlResolver.preferredUrl(
            fullUrl = primary,
            thumbUrl = thumb,
            targetWidthPx = BsdcImageUrlResolver.DEFAULT_TARGET_WIDTH_PX,
        )
        // Only warm what will load on the first attempt. A URL the allowlist rejects sends the
        // painter down its proxy-repair retry, and the repaired URL is a different cache key, so
        // a speculative request here would cost bandwidth and warm nothing.
        return preferred.takeIf { it.isNotBlank() && ImgbbUrlAllowlist.isAllowedImageUrl(it) }
    }
}
