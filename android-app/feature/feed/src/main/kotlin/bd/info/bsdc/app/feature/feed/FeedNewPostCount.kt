package bd.info.bsdc.app.feature.feed

/** Strict parsing for the server's `feed_new_count` RPC response. */
internal object FeedNewPostCount {
    /** `null` means the response was unavailable or invalid; never turn a transport error into zero. */
    fun parse(raw: String): Int? = raw.trim().toIntOrNull()?.takeIf { it >= 0 }
}
