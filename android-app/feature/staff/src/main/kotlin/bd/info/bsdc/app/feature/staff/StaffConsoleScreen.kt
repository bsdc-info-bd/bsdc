package bd.info.bsdc.app.feature.staff

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.AdminPanelSettings
import androidx.compose.material.icons.rounded.Block
import androidx.compose.material.icons.rounded.Lock
import androidx.compose.material.icons.rounded.OpenInNew
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Shield
import androidx.compose.material.icons.rounded.VerifiedUser
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import bd.info.bsdc.app.core.designsystem.BsdcBadge
import bd.info.bsdc.app.core.designsystem.BsdcButton
import bd.info.bsdc.app.core.designsystem.BsdcCard
import bd.info.bsdc.app.core.designsystem.BsdcEmptyState
import bd.info.bsdc.app.core.designsystem.BsdcStatusBanner
import bd.info.bsdc.app.core.designsystem.BsdcThemeTokens
import bd.info.bsdc.app.core.designsystem.BsdcTone
import bd.info.bsdc.app.core.model.AppLanguage
import bd.info.bsdc.app.core.model.BsdcRole
import kotlinx.coroutines.launch

private data class ReasonActionPrompt(
    val title: String,
    val description: String,
    val confirmLabel: String,
    val onConfirm: suspend (String) -> Result<String>,
)

/**
 * Strictly RBAC-gated native Staff Governance Console (`:feature:staff`).
 *
 * Security model:
 * - Zero privileged UI renders until live Postgres `my_role()` + `my_permissions()` confirm
 *   an active `moderator | manager | admin | owner` identity.
 * - Any non-staff, anonymous, demoted, or suspended visitor receives a localized 403 card.
 * - Every destructive mutation enforces a mandatory reason (`>= 5` chars) and an optional
 *   session confirmation lock before Postgres RLS re-verifies authority.
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun StaffConsoleScreen(
    repository: StaffRepository,
    signedIn: Boolean,
    language: AppLanguage,
    initialPanel: StaffPanelId = StaffPanelId.OVERVIEW,
    onBack: () -> Unit,
    onOpenExternal: (String) -> Unit,
) {
    val bn = language == AppLanguage.BN
    val colors = BsdcThemeTokens.colors
    val scope = rememberCoroutineScope()

    var checkingAuth by remember { mutableStateOf(true) }
    var authority by remember { mutableStateOf(StaffAuthority(role = null, permissions = emptySet())) }
    var activeTab by remember(initialPanel) { mutableStateOf(initialPanel) }
    var destructiveUnlocked by remember { mutableStateOf(false) }
    var feedback by remember { mutableStateOf<Pair<String, BsdcTone>?>(null) }
    var reasonPrompt by remember { mutableStateOf<ReasonActionPrompt?>(null) }

    androidx.activity.compose.BackHandler(
        enabled = reasonPrompt != null || activeTab != StaffPanelId.OVERVIEW,
    ) {
        if (reasonPrompt != null) {
            reasonPrompt = null
        } else {
            activeTab = StaffPanelId.OVERVIEW
        }
    }
    var reasonText by remember { mutableStateOf("") }
    var busyAction by remember { mutableStateOf(false) }

    // Per-tab reactive state
    var overview by remember { mutableStateOf<StaffOverviewDto?>(null) }
    var auditRows by remember { mutableStateOf<List<StaffAuditRowDto>>(emptyList()) }
    var modRows by remember { mutableStateOf<List<StaffModerationRowDto>>(emptyList()) }
    var modStatus by remember { mutableStateOf("open") }
    var peopleQuery by remember { mutableStateOf("") }
    var peopleRows by remember { mutableStateOf<List<StaffPersonRowDto>>(emptyList()) }
    var inspectedIps by remember { mutableStateOf<Pair<String, List<StaffPersonIpDto>>?>(null) }
    var mkApps by remember { mutableStateOf<List<StaffMarketApplicationDto>>(emptyList()) }
    var mkCredits by remember { mutableStateOf<List<StaffMarketCreditPurchaseDto>>(emptyList()) }
    var mkPackages by remember { mutableStateOf<List<StaffMarketPackageDto>>(emptyList()) }
    var settingKey by remember { mutableStateOf("") }
    var settingVal by remember { mutableStateOf("") }
    var adCredits by remember { mutableStateOf<List<StaffAdCreditRowDto>>(emptyList()) }
    var growthPoints by remember { mutableStateOf<List<StaffMetricPointDto>>(emptyList()) }
    var revenuePoints by remember { mutableStateOf<List<StaffMetricPointDto>>(emptyList()) }
    var modAnalytics by remember { mutableStateOf<List<StaffMetricPointDto>>(emptyList()) }
    var retentionPoints by remember { mutableStateOf<List<StaffMetricPointDto>>(emptyList()) }
    var topContent by remember { mutableStateOf<List<StaffMetricPointDto>>(emptyList()) }
    var snapshots by remember { mutableStateOf<List<StaffSnapshotDto>>(emptyList()) }
    var activeSnapshot by remember { mutableStateOf<StaffSnapshotDto?>(null) }
    var plugins by remember { mutableStateOf<List<StaffPluginRowDto>>(emptyList()) }
    var reloadNonce by remember { mutableStateOf(0) }

    LaunchedEffect(signedIn, reloadNonce) {
        if (!signedIn) {
            authority = StaffAuthority(null, emptySet())
            checkingAuth = false
            return@LaunchedEffect
        }
        checkingAuth = true
        repository.loadAuthority()
            .onSuccess { authority = it }
            .onFailure { authority = StaffAuthority(null, emptySet()) }
        checkingAuth = false
    }

    LaunchedEffect(authority.isStaff, activeTab, modStatus, reloadNonce) {
        if (!authority.isStaff) return@LaunchedEffect
        when (activeTab) {
            StaffPanelId.OVERVIEW -> {
                repository.fetchOverview().onSuccess { overview = it }
                repository.fetchAudit(35).onSuccess { auditRows = it }
            }
            StaffPanelId.MODERATION -> {
                if (authority.allows(activeTab.requiredPermission)) {
                    repository.fetchModerationQueue(status = modStatus, limit = 40)
                        .onSuccess { modRows = it }
                }
            }
            StaffPanelId.PEOPLE -> {
                if (authority.allows(activeTab.requiredPermission)) {
                    repository.searchPeople(search = peopleQuery, limit = 40)
                        .onSuccess { peopleRows = it }
                }
            }
            StaffPanelId.MARKETPLACE -> {
                if (authority.allows(activeTab.requiredPermission)) {
                    repository.listMarketApplications("pending", 30).onSuccess { mkApps = it }
                    repository.listMarketCreditPurchases("pending", 30).onSuccess { mkCredits = it }
                    repository.listMarketPackages().onSuccess { mkPackages = it }
                }
            }
            StaffPanelId.ADS -> {
                if (authority.allows(activeTab.requiredPermission)) {
                    repository.fetchAdCreditQueue("pending", 40).onSuccess { adCredits = it }
                }
            }
            StaffPanelId.ANALYTICS -> {
                if (authority.allows(activeTab.requiredPermission)) {
                    repository.fetchAnalyticsGrowth(30).onSuccess { growthPoints = it }
                    repository.fetchAnalyticsRevenue(30).onSuccess { revenuePoints = it }
                    repository.fetchAnalyticsModeration(30).onSuccess { modAnalytics = it }
                    repository.fetchAnalyticsRetention(8).onSuccess { retentionPoints = it }
                    repository.fetchAnalyticsTopContent(14, 10).onSuccess { topContent = it }
                    repository.listReportSnapshots(20).onSuccess { snapshots = it }
                }
            }
            StaffPanelId.PLUGINS -> {
                if (authority.allows(activeTab.requiredPermission)) {
                    repository.fetchPlugins().onSuccess { plugins = it }
                }
            }
            StaffPanelId.PORTALS -> Unit
        }
    }

    fun runWithFeedback(
        successMsg: String,
        refreshAfter: Boolean = true,
        block: suspend () -> Result<String>,
    ) {
        scope.launch {
            busyAction = true
            block()
                .onSuccess { receipt ->
                    val shortReceipt = receipt.trim().take(24)
                    feedback = (if (shortReceipt.isNotEmpty()) "$successMsg · $shortReceipt" else successMsg) to BsdcTone.OK
                    if (refreshAfter) reloadNonce += 1
                }
                .onFailure { err ->
                    feedback = (err.message ?: "Action refused by server RLS.") to BsdcTone.BAD
                }
            busyAction = false
        }
    }

    Scaffold(
        topBar = {
            TopAppBar(
                title = {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.AdminPanelSettings,
                            contentDescription = null,
                            tint = colors.brandStrong,
                        )
                        Text(
                            text = if (bn) "স্টাফ কনসোল" else "Staff Console",
                            fontWeight = FontWeight.Bold,
                        )
                    }
                },
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Icon(
                            imageVector = Icons.AutoMirrored.Rounded.ArrowBack,
                            contentDescription = if (bn) "ফিরে যান" else "Back",
                        )
                    }
                },
                actions = {
                    if (authority.isStaff) {
                        IconButton(onClick = { reloadNonce += 1 }) {
                            Icon(
                                imageVector = Icons.Rounded.Refresh,
                                contentDescription = if (bn) "রিফ্রেশ" else "Refresh",
                            )
                        }
                    }
                },
            )
        },
    ) { innerPadding ->
        if (checkingAuth) {
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(innerPadding)
                    .padding(20.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                BsdcStatusBanner(
                    title = if (bn) "সার্ভার অনুমতি যাচাই চলছে..." else "Verifying live staff authority...",
                    body = if (bn) "my_role() ও my_permissions() পরীক্ষা করা হচ্ছে।" else "Checking live Postgres my_role() & my_permissions().",
                    tone = BsdcTone.INFO,
                )
            }
            return@Scaffold
        }

        if (!authority.isStaff) {
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(innerPadding)
                    .padding(20.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                BsdcEmptyState(
                    icon = Icons.Rounded.Block,
                    title = if (bn) "৪০৩ — অ্যাক্সেস অনুমোদিত নয়" else "403 — Access Denied",
                    subtitle = if (bn) {
                        "এই কনসোলটি শুধুমাত্র সার্ভার-যাচাইকৃত সক্রিয় স্টাফ অ্যাকাউন্টের (moderator, manager, admin, owner) জন্য।"
                    } else {
                        "This console is restricted to live server-verified active staff accounts (moderator, manager, admin, or owner)."
                    },
                )
                if (signedIn) {
                    BsdcButton(
                        label = if (bn) "বুটস্ট্র্যাপ রোল যাচাই" else "Check bootstrap role eligibility",
                        secondary = true,
                        busy = busyAction,
                        onClick = {
                            runWithFeedback(
                                if (bn) "রোল পরীক্ষা সম্পন্ন" else "Bootstrap check completed",
                            ) { repository.claimBootstrapRole() }
                        },
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
                BsdcButton(
                    label = if (bn) "ফিরে যান" else "Go back",
                    onClick = onBack,
                    modifier = Modifier.fillMaxWidth(),
                )
            }
            return@Scaffold
        }

        val roleLabel = authority.role?.wireValue?.uppercase().orEmpty()
        LazyColumn(
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding),
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            item {
                BsdcCard {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(12.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            BsdcBadge(label = roleLabel, tone = BsdcTone.OK)
                            Text(
                                text = "${authority.permissions.size} perms",
                                style = MaterialTheme.typography.labelSmall,
                                color = colors.mutedText,
                            )
                        }
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            Icon(
                                imageVector = if (destructiveUnlocked) Icons.Rounded.VerifiedUser else Icons.Rounded.Lock,
                                contentDescription = null,
                                tint = if (destructiveUnlocked) colors.warn else colors.mutedText,
                            )
                            Text(
                                text = if (bn) "অ্যাকশন লক" else "Write unlock",
                                style = MaterialTheme.typography.labelSmall,
                            )
                            Switch(
                                checked = destructiveUnlocked,
                                onCheckedChange = { destructiveUnlocked = it },
                            )
                        }
                    }
                }
            }

            feedback?.let { (msg, tone) ->
                item {
                    BsdcStatusBanner(title = msg, body = "", tone = tone)
                }
            }

            item {
                val visibleTabs = StaffPanelId.entries.filter { authority.allows(it.requiredPermission) }
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    visibleTabs.forEach { tab ->
                        FilterChip(
                            selected = activeTab == tab,
                            onClick = { activeTab = tab },
                            label = { Text(if (bn) tab.labelBn else tab.labelEn) },
                        )
                    }
                }
            }

            when (activeTab) {
                StaffPanelId.OVERVIEW -> {
                    overview?.let { ov ->
                        if (ov.openReports > 0 || ov.pendingShops > 0 || ov.pendingAdCredits > 0) {
                            item {
                                BsdcStatusBanner(
                                    title = if (bn) "অপারেশনাল SLA অ্যালার্ট" else "Live SLA alert island",
                                    body = "${ov.openReports} open reports · ${ov.pendingShops} shop apps · ${ov.pendingAdCredits} ad credit requests",
                                    tone = if (ov.openReports >= 10) BsdcTone.BAD else BsdcTone.WARN,
                                )
                            }
                        }
                        item {
                            BsdcCard {
                                Column(
                                    modifier = Modifier.fillMaxWidth().padding(14.dp),
                                    verticalArrangement = Arrangement.spacedBy(6.dp),
                                ) {
                                    Text(
                                        text = if (bn) "প্ল্যাটফর্ম সারসংক্ষেপ" else "Platform command deck",
                                        style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold),
                                    )
                                    Text("Members: ${ov.totalUsers} · Posts: ${ov.totalPosts} · Live ads: ${ov.activeCampaigns}")
                                    if (ov.rawSummary.isNotBlank()) {
                                        Text(
                                            text = ov.rawSummary,
                                            style = MaterialTheme.typography.labelSmall,
                                            color = colors.mutedText,
                                        )
                                    }
                                }
                            }
                        }
                    }
                    item {
                        Text(
                            text = if (bn) "সাম্প্রতিক অডিট লগ" else "Immutable audit log",
                            style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold),
                        )
                    }
                    items(auditRows, key = { it.id.ifBlank { "${it.createdAt}-${it.action}" } }) { row ->
                        // The audit log grows newest-first on every refresh: rows slide in
                        // instead of the list repainting in place.
                        BsdcCard(modifier = Modifier.animateItem()) {
                            Column(
                                modifier = Modifier.fillMaxWidth().padding(12.dp),
                                verticalArrangement = Arrangement.spacedBy(4.dp),
                            ) {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                ) {
                                    BsdcBadge(label = row.action.uppercase().ifBlank { "EVENT" }, tone = BsdcTone.INFO)
                                    Text(row.createdAt.take(16), style = MaterialTheme.typography.labelSmall, color = colors.mutedText)
                                }
                                if (row.targetType.isNotBlank() || row.targetId.isNotBlank()) {
                                    Text("${row.targetType} · ${row.targetId.take(16)}", style = MaterialTheme.typography.bodySmall)
                                }
                                if (row.reason.isNotBlank()) {
                                    Text(row.reason, style = MaterialTheme.typography.bodySmall, color = colors.mutedText)
                                }
                            }
                        }
                    }
                }

                StaffPanelId.MODERATION -> {
                    item {
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            listOf("open", "claimed", "resolved").forEach { st ->
                                FilterChip(
                                    selected = modStatus == st,
                                    onClick = { modStatus = st },
                                    label = { Text(st.uppercase()) },
                                )
                            }
                        }
                    }
                    if (modRows.isEmpty()) {
                        item {
                            BsdcEmptyState(
                                icon = Icons.Rounded.Shield,
                                title = if (bn) "কোনো রিপোর্ট নেই" else "Queue clear",
                                subtitle = if (bn) "এই অবস্থায় কোনো মডারেশন রিপোর্ট নেই।" else "No moderation reports in '$modStatus' status.",
                            )
                        }
                    } else {
                        items(modRows, key = { it.id }) { report ->
                            // Resolving a report removes the row — animate that so the queue
                            // visibly answers the action.
                            BsdcCard(modifier = Modifier.animateItem()) {
                                Column(
                                    modifier = Modifier.fillMaxWidth().padding(12.dp),
                                    verticalArrangement = Arrangement.spacedBy(6.dp),
                                ) {
                                    Row(
                                        modifier = Modifier.fillMaxWidth(),
                                        horizontalArrangement = Arrangement.SpaceBetween,
                                    ) {
                                        BsdcBadge(label = report.subjectType.uppercase(), tone = BsdcTone.WARN)
                                        Text(report.createdAt.take(10), style = MaterialTheme.typography.labelSmall, color = colors.mutedText)
                                    }
                                    Text(report.reason, style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold))
                                    if (report.details.isNotBlank()) {
                                        Text(report.details, style = MaterialTheme.typography.bodySmall, color = colors.mutedText)
                                    }
                                    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                        BsdcButton(
                                            label = if (bn) "দাবি করুন" else "Claim",
                                            secondary = true,
                                            enabled = !busyAction,
                                            onClick = {
                                                runWithFeedback("Claimed report ${report.id.take(8)}") {
                                                    repository.claimReport(report.id)
                                                }
                                            },
                                        )
                                        BsdcButton(
                                            label = if (bn) "সতর্ক করুন" else "Warn",
                                            secondary = true,
                                            enabled = destructiveUnlocked && !busyAction,
                                            onClick = {
                                                reasonText = ""
                                                reasonPrompt = ReasonActionPrompt(
                                                    title = "Resolve report (warn)",
                                                    description = "Mandatory audit reason (min 5 chars).",
                                                    confirmLabel = "Issue warning",
                                                    onConfirm = { r -> repository.resolveReport(report.id, "warn", r) },
                                                )
                                            },
                                        )
                                        BsdcButton(
                                            label = if (bn) "লুকান" else "Hide",
                                            enabled = destructiveUnlocked && !busyAction,
                                            onClick = {
                                                reasonText = ""
                                                reasonPrompt = ReasonActionPrompt(
                                                    title = "Hide reported content",
                                                    description = "Mandatory audit reason (min 5 chars).",
                                                    confirmLabel = "Hide content",
                                                    onConfirm = { r -> repository.resolveReport(report.id, "hide_content", r) },
                                                )
                                            },
                                        )
                                        BsdcButton(
                                            label = if (bn) "বাতিল" else "Dismiss",
                                            secondary = true,
                                            enabled = destructiveUnlocked && !busyAction,
                                            onClick = {
                                                reasonText = ""
                                                reasonPrompt = ReasonActionPrompt(
                                                    title = "Dismiss report",
                                                    description = "Record why no action is needed.",
                                                    confirmLabel = "Dismiss",
                                                    onConfirm = { r -> repository.resolveReport(report.id, "dismiss", r) },
                                                )
                                            },
                                        )
                                    }
                                }
                            }
                        }
                    }
                }

                StaffPanelId.PEOPLE -> {
                    item {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            OutlinedTextField(
                                value = peopleQuery,
                                onValueChange = { peopleQuery = it.take(64) },
                                label = { Text(if (bn) "নাম বা @হ্যান্ডেল খুঁজুন" else "Search member / @handle") },
                                singleLine = true,
                                modifier = Modifier.weight(1f),
                            )
                            BsdcButton(
                                label = if (bn) "খুঁজুন" else "Find",
                                onClick = {
                                    scope.launch {
                                        repository.searchPeople(peopleQuery, 40)
                                            .onSuccess { peopleRows = it }
                                    }
                                },
                            )
                        }
                    }
                    inspectedIps?.let { (targetUid, ips) ->
                        item {
                            BsdcCard {
                                Column(
                                    modifier = Modifier.fillMaxWidth().padding(12.dp),
                                    verticalArrangement = Arrangement.spacedBy(6.dp),
                                ) {
                                    Text("IP addresses for ${targetUid.take(12)}", fontWeight = FontWeight.Bold)
                                    if (ips.isEmpty()) {
                                        Text("No recorded IP records.", style = MaterialTheme.typography.bodySmall, color = colors.mutedText)
                                    }
                                    ips.forEach { ipRow ->
                                        Row(
                                            modifier = Modifier.fillMaxWidth(),
                                            horizontalArrangement = Arrangement.SpaceBetween,
                                            verticalAlignment = Alignment.CenterVertically,
                                        ) {
                                            Text("${ipRow.ip} · ${ipRow.lastSeenAt.take(10)}", style = MaterialTheme.typography.bodySmall)
                                            if (ipRow.isBanned) {
                                                TextButton(
                                                    enabled = destructiveUnlocked && !busyAction,
                                                    onClick = {
                                                        reasonText = ""
                                                        reasonPrompt = ReasonActionPrompt(
                                                            title = "Revoke IP ban (${ipRow.ip})",
                                                            description = "Mandatory audit reason (min 5 chars).",
                                                            confirmLabel = "Revoke IP ban",
                                                            onConfirm = { r -> repository.revokePermanentIpBan(ipRow.ip, r) },
                                                        )
                                                    },
                                                ) { Text("Unban IP") }
                                            } else {
                                                TextButton(
                                                    enabled = destructiveUnlocked && !busyAction,
                                                    onClick = {
                                                        reasonText = ""
                                                        reasonPrompt = ReasonActionPrompt(
                                                            title = "Permanent IP ban (${ipRow.ip})",
                                                            description = "Mandatory legal/abuse reason (min 5 chars).",
                                                            confirmLabel = "Ban IP",
                                                            onConfirm = { r -> repository.permanentlyBanIp(ipRow.ip, r) },
                                                        )
                                                    },
                                                ) { Text("Ban IP") }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                    items(peopleRows, key = { it.uid }) { person ->
                        // The directory is filtered live; movement is the feedback that the
                        // filter matched.
                        BsdcCard(modifier = Modifier.animateItem()) {
                            Column(
                                modifier = Modifier.fillMaxWidth().padding(12.dp),
                                verticalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                ) {
                                    Text(
                                        text = "${person.displayName.ifBlank { person.username }} (@${person.username})",
                                        fontWeight = FontWeight.Bold,
                                    )
                                    BsdcBadge(
                                        label = "${person.role} · ${person.status}",
                                        tone = if (person.status == "active") BsdcTone.OK else BsdcTone.BAD,
                                    )
                                }
                                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                    TextButton(
                                        onClick = {
                                            scope.launch {
                                                repository.fetchPersonIpAddresses(person.uid)
                                                    .onSuccess { inspectedIps = person.uid to it }
                                                    .onFailure { feedback = (it.message ?: "IP lookup denied.") to BsdcTone.BAD }
                                            }
                                        },
                                    ) { Text("IPs") }
                                    TextButton(
                                        enabled = destructiveUnlocked && authority.isOwner && !busyAction,
                                        onClick = {
                                            val nextRole = if (person.role == "member") "moderator" else "member"
                                            runWithFeedback("Updated role to $nextRole") {
                                                repository.setUserRole(person.uid, nextRole)
                                            }
                                        },
                                    ) { Text(if (person.role == "member") "Promote mod" else "Demote") }
                                    TextButton(
                                        enabled = destructiveUnlocked && !busyAction,
                                        onClick = {
                                            val nextStatus = if (person.status == "active") "suspended" else "active"
                                            reasonText = ""
                                            reasonPrompt = ReasonActionPrompt(
                                                title = "Set account status → $nextStatus",
                                                description = "Mandatory audit reason (min 5 chars).",
                                                confirmLabel = "Update status",
                                                onConfirm = { r -> repository.setAccountStatus(person.uid, nextStatus, r) },
                                            )
                                        },
                                    ) { Text(if (person.status == "active") "Suspend" else "Restore") }
                                    TextButton(
                                        enabled = destructiveUnlocked && !busyAction,
                                        onClick = {
                                            reasonText = ""
                                            reasonPrompt = ReasonActionPrompt(
                                                title = "Permanent account ban",
                                                description = "Irreversible ban for @${person.username}. Enter documented reason.",
                                                confirmLabel = "Ban permanently",
                                                onConfirm = { r -> repository.permanentlyBanAccount(person.uid, r) },
                                            )
                                        },
                                    ) { Text("Permaban") }
                                }
                            }
                        }
                    }
                }

                StaffPanelId.MARKETPLACE -> {
                    item {
                        Text("Pending shop applications (${mkApps.size})", fontWeight = FontWeight.Bold)
                    }
                    items(mkApps, key = { it.id }) { app ->
                        BsdcCard {
                            Column(modifier = Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                Text("${app.name} (${app.vendorType}) · ${app.mobile}", fontWeight = FontWeight.Bold)
                                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    BsdcButton(
                                        label = "Approve",
                                        enabled = destructiveUnlocked && !busyAction,
                                        onClick = {
                                            runWithFeedback("Approved ${app.name}") {
                                                repository.decideMarketApplication(app.id, "approve")
                                            }
                                        },
                                    )
                                    BsdcButton(
                                        label = "Reject",
                                        secondary = true,
                                        enabled = destructiveUnlocked && !busyAction,
                                        onClick = {
                                            reasonText = ""
                                            reasonPrompt = ReasonActionPrompt(
                                                title = "Reject shop: ${app.name}",
                                                description = "Delivered to applicant (min 5 chars).",
                                                confirmLabel = "Reject",
                                                onConfirm = { r -> repository.decideMarketApplication(app.id, "reject", r) },
                                            )
                                        },
                                    )
                                }
                            }
                        }
                    }
                    item {
                        Text("Pending credit purchases (${mkCredits.size})", fontWeight = FontWeight.Bold)
                    }
                    items(mkCredits, key = { it.id }) { p ->
                        BsdcCard {
                            Column(modifier = Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                Text("${p.vendorName} · ${p.packageCode} (${p.orders} orders)", fontWeight = FontWeight.Bold)
                                Text("Txn: ${p.txnId} · ৳${p.pricePoisha / 100}", style = MaterialTheme.typography.bodySmall, color = colors.mutedText)
                                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    BsdcButton(
                                        label = "Approve",
                                        enabled = destructiveUnlocked && !busyAction,
                                        onClick = {
                                            runWithFeedback("Approved credit ${p.txnId}") {
                                                repository.decideMarketCreditPurchase(p.id, "approve")
                                            }
                                        },
                                    )
                                    BsdcButton(
                                        label = "Reject",
                                        secondary = true,
                                        enabled = destructiveUnlocked && !busyAction,
                                        onClick = {
                                            reasonText = ""
                                            reasonPrompt = ReasonActionPrompt(
                                                title = "Reject purchase ${p.txnId}",
                                                description = "Mandatory reason delivered to vendor.",
                                                confirmLabel = "Reject",
                                                onConfirm = { r -> repository.decideMarketCreditPurchase(p.id, "reject", r) },
                                            )
                                        },
                                    )
                                }
                            }
                        }
                    }
                    item {
                        Text("Credit packages (${mkPackages.size})", fontWeight = FontWeight.Bold)
                    }
                    items(mkPackages, key = { it.code }) { pkg ->
                        BsdcCard {
                            Row(
                                modifier = Modifier.fillMaxWidth().padding(12.dp),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text("${pkg.code}: ${pkg.orders} orders · ৳${pkg.pricePoisha / 100}")
                                Switch(
                                    checked = pkg.isActive,
                                    enabled = destructiveUnlocked && !busyAction,
                                    onCheckedChange = { next ->
                                        runWithFeedback("Updated package ${pkg.code}") {
                                            repository.setMarketPackage(pkg.code, pkg.orders, pkg.pricePoisha, next)
                                        }
                                    },
                                )
                            }
                        }
                    }
                    item {
                        BsdcCard {
                            Column(modifier = Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                Text("Marketplace setting override", fontWeight = FontWeight.Bold)
                                OutlinedTextField(value = settingKey, onValueChange = { settingKey = it }, label = { Text("Key") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                                OutlinedTextField(value = settingVal, onValueChange = { settingVal = it }, label = { Text("Value") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                                BsdcButton(
                                    label = "Save setting",
                                    enabled = destructiveUnlocked && settingKey.isNotBlank() && !busyAction,
                                    onClick = {
                                        runWithFeedback("Saved setting $settingKey") {
                                            repository.setMarketSetting(settingKey, settingVal)
                                        }
                                    },
                                )
                            }
                        }
                    }
                }

                StaffPanelId.ADS -> {
                    item {
                        Text("Ad credit review queue (${adCredits.size})", fontWeight = FontWeight.Bold)
                    }
                    items(adCredits, key = { it.id }) { req ->
                        BsdcCard {
                            Column(modifier = Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                Text("Txn: ${req.txnId} · ৳${req.credits / 100}", fontWeight = FontWeight.Bold)
                                Text("Sender: ${req.senderNumber} · ${req.createdAt.take(10)}", style = MaterialTheme.typography.bodySmall, color = colors.mutedText)
                                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    BsdcButton(
                                        label = "Approve",
                                        enabled = destructiveUnlocked && !busyAction,
                                        onClick = {
                                            runWithFeedback("Approved ad credits ${req.txnId}") {
                                                repository.decideAdCreditRequest(req.id, "approve")
                                            }
                                        },
                                    )
                                    BsdcButton(
                                        label = "Reject",
                                        secondary = true,
                                        enabled = destructiveUnlocked && !busyAction,
                                        onClick = {
                                            reasonText = ""
                                            reasonPrompt = ReasonActionPrompt(
                                                title = "Reject ad credits (${req.txnId})",
                                                description = "Mandatory reason delivered to advertiser (min 5 chars).",
                                                confirmLabel = "Reject",
                                                onConfirm = { r -> repository.decideAdCreditRequest(req.id, "reject", r) },
                                            )
                                        },
                                    )
                                }
                            }
                        }
                    }
                }

                StaffPanelId.ANALYTICS -> {
                    item { SparklineCard("Growth (30d)", growthPoints) }
                    item { SparklineCard("Revenue (30d)", revenuePoints) }
                    item { SparklineCard("Moderation (30d)", modAnalytics) }
                    item { SparklineCard("Retention cohorts (8w)", retentionPoints) }
                    if (topContent.isNotEmpty()) {
                        item {
                            BsdcCard {
                                Column(modifier = Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                    Text("Top content (14d)", fontWeight = FontWeight.Bold)
                                    topContent.take(6).forEach { row ->
                                        Text("${row.label} — ${row.primaryValue.toLong()}", style = MaterialTheme.typography.bodySmall)
                                    }
                                }
                            }
                        }
                    }
                    item {
                        BsdcButton(
                            label = if (bn) "নতুন স্ন্যাপশট তৈরি করুন" else "Create 30d growth snapshot",
                            enabled = destructiveUnlocked && !busyAction,
                            onClick = {
                                runWithFeedback("Created report snapshot") {
                                    repository.createReportSnapshot("growth", "Mobile Staff Snapshot (30d)", 30)
                                }
                            },
                            modifier = Modifier.fillMaxWidth(),
                        )
                    }
                    activeSnapshot?.let { snap ->
                        item {
                            BsdcCard {
                                Column(modifier = Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                    Text("Snapshot: ${snap.title}", fontWeight = FontWeight.Bold)
                                    Text(snap.payloadPreview, style = MaterialTheme.typography.labelSmall, color = colors.mutedText)
                                }
                            }
                        }
                    }
                    items(snapshots, key = { it.id }) { snap ->
                        BsdcCard {
                            Row(
                                modifier = Modifier.fillMaxWidth().padding(12.dp),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(snap.title.ifBlank { snap.kind }, fontWeight = FontWeight.Medium)
                                    Text(snap.createdAt.take(10), style = MaterialTheme.typography.labelSmall, color = colors.mutedText)
                                }
                                TextButton(onClick = {
                                    scope.launch {
                                        repository.fetchReportSnapshot(snap.id).onSuccess { activeSnapshot = it }
                                    }
                                }) { Text("Open") }
                            }
                        }
                    }
                }

                StaffPanelId.PLUGINS -> {
                    items(plugins, key = { it.key }) { plugin ->
                        BsdcCard {
                            Column(modifier = Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(plugin.title, fontWeight = FontWeight.Bold)
                                        Text("${plugin.key} · ${plugin.rolloutPercent}%", style = MaterialTheme.typography.labelSmall, color = colors.mutedText)
                                    }
                                    Switch(
                                        checked = plugin.isEnabled,
                                        enabled = destructiveUnlocked && !busyAction,
                                        onCheckedChange = { next ->
                                            runWithFeedback("Plugin ${plugin.key} → $next") {
                                                repository.setPluginEnabled(plugin.key, next)
                                            }
                                        },
                                    )
                                }
                                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                    listOf(0, 10, 25, 50, 100).forEach { pct ->
                                        FilterChip(
                                            selected = plugin.rolloutPercent == pct,
                                            enabled = destructiveUnlocked && !busyAction,
                                            onClick = {
                                                runWithFeedback("Rollout ${plugin.key} → $pct%") {
                                                    repository.setPluginRollout(plugin.key, pct, plugin.audience)
                                                }
                                            },
                                            label = { Text("$pct%") },
                                        )
                                    }
                                }
                            }
                        }
                    }
                }

                StaffPanelId.PORTALS -> {
                    val myRank = roleOrder(authority.role)
                    val allowedPortals = CORPORATE_PORTAL_LINKS.filter { myRank >= roleOrder(it.minRole) }
                    items(allowedPortals, key = { it.id }) { portal ->
                        BsdcCard {
                            Row(
                                modifier = Modifier.fillMaxWidth().padding(12.dp),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(portal.title, fontWeight = FontWeight.Bold)
                                    Text(portal.subtitle, style = MaterialTheme.typography.bodySmall, color = colors.mutedText)
                                }
                                IconButton(onClick = { onOpenExternal(portal.url) }) {
                                    Icon(Icons.Rounded.OpenInNew, contentDescription = "Open ${portal.title}")
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    reasonPrompt?.let { prompt ->
        val valid = reasonText.trim().length >= 5
        AlertDialog(
            onDismissRequest = { if (!busyAction) reasonPrompt = null },
            title = { Text(prompt.title) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(prompt.description, style = MaterialTheme.typography.bodySmall)
                    OutlinedTextField(
                        value = reasonText,
                        onValueChange = { reasonText = it.take(400) },
                        label = { Text("Reason (min 5 chars)") },
                        minLines = 2,
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
            },
            confirmButton = {
                BsdcButton(
                    label = prompt.confirmLabel,
                    enabled = valid && !busyAction,
                    busy = busyAction,
                    onClick = {
                        val submitted = reasonText.trim()
                        reasonPrompt = null
                        runWithFeedback(prompt.confirmLabel) { prompt.onConfirm(submitted) }
                    },
                )
            },
            dismissButton = {
                TextButton(onClick = { reasonPrompt = null }, enabled = !busyAction) {
                    Text(if (bn) "বাতিল" else "Cancel")
                }
            },
        )
    }
}

@Composable
private fun SparklineCard(title: String, points: List<StaffMetricPointDto>) {
    val colors = BsdcThemeTokens.colors
    BsdcCard {
        Column(
            modifier = Modifier.fillMaxWidth().padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text(title, fontWeight = FontWeight.Bold)
            if (points.isEmpty()) {
                Text("No series rows yet.", style = MaterialTheme.typography.bodySmall, color = colors.mutedText)
            } else {
                val values = points.takeLast(14).map { it.primaryValue.toFloat().coerceAtLeast(0f) }
                val maxVal = (values.maxOrNull() ?: 1f).coerceAtLeast(1f)
                val barColor = colors.brandStrong
                Canvas(modifier = Modifier.fillMaxWidth().height(64.dp)) {
                    val gap = 4.dp.toPx()
                    val count = values.size.coerceAtLeast(1)
                    val barW = ((size.width - gap * (count - 1)) / count).coerceAtLeast(3f)
                    values.forEachIndexed { idx, v ->
                        val h = (v / maxVal) * size.height
                        drawRoundRect(
                            color = barColor,
                            topLeft = Offset(idx * (barW + gap), size.height - h),
                            size = Size(barW, h.coerceAtLeast(2f)),
                            cornerRadius = CornerRadius(4f, 4f),
                        )
                    }
                }
            }
        }
    }
}

private fun roleOrder(role: BsdcRole?): Int = when (role) {
    BsdcRole.OWNER -> 6
    BsdcRole.ADMIN -> 5
    BsdcRole.MANAGER -> 4
    BsdcRole.MODERATOR -> 3
    BsdcRole.VENDOR -> 2
    BsdcRole.CREATOR -> 1
    else -> 0
}
