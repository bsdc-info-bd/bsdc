package bd.info.bsdc.app.core.model

/** Stable primitive representation used to restore an inbound link from Activity saved state. */
data class EncodedLinkDestination(
    val kind: String,
    val value: String,
)

object LinkDestinationCodec {
    fun encode(destination: LinkDestination): EncodedLinkDestination = when (destination) {
        is LinkDestination.NativeRoute -> EncodedLinkDestination(KIND_NATIVE, destination.path)
        is LinkDestination.NewsReader -> EncodedLinkDestination(KIND_NEWS, destination.url)
        is LinkDestination.AdminWebOnly -> EncodedLinkDestination(KIND_ADMIN, destination.path)
        is LinkDestination.ExternalBrowser -> EncodedLinkDestination(KIND_EXTERNAL, destination.url)
        is LinkDestination.Ignored -> EncodedLinkDestination(KIND_IGNORED, destination.reason)
    }

    fun decode(kind: String?, value: String?): LinkDestination? {
        if (value == null) return null
        return when (kind) {
            KIND_NATIVE -> LinkDestination.NativeRoute(value)
            KIND_NEWS -> LinkDestination.NewsReader(value)
            KIND_ADMIN -> LinkDestination.AdminWebOnly(value)
            KIND_EXTERNAL -> LinkDestination.ExternalBrowser(value)
            KIND_IGNORED -> LinkDestination.Ignored(value)
            else -> null
        }
    }

    private const val KIND_NATIVE = "native"
    private const val KIND_NEWS = "news"
    private const val KIND_ADMIN = "admin"
    private const val KIND_EXTERNAL = "external"
    private const val KIND_IGNORED = "ignored"
}
