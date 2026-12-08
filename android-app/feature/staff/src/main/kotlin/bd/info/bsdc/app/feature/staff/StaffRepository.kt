package bd.info.bsdc.app.feature.staff

import bd.info.bsdc.app.core.network.BsdcPlatformApi
import bd.info.bsdc.app.core.network.SupabaseRestClient
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put

/**
 * Strictly server-verified repository backing Android `:feature:staff`.
 *
 * Covers all 34 in-app staff/admin RPCs present in `main-site/src` with exact Postgres
 * parameter names. Every destructive mutation enforces a mandatory reason (`>= 5` chars,
 * matching `corporate-kit/src/domain/reason.ts`) before hitting Postgres RLS, and Postgres
 * re-verifies `my_role()` / `my_permissions()` on every single invocation.
 */
class StaffRepository(
    private val supabase: SupabaseRestClient,
    private val platformApi: BsdcPlatformApi,
    private val json: Json = Json {
        ignoreUnknownKeys = true
        isLenient = true
        coerceInputValues = true
    },
) {

    // ── Authority & Bootstrap ────────────────────────────────────────────────

    suspend fun loadAuthority(): Result<StaffAuthority> = runCatching {
        val role = platformApi.fetchMyRole()
        if (!role.isStaffRole()) {
            return@runCatching StaffAuthority(role = role, permissions = emptySet())
        }
        val perms = fetchMyPermissions().getOrDefault(emptySet())
        StaffAuthority(role = role, permissions = perms)
    }

    suspend fun fetchMyPermissions(): Result<Set<String>> = runCatching {
        val raw = supabase.rpcText("my_permissions", requireAuth = true)
        val parsed = json.parseToJsonElement(raw)
        if (parsed is JsonArray) {
            parsed.mapNotNull { (it as? JsonPrimitive)?.content?.takeIf(String::isNotBlank) }.toSet()
        } else {
            emptySet()
        }
    }

    suspend fun claimBootstrapRole(): Result<String> = runCatching {
        supabase.rpcText("claim_bootstrap_role", requireAuth = true).trim().trim('"')
    }

    // ── Overview & Audit ─────────────────────────────────────────────────────

    suspend fun fetchOverview(): Result<StaffOverviewDto> = runCatching {
        val raw = supabase.rpcText("admin_overview", requireAuth = true)
        val el = json.parseToJsonElement(raw)
        val obj = when (el) {
            is JsonArray -> el.firstOrNull()?.jsonObject
            is JsonObject -> el
            else -> null
        } ?: return@runCatching StaffOverviewDto(rawSummary = raw.take(240))
        StaffOverviewDto(
            totalUsers = obj.longAny("members_total", "total_users", "members", "users_count"),
            totalPosts = obj.longAny("posts_total", "total_posts", "posts", "posts_count"),
            openReports = obj.longAny("open_reports", "pending_reports", "reports_open"),
            pendingShops = obj.longAny("shops_pending", "pending_shops", "pending_applications"),
            pendingAdCredits = obj.longAny("pending_ad_credits", "campaigns_pending", "pending_credit_requests"),
            activeCampaigns = obj.longAny("active_campaigns", "live_campaigns", "campaigns_pending"),
            rawSummary = obj.entries.take(8).joinToString(" · ") { "${it.key}: ${it.value.asText()}" },
        )
    }

    suspend fun fetchAudit(limit: Int = 50): Result<List<StaffAuditRowDto>> = runCatching {
        val raw = supabase.rpcText(
            "admin_audit",
            params = buildJsonObject { put("p_limit", limit.coerceIn(1, 200)) },
            requireAuth = true,
        )
        raw.asObjectList(json).map { obj ->
            StaffAuditRowDto(
                id = obj.str("id"),
                actorUid = obj.strAny("actor_uid", "actor", "staff_uid"),
                action = obj.strAny("action", "event"),
                targetType = obj.strAny("target_type", "subject_type"),
                targetId = obj.strAny("target_id", "subject_id"),
                reason = obj.strAny("reason", "note", "details"),
                createdAt = obj.str("created_at"),
            )
        }
    }

    // ── Moderation Queue ─────────────────────────────────────────────────────

    suspend fun fetchModerationQueue(
        status: String = "open",
        limit: Int = 40,
    ): Result<List<StaffModerationRowDto>> = runCatching {
        val raw = supabase.rpcText(
            "moderation_queue",
            params = buildJsonObject {
                put("p_status", status)
                put("p_limit", limit.coerceIn(1, 100))
            },
            requireAuth = true,
        )
        raw.asObjectList(json).map { obj ->
            StaffModerationRowDto(
                id = obj.str("id"),
                subjectType = obj.str("subject_type"),
                subjectId = obj.str("subject_id"),
                reason = obj.str("reason"),
                details = obj.str("details"),
                status = obj.str("status").ifBlank { status },
                assignedTo = obj.str("assigned_to").ifBlank { null },
                createdAt = obj.str("created_at"),
            )
        }
    }

    suspend fun claimReport(reportId: String): Result<String> = runCatching {
        supabase.rpcText(
            "claim_report",
            params = buildJsonObject { put("p_report_id", reportId.trim()) },
            requireAuth = true,
        )
    }

    suspend fun resolveReport(
        reportId: String,
        action: String,
        reason: String,
    ): Result<String> = runCatching {
        val cleanReason = requireReason(reason)
        supabase.rpcText(
            "resolve_report",
            params = buildJsonObject {
                put("p_report_id", reportId.trim())
                put("p_action", action.trim())
                put("p_reason", cleanReason)
            },
            requireAuth = true,
        )
    }

    // ── People & Enforcement ─────────────────────────────────────────────────

    suspend fun searchPeople(
        search: String = "",
        limit: Int = 40,
    ): Result<List<StaffPersonRowDto>> = runCatching {
        val raw = supabase.rpcText(
            "admin_people",
            params = buildJsonObject {
                if (search.isNotBlank()) put("p_search", search.trim())
                put("p_limit", limit.coerceIn(1, 100))
            },
            requireAuth = true,
        )
        raw.asObjectList(json).map { obj ->
            StaffPersonRowDto(
                uid = obj.strAny("uid", "id"),
                username = obj.str("username"),
                displayName = obj.str("display_name"),
                role = obj.str("role").ifBlank { "member" },
                status = obj.str("status").ifBlank { "active" },
                createdAt = obj.str("created_at"),
            )
        }
    }

    suspend fun fetchPersonIpAddresses(uid: String): Result<List<StaffPersonIpDto>> = runCatching {
        val raw = supabase.rpcText(
            "admin_person_ip_addresses",
            params = buildJsonObject { put("p_uid", uid.trim()) },
            requireAuth = true,
        )
        raw.asObjectList(json).map { obj ->
            StaffPersonIpDto(
                ip = obj.strAny("ip", "ip_address"),
                lastSeenAt = obj.strAny("last_seen_at", "created_at"),
                isBanned = obj.bool("is_banned"),
            )
        }
    }

    suspend fun setUserRole(uid: String, role: String): Result<String> = runCatching {
        supabase.rpcText(
            "set_user_role",
            params = buildJsonObject {
                put("p_uid", uid.trim())
                put("p_role", role.trim().lowercase())
            },
            requireAuth = true,
        )
    }

    suspend fun setAccountStatus(
        uid: String,
        status: String,
        reason: String,
    ): Result<String> = runCatching {
        val cleanReason = requireReason(reason)
        supabase.rpcText(
            "set_account_status",
            params = buildJsonObject {
                put("p_uid", uid.trim())
                put("p_status", status.trim().lowercase())
                put("p_reason", cleanReason)
            },
            requireAuth = true,
        )
    }

    suspend fun permanentlyBanAccount(uid: String, reason: String): Result<String> = runCatching {
        val cleanReason = requireReason(reason)
        supabase.rpcText(
            "permanently_ban_account",
            params = buildJsonObject {
                put("p_uid", uid.trim())
                put("p_reason", cleanReason)
            },
            requireAuth = true,
        )
    }

    suspend fun permanentlyBanIp(ip: String, reason: String): Result<String> = runCatching {
        val cleanReason = requireReason(reason)
        supabase.rpcText(
            "permanently_ban_ip",
            params = buildJsonObject {
                put("p_ip", ip.trim())
                put("p_reason", cleanReason)
            },
            requireAuth = true,
        )
    }

    suspend fun revokePermanentIpBan(ip: String, reason: String): Result<String> = runCatching {
        val cleanReason = requireReason(reason)
        supabase.rpcText(
            "revoke_permanent_ip_ban",
            params = buildJsonObject {
                put("p_ip", ip.trim())
                put("p_reason", cleanReason)
            },
            requireAuth = true,
        )
    }

    // ── Marketplace Admin ────────────────────────────────────────────────────

    suspend fun listMarketApplications(
        status: String = "pending",
        limit: Int = 40,
    ): Result<List<StaffMarketApplicationDto>> = runCatching {
        val raw = supabase.rpcText(
            "mk_admin_list_applications",
            params = buildJsonObject {
                put("p_status", status)
                put("p_limit", limit.coerceIn(1, 100))
            },
            requireAuth = true,
        )
        raw.asObjectList(json).map { obj ->
            StaffMarketApplicationDto(
                id = obj.str("id"),
                name = obj.str("name"),
                slug = obj.str("slug"),
                vendorType = obj.str("vendor_type"),
                mobile = obj.str("mobile"),
                status = obj.str("status").ifBlank { status },
                createdAt = obj.str("created_at"),
            )
        }
    }

    suspend fun decideMarketApplication(
        applicationId: String,
        decision: String,
        note: String = "",
    ): Result<String> = runCatching {
        val cleanDecision = decision.trim().lowercase()
        val cleanNote = if (cleanDecision == "reject" || cleanDecision == "rejected") {
            requireReason(note)
        } else {
            note.trim()
        }
        supabase.rpcText(
            "mk_admin_decide_application",
            params = buildJsonObject {
                put("p_application_id", applicationId.trim())
                put("p_decision", cleanDecision)
                if (cleanNote.isNotEmpty()) put("p_note", cleanNote)
            },
            requireAuth = true,
        )
    }

    suspend fun listMarketCreditPurchases(
        status: String = "pending",
        limit: Int = 40,
    ): Result<List<StaffMarketCreditPurchaseDto>> = runCatching {
        val raw = supabase.rpcText(
            "mk_admin_list_credit_purchases",
            params = buildJsonObject {
                put("p_status", status)
                put("p_limit", limit.coerceIn(1, 100))
            },
            requireAuth = true,
        )
        raw.asObjectList(json).map { obj ->
            StaffMarketCreditPurchaseDto(
                id = obj.str("id"),
                vendorName = obj.strAny("vendor_name", "shop_name", "vendor_slug"),
                packageCode = obj.str("package_code"),
                orders = obj.int("orders"),
                pricePoisha = obj.longAny("price_poisha", "amount_poisha"),
                txnId = obj.str("txn_id"),
                status = obj.str("status").ifBlank { status },
                createdAt = obj.str("created_at"),
            )
        }
    }

    suspend fun decideMarketCreditPurchase(
        purchaseId: String,
        decision: String,
        note: String = "",
    ): Result<String> = runCatching {
        val cleanDecision = decision.trim().lowercase()
        val cleanNote = if (cleanDecision == "reject" || cleanDecision == "rejected") {
            requireReason(note)
        } else {
            note.trim()
        }
        supabase.rpcText(
            "mk_admin_decide_credit_purchase",
            params = buildJsonObject {
                put("p_purchase_id", purchaseId.trim())
                put("p_decision", cleanDecision)
                if (cleanNote.isNotEmpty()) put("p_note", cleanNote)
            },
            requireAuth = true,
        )
    }

    suspend fun listMarketPackages(): Result<List<StaffMarketPackageDto>> = runCatching {
        val raw = supabase.rpcText("mk_admin_list_packages", requireAuth = true)
        raw.asObjectList(json).map { obj ->
            StaffMarketPackageDto(
                code = obj.str("code"),
                orders = obj.int("orders"),
                pricePoisha = obj.longAny("price_poisha"),
                isActive = obj.bool("is_active", default = true),
            )
        }
    }

    suspend fun setMarketPackage(
        code: String,
        orders: Int,
        pricePoisha: Long,
        isActive: Boolean,
    ): Result<String> = runCatching {
        supabase.rpcText(
            "mk_admin_set_package",
            params = buildJsonObject {
                put("p_code", code.trim())
                put("p_orders", orders)
                put("p_price_poisha", pricePoisha)
                put("p_is_active", isActive)
            },
            requireAuth = true,
        )
    }

    suspend fun setMarketSetting(key: String, value: String): Result<String> = runCatching {
        supabase.rpcText(
            "mk_admin_set_setting",
            params = buildJsonObject {
                put("p_key", key.trim())
                put("p_value", value.trim())
            },
            requireAuth = true,
        )
    }

    // ── Ads Admin & Credit Review ────────────────────────────────────────────

    suspend fun fetchAdCreditQueue(
        status: String = "pending",
        limit: Int = 40,
    ): Result<List<StaffAdCreditRowDto>> = runCatching {
        val raw = supabase.rpcText(
            "ad_credit_queue",
            params = buildJsonObject {
                put("p_status", status)
                put("p_limit", limit.coerceIn(1, 100))
            },
            requireAuth = true,
        )
        raw.asObjectList(json).map { obj ->
            StaffAdCreditRowDto(
                id = obj.str("id"),
                uid = obj.strAny("uid", "owner_uid"),
                credits = obj.longAny("credits", "amount_poisha", "amount"),
                senderNumber = obj.str("sender_number"),
                txnId = obj.str("txn_id"),
                status = obj.str("status").ifBlank { status },
                note = obj.str("note"),
                createdAt = obj.str("created_at"),
            )
        }
    }

    suspend fun decideAdCreditRequest(
        purchaseId: String,
        decision: String,
        note: String = "",
    ): Result<String> = runCatching {
        val cleanDecision = decision.trim().lowercase()
        val cleanNote = if (cleanDecision == "reject" || cleanDecision == "rejected") {
            requireReason(note)
        } else {
            note.trim()
        }
        supabase.rpcText(
            "decide_ad_credit_request",
            params = buildJsonObject {
                put("p_purchase_id", purchaseId.trim())
                put("p_decision", cleanDecision)
                if (cleanNote.isNotEmpty()) put("p_note", cleanNote)
            },
            requireAuth = true,
        )
    }

    // ── Analytics & Snapshots ────────────────────────────────────────────────

    suspend fun fetchAnalyticsGrowth(days: Int = 30): Result<List<StaffMetricPointDto>> = runCatching {
        val raw = supabase.rpcText(
            "analytics_growth",
            params = buildJsonObject { put("p_days", days.coerceIn(7, 365)) },
            requireAuth = true,
        )
        raw.asObjectList(json).map { obj ->
            StaffMetricPointDto(
                label = obj.strAny("day", "date", "bucket"),
                primaryValue = obj.doubleAny("new_users", "users", "signups"),
                secondaryValue = obj.doubleAny("new_posts", "posts"),
            )
        }
    }

    suspend fun fetchAnalyticsRevenue(days: Int = 30): Result<List<StaffMetricPointDto>> = runCatching {
        val raw = supabase.rpcText(
            "analytics_revenue",
            params = buildJsonObject { put("p_days", days.coerceIn(7, 365)) },
            requireAuth = true,
        )
        raw.asObjectList(json).map { obj ->
            StaffMetricPointDto(
                label = obj.strAny("day", "date", "bucket"),
                primaryValue = obj.doubleAny("ad_spend", "revenue", "total", "gross"),
                secondaryValue = obj.doubleAny("credits_issued", "orders"),
            )
        }
    }

    suspend fun fetchAnalyticsModeration(days: Int = 30): Result<List<StaffMetricPointDto>> = runCatching {
        val raw = supabase.rpcText(
            "analytics_moderation",
            params = buildJsonObject { put("p_days", days.coerceIn(7, 365)) },
            requireAuth = true,
        )
        raw.asObjectList(json).map { obj ->
            StaffMetricPointDto(
                label = obj.strAny("day", "action", "status", "reason"),
                primaryValue = obj.doubleAny("total", "count", "opened"),
                secondaryValue = obj.doubleAny("resolved", "handled"),
            )
        }
    }

    suspend fun fetchAnalyticsRetention(weeks: Int = 8): Result<List<StaffMetricPointDto>> = runCatching {
        val raw = supabase.rpcText(
            "analytics_retention",
            params = buildJsonObject { put("p_weeks", weeks.coerceIn(2, 52)) },
            requireAuth = true,
        )
        raw.asObjectList(json).map { obj ->
            StaffMetricPointDto(
                label = obj.strAny("cohort_week", "week"),
                primaryValue = obj.doubleAny("retained_pct", "rate", "retained"),
                secondaryValue = obj.doubleAny("cohort_size", "users"),
            )
        }
    }

    suspend fun fetchAnalyticsTopContent(days: Int = 14, limit: Int = 10): Result<List<StaffMetricPointDto>> =
        runCatching {
            val raw = supabase.rpcText(
                "analytics_top_content",
                params = buildJsonObject {
                    put("p_days", days.coerceIn(1, 365))
                    put("p_limit", limit.coerceIn(1, 50))
                },
                requireAuth = true,
            )
            raw.asObjectList(json).map { obj ->
                StaffMetricPointDto(
                    label = obj.strAny("title", "slug", "id").take(48),
                    primaryValue = obj.doubleAny("views", "score", "reactions"),
                    secondaryValue = obj.doubleAny("comments", "shares"),
                )
            }
        }

    suspend fun createReportSnapshot(
        kind: String,
        title: String,
        days: Int = 30,
    ): Result<String> = runCatching {
        supabase.rpcText(
            "create_report_snapshot",
            params = buildJsonObject {
                put("p_kind", kind.trim())
                put("p_title", title.trim().ifBlank { "Snapshot ($kind)" })
                put("p_days", days.coerceIn(1, 365))
            },
            requireAuth = true,
        )
    }

    suspend fun listReportSnapshots(limit: Int = 25): Result<List<StaffSnapshotDto>> = runCatching {
        val raw = supabase.rpcText(
            "report_snapshots_list",
            params = buildJsonObject { put("p_limit", limit.coerceIn(1, 100)) },
            requireAuth = true,
        )
        raw.asObjectList(json).map { obj ->
            StaffSnapshotDto(
                id = obj.str("id"),
                kind = obj.str("kind"),
                title = obj.str("title"),
                createdAt = obj.str("created_at"),
            )
        }
    }

    suspend fun fetchReportSnapshot(id: String): Result<StaffSnapshotDto> = runCatching {
        val raw = supabase.rpcText(
            "report_snapshot",
            params = buildJsonObject { put("p_id", id.trim()) },
            requireAuth = true,
        )
        val obj = raw.asObjectList(json).firstOrNull()
        StaffSnapshotDto(
            id = obj?.str("id").orEmpty().ifBlank { id },
            kind = obj?.str("kind").orEmpty(),
            title = obj?.str("title").orEmpty(),
            createdAt = obj?.str("created_at").orEmpty(),
            payloadPreview = raw.take(600),
        )
    }

    // ── Plugins & Feature Flags ──────────────────────────────────────────────

    suspend fun fetchPlugins(): Result<List<StaffPluginRowDto>> = runCatching {
        val raw = supabase.rpcText("plugin_registry", requireAuth = true)
        raw.asObjectList(json).map { obj ->
            StaffPluginRowDto(
                key = obj.str("key"),
                title = obj.strAny("title", "name", "key"),
                description = obj.str("description"),
                isEnabled = obj.bool("is_enabled"),
                rolloutPercent = obj.int("rollout_percent", default = 100),
                audience = obj.str("audience").ifBlank { null },
            )
        }
    }

    suspend fun setPluginEnabled(key: String, enabled: Boolean): Result<String> = runCatching {
        supabase.rpcText(
            "set_plugin_enabled",
            params = buildJsonObject {
                put("p_key", key.trim())
                put("p_enabled", enabled)
            },
            requireAuth = true,
        )
    }

    suspend fun setPluginRollout(
        key: String,
        percent: Int,
        audience: String? = null,
    ): Result<String> = runCatching {
        supabase.rpcText(
            "set_plugin_rollout",
            params = buildJsonObject {
                put("p_key", key.trim())
                put("p_percent", percent.coerceIn(0, 100))
                if (audience.isNullOrBlank()) {
                    put("p_audience", JsonNull)
                } else {
                    put("p_audience", audience.trim())
                }
            },
            requireAuth = true,
        )
    }
}

private fun requireReason(raw: String): String {
    val clean = raw.trim()
    require(clean.length >= 5) {
        "A reason of at least 5 characters is required for every destructive or rejection action."
    }
    return clean
}

private fun String.asObjectList(json: Json): List<JsonObject> {
    val trimmed = trim()
    if (trimmed.isEmpty() || trimmed == "null") return emptyList()
    val el = runCatching { json.parseToJsonElement(trimmed) }.getOrNull() ?: return emptyList()
    return when (el) {
        is JsonArray -> el.mapNotNull { it as? JsonObject }
        is JsonObject -> listOf(el)
        else -> emptyList()
    }
}

private fun JsonElement.asText(): String = when (this) {
    is JsonPrimitive -> if (isString) content else content
    else -> toString().take(80)
}

private fun JsonObject.str(key: String): String =
    (this[key] as? JsonPrimitive)?.takeIf { it !is JsonNull }?.content.orEmpty()

private fun JsonObject.strAny(vararg keys: String): String =
    keys.firstNotNullOfOrNull { k -> str(k).takeIf(String::isNotBlank) }.orEmpty()

private fun JsonObject.longAny(vararg keys: String): Long =
    keys.firstNotNullOfOrNull { k -> (this[k] as? JsonPrimitive)?.longOrNull } ?: 0L

private fun JsonObject.doubleAny(vararg keys: String): Double =
    keys.firstNotNullOfOrNull { k -> (this[k] as? JsonPrimitive)?.doubleOrNull } ?: 0.0

private fun JsonObject.int(key: String, default: Int = 0): Int =
    (this[key] as? JsonPrimitive)?.intOrNull ?: default

private fun JsonObject.bool(key: String, default: Boolean = false): Boolean =
    (this[key] as? JsonPrimitive)?.booleanOrNull ?: default
