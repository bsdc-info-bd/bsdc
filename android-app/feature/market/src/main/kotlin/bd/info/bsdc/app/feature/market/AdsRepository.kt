package bd.info.bsdc.app.feature.market

import bd.info.bsdc.app.core.network.SupabaseRestClient
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/**
 * Advertiser dashboard client. These RPCs (migrations 0022 and 0023) belong to the ads
 * system, which is separate from the retired open store. Money is in poisha; display it in taka.
 */
class AdsRepository(
    private val supabase: SupabaseRestClient,
) {
    suspend fun fetchWalletBalance(): Result<Long> = withContext(Dispatchers.IO) {
        runCatching {
            supabase.rpcText("ad_wallet_balance", requireAuth = true).trim().toLongOrNull() ?: 0L
        }
    }

    suspend fun fetchCampaigns(limit: Int = 50): Result<List<AdCampaignDto>> = withContext(Dispatchers.IO) {
        runCatching {
            val raw = supabase.rpcText(
                "my_campaigns",
                params = buildJsonObject { put("p_limit", limit) },
                requireAuth = true,
            )
            supabase.decode<List<AdCampaignDto>>(raw)
        }
    }

    suspend fun setCampaignPaused(campaignId: String, paused: Boolean): Result<Unit> = withContext(Dispatchers.IO) {
        runCatching {
            supabase.rpcText(
                "set_campaign_paused",
                params = buildJsonObject {
                    put("p_campaign_id", campaignId)
                    put("p_paused", paused)
                },
                requireAuth = true,
            )
            Unit
        }
    }

    /** Self-service campaigns and bKash payments (0101). Every call is an RPC that checks the caller itself. */
    suspend fun fetchPaymentInstructions(): Result<AdPaymentInstructionsDto> =
        withContext(Dispatchers.IO) {
            runCatching {
                supabase.decode<AdPaymentInstructionsDto>(
                    supabase.rpcText("ad_payment_instructions", requireAuth = true),
                )
            }
        }

    /** Builds a draft with its creative and returns the new campaign id. */
    suspend fun createCampaign(payload: JsonObject): Result<String> = withContext(Dispatchers.IO) {
        runCatching {
            val raw = supabase.rpcText(
                "ad_create_campaign",
                params = buildJsonObject { put("p", payload) },
                requireAuth = true,
            )
            val id = supabase.decode<AdCreatedDto>(raw).campaignId
            check(id.isNotBlank()) { "ads/no-campaign-id" }
            id
        }
    }

    suspend fun submitPayment(
        campaignId: String,
        sender: String,
        account: String,
        txn: String,
    ): Result<Unit> = withContext(Dispatchers.IO) {
        runCatching {
            supabase.rpcText(
                "ad_submit_payment",
                params = buildJsonObject {
                    put("p_campaign_id", campaignId)
                    put("p_sender", sender)
                    put("p_account", account.trim())
                    put("p_txn", txn.trim())
                },
                requireAuth = true,
            )
            Unit
        }
    }

    suspend fun fetchPaymentRequests(limit: Int = 30): Result<List<AdPaymentRequestDto>> =
        withContext(Dispatchers.IO) {
            runCatching {
                supabase.decode<List<AdPaymentRequestDto>>(
                    supabase.rpcText(
                        "ad_my_payment_requests",
                        params = buildJsonObject { put("p_limit", limit) },
                        requireAuth = true,
                    ),
                )
            }
        }

    suspend fun sendForReview(campaignId: String): Result<Unit> = withContext(Dispatchers.IO) {
        runCatching {
            supabase.rpcText(
                "ad_owner_submit_campaign",
                params = buildJsonObject { put("p_campaign_id", campaignId) },
                requireAuth = true,
            )
            Unit
        }
    }

    /** Fetches wallet ledger transactions (`ad_wallet_history` RPC; money in poisha). */
    suspend fun fetchWalletHistory(limit: Int = 60): Result<List<AdWalletEntryDto>> =
        withContext(Dispatchers.IO) {
            runCatching {
                val raw = supabase.rpcText(
                    functionName = "ad_wallet_history",
                    params = buildJsonObject { put("p_limit", limit.coerceIn(1, 200)) },
                    requireAuth = true,
                )
                supabase.decode<List<AdWalletEntryDto>>(raw)
            }
        }

    /** Lists all creatives attached to a campaign (`campaign_creatives` RPC). */
    suspend fun fetchCampaignCreatives(campaignId: String): Result<List<AdCreativeItemDto>> =
        withContext(Dispatchers.IO) {
            runCatching {
                val raw = supabase.rpcText(
                    functionName = "campaign_creatives",
                    params = buildJsonObject { put("p_campaign_id", campaignId.trim()) },
                    requireAuth = true,
                )
                supabase.decode<List<AdCreativeItemDto>>(raw)
            }
        }

    /** Updates copy & CTA on an existing campaign creative (`edit_campaign_creative` RPC). */
    suspend fun editCampaignCreative(
        creativeId: String,
        headline: String,
        body: String,
        ctaLabel: String,
    ): Result<String> = withContext(Dispatchers.IO) {
        runCatching {
            supabase.rpcText(
                functionName = "edit_campaign_creative",
                params = buildJsonObject {
                    put("p_creative_id", creativeId.trim())
                    put("p_headline", headline.trim())
                    put("p_body", body.trim())
                    put("p_cta_label", ctaLabel.trim())
                },
                requireAuth = true,
            ).trim().trim('"')
        }
    }

    /** Fetches daily impressions/clicks/spend series (`campaign_daily` RPC). */
    suspend fun fetchCampaignDaily(
        campaignId: String,
        days: Int = 14,
    ): Result<List<AdCampaignDayDto>> = withContext(Dispatchers.IO) {
        runCatching {
            val raw = supabase.rpcText(
                functionName = "campaign_daily",
                params = buildJsonObject {
                    put("p_campaign_id", campaignId.trim())
                    put("p_days", days.coerceIn(1, 90))
                },
                requireAuth = true,
            )
            supabase.decode<List<AdCampaignDayDto>>(raw)
        }
    }

    /**
     * Submits an off-app business advertising credit invoice/reference request
     * (`request_ad_credits` RPC). Physical/off-app B2B ad billing per Play Store policy.
     */
    suspend fun requestAdCredits(
        credits: Int,
        senderNumber: String,
        txnId: String,
    ): Result<Unit> = withContext(Dispatchers.IO) {
        runCatching {
            supabase.rpcText(
                functionName = "request_ad_credits",
                params = buildJsonObject {
                    put("p_credits", credits.coerceAtLeast(1))
                    put("p_sender_number", senderNumber.trim())
                    put("p_txn_id", txnId.trim())
                },
                requireAuth = true,
            )
            Unit
        }
    }

    /** Lists the advertiser's submitted ad credit review requests (`my_ad_credit_requests` RPC). */
    suspend fun fetchMyAdCreditRequests(limit: Int = 40): Result<List<AdCreditRequestDto>> =
        withContext(Dispatchers.IO) {
            runCatching {
                val raw = supabase.rpcText(
                    functionName = "my_ad_credit_requests",
                    params = buildJsonObject { put("p_limit", limit.coerceIn(1, 100)) },
                    requireAuth = true,
                ).trim()
                if (raw.startsWith("[")) {
                    supabase.decode<List<AdCreditRequestDto>>(raw)
                } else {
                    emptyList()
                }
            }
        }
}

/** One row of `ad_wallet_history()`. Amount is in poisha. */
@Serializable
data class AdWalletEntryDto(
    val id: String = "",
    val kind: String = "",
    val amount: Long = 0,
    val memo: String = "",
    val reference: String = "",
    @SerialName("created_at") val createdAt: String = "",
)

/** One row of `campaign_creatives()`. */
@Serializable
data class AdCreativeItemDto(
    val id: String = "",
    val placement: String = "feed",
    val headline: String = "",
    val body: String = "",
    @SerialName("image_url") val imageUrl: String = "",
    @SerialName("cta_label") val ctaLabel: String = "",
    @SerialName("target_url") val targetUrl: String = "",
    @SerialName("is_enabled") val isEnabled: Boolean = true,
    val impressions: Int = 0,
    val clicks: Int = 0,
)

/** One row of `campaign_daily()`. Spend is in poisha. */
@Serializable
data class AdCampaignDayDto(
    val day: String = "",
    val impressions: Int = 0,
    val clicks: Int = 0,
    val spend: Long = 0,
)

/** One row of `my_ad_credit_requests()`. */
@Serializable
data class AdCreditRequestDto(
    val id: String = "",
    val credits: Int = 0,
    @SerialName("amount_bdt") val amountBdt: Long = 0,
    @SerialName("sender_number") val senderNumber: String = "",
    @SerialName("txn_id") val txnId: String = "",
    val status: String = "pending",
    @SerialName("review_note") val reviewNote: String = "",
    @SerialName("created_at") val createdAt: String = "",
)

/** One row of my_campaigns(). Names mirror the database columns; money is in poisha. */
@Serializable
data class AdCampaignDto(
    val id: String,
    val name: String,
    val status: String = "draft",
    val pricing: String = "cpm",
    val bid: Long = 0,
    @SerialName("total_budget") val totalBudget: Long = 0,
    @SerialName("daily_budget") val dailyBudget: Long = 0,
    val spent: Long = 0,
    @SerialName("starts_at") val startsAt: String? = null,
    @SerialName("ends_at") val endsAt: String? = null,
    @SerialName("review_note") val reviewNote: String = "",
    @SerialName("creative_count") val creativeCount: Int = 0,
    val impressions: Int = 0,
    val clicks: Int = 0,
    @SerialName("spend_today") val spendToday: Long = 0,
)
