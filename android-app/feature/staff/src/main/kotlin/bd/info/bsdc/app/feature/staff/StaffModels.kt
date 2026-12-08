package bd.info.bsdc.app.feature.staff

import androidx.compose.runtime.Immutable
import bd.info.bsdc.app.core.model.BsdcRole
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/**
 * Navigation tabs inside the strictly RBAC-gated native Staff Console.
 * Every tab re-checks live server permissions before calling Postgres RPCs.
 */
enum class StaffPanelId(
    val slug: String,
    val labelEn: String,
    val labelBn: String,
    val requiredPermission: String? = null,
) {
    OVERVIEW("overview", "Overview", "সারসংক্ষেপ"),
    MODERATION("moderation", "Moderation", "মডারেশন", "moderation.review"),
    PEOPLE("people", "People", "সদস্য ও শাস্তি", "users.manage"),
    MARKETPLACE("marketplace", "Market Ops", "মার্কেট অপস", "marketplace.review"),
    ADS("ads", "Ads Ops", "বিজ্ঞাপন অপস", "advertising.review"),
    ANALYTICS("analytics", "Analytics", "বিশ্লেষণ", "analytics.view"),
    PLUGINS("plugins", "Plugins", "প্লাগইন ও ফ্ল্যাগ", "plugins.manage"),
    PORTALS("portals", "Portals", "কর্পোরেট পোর্টাল");

    companion object {
        fun fromSlug(raw: String?): StaffPanelId =
            entries.firstOrNull { it.slug.equals(raw?.trim(), ignoreCase = true) } ?: OVERVIEW
    }
}

/** True only for server-verified active staff roles (`moderator | manager | admin | owner`). */
fun BsdcRole?.isStaffRole(): Boolean = when (this) {
    BsdcRole.MODERATOR, BsdcRole.MANAGER, BsdcRole.ADMIN, BsdcRole.OWNER -> true
    else -> false
}

@Immutable
data class StaffAuthority(
    val role: BsdcRole?,
    val permissions: Set<String>,
) {
    val isStaff: Boolean get() = role.isStaffRole()
    val isOwner: Boolean get() = role == BsdcRole.OWNER || "owner" in permissions
    fun allows(permission: String?): Boolean =
        isStaff && (permission == null || isOwner || role == BsdcRole.ADMIN || permission in permissions)
}

@Immutable
@Serializable
data class StaffOverviewDto(
    @SerialName("total_users") val totalUsers: Long = 0,
    @SerialName("total_posts") val totalPosts: Long = 0,
    @SerialName("open_reports") val openReports: Long = 0,
    @SerialName("pending_shops") val pendingShops: Long = 0,
    @SerialName("pending_ad_credits") val pendingAdCredits: Long = 0,
    @SerialName("active_campaigns") val activeCampaigns: Long = 0,
    val rawSummary: String = "",
)

@Immutable
@Serializable
data class StaffAuditRowDto(
    val id: String = "",
    @SerialName("actor_uid") val actorUid: String = "",
    val action: String = "",
    @SerialName("target_type") val targetType: String = "",
    @SerialName("target_id") val targetId: String = "",
    val reason: String = "",
    @SerialName("created_at") val createdAt: String = "",
)

@Immutable
@Serializable
data class StaffModerationRowDto(
    val id: String = "",
    @SerialName("subject_type") val subjectType: String = "",
    @SerialName("subject_id") val subjectId: String = "",
    val reason: String = "",
    val details: String = "",
    val status: String = "open",
    @SerialName("assigned_to") val assignedTo: String? = null,
    @SerialName("created_at") val createdAt: String = "",
)

@Immutable
@Serializable
data class StaffPersonRowDto(
    val uid: String = "",
    val username: String = "",
    @SerialName("display_name") val displayName: String = "",
    val role: String = "member",
    val status: String = "active",
    @SerialName("created_at") val createdAt: String = "",
)

@Immutable
@Serializable
data class StaffPersonIpDto(
    val ip: String = "",
    @SerialName("last_seen_at") val lastSeenAt: String = "",
    @SerialName("is_banned") val isBanned: Boolean = false,
)

@Immutable
@Serializable
data class StaffAdCreditRowDto(
    val id: String = "",
    val uid: String = "",
    val credits: Long = 0,
    @SerialName("sender_number") val senderNumber: String = "",
    @SerialName("txn_id") val txnId: String = "",
    val status: String = "pending",
    val note: String = "",
    @SerialName("created_at") val createdAt: String = "",
)

@Immutable
@Serializable
data class StaffPluginRowDto(
    val key: String = "",
    val title: String = "",
    val description: String = "",
    @SerialName("is_enabled") val isEnabled: Boolean = false,
    @SerialName("rollout_percent") val rolloutPercent: Int = 100,
    val audience: String? = null,
)

@Immutable
@Serializable
data class StaffMetricPointDto(
    val label: String = "",
    val primaryValue: Double = 0.0,
    val secondaryValue: Double = 0.0,
)

@Immutable
@Serializable
data class StaffSnapshotDto(
    val id: String = "",
    val kind: String = "",
    val title: String = "",
    @SerialName("created_at") val createdAt: String = "",
    val payloadPreview: String = "",
)

@Immutable
@Serializable
data class StaffMarketApplicationDto(
    val id: String = "",
    val name: String = "",
    val slug: String = "",
    @SerialName("vendor_type") val vendorType: String = "",
    val mobile: String = "",
    val status: String = "pending",
    @SerialName("created_at") val createdAt: String = "",
)

@Immutable
@Serializable
data class StaffMarketCreditPurchaseDto(
    val id: String = "",
    @SerialName("vendor_name") val vendorName: String = "",
    @SerialName("package_code") val packageCode: String = "",
    val orders: Int = 0,
    @SerialName("price_poisha") val pricePoisha: Long = 0,
    @SerialName("txn_id") val txnId: String = "",
    val status: String = "pending",
    @SerialName("created_at") val createdAt: String = "",
)

@Immutable
@Serializable
data class StaffMarketPackageDto(
    val code: String = "",
    val orders: Int = 0,
    @SerialName("price_poisha") val pricePoisha: Long = 0,
    @SerialName("is_active") val isActive: Boolean = true,
)

@Immutable
data class CorporatePortalLink(
    val id: String,
    val title: String,
    val subtitle: String,
    val url: String,
    val minRole: BsdcRole,
)

/** All 13 sibling corporate & trust web consoles routed via verified HTTPS Custom Tabs. */
val CORPORATE_PORTAL_LINKS: List<CorporatePortalLink> = listOf(
    CorporatePortalLink("admin", "Admin Command", "Overview, approvals, CLI, bulk workbench", "https://admin.bsdc.info.bd", BsdcRole.ADMIN),
    CorporatePortalLink("moderator", "Moderation Desk", "Reports, appeals, warning ladder", "https://moderator.bsdc.info.bd", BsdcRole.MODERATOR),
    CorporatePortalLink("users-admin", "People & Authority", "Records, roles, permanent bans", "https://users-admin.bsdc.info.bd", BsdcRole.ADMIN),
    CorporatePortalLink("users-mod", "Mod Shifts", "Shift board, handovers, queue load", "https://users-moderator.bsdc.info.bd", BsdcRole.MODERATOR),
    CorporatePortalLink("performance", "Performance & Vitals", "p75 budgets, regressions, PDF reports", "https://performance.bsdc.info.bd", BsdcRole.MANAGER),
    CorporatePortalLink("config", "Config & Flags", "Staged config, rollbacks, flags", "https://config.bsdc.info.bd", BsdcRole.ADMIN),
    CorporatePortalLink("customize", "Brand & Pages", "Theme publisher, SEO, redirects", "https://customize.bsdc.info.bd", BsdcRole.ADMIN),
    CorporatePortalLink("ip", "IP Security", "Allow/block rules, edge diagnostics", "https://ip.bsdc.info.bd", BsdcRole.ADMIN),
    CorporatePortalLink("status", "Status & Incidents", "Public status, postmortems, uptime", "https://status.bsdc.info.bd", BsdcRole.MODERATOR),
    CorporatePortalLink("connect", "Staff Connect", "Real-time internal staff chat", "https://connect.bsdc.info.bd", BsdcRole.MODERATOR),
    CorporatePortalLink("certificate", "Certificates", "Template studio, issue & revoke", "https://certificate.bsdc.info.bd", BsdcRole.MANAGER),
    CorporatePortalLink("notice", "Official Notices", "Rich editor, revisions, PDF export", "https://notice.bsdc.info.bd", BsdcRole.MANAGER),
    CorporatePortalLink("vf", "Public Verify Desk", "QR scanner, code & PDF SHA-256 check", "https://vf.bsdc.info.bd", BsdcRole.MODERATOR),
)
