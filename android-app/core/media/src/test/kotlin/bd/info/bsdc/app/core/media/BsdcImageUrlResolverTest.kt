package bd.info.bsdc.app.core.media

import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * The URL an image request will actually use.
 *
 * `BsdcImgbbImage` and the feed's prefetcher share this resolver so they cannot drift: a
 * prefetch that resolves a different variant than the painter warms a cache key nobody asks
 * for, which costs bandwidth and saves nothing. That invariant is invisible in the running app,
 * so it is pinned here.
 */
class BsdcImageUrlResolverTest {

    private val full = "https://i.ibb.co/abcd1234/dhaka-skyline.png"
    private val thumb = "https://i.ibb.co/abcd1234/dhaka-skyline-thumb.png"

    @Test
    fun prefersTheThumbnailAtFeedWidth() {
        assertEquals(thumb, BsdcImageUrlResolver.preferredUrl(full, thumb, 640))
    }

    @Test
    fun prefersTheFullImageAboveFeedWidth() {
        assertEquals(full, BsdcImageUrlResolver.preferredUrl(full, thumb, 960))
        assertEquals(full, BsdcImageUrlResolver.preferredUrl(full, thumb, 1200))
    }

    @Test
    fun theDefaultWidthIsTheFeedWidth() {
        assertEquals(640, BsdcImageUrlResolver.DEFAULT_TARGET_WIDTH_PX)
        assertEquals(
            "the no-arg overload must agree with the feed width or callers drift apart",
            BsdcImageUrlResolver.preferredUrl(full, thumb, 640),
            BsdcImageUrlResolver.preferredUrl(full, thumb),
        )
    }

    @Test
    fun fallsBackToTheFullImageWhenThereIsNoThumbnail() {
        assertEquals(full, BsdcImageUrlResolver.preferredUrl(full, "", 640))
        assertEquals(full, BsdcImageUrlResolver.preferredUrl(full, "   ", 640))
        assertEquals(full, BsdcImageUrlResolver.preferredUrl(full, full, 640))
    }

    @Test
    fun upgradesLegacyPlainHttpOnAnAllowedHost() {
        assertEquals(
            full,
            BsdcImageUrlResolver.preferredUrl("http://i.ibb.co/abcd1234/dhaka-skyline.png", "", 640),
        )
    }

    @Test
    fun trimsSurroundingWhitespace() {
        assertEquals(full, BsdcImageUrlResolver.preferredUrl("  $full  ", "", 640))
        assertEquals(thumb, BsdcImageUrlResolver.preferredUrl(full, " $thumb ", 640))
    }

    @Test
    fun queuedLocalImageUriIsPreservedForCoil() {
        val local = "content://media/picker/123"
        assertEquals(local, BsdcImageUrlResolver.preferredUrl(local, "", 640))
        assertEquals(true, BsdcImageUrlResolver.isLocalImageUri(local))
        assertEquals(false, BsdcImageUrlResolver.isLocalImageUri(full))
    }

    @Test
    fun chatMediaAcceptsOnlyImgbbRemoteHosts() {
        assertEquals(true, BsdcImageUrlResolver.isAllowedChatImageUrl(full))
        assertEquals(true, BsdcImageUrlResolver.isAllowedChatImageUrl("https://i2.ibb.co.com/avatar.jpg"))
        assertEquals(false, BsdcImageUrlResolver.isAllowedChatImageUrl("https://lh3.googleusercontent.com/a/photo"))
        assertEquals(false, BsdcImageUrlResolver.isAllowedChatImageUrl("https://res.cloudinary.com/demo/image.jpg"))
        assertEquals(false, BsdcImageUrlResolver.isAllowedChatImageUrl("http://i.ibb.co/plain-http.jpg"))
    }

    @Test
    fun emptyInputResolvesToEmpty() {
        assertEquals("", BsdcImageUrlResolver.preferredUrl("", "", 640))
    }

    /**
     * The resolver mirrors the painter, it does not police it: a host the allowlist rejects comes
     * back unchanged so `BsdcImgbbImage` can run its own proxy-repair retry. Declining to warm
     * those is the feed prefetch policy's decision, because the repaired URL is a different cache
     * key from the one attempted first.
     */
    @Test
    fun keepsARejectedHostVerbatimForThePainterToRetry() {
        val cloudinary = "https://res.cloudinary.com/bsdc/image/upload/v1/cover.png"
        assertEquals(cloudinary, BsdcImageUrlResolver.preferredUrl(cloudinary, "", 640))
    }
}
