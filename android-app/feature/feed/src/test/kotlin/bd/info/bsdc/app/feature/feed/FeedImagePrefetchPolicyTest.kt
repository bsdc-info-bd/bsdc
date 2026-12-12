package bd.info.bsdc.app.feature.feed

import bd.info.bsdc.app.core.model.FeedPost
import bd.info.bsdc.app.core.model.PostMediaModel
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Which pictures the feed warms before they scroll into view.
 *
 * The policy is pure so it can be tested here: no Compose, no Coil, no device. The two things
 * worth breaking a build over are the window arithmetic (warm the posts *below* the viewport,
 * never the ones already on screen, never past the end) and the cache key (warm the thumbnail
 * the card will actually request, not the full image sitting behind it).
 */
class FeedImagePrefetchPolicyTest {

    private fun post(
        id: String,
        url: String = "",
        thumb: String = "",
        cover: String = "",
    ): FeedPost = FeedPost(
        id = id,
        coverUrl = cover,
        media = if (url.isBlank()) {
            emptyList()
        } else {
            listOf(PostMediaModel(mediaId = "media-$id", url = url, thumbUrl = thumb))
        },
    )

    /** Posts numbered from 1, each with a full image and a feed-width thumbnail. */
    private fun feed(count: Int = 8): List<FeedPost> = (1..count).map { i ->
        post(
            id = "p$i",
            url = "https://i.ibb.co/feed/full-$i.png",
            thumb = "https://i.ibb.co/feed/thumb-$i.png",
        )
    }

    private fun thumb(n: Int) = "https://i.ibb.co/feed/thumb-$n.png"

    private fun warm(
        posts: List<FeedPost>,
        first: Int,
        visible: Int,
        ahead: Int = FeedImagePrefetchPolicy.DEFAULT_AHEAD,
    ) = FeedImagePrefetchPolicy.urlsToWarm(posts, first, visible, ahead)

    @Test
    fun theDocumentedDepthIsThreePosts() {
        assertEquals(3, FeedImagePrefetchPolicy.DEFAULT_AHEAD)
    }

    @Test
    fun nothingToWarmWhenTheFeedIsEmpty() {
        assertTrue(warm(emptyList(), 0, 3).isEmpty())
    }

    @Test
    fun nothingToWarmBeforeTheListIsLaidOut() {
        // The first composition reports no visible items; there is no window to look past yet.
        assertTrue(warm(feed(), 0, 0).isEmpty())
        assertTrue(warm(feed(), 0, -1).isEmpty())
    }

    @Test
    fun warmsThePostsJustBelowTheViewport() {
        // Three items on screen (posts 1-3), so the next three are 4, 5 and 6.
        assertEquals(listOf(thumb(4), thumb(5), thumb(6)), warm(feed(8), 0, 3))
    }

    @Test
    fun followsTheScrollPosition() {
        assertEquals(listOf(thumb(7), thumb(8)), warm(feed(8), 2, 4))
        assertEquals(listOf(thumb(5), thumb(6), thumb(7)), warm(feed(8), 3, 1))
    }

    @Test
    fun stopsAtTheEndOfTheFeed() {
        assertTrue(warm(feed(8), 6, 3).isEmpty())
        assertTrue(warm(feed(8), 20, 3).isEmpty())
    }

    @Test
    fun clampsAPartialWindowAtTheEnd() {
        assertEquals(listOf(thumb(8)), warm(feed(8), 4, 3))
    }

    @Test
    fun treatsANegativeScrollIndexAsTheTop() {
        assertEquals(listOf(thumb(4), thumb(5), thumb(6)), warm(feed(8), -5, 3))
    }

    @Test
    fun theDepthIsTunableAndZeroWarmsNothing() {
        assertEquals(listOf(thumb(4)), warm(feed(8), 0, 3, ahead = 1))
        assertEquals(listOf(thumb(4), thumb(5)), warm(feed(8), 0, 3, ahead = 2))
        assertTrue(warm(feed(8), 0, 3, ahead = 0).isEmpty())
    }

    @Test
    fun skipsPostsWithoutAPicture() {
        val posts = listOf(
            post("p1", url = "https://i.ibb.co/a/one.png", thumb = thumb(1)),
            post("p2"),
            post("p3", url = "https://i.ibb.co/a/three.png", thumb = "https://i.ibb.co/a/three-t.png"),
            post("p4", cover = ""),
        )
        assertEquals(
            listOf("https://i.ibb.co/a/three-t.png"),
            warm(posts, 0, 1),
        )
    }

    /**
     * The whole point of routing through BsdcImageUrlResolver: at feed width the card shows the
     * thumbnail, so warming the full image would fill the cache with bytes nothing displays.
     */
    @Test
    fun warmsTheThumbnailTheCardWillShow() {
        val card = post(
            "p1",
            url = "https://i.ibb.co/a/full.png",
            thumb = "https://i.ibb.co/a/thumb.png",
        )
        assertEquals("https://i.ibb.co/a/thumb.png", FeedImagePrefetchPolicy.cardUrl(card))
    }

    @Test
    fun fallsBackToTheCoverWhenThePostHasNoMedia() {
        val card = post("p1", cover = "https://i.ibb.co/a/cover.png")
        assertEquals("https://i.ibb.co/a/cover.png", FeedImagePrefetchPolicy.cardUrl(card))
    }

    @Test
    fun fallsBackToTheMediaUrlWhenThereIsNoThumbnail() {
        val card = post("p1", url = "https://i.ibb.co/a/only.png")
        assertEquals("https://i.ibb.co/a/only.png", FeedImagePrefetchPolicy.cardUrl(card))
    }

    @Test
    fun upgradesLegacyPlainHttpPictures() {
        val card = post("p1", url = "http://i.ibb.co/a/legacy.png")
        assertEquals("https://i.ibb.co/a/legacy.png", FeedImagePrefetchPolicy.cardUrl(card))
    }

    /**
     * A rejected host sends the painter down its proxy-repair retry, and the repaired URL is a
     * different cache key - so a speculative request here would cost bandwidth and warm nothing.
     */
    @Test
    fun declinesHostsTheAllowlistRejects() {
        assertNull(
            FeedImagePrefetchPolicy.cardUrl(
                post("p1", url = "https://res.cloudinary.com/bsdc/image/upload/v1/cover.png"),
            ),
        )
        assertNull(FeedImagePrefetchPolicy.cardUrl(post("p1", url = "https://example.com/a.png")))
        assertNull(FeedImagePrefetchPolicy.cardUrl(post("p1", url = "https://i.ibb.co/a/report.pdf")))

        val posts = listOf(
            post("p1", url = "https://res.cloudinary.com/bsdc/image/upload/v1/cover.png"),
            post("p2", url = "https://i.ibb.co/a/two.png", thumb = thumb(2)),
        )
        assertEquals(listOf(thumb(2)), warm(posts, 0, 1))
    }

    @Test
    fun warmsEachPictureOnceWhenTwoPostsShareIt() {
        val shared = "https://i.ibb.co/a/shared-thumb.png"
        val posts = listOf(
            post("p1", url = "https://i.ibb.co/a/one.png", thumb = shared),
            post("p2", url = "https://i.ibb.co/a/two.png", thumb = shared),
            post("p3", url = "https://i.ibb.co/a/three.png", thumb = shared),
        )
        assertEquals(listOf(shared), warm(posts, 0, 1, ahead = 2))
    }
}
