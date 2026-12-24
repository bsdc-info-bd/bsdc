package bd.info.bsdc.app.feature.discover

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/** The five ranking dimensions exposed by public.leaderboard. */
enum class AchievementSort(val wireValue: String) {
    REPUTATION("reputation"),
    BADGES("badges"),
    POSTS("posts"),
    COMMENTS("comments"),
    FOLLOWERS("followers"),
}

/** The three time windows accepted by public.leaderboard. */
enum class AchievementWindow(val wireValue: String) {
    ALL("all"),
    MONTH("month"),
    WEEK("week"),
}

/**
 * One row of public.achievement_badges.
 *
 * Defaults are deliberate: PostgREST can return a nullable embedded value or a
 * missing optional column while a migration is rolling out. A malformed row
 * should degrade to a readable fallback, never take down the whole catalog.
 */
@Serializable
data class AchievementBadgeDto(
    val slug: String = "",
    val name: String = "",
    val tagline: String = "",
    val category: String = "quality",
    val tier: String = "common",
    val glyph: String = "★",
    val gradient: String = "emerald",
    val criteria: String = "",
    val description: String = "",
    @SerialName("how_to_earn") val howToEarn: List<String> = emptyList(),
    val trivia: List<String> = emptyList(),
    val related: List<String> = emptyList(),
    @SerialName("requirement_key") val requirementKey: String? = null,
    @SerialName("requirement_value") val requirementValue: Int? = null,
    @SerialName("requirement_tags") val requirementTags: List<String> = emptyList(),
    @SerialName("holders_count") val holdersCount: Int = 0,
    @SerialName("is_active") val isActive: Boolean = true,
    @SerialName("sort_order") val sortOrder: Int = 0,
    @SerialName("created_at") val createdAt: String = "",
)

/** A grant row from public.member_badges, before its catalog row is joined. */
@Serializable
data class MemberBadgeDto(
    val uid: String = "",
    @SerialName("badge_slug") val badgeSlug: String = "",
    @SerialName("awarded_at") val awardedAt: String = "",
)

/** One leaderboard row, with bigint counters kept as Long on Android. */
@Serializable
data class LeaderboardRowDto(
    val rank: Int = 0,
    val uid: String = "",
    val username: String? = null,
    @SerialName("display_name") val displayName: String = "",
    @SerialName("avatar_url") val avatarUrl: String = "",
    val reputation: Int = 0,
    @SerialName("badge_count") val badgeCount: Long = 0,
    @SerialName("posts_count") val postsCount: Long = 0,
    @SerialName("comments_count") val commentsCount: Long = 0,
    @SerialName("followers_count") val followersCount: Long = 0,
)

/** A tag used by the public weekly digest. */
@Serializable
data class AchievementTagDto(
    val slug: String = "",
    @SerialName("label_en") val labelEn: String = "",
    @SerialName("label_bn") val labelBn: String = "",
    @SerialName("posts_count") val postsCount: Int = 0,
)

/** A member award joined to its catalog row, ready for a profile wall. */
data class MemberAchievementBadge(
    val badgeSlug: String,
    val awardedAt: String,
    val badge: AchievementBadgeDto,
)

/** A public holder with the profile fields needed by the detail screen. */
data class AchievementHolder(
    val uid: String,
    val awardedAt: String,
    val username: String?,
    val displayName: String,
    val avatarUrl: String,
)

/** One newest-first award on the public digest. */
data class RecentAchievementAward(
    val uid: String,
    val badgeSlug: String,
    val awardedAt: String,
    val badge: AchievementBadgeDto,
    val username: String?,
    val displayName: String,
    val avatarUrl: String,
)
