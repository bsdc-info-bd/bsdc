package bd.info.bsdc.app.feature.badge

import bd.info.bsdc.app.core.network.SupabaseRestClient
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/**
 * Client for the paid verification badge (badge_* RPCs, migration 0208).
 *
 * Every rule that matters lives on the server: which plan costs what, whether a
 * transaction ID has already been spent, whether a member may review their own
 * request, and how long an approval grants. This layer shapes requests and
 * decodes replies, and it never sends a price — the amount comes back from the
 * function that looked the plan up, so a modified client cannot buy a year for
 * one poisha.
 *
 * Nothing here selects from `badge_applications`. That table holds NID numbers
 * and document photographs and its row policy denies every caller, so a direct
 * select would answer with an empty list rather than an error.
 */
class BadgeRepository(
    private val supabase: SupabaseRestClient,
) {

    /**
     * The plan ladder. Readable signed out, because a member who cannot see the
     * price before signing in cannot decide to pay it.
     */
    suspend fun fetchPlans(): Result<List<BadgePlanDto>> = call {
        supabase.decode<List<BadgePlanDto>>(
            rpc("badge_list_plans", buildJsonObject { }, requireAuth = false),
        )
    }

    /** The shared bKash number and the monthly price, read before committing. */
    suspend fun fetchInstructions(): Result<BadgeInstructionsDto> = call {
        supabase.decode<BadgeInstructionsDto>(rpc("badge_instructions", buildJsonObject { }))
    }

    /**
     * Submits a payment proof for review. A duplicate transaction ID and a
     * second request while one is pending both come back as failures, and the
     * caller is expected to show the reason rather than retry.
     */
    suspend fun submitApplication(payload: BadgeApplicationPayload): Result<BadgeSubmitResultDto> = call {
        supabase.decode<BadgeSubmitResultDto>(
            rpc(
                "badge_submit_application",
                buildJsonObject {
                    put(
                        "p",
                        buildJsonObject {
                            put("plan_id", payload.plan_id)
                            put("full_name", payload.full_name)
                            put("nid_number", payload.nid_number)
                            put("date_of_birth", payload.date_of_birth)
                            put("phone_number", payload.phone_number)
                            put("address", payload.address)
                            put("occupation", payload.occupation)
                            put("note_to_reviewer", payload.note_to_reviewer)
                            put("sender_number", payload.sender_number)
                            put("account_holder", payload.account_holder)
                            put("txn_id", payload.txn_id)
                            put("nid_front_url", payload.nid_front_url)
                            put("nid_back_url", payload.nid_back_url)
                        },
                    )
                },
            ),
        )
    }

    /** The member's own requests, newest first. */
    suspend fun fetchMyApplications(limit: Int = 30): Result<List<BadgeApplicationDto>> = call {
        supabase.decode<List<BadgeApplicationDto>>(
            rpc("badge_my_applications", buildJsonObject { put("p_limit", limit.coerceIn(1, 100)) }),
        )
    }

    /** How much cover is left, and what it has cost over the member's lifetime. */
    suspend fun fetchMyStatus(): Result<BadgeStatusDto> = call {
        supabase.decode<BadgeStatusDto>(rpc("badge_my_status", buildJsonObject { }))
    }

    /**
     * The detailed metrics the badge pays for. Fails for a member without the
     * badge — the function raises rather than returning zeros — so the caller
     * shows the offer instead of an empty chart.
     */
    suspend fun fetchMyAnalytics(): Result<BadgeAnalyticsDto> = call {
        supabase.decode<BadgeAnalyticsDto>(rpc("badge_my_analytics", buildJsonObject { }))
    }

    /**
     * The staff queue, oldest first so review is first-in-first-out. Needs
     * `badge.review`; without it this fails rather than answering empty.
     */
    suspend fun fetchAdminQueue(
        status: String = QUEUE_PENDING,
        limit: Int = 50,
    ): Result<List<BadgeQueueItemDto>> = call {
        supabase.decode<List<BadgeQueueItemDto>>(
            rpc(
                "badge_admin_list_applications",
                buildJsonObject {
                    put("p_status", status)
                    put("p_limit", limit.coerceIn(1, 200))
                },
            ),
        )
    }

    /**
     * Approves or rejects one request. Approving grants exactly the term that
     * was bought, extending from the current expiry when the member is already
     * covered, so paying early never forfeits days they had left.
     */
    suspend fun decideApplication(
        applicationId: String,
        approve: Boolean,
        note: String = "",
    ): Result<BadgeDecisionDto> = call {
        supabase.decode<BadgeDecisionDto>(
            rpc(
                "badge_admin_decide_application",
                buildJsonObject {
                    put("p_application_id", applicationId)
                    put("p_decision", if (approve) DECISION_APPROVE else DECISION_REJECT)
                    put("p_note", note.trim())
                },
            ),
        )
    }

    /** Demand, revenue and who is about to lapse, in integer poisha. */
    suspend fun fetchAdminStats(): Result<BadgeAdminStatsDto> = call {
        supabase.decode<BadgeAdminStatsDto>(rpc("badge_admin_stats", buildJsonObject { }))
    }

    private suspend fun rpc(
        name: String,
        params: JsonObject,
        requireAuth: Boolean = true,
    ): String = supabase.rpcText(name, params = params, requireAuth = requireAuth)

    private suspend fun <T> call(block: suspend () -> T): Result<T> =
        withContext(Dispatchers.IO) {
            runCatching { block() }
        }

    companion object {
        /** Queue filters. `all` is a real filter in SQL, not an unmatched status. */
        const val QUEUE_PENDING = "pending"
        const val QUEUE_APPROVED = "approved"
        const val QUEUE_REJECTED = "rejected"
        const val QUEUE_ALL = "all"

        /** The only two decisions the server accepts. */
        const val DECISION_APPROVE = "approve"
        const val DECISION_REJECT = "reject"
    }
}
