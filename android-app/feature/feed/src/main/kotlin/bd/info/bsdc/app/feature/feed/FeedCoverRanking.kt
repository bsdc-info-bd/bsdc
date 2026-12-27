package bd.info.bsdc.app.feature.feed

import bd.info.bsdc.app.core.model.FeedPost

/** Pure cover-led ordering shared by the Android feed and its unit tests. */
object FeedCoverRanking {
    fun hasCover(post: FeedPost): Boolean = post.coverUrl.isNotBlank() || post.media.isNotEmpty()

    fun reach(post: FeedPost): Long = post.views.toLong() + post.likes.toLong() * 2L + post.comments.toLong() * 3L

    fun coverLed(posts: List<FeedPost>): List<FeedPost> = posts.mapIndexed { index, post ->
        Triple(index, post, hasCover(post))
    }.sortedWith { a, b ->
        val coverDifference = b.third.compareTo(a.third)
        if (coverDifference != 0) coverDifference
        else if (a.third && b.third) {
            val reachDifference = reach(b.second).compareTo(reach(a.second))
            if (reachDifference != 0) reachDifference else a.first.compareTo(b.first)
        } else {
            a.first.compareTo(b.first)
        }
    }.map { it.second }
}
