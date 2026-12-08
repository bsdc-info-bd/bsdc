package bd.info.bsdc.app.feature.market

import bd.info.bsdc.app.core.network.SupabaseRestClient
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonArray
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

    /** Submits viewer negative feedback (`ad_submit_feedback`, migration 0207). */
    suspend fun submitFeedback(
        creativeId: String,
        reason: String = "hide",
    ): Result<Boolean> = withContext(Dispatchers.IO) {
        runCatching {
            val raw = supabase.rpcText(
                functionName = "ad_submit_feedback",
                params = buildJsonObject {
                    put("p_creative_id", creativeId.trim())
                    put("p_reason", reason.trim().ifEmpty { "hide" })
                },
                requireAuth = true,
            )
            raw.trim().equals("true", ignoreCase = true)
        }
    }

    /** Live delivery health diagnostics for a campaign (`ad_delivery_diagnostics`, migration 0207). */
    suspend fun fetchDeliveryDiagnostics(
        campaignId: String,
    ): Result<AdDeliveryDiagnosticsDto> = withContext(Dispatchers.IO) {
        runCatching {
            val raw = supabase.rpcText(
                functionName = "ad_delivery_diagnostics",
                params = buildJsonObject { put("p_campaign_id", campaignId.trim()) },
                requireAuth = true,
            )
            supabase.decode<AdDeliveryDiagnosticsDto>(raw)
        }
    }

    /** Updates live algorithmic delivery & targeting settings (`ad_update_campaign_settings`, migration 0207). */
    suspend fun updateCampaignSettings(
        campaignId: String,
        patch: JsonObject,
    ): Result<Unit> = withContext(Dispatchers.IO) {
        runCatching {
            supabase.rpcText(
                functionName = "ad_update_campaign_settings",
                params = buildJsonObject {
                    put("p_campaign_id", campaignId.trim())
                    put("p", patch)
                },
                requireAuth = true,
            )
            Unit
        }
    }

    /** Live auction reach, win-rate & recommended bid estimator (`ad_estimate_reach`, migration 0207). */
    suspend fun estimateReach(
        placement: String = "feed",
        autoPlacements: Boolean = true,
        platforms: List<String> = listOf("web", "android"),
        language: String = "any",
        cities: List<String> = emptyList(),
        topics: List<String> = emptyList(),
        pricing: String = "cpc",
        bidPoisha: Int = 200,
        dailyBudgetPoisha: Int = 10000,
    ): Result<AdReachEstimateDto> = withContext(Dispatchers.IO) {
        runCatching {
            val raw = supabase.rpcText(
                functionName = "ad_estimate_reach",
                params = buildJsonObject {
                    put("p_placement", placement)
                    put("p_auto_placements", autoPlacements)
                    put("p_platforms", buildJsonArray { platforms.forEach { add(it) } })
                    put("p_language", language)
                    put("p_cities", buildJsonArray { cities.forEach { add(it) } })
                    put("p_topics", buildJsonArray { topics.forEach { add(it) } })
                    put("p_pricing", pricing)
                    put("p_bid", bidPoisha.coerceAtLeast(100))
                    put("p_daily_budget", dailyBudgetPoisha.coerceAtLeast(0))
                },
                requireAuth = true,
            )
            supabase.decode<AdReachEstimateDto>(raw)
        }
    }
}

@Serializable
data class AdDiagnosticCheckDto(
    val code: String = "",
    val level: String = "warn",
    val label: String = "",
)

@Serializable
data class AdDeliveryDiagnosticsDto(
    @SerialName("campaign_id") val campaignId: String = "",
    @SerialName("health_score") val healthScore: Int = 0,
    @SerialName("status_verdict") val statusVerdict: String = "pending",
    val objective: String = "traffic",
    @SerialName("bidding_strategy") val biddingStrategy: String = "auto_ecpm",
    @SerialName("pacing_mode") val pacingMode: String = "even",
    @SerialName("pacing_multiplier") val pacingMultiplier: Double = 1.0,
    @SerialName("auto_placements") val autoPlacements: Boolean = false,
    @SerialName("freq_cap_daily") val freqCapDaily: Int = 8,
    @SerialName("ab_rotation") val abRotation: String = "bandit",
    @SerialName("daypart_hours") val daypartHours: List<Int> = emptyList(),
    @SerialName("utm_campaign") val utmCampaign: String = "",
    @SerialName("target_language") val targetLanguage: String = "any",
    @SerialName("target_cities") val targetCities: List<String> = emptyList(),
    @SerialName("target_topics") val targetTopics: List<String> = emptyList(),
    @SerialName("covered_placements") val coveredPlacements: List<String> = emptyList(),
    @SerialName("covered_platforms") val coveredPlatforms: List<String> = emptyList(),
    @SerialName("enabled_creatives") val enabledCreatives: Int = 0,
    @SerialName("total_creatives") val totalCreatives: Int = 0,
    @SerialName("avg_quality_score") val avgQualityScore: Int = 75,
    @SerialName("predicted_ctr_bps") val predictedCtrBps: Int = 140,
    @SerialName("effective_ecpm_poisha") val effectiveEcpmPoisha: Int = 0,
    @SerialName("wallet_balance_poisha") val walletBalancePoisha: Long = 0,
    @SerialName("budget_remaining_poisha") val budgetRemainingPoisha: Long = 0,
    @SerialName("spend_today_poisha") val spendTodayPoisha: Long = 0,
    @SerialName("impressions_24h") val impressions24h: Long = 0,
    @SerialName("clicks_24h") val clicks24h: Long = 0,
    @SerialName("hides_total") val hidesTotal: Long = 0,
    @SerialName("spam_rejections_24h") val spamRejections24h: Long = 0,
    val checks: List<AdDiagnosticCheckDto> = emptyList(),
    val recommendations: List<String> = emptyList(),
)

@Serializable
data class AdReachEstimateDto(
    @SerialName("audience_band") val audienceBand: String = "balanced",
    val competition: String = "low",
    @SerialName("active_competitors") val activeCompetitors: Int = 0,
    @SerialName("win_rate_pct") val winRatePct: Int = 50,
    @SerialName("predicted_ctr_bps") val predictedCtrBps: Int = 140,
    @SerialName("your_ecpm_poisha") val yourEcpmPoisha: Int = 0,
    @SerialName("median_ecpm_poisha") val medianEcpmPoisha: Int = 2400,
    @SerialName("recommended_bid_min_poisha") val recommendedBidMinPoisha: Int = 150,
    @SerialName("recommended_bid_max_poisha") val recommendedBidMaxPoisha: Int = 400,
    @SerialName("est_daily_impressions_low") val estDailyImpressionsLow: Int = 0,
    @SerialName("est_daily_impressions_high") val estDailyImpressionsHigh: Int = 0,
    @SerialName("est_daily_clicks_low") val estDailyClicksLow: Int = 0,
    @SerialName("est_daily_clicks_high") val estDailyClicksHigh: Int = 0,
)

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
