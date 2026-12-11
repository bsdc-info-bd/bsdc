package bd.info.bsdc.app.feature.badge

import kotlinx.serialization.Serializable

/**
 * The wire shapes of the nine badge functions in migration 0208.
 *
 * These are the objects the database actually returned when the whole
 * migration set was replayed into a real Postgres, transcribed rather than
 * imagined: a field renamed in SQL shows up here as a default value, which is
 * why every field carries one. The shared JSON reader coerces an explicit null
 * to that default, so a counter the database left null renders as 0 instead of
 * crashing a decoder mid-screen.
 *
 * Property names stay snake_case on purpose, matching the marketplace DTOs, so
 * a reader can grep one name and find it in both the SQL and the client.
 */

/** One rung of the ladder: what a term costs, and what it claims to save. */
@Serializable
data class BadgePlanDto(
    val id: String = "",
    val sort: Int = 0,
    val months: Int = 0,
    val price_poisha: Long = 0,
    val list_price_poisha: Long = 0,
    val per_month_poisha: Long = 0,
    val saved_poisha: Long = 0,
    val label_en: String = "",
    val label_bn: String = "",
    val perk_en: String = "",
    val perk_bn: String = "",
    val badge_en: String = "Verified",
    val badge_bn: String = "যাচাইকৃত",
)

/** The shared bKash number and the monthly price, read before committing. */
@Serializable
data class BadgeInstructionsDto(
    val bikash_number: String = "",
    val monthly_price_poisha: Long = 0,
    val monthly_list_price_poisha: Long = 0,
    val already_verified: Boolean = false,
    val has_pending_request: Boolean = false,
    val verified_until: String? = null,
)

/** The receipt handed back the moment a payment proof is submitted. */
@Serializable
data class BadgeSubmitResultDto(
    val application_id: String = "",
    val status: String = "pending",
    val amount_poisha: Long = 0,
    val months: Int = 0,
)

/**
 * One of the member's own requests. Carries no NID number: the member already
 * has it, and the function deliberately does not return it.
 */
@Serializable
data class BadgeApplicationDto(
    val id: String = "",
    val plan_id: String = "",
    val months: Int = 0,
    val amount_poisha: Long = 0,
    val status: String = "pending",
    val txn_id: String = "",
    val sender_number: String = "",
    val account_holder: String = "",
    val label_en: String = "",
    val label_bn: String = "",
    val badge_en: String = "Verified",
    val badge_bn: String = "যাচাইকৃত",
    val review_note: String = "",
    val created_at: String = "",
    val decided_at: String? = null,
    val active_from: String? = null,
    val active_until: String? = null,
)

/**
 * A row in the staff queue. This is the only place the NID number and the
 * document photographs exist on a client, and the table behind it denies every
 * direct read, so this arrives through `badge_admin_list_applications` alone.
 */
@Serializable
data class BadgeQueueItemDto(
    val id: String = "",
    val owner_uid: String = "",
    val username: String = "",
    val display_name: String = "",
    val avatar_url: String = "",
    val plan_id: String = "",
    val months: Int = 0,
    val amount_poisha: Long = 0,
    val status: String = "pending",
    val full_name: String = "",
    val nid_number: String = "",
    val date_of_birth: String = "",
    val nid_front_url: String = "",
    val nid_back_url: String = "",
    val phone_number: String = "",
    val address: String = "",
    val occupation: String = "",
    val note_to_reviewer: String = "",
    val sender_number: String = "",
    val account_holder: String = "",
    val txn_id: String = "",
    val review_note: String = "",
    val created_at: String = "",
    val decided_at: String? = null,
    val decided_by: String? = null,
    val active_from: String? = null,
    val active_until: String? = null,
    /** Set when the member is already covered, so a renewal is visibly a renewal. */
    val currently_verified_until: String? = null,
)

/** The badge as the member sees it: cover left, and what it has cost. */
@Serializable
data class BadgeStatusDto(
    val is_verified: Boolean = false,
    val verified_until: String? = null,
    val verified_since: String? = null,
    val days_remaining: Int = 0,
    val renewal_due: Boolean = false,
    val has_pending_request: Boolean = false,
    val lifetime_months: Int = 0,
    val lifetime_poisha: Long = 0,
)

/** A window over the member's published posts. */
@Serializable
data class BadgeReachDto(
    val views: Long = 0,
    val likes: Long = 0,
    val comments: Long = 0,
    val posts: Long = 0,
)

/** One of the member's best posts, with the score that ranked it. */
@Serializable
data class BadgeTopPostDto(
    val id: String = "",
    val slug: String = "",
    val title: String = "",
    val views_count: Long = 0,
    val likes_count: Long = 0,
    val comments_count: Long = 0,
    val published_at: String? = null,
    val score: Long = 0,
)

/**
 * The detailed metrics the badge pays for. A member without the badge never
 * receives this at all — the function raises instead of returning zeros — so a
 * failure here is the offer screen, not an empty chart.
 */
@Serializable
data class BadgeAnalyticsDto(
    val followers: Long = 0,
    val following: Long = 0,
    val posts: Long = 0,
    val reputation: Long = 0,
    val reach: BadgeReachDto = BadgeReachDto(),
    val last_30_days: BadgeReachDto = BadgeReachDto(),
    val top_posts: List<BadgeTopPostDto> = emptyList(),
)

/** Demand and revenue for one plan. */
@Serializable
data class BadgePlanStatDto(
    val plan_id: String = "",
    val requests: Long = 0,
    val approved: Long = 0,
    val revenue_poisha: Long = 0,
)

/** The staff overview: the queue, the money, and who is about to lapse. */
@Serializable
data class BadgeAdminStatsDto(
    val pending: Long = 0,
    val approved: Long = 0,
    val rejected: Long = 0,
    val active_now: Long = 0,
    val expired: Long = 0,
    val expiring_in_7_days: Long = 0,
    val pending_poisha: Long = 0,
    val revenue_poisha: Long = 0,
    val by_plan: List<BadgePlanStatDto> = emptyList(),
)

/** What a decision did. Only an approval carries the term it granted. */
@Serializable
data class BadgeDecisionDto(
    val application_id: String = "",
    val status: String = "pending",
    val active_from: String? = null,
    val active_until: String? = null,
)

/** The body `badge_submit_application` expects. No price: the plan decides it. */
@Serializable
data class BadgeApplicationPayload(
    val plan_id: String,
    val full_name: String,
    val nid_number: String,
    val date_of_birth: String = "",
    val phone_number: String,
    val address: String = "",
    val occupation: String = "",
    val note_to_reviewer: String = "",
    val sender_number: String,
    val account_holder: String,
    val txn_id: String,
    val nid_front_url: String = "",
    val nid_back_url: String = "",
)
