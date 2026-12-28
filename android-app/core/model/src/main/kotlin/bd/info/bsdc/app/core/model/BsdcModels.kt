package bd.info.bsdc.app.core.model

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/** Public BSDC hosts that open natively in Compose without any WebView. */
object BsdcHosts {
    const val SITE_ORIGIN = "https://www.bsdc.info.bd"
    const val VF_ORIGIN = "https://vf.main.bsdc.info.bd"
    const val NEWS_ORIGIN = "https://news.bsdc.info.bd"
    const val PUSH_WORKER_ORIGIN = "https://push.api.bsdc.info.bd"
    const val APP_SCHEME = "bsdc"
    const val PACKAGE_ID = "bd.info.bsdc.app"

    @JvmField
    val NATIVE_HOSTS: Set<String> = setOf(
        "www.bsdc.info.bd",
        "bsdc.info.bd",
        "vf.main.bsdc.info.bd",
        "vf.bsdc.info.bd",
    )

    @JvmField
    val NEWS_HOSTS: Set<String> = setOf("news.bsdc.info.bd")

    @JvmField
    val IMGBB_HOSTS: Set<String> = setOf("i.ibb.co", "ibb.co", "i.ibb.co.com")
}

@Serializable
enum class AppLanguage(val tag: String, val speechLocale: String, val nativeLabel: String) {
    @SerialName("bn")
    BN("bn", "bn-BD", "বাংলা"),

    @SerialName("en")
    EN("en", "en-US", "English"),
}

/**
 * Spatial Emerald 2.0 motion tier (mirrors Web `MotionPreference` in `motion-store.ts`).
 */
@Serializable
enum class MotionPreference {
    @SerialName("full3d")
    FULL_3D,

    @SerialName("balanced")
    BALANCED,

    @SerialName("reduced")
    REDUCED,
}

@Serializable
enum class DocKind(val code: String) {
    @SerialName("CT")
    CT("CT"),

    @SerialName("NT")
    NT("NT"),

    @SerialName("ID")
    ID("ID");

    companion object {
        @JvmStatic
        fun fromCode(raw: String): DocKind? = entries.firstOrNull { it.code.equals(raw, ignoreCase = true) }
    }
}

@Serializable
enum class VerificationState {
    @SerialName("valid")
    VALID,

    @SerialName("revoked")
    REVOKED,

    @SerialName("expired")
    EXPIRED,

    @SerialName("withdrawn")
    WITHDRAWN,

    @SerialName("unknown")
    UNKNOWN,

    @SerialName("malformed")
    MALFORMED,
}

@Serializable
data class VerificationResult(
    val code: String,
    val kind: String,
    val valid: Boolean,
    val state: VerificationState,
    val reason: String,
    val subject: String = "",
    val detail: String = "",
    val issuer: String = "",
    @SerialName("issued_on") val issuedOn: String? = null,
    @SerialName("expires_on") val expiresOn: String? = null,
    val verifications: Int = 0,
)

sealed interface ParsedDocCode {
    data class Valid(
        val code: String,
        val kind: DocKind,
        val body: String,
    ) : ParsedDocCode

    data class Invalid(
        val code: String,
        val reason: String,
    ) : ParsedDocCode
}

sealed interface LinkDestination {
    data class NativeRoute(val path: String) : LinkDestination
    data class NewsReader(val url: String) : LinkDestination
    data class AdminWebOnly(val path: String) : LinkDestination
    data class ExternalBrowser(val url: String) : LinkDestination
    data class Ignored(val reason: String) : LinkDestination
}

/**
 * The latest inbound link classified but not yet applied to the navigation graph.
 *
 * A newer tap replaces a stale pending destination; the nonce prevents an older completion
 * callback from clearing that replacement. Consumption remains one-shot across auth and host gates.
 */
data class PendingDeepLink(
    val nonce: Long,
    val destination: LinkDestination,
)

@Serializable
enum class PostKind {
    @SerialName("post")
    POST,

    @SerialName("article")
    ARTICLE,

    @SerialName("question")
    QUESTION,

    @SerialName("poll")
    POLL,

    @SerialName("snippet")
    SNIPPET,
}

@Serializable
enum class ReactionKind(val wireName: String) {
    @SerialName("like")
    LIKE("like"),

    @SerialName("insightful")
    INSIGHTFUL("insightful"),

    @SerialName("celebrate")
    CELEBRATE("celebrate"),

    @SerialName("support")
    SUPPORT("support"),

    @SerialName("curious")
    CURIOUS("curious"),

    @SerialName("unicorn")
    UNICORN("unicorn"),

    @SerialName("exploding_head")
    EXPLODING_HEAD("exploding_head"),

    @SerialName("raised_hands")
    RAISED_HANDS("raised_hands"),

    @SerialName("fire")
    FIRE("fire"),
}

@Serializable
enum class NotificationKind(val wireName: String) {
    @SerialName("follow")
    FOLLOW("follow"),

    @SerialName("reaction")
    REACTION("reaction"),

    @SerialName("comment")
    COMMENT("comment"),

    @SerialName("reply")
    REPLY("reply"),

    @SerialName("mention")
    MENTION("mention"),

    @SerialName("bookmark")
    BOOKMARK("bookmark"),

    @SerialName("share")
    SHARE("share"),

    @SerialName("post_published")
    POST_PUBLISHED("post_published"),

    @SerialName("moderation")
    MODERATION("moderation"),

    @SerialName("message")
    MESSAGE("message"),

    @SerialName("order")
    ORDER("order"),

    @SerialName("review")
    REVIEW("review"),

    @SerialName("payout")
    PAYOUT("payout"),

    @SerialName("course")
    COURSE("course"),

    @SerialName("job")
    JOB("job"),

    @SerialName("event")
    EVENT("event"),

    @SerialName("certificate")
    CERTIFICATE("certificate"),

    @SerialName("mention_group")
    MENTION_GROUP("mention_group"),

    @SerialName("group_invite")
    GROUP_INVITE("group_invite"),
}

/** Strict ImgBB-only image upload purposes matching main-site/src/lib/storage/media-contract.ts. */
@Serializable
/**
 * What a picture is for, in the words the platform files it under.
 *
 * The list is the website's `MEDIA_PURPOSES` and nothing else, and the numbers are its
 * `UPLOAD_MAX_EDGE`: the edge reads the same strings, `record_media_asset` stores them
 * in a column with a check constraint over them, and the gallery a member searches is
 * grouped by them. An entry added on one side and not the other is a picture that is
 * filed under a heading nobody can find, or an upload the database refuses.
 */
enum class MediaPurpose(val wireValue: String, val maxDimensionPx: Int) {
    @SerialName("avatar")
    AVATAR("avatar", 512),

    @SerialName("cover")
    COVER("cover", 1920),

    @SerialName("project-cover")
    PROJECT_COVER("project-cover", 1920),

    @SerialName("project-image")
    PROJECT_IMAGE("project-image", 1600),

    @SerialName("post-image")
    POST_IMAGE("post-image", 1600),

    // A comment's picture is read inside a thread, never full screen: the website
    // trims it to 1440 and so does the app, whatever the file was when it was chosen.
    @SerialName("comment-image")
    COMMENT_IMAGE("comment-image", 1440),

    @SerialName("chat-image")
    CHAT_IMAGE("chat-image", 1440),

    @SerialName("product-image")
    PRODUCT_IMAGE("product-image", 1600),

    @SerialName("ad-creative")
    AD_CREATIVE("ad-creative", 1200),

    // The heading for an upload whose caller never said what it was for — which is
    // what 0132 files a legacy row under, and what a client that has not been taught
    // the argument yet has to be able to say on purpose rather than by omission.
    @SerialName("other")
    OTHER("other", 1600),
}

enum class DevicePermissionKind {
    NOTIFICATIONS,
    LOCATION,
    CAMERA,
    // Microphone is intentionally absent: voice search goes through the system
    // recogniser, which owns the microphone permission (see AndroidManifest).
}

enum class PermissionGrantState {
    GRANTED,
    NEEDS_REQUEST,
    SHOW_RATIONALE,
    PERMANENTLY_DENIED_OPEN_SETTINGS,
}

@Serializable
enum class BsdcRole(val wireValue: String) {
    @SerialName("member")
    MEMBER("member"),

    @SerialName("creator")
    CREATOR("creator"),

    @SerialName("vendor")
    VENDOR("vendor"),

    @SerialName("moderator")
    MODERATOR("moderator"),

    @SerialName("manager")
    MANAGER("manager"),

    @SerialName("admin")
    ADMIN("admin"),

    @SerialName("owner")
    OWNER("owner");

    companion object {
        @JvmStatic
        fun fromWire(value: String?): BsdcRole =
            entries.firstOrNull { it.wireValue.equals(value?.trim(), ignoreCase = true) } ?: MEMBER
    }
}

@Serializable
data class SessionClaims(
    val role: BsdcRole = BsdcRole.MEMBER,
    val vendor: Boolean = false,
    val staff: Boolean = false,
    val postgresAuthenticated: Boolean = false,
)

@Serializable
data class NotificationPrefs(
    val followers: Boolean = true,
    val comments: Boolean = true,
    val mentions: Boolean = true,
    val messages: Boolean = true,
    val digest: Boolean = true,
)

@Serializable
data class PrivacyPrefs(
    val discoverable: Boolean = true,
    val showActivity: Boolean = true,
    val showEmail: Boolean = false,
    val showFollowers: Boolean = true,
)

@Serializable
data class MemberProfile(
    val uid: String,
    val username: String = "",
    @SerialName("display_name") val displayName: String = "Member",
    val bio: String = "",
    @SerialName("avatar_url") val avatarUrl: String = "",
    @SerialName("cover_url") val coverUrl: String = "",
    val location: String = "",
    val website: String = "",
    val skills: List<String> = emptyList(),
    val interests: List<String> = emptyList(),
    val language: AppLanguage = AppLanguage.BN,
    @SerialName("onboarding_complete") val onboardingComplete: Boolean = false,
    val notifications: NotificationPrefs = NotificationPrefs(),
    val privacy: PrivacyPrefs = PrivacyPrefs(),
    @SerialName("followers_count") val followersCount: Int = 0,
    @SerialName("following_count") val followingCount: Int = 0,
    @SerialName("posts_count") val postsCount: Int = 0,
    val reputation: Int = 0,
    val verified: Boolean = false,
    /**
     * When the paid verification cover ends, or null if there never was one. Not
     * the same mark as [verified]: that flag predates the paid badge and drives
     * the staff shield, while this one drives the check beside the name and the
     * recommendation card, and only `badge_admin_decide_application` writes it.
     */
    @SerialName("verified_until") val verifiedUntil: String? = null,
    @SerialName("created_at") val createdAt: String = "",
    @SerialName("updated_at") val updatedAt: String = "",
) {
    val hasClaimedHandle: Boolean get() = username.trim().isNotEmpty()
}

data class ProfileDraft(
    val username: String,
    val displayName: String,
    val bio: String = "",
    val avatarUrl: String = "",
    val coverUrl: String = "",
    val location: String = "",
    val website: String = "",
    val skills: List<String> = emptyList(),
    val interests: List<String> = emptyList(),
    val language: AppLanguage = AppLanguage.BN,
    val onboardingComplete: Boolean = true,
)

data class ProfileStats(
    val followers: Int = 0,
    val following: Int = 0,
    val posts: Int = 0,
    val reputation: Int = 0,
)

data class BsdcUserSession(
    val uid: String,
    val email: String,
    val emailVerified: Boolean,
    val displayName: String,
    val photoUrl: String,
    val isPasswordProvider: Boolean,
    val claims: SessionClaims,
)

data class BsdcBackendConfig(
    val supabaseUrl: String,
    val supabasePublishableKey: String,
    val siteUrl: String = BsdcHosts.SITE_ORIGIN,
    val vfUrl: String = BsdcHosts.VF_ORIGIN,
    val pushWorkerUrl: String = BsdcHosts.PUSH_WORKER_ORIGIN,
    val firebaseWebClientId: String = "",
) {
    val isSupabaseConfigured: Boolean
        get() = supabaseUrl.isNotBlank() && supabasePublishableKey.isNotBlank()
}

@Serializable
data class ReverseGeoResult(
    val place: String = "",
    val latitude: Double = 0.0,
    val longitude: Double = 0.0,
)

@Serializable
data class MediaUploadResult(
    val provider: String = "imgbb",
    val kind: String = "image",
    val url: String,
    val thumbUrl: String = "",
    val deleteToken: String = "",
    val width: Int? = null,
    val height: Int? = null,
    val bytes: Long = 0L,
    val mimeType: String = "image/webp",
    val expiresAt: String? = null,
    val assetId: String? = null,
)

/**
 * One picture in the member's own library, as `my_gallery` (0132) returns it.
 *
 * The keys are the database's, because the row is the database's: what the picture was
 * filed as, where it is displayed right now, and what the member called it. Nothing here
 * decides who may read it — the function takes the owner from the caller's token, which
 * is why no owner id is carried across the wire at all.
 */
@Serializable
data class BsdcGalleryImage(
    val id: String = "",
    val url: String = "",
    @SerialName("thumb_url") val thumbUrl: String = "",
    val purpose: String = "other",
    val width: Int? = null,
    val height: Int? = null,
    val bytes: Long = 0L,
    @SerialName("mime_type") val mimeType: String = "",
    @SerialName("created_at") val createdAt: String = "",
    @SerialName("expires_at") val expiresAt: String? = null,
    /** True while some surface is showing this picture. */
    @SerialName("in_use") val inUse: Boolean = false,
    val uses: Int = 0,
    val surfaces: List<String> = emptyList(),
    @SerialName("alt_text") val altText: String = "",
)

/** The pair a page resumes from. Both halves or neither: the function refuses a half. */
data class BsdcGalleryCursor(
    val before: String,
    val beforeId: String,
)

/** A page of the library, plus the cursor that fetches the next one. */
data class BsdcGalleryPage(
    val items: List<BsdcGalleryImage>,
    /** `null` when the library has been walked to the end, or came back empty. */
    val nextCursor: BsdcGalleryCursor?,
)

@Serializable
data class PostAuthorSummary(
    val uid: String,
    val username: String = "",
    val displayName: String = "Member",
    val avatarUrl: String = "",
    /**
     * When this author's paid verification ends, from `profiles.verified_until`
     * (migration 0208). Null when they have never been covered — and, until the
     * select that asks for it has landed, when the row simply did not carry it,
     * which is why the glyph decides with [bd.info.bsdc.app.core.common.VerifiedBadgeRule]
     * rather than with a boolean somebody set upstream.
     */
    @SerialName("verified_until") val verifiedUntil: String? = null,
)

@Serializable
data class PostMediaModel(
    val mediaId: String,
    val url: String,
    val thumbUrl: String = "",
    val altText: String = "",
    val position: Int = 0,
    val width: Int? = null,
    val height: Int? = null,
)

@Serializable
data class PollOptionModel(
    val id: String,
    val label: String,
    val votes: Int = 0,
    val position: Int = 0,
)

@Serializable
data class FeedPost(
    val id: String,
    val slug: String = "",
    val kind: PostKind = PostKind.POST,
    val title: String = "",
    val body: String = "",
    val excerpt: String = "",
    val coverUrl: String = "",
    val code: String = "",
    val codeLanguage: String = "",
    val language: AppLanguage = AppLanguage.BN,
    val readingTime: Int = 1,
    val views: Int = 0,
    val likes: Int = 0,
    val comments: Int = 0,
    val isSensitive: Boolean = false,
    val allowComments: Boolean = true,
    val publishedAt: String = "",
    val createdAt: String = "",
    /** Admin pin rank 1..3; null when unpinned. Mirrors the web feed's pinRank. */
    val pinRank: Int? = null,
    val author: PostAuthorSummary? = null,
    val tags: List<String> = emptyList(),
    val media: List<PostMediaModel> = emptyList(),
    val poll: List<PollOptionModel> = emptyList(),
    /**
     * The room this post was written in, when it was written in one.
     *
     * Three flat fields rather than a nested type, because the card needs nothing else from the row
     * and `null` here is the whole story: a feed post has no room. The names match what the website's
     * `PostCard` reads (`channelName`, `groupSlug`, `groupName`), modulo the prefix that keeps them
     * from looking like the post's own slug and name.
     */
    val channelName: String? = null,
    val channelGroupSlug: String? = null,
    val channelGroupName: String? = null,
)

enum class SyncNetworkPolicy(val wireValue: String) {
    WIFI_ONLY("wifi_only"),
    WIFI_AND_CELLULAR("wifi_and_cellular"),
    OFF("off");

    companion object {
        @JvmStatic
        fun fromWire(raw: String?): SyncNetworkPolicy =
            entries.firstOrNull { it.wireValue.equals(raw?.trim(), ignoreCase = true) } ?: WIFI_ONLY
    }
}

@Serializable
enum class AdPlacement(val wireValue: String) {
    @SerialName("feed")
    FEED("feed"),

    @SerialName("sidebar")
    SIDEBAR("sidebar"),

    @SerialName("shop")
    SHOP("shop"),

    @SerialName("search")
    SEARCH("search"),

    @SerialName("article")
    ARTICLE("article"),
}

@Serializable
enum class AdLayout(val wireValue: String) {
    @SerialName("card")
    CARD("card"),

    @SerialName("banner")
    BANNER("banner"),

    @SerialName("compact")
    COMPACT("compact"),

    @SerialName("native")
    NATIVE("native"),

    @SerialName("spotlight")
    SPOTLIGHT("spotlight"),

    @SerialName("inline_article")
    INLINE_ARTICLE("inline_article");

    companion object {
        @JvmStatic
        fun fromWire(raw: String?): AdLayout =
            entries.firstOrNull { it.wireValue.equals(raw?.trim(), ignoreCase = true) } ?: CARD
    }
}

@Serializable
enum class AdEventKind(val wireValue: String) {
    @SerialName("impression")
    IMPRESSION("impression"),

    @SerialName("click")
    CLICK("click"),
}

@Serializable
data class ServedAdModel(
    @SerialName("creative_id") val creativeId: String = "",
    @SerialName("campaign_id") val campaignId: String = "",
    val headline: String = "",
    val body: String = "",
    @SerialName("image_url") val imageUrl: String = "",
    @SerialName("thumb_url") val thumbUrl: String = "",
    @SerialName("image_alt") val imageAlt: String = "",
    @SerialName("cta_label") val ctaLabel: String = "",
    @SerialName("target_url") val targetUrl: String = "",
    val placement: String = "feed",
    val layout: String = "card",
    @SerialName("accent_color") val accentColor: String = "",
    @SerialName("badge_label") val badgeLabel: String = "",
    @SerialName("match_reason") val matchReason: String = "",
    @SerialName("why_shown") val whyShown: String = "",
    @SerialName("quality_score") val qualityScore: Int = 75,
    @SerialName("effective_ecpm") val effectiveEcpm: Int = 0,
    @SerialName("is_fallback") val isFallback: Boolean = false,
    val objective: String = "traffic",
    @SerialName("secondary_cta_label") val secondaryCtaLabel: String = "",
    @SerialName("secondary_cta_url") val secondaryCtaUrl: String = "",
    @SerialName("advertiser_name") val advertiserName: String = "",
    @SerialName("verified_advertiser") val verifiedAdvertiser: Boolean = false,
    @SerialName("sponsored_sublabel") val sponsoredSublabel: String = "",
)

object AdSafetyValidator {
    private val HEX_COLOR = Regex("^#[0-9a-fA-F]{6}$")

    @JvmStatic
    fun isSafeTargetUrl(raw: String?): Boolean {
        val trimmed = raw?.trim().orEmpty()
        return trimmed.startsWith("https://") && trimmed.length in 12..500 && !trimmed.contains(' ')
    }

    @JvmStatic
    fun sanitizeHexColor(raw: String?): String? {
        val trimmed = raw?.trim().orEmpty()
        return trimmed.takeIf { HEX_COLOR.matches(it) }
    }
}