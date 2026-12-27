package bd.info.bsdc.app.core.model

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/** Native house placements. Paid ad placements deliberately remain a separate enum. */
@Serializable
enum class BillboardPlacement(val wireValue: String) {
    @SerialName("sidebar_left_1") SIDEBAR_LEFT_1("sidebar_left_1"),
    @SerialName("sidebar_right_1") SIDEBAR_RIGHT_1("sidebar_right_1"),
    @SerialName("sidebar_right_2") SIDEBAR_RIGHT_2("sidebar_right_2"),
    @SerialName("feed_first") FEED_FIRST("feed_first"),
    @SerialName("feed_second") FEED_SECOND("feed_second"),
    @SerialName("post_comments_top") POST_COMMENTS_TOP("post_comments_top"),
    @SerialName("post_footer") POST_FOOTER("post_footer"),
    @SerialName("mobile_pull") MOBILE_PULL("mobile_pull"),
    @SerialName("mobile_popup") MOBILE_POPUP("mobile_popup"),
    @SerialName("mobile_slide") MOBILE_SLIDE("mobile_slide"),
}

@Serializable
enum class BillboardTemplate(val wireValue: String) {
    @SerialName("plain") PLAIN("plain"),
    @SerialName("hero") HERO("hero"),
    @SerialName("inline") INLINE("inline"),
}

@Serializable
enum class BillboardEventKind(val wireValue: String) {
    @SerialName("impression") IMPRESSION("impression"),
    @SerialName("click") CLICK("click"),
    @SerialName("dismiss") DISMISS("dismiss"),
}

@Serializable
data class BillboardModel(
    val id: String = "",
    val placement: BillboardPlacement = BillboardPlacement.FEED_FIRST,
    val template: BillboardTemplate = BillboardTemplate.PLAIN,
    @SerialName("body_markdown") val bodyMarkdown: String = "",
    @SerialName("body_html") val bodyHtml: String = "",
    @SerialName("image_url") val imageUrl: String = "",
    @SerialName("image_alt") val imageAlt: String = "",
    @SerialName("cta_label") val ctaLabel: String = "",
    @SerialName("cta_url") val ctaUrl: String = "",
    @SerialName("badge_label") val badgeLabel: String = "Announcement",
    @SerialName("accent_color") val accentColor: String = "",
    val dismissible: Boolean = true,
    @SerialName("priority_weight") val priorityWeight: Int = 5,
)
