package bd.info.bsdc.app.feature.feed

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import kotlin.time.Duration
import kotlin.time.Duration.Companion.seconds

/**
 * When a post counts as seen, and when that is written down.
 *
 * The pure decisions are tested directly; the wiring is tested against the source, because the part
 * that matters most - that a card entering composition no longer fires its own write - is a
 * structural fact about `FeedScreen` rather than a value this policy returns.
 */
class FeedImpressionPolicyTest {

    private val screen = readRepoFile(
        "android-app", "feature", "feed", "src", "main", "kotlin", "bd", "info", "bsdc", "app",
        "feature", "feed", "FeedScreen.kt",
    )
    private val policy = readRepoFile(
        "android-app", "feature", "feed", "src", "main", "kotlin", "bd", "info", "bsdc", "app",
        "feature", "feed", "FeedImpressionPolicy.kt",
    )

    @Test
    fun aCardFullyInsideTheViewportHasBeenSeen() {
        assertTrue(
            FeedImpressionPolicy.isSubstantiallyVisible(
                itemStart = 0,
                itemSize = 100,
                viewportStart = 0,
                viewportEnd = 400,
            ),
        )
    }

    /**
     * The boundary is inclusive on purpose: exactly half a card is a card whose headline and first
     * line the member could read. Just under half is a sliver that nobody read.
     */
    @Test
    fun halfACardCountsAsSeenButASliverDoesNot() {
        assertTrue(
            "exactly half is seen",
            FeedImpressionPolicy.isSubstantiallyVisible(
                itemStart = 50,
                itemSize = 100,
                viewportStart = 0,
                viewportEnd = 100,
            ),
        )
        assertFalse(
            "a sliver crossing the bottom edge is not",
            FeedImpressionPolicy.isSubstantiallyVisible(
                itemStart = 95,
                itemSize = 100,
                viewportStart = 0,
                viewportEnd = 100,
            ),
        )
        assertFalse(
            "nor one crossing the top edge on the way out",
            FeedImpressionPolicy.isSubstantiallyVisible(
                itemStart = -95,
                itemSize = 100,
                viewportStart = 0,
                viewportEnd = 100,
            ),
        )
    }

    @Test
    fun aCardOutsideTheViewportHasNotBeenSeen() {
        assertFalse(
            FeedImpressionPolicy.isSubstantiallyVisible(
                itemStart = -200,
                itemSize = 100,
                viewportStart = 0,
                viewportEnd = 400,
            ),
        )
        assertFalse(
            FeedImpressionPolicy.isSubstantiallyVisible(
                itemStart = 500,
                itemSize = 100,
                viewportStart = 0,
                viewportEnd = 400,
            ),
        )
    }

    /** Laid-out geometry can be empty for a frame; nothing in it has been seen. */
    @Test
    fun degenerateGeometryNeverCountsAsSeen() {
        assertFalse(
            "a zero-height item",
            FeedImpressionPolicy.isSubstantiallyVisible(0, 0, 0, 400),
        )
        assertFalse(
            "a negative height",
            FeedImpressionPolicy.isSubstantiallyVisible(0, -10, 0, 400),
        )
        assertFalse(
            "a viewport that has not been measured yet",
            FeedImpressionPolicy.isSubstantiallyVisible(0, 100, 0, 0),
        )
        assertFalse(
            "an inverted viewport",
            FeedImpressionPolicy.isSubstantiallyVisible(0, 100, 400, 0),
        )
    }

    /**
     * A card taller than the screen can never be half visible *and* fully on screen, so the
     * fraction has to be measured against the card, not against the viewport - otherwise a long
     * post would never be recorded as seen however long the member read it.
     */
    @Test
    fun aCardTallerThanTheViewportIsSeenOnceHalfOfTheCardIsShowing() {
        assertTrue(
            FeedImpressionPolicy.isSubstantiallyVisible(
                itemStart = 0,
                itemSize = 2000,
                viewportStart = 0,
                viewportEnd = 1000,
            ),
        )
        assertFalse(
            FeedImpressionPolicy.isSubstantiallyVisible(
                itemStart = 0,
                itemSize = 2000,
                viewportStart = 0,
                viewportEnd = 800,
            ),
        )
    }

    @Test
    fun nothingIsWrittenWhileTheListIsMoving() {
        assertFalse(FeedImpressionPolicy.shouldSendImmediately(isScrollInProgress = true))
        assertTrue(FeedImpressionPolicy.shouldSendImmediately(isScrollInProgress = false))
    }

    @Test
    fun aSettlePassFiresOnlyWhenStillAndSomethingIsQueued() {
        assertFalse(
            "still scrolling",
            FeedImpressionPolicy.shouldFlush(isScrollInProgress = true, queuedCount = 5),
        )
        assertFalse(
            "still, but the queue is empty",
            FeedImpressionPolicy.shouldFlush(isScrollInProgress = false, queuedCount = 0),
        )
        assertTrue(FeedImpressionPolicy.shouldFlush(isScrollInProgress = false, queuedCount = 3))
    }

    @Test
    fun onePassWritesABoundedBatchAndKeepsTheOrder() {
        val queued = (1..20).map { "post-$it" }
        val batch = FeedImpressionPolicy.nextBatch(queued)
        assertEquals(FeedImpressionPolicy.MAX_BATCH, batch.size)
        assertEquals("post-1", batch.first())
        assertEquals("post-${FeedImpressionPolicy.MAX_BATCH}", batch.last())
        assertEquals(queued.take(3), FeedImpressionPolicy.nextBatch(queued.take(3)))
        assertEquals(emptyList<String>(), FeedImpressionPolicy.nextBatch(emptyList()))
    }

    @Test
    fun theConstantsAreInsideTheRangeTheIdeaNeeds() {
        assertTrue(
            "a fraction has to be a fraction",
            FeedImpressionPolicy.MIN_VISIBLE_FRACTION > 0f &&
                FeedImpressionPolicy.MIN_VISIBLE_FRACTION <= 1f,
        )
        assertTrue(
            "long enough that a pause mid-fling does not write twice, short enough that a member "
                + "who stops reading is recorded as having read",
            FeedImpressionPolicy.SETTLE_DELAY > Duration.ZERO &&
                FeedImpressionPolicy.SETTLE_DELAY < 2.seconds,
        )
        assertTrue(
            FeedImpressionPolicy.MAX_BATCH in 1..20,
        )
    }

    /**
     * The write used to hang off each item, so every card entering composition started a coroutine
     * and sent its own RPC. A fling therefore spent its frame budget on writes for posts the member
     * never stopped to read, and marked them seen in `feed_seen` - which is what "hide posts I have
     * seen" and the ranking both read.
     */
    @Test
    fun theFeedNoLongerWritesAnImpressionPerCardThatEntersComposition() {
        assertFalse(
            "no per-item impression effect: the item body must not start its own write",
            screen.contains("LaunchedEffect(post.id)"),
        )
        assertEquals(
            "both remaining writes go through the policy: the immediate one and the settle flush",
            2,
            occurrences(screen, "recordFeedImpression"),
        )
        assertTrue(screen.contains("val pendingImpressions = remember { mutableStateListOf<String>() }"))
        assertTrue(screen.contains("pendingImpressions.addAll(fresh)"))
        assertEquals(1, occurrences(screen, "sentImpressions.add(it)"))
    }

    @Test
    fun theFeedAsksThePolicyInsteadOfDecidingInline() {
        assertEquals(1, occurrences(screen, "FeedImpressionPolicy.isSubstantiallyVisible("))
        assertEquals(1, occurrences(screen, "FeedImpressionPolicy.shouldSendImmediately("))
        assertEquals(1, occurrences(screen, "FeedImpressionPolicy.shouldFlush("))
        assertEquals(1, occurrences(screen, "FeedImpressionPolicy.SETTLE_DELAY"))
        assertEquals(1, occurrences(screen, "FeedImpressionPolicy.nextBatch("))
        // Two: the image prefetch and the impression collector both watch the same list.
        assertEquals(2, occurrences(screen, "LaunchedEffect(listState, visiblePosts) {"))
        assertEquals(1, occurrences(screen, "LaunchedEffect(listState) {"))
    }

    /** Scroll position is read inside snapshotFlow, never during composition. */
    @Test
    fun theScrollStateIsObservedRatherThanReadDuringComposition() {
        val collector = screen.substringAfter("Record what the member actually looked at")
            .substringBefore("// Start the next page before the member reaches the end")
        assertTrue(
            "the impression collector must observe the visible items through snapshotFlow",
            collector.contains("snapshotFlow {"),
        )
        assertTrue(collector.contains(".distinctUntilChanged()"))
        assertTrue(
            "the settle flush waits for the list to be still before writing",
            collector.contains("delay(FeedImpressionPolicy.SETTLE_DELAY)"),
        )
    }

    /** Pure means it can be tested here, without Compose, layout or a device. */
    @Test
    fun thePolicyStaysFreeOfComposeAndAndroid() {
        assertTrue(policy.contains("object FeedImpressionPolicy"))
        assertFalse(policy.contains("androidx.compose"))
        assertFalse(policy.contains("android."))
        assertEquals(1, occurrences(policy, "fun isSubstantiallyVisible("))
        assertEquals(1, occurrences(policy, "fun shouldSendImmediately("))
        assertEquals(1, occurrences(policy, "fun shouldFlush("))
        assertEquals(1, occurrences(policy, "fun nextBatch("))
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
