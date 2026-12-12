package bd.info.bsdc.app.feature.feed

import kotlin.time.Duration
import kotlin.time.Duration.Companion.milliseconds

/**
 * Decides when a post counts as seen, and when that is written down.
 *
 * Recording an impression is not bookkeeping. It feeds `feed_seen`, which is what "hide posts I
 * have seen" reads and what ranking uses to push a member towards things they have not met yet.
 * So an impression should mean the member actually looked at the post - not that its first few
 * pixels crossed the edge of the screen during a fling.
 *
 * It is also the most frequent write the feed makes. Firing one per card that enters composition
 * turns a fast scroll into a burst of RPCs, each one competing with the frames being drawn, which
 * is exactly when the list can least afford it. The policy therefore separates the two questions:
 * what counts as seen (a fraction of the card on screen) and when to send it (once the list has
 * stopped, in a bounded batch).
 *
 * The policy is pure - geometry and scroll state in, decisions out - so it is testable on the JVM
 * without Compose, layout or a device. Reading scroll state and enqueueing writes stay in
 * `FeedScreen`.
 */
object FeedImpressionPolicy {

    /**
     * How much of a card has to be on screen before it counts as seen.
     *
     * Half a card is a card the member read the top of. A sliver is not, and counting slivers is
     * what makes "hide seen posts" hide things nobody saw.
     */
    const val MIN_VISIBLE_FRACTION = 0.5f

    /**
     * How long the list has to stay still before queued impressions are written.
     *
     * Long enough that a scroll which pauses mid-fling and continues does not send twice, short
     * enough that a member who stops reading is recorded as having read.
     */
    val SETTLE_DELAY: Duration = 200.milliseconds

    /**
     * The most impressions written in one settle pass.
     *
     * A long fling can queue more cards than are worth writing at once; the rest are written by
     * the next pass rather than dropped, so nothing is lost and no pass blocks the main thread.
     */
    const val MAX_BATCH = 8

    /**
     * Whether the card occupies enough of the viewport to have been seen.
     *
     * All offsets are pixels in list coordinates: [itemStart] and [itemSize] come from the laid-out
     * item, [viewportStart] and [viewportEnd] from the viewport with its content padding removed.
     */
    fun isSubstantiallyVisible(
        itemStart: Int,
        itemSize: Int,
        viewportStart: Int,
        viewportEnd: Int,
        minFraction: Float = MIN_VISIBLE_FRACTION,
    ): Boolean {
        if (itemSize <= 0 || viewportEnd <= viewportStart) return false
        val visible = (minOf(itemStart + itemSize, viewportEnd) - maxOf(itemStart, viewportStart))
        if (visible <= 0) return false
        return visible.toFloat() / itemSize.toFloat() >= minFraction
    }

    /** Whether impressions should be written right now instead of queued. */
    fun shouldSendImmediately(isScrollInProgress: Boolean): Boolean = !isScrollInProgress

    /** Whether a settle pass has something to write. */
    fun shouldFlush(isScrollInProgress: Boolean, queuedCount: Int): Boolean =
        !isScrollInProgress && queuedCount > 0

    /** The slice of the queue one settle pass writes, never more than [MAX_BATCH]. */
    fun nextBatch(queued: List<String>, max: Int = MAX_BATCH): List<String> = queued.take(max)
}
