package bd.info.bsdc.app.core.media

import java.net.URI

/**
 * The one place that decides which URL an image request will actually use.
 *
 * [BsdcImgbbImage] does not simply load the URL it is handed: it picks ImgBB's responsive
 * variant for the target width and normalises the result through the host allowlist. Anything
 * that wants to warm the cache for an image the app is about to show has to run that exact
 * pipeline, or it caches a key the painter will never ask for - a prefetch that costs bandwidth
 * and saves nothing. Both the component and the feed's prefetcher call this.
 */
object BsdcImageUrlResolver {

    /**
     * The width [BsdcImgbbImage] uses when a caller does not say otherwise, and therefore the
     * width every feed-sized slot resolves against. [ImgbbUrlAllowlist.selectResponsiveUrl]
     * switches from the thumbnail to the full image above it, so a prefetcher that guessed a
     * different number would warm the wrong variant.
     */
    const val DEFAULT_TARGET_WIDTH_PX = 640

    /**
     * The URL an [BsdcImgbbImage] with these inputs will request, or `""` when the allowlist
     * rejects every candidate.
     */
    fun isLocalImageUri(url: String): Boolean =
        url.startsWith("content://") || url.startsWith("file://") || url.startsWith("android.resource://")

    /** Messenger pictures are uploaded only to ImgBB; other image hosts remain valid for avatars. */
    fun isAllowedChatImageUrl(url: String): Boolean {
        val candidate = url.trim()
        if (!ImgbbUrlAllowlist.isAllowedImageUrl(candidate)) return false
        return runCatching {
            ImgbbUrlAllowlist.isRepairableImgbbHost(URI(candidate).host)
        }.getOrDefault(false)
    }

    fun preferredUrl(
        fullUrl: String,
        thumbUrl: String,
        targetWidthPx: Int = DEFAULT_TARGET_WIDTH_PX,
    ): String {
        // A queued outbox image is still app-private until its upload completes. Coil can decode
        // that URI directly; only remote candidates belong to the ImgBB allowlist pipeline.
        if (isLocalImageUri(fullUrl)) return fullUrl
        val raw = ImgbbUrlAllowlist.selectResponsiveUrl(fullUrl, thumbUrl, targetWidthPx)
        return ImgbbUrlAllowlist.normalizeImageUrl(raw).ifEmpty { raw.trim() }
    }
}
