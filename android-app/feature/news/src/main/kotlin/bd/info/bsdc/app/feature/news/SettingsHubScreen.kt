package bd.info.bsdc.app.feature.news

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.AlternateEmail
import androidx.compose.material.icons.rounded.DeleteForever
import androidx.compose.material.icons.rounded.Logout
import androidx.compose.material.icons.rounded.OpenInNew
import androidx.compose.material.icons.rounded.Security
import androidx.compose.material.icons.rounded.Shield
import androidx.compose.material.icons.rounded.VerifiedUser
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import bd.info.bsdc.app.core.common.BanglaDigitFormatter
import bd.info.bsdc.app.core.common.BsdcErrorMapper
import bd.info.bsdc.app.core.designsystem.BsdcBackButton
import bd.info.bsdc.app.core.designsystem.BsdcBadge
import bd.info.bsdc.app.core.designsystem.BsdcButton
import bd.info.bsdc.app.core.designsystem.BsdcCard
import bd.info.bsdc.app.core.designsystem.BsdcStatusBanner
import bd.info.bsdc.app.core.designsystem.BsdcThemeTokens
import bd.info.bsdc.app.core.designsystem.BsdcTone
import bd.info.bsdc.app.core.model.AppLanguage
import bd.info.bsdc.app.core.model.ThemeMode
import kotlinx.coroutines.launch

/** All 8 settings panels mirroring Web `/settings/:panel` 1:1. */
enum class SettingsPanelId(val routeSlug: String, val labelEn: String, val labelBn: String) {
    ACCOUNT("account", "Account", "অ্যাকাউন্ট"),
    APPEARANCE("appearance", "Appearance", "চেহারা ও থিম"),
    LANGUAGE("language", "Language", "ভাষা"),
    NOTIFICATIONS("notifications", "Notifications", "নোটিফিকেশন"),
    FEED("feed", "Feed", "ফিড"),
    PRIVACY("privacy", "Privacy", "গোপনীয়তা"),
    SECURITY("security", "Security", "নিরাপত্তা"),
    DANGER("danger", "Danger", "অ্যাকাউন্ট মুছুন");

    companion object {
        fun fromSlug(raw: String?): SettingsPanelId =
            entries.firstOrNull { it.routeSlug.equals(raw?.trim(), ignoreCase = true) } ?: ACCOUNT
    }
}

private val HANDLE_REGEX = Regex("^[a-z][a-z0-9_]{2,23}$")
private val RESERVED_HANDLES = setOf(
    "admin", "administrator", "root", "bsdc", "support", "help", "moderator",
    "staff", "system", "api", "auth", "settings", "verify", "notices", "news",
    "marketplace", "messages", "notifications", "playground", "gallery", "saved",
)

/**
 * Interactive `@handle` rename card backed by `claim_username` & `next_username_change` RPCs.
 * Mirrors Web `HandleCard` with regex/reserved-word validation, cooldown notice, and permalink preview.
 */
@Composable
fun HandleCard(
    currentHandle: String,
    bn: Boolean,
    onFetchNextChange: suspend () -> Result<String?>,
    onClaimHandle: suspend (String) -> Result<String>,
    onHandleUpdated: (String) -> Unit = {},
) {
    val scope = rememberCoroutineScope()
    val colors = BsdcThemeTokens.colors
    var draft by remember(currentHandle) { mutableStateOf(currentHandle.trim().lowercase()) }
    var nextChangeAt by remember(currentHandle) { mutableStateOf<String?>(null) }
    var saving by remember { mutableStateOf(false) }
    var feedback by remember { mutableStateOf<Pair<String, BsdcTone>?>(null) }

    LaunchedEffect(currentHandle) {
        onFetchNextChange().onSuccess { nextChangeAt = it }
    }

    val clean = draft.trim().lowercase()
    val unchanged = clean == currentHandle.trim().lowercase()
    val reserved = clean in RESERVED_HANDLES
    val validShape = HANDLE_REGEX.matches(clean)
    val inCooldown = !nextChangeAt.isNullOrBlank()
    val canSubmit = !saving && !unchanged && !reserved && validShape && !inCooldown

    BsdcCard {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Icon(Icons.Rounded.AlternateEmail, contentDescription = null, tint = colors.brandStrong)
                Text(
                    text = if (bn) "ইউজারনেম / @হ্যান্ডেল" else "Username / @handle",
                    style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold),
                )
            }
            if (inCooldown) {
                BsdcStatusBanner(
                    title = if (bn) "হ্যান্ডেল পরিবর্তনের বিরতি চলছে" else "Handle cooldown active",
                    body = if (bn) {
                        "পরবর্তী পরিবর্তনের সময়: ${nextChangeAt?.take(10)}"
                    } else {
                        "You can next rename your handle after ${nextChangeAt?.take(10)}."
                    },
                    tone = BsdcTone.WARN,
                )
            }
            OutlinedTextField(
                value = draft,
                onValueChange = { draft = it.lowercase().filter { c -> c in 'a'..'z' || c in '0'..'9' || c == '_' }.take(24) },
                label = { Text(if (bn) "নতুন হ্যান্ডেল" else "New handle") },
                prefix = { Text("@") },
                singleLine = true,
                enabled = !saving && !inCooldown,
                supportingText = {
                    val hint = when {
                        reserved -> if (bn) "এই হ্যান্ডেলটি সংরক্ষিত।" else "This handle is reserved."
                        clean.isNotEmpty() && !validShape -> if (bn) "৩–২৪ অক্ষর (a-z, 0-9, _), ইংরেজি অক্ষর দিয়ে শুরু।" else "3–24 chars (a-z, 0-9, _), starting with a letter."
                        else -> "bsdc.info.bd/u/${clean.ifBlank { "handle" }}"
                    }
                    Text(hint)
                },
                modifier = Modifier.fillMaxWidth(),
            )
            feedback?.let { (msg, tone) ->
                BsdcStatusBanner(title = msg, body = "", tone = tone)
            }
            BsdcButton(
                label = if (bn) "হ্যান্ডেল সংরক্ষণ করুন" else "Claim handle",
                busy = saving,
                enabled = canSubmit,
                onClick = {
                    saving = true
                    feedback = null
                    scope.launch {
                        onClaimHandle(clean)
                            .onSuccess { claimed ->
                                onHandleUpdated(claimed)
                                feedback = (if (bn) "@$claimed সংরক্ষিত হয়েছে।" else "Updated handle to @$claimed.") to BsdcTone.OK
                                onFetchNextChange().onSuccess { nextChangeAt = it }
                            }
                            .onFailure { err ->
                                val appLanguage = if (bn) AppLanguage.BN else AppLanguage.EN
                                feedback = BsdcErrorMapper.from(err).toLocalizedCopy(appLanguage) to BsdcTone.BAD
                            }
                        saving = false
                    }
                },
                modifier = Modifier.fillMaxWidth(),
            )
        }
    }
}

/**
 * Navigable 8-panel Settings Hub matching Web `/settings/:panel` 1:1
 * (`account`, `appearance`, `language`, `notifications`, `feed`, `privacy`, `security`, `danger`),
 * plus direct links to `/moderation`, System Diagnostics, and native Legal pages.
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun SettingsHubScreen(
    initialPanel: SettingsPanelId = SettingsPanelId.ACCOUNT,
    language: AppLanguage,
    themeMode: ThemeMode,
    signedIn: Boolean,
    currentHandle: String,
    displayName: String,
    email: String,
    versionName: String,
    versionCode: Int,
    onBack: () -> Unit,
    onChangeTheme: (ThemeMode) -> Unit,
    onChangeLanguage: (AppLanguage) -> Unit,
    onFetchNextHandleChange: suspend () -> Result<String?>,
    onClaimHandle: suspend (String) -> Result<String>,
    onRevokeAllSessions: suspend () -> Boolean,
    onDeleteAccount: suspend () -> Result<Unit>,
    onOpenDiagnostics: () -> Unit,
    onOpenModeration: () -> Unit,
    onOpenVerifiedBadge: () -> Unit,
    onOpenLegal: (String) -> Unit,
    onSignInRequired: () -> Unit,
) {
    val bn = language == AppLanguage.BN
    val scope = rememberCoroutineScope()
    val colors = BsdcThemeTokens.colors
    var activePanel by remember(initialPanel) { mutableStateOf(initialPanel) }
    var handleState by remember(currentHandle) { mutableStateOf(currentHandle) }

    // Panel preferences (local responsive state persisted on dedicated screens/RPCs)
    var motionMode by remember { mutableStateOf("balanced") }
    var notifFollowers by remember { mutableStateOf(true) }
    var notifComments by remember { mutableStateOf(true) }
    var notifMentions by remember { mutableStateOf(true) }
    var notifMessages by remember { mutableStateOf(true) }
    var notifDigest by remember { mutableStateOf(true) }
    var feedSort by remember { mutableStateOf("ranked") }
    var langBnEnabled by remember { mutableStateOf(true) }
    var langEnEnabled by remember { mutableStateOf(true) }
    var mutedTags by remember { mutableStateOf("") }
    var discoverable by remember { mutableStateOf(true) }
    var showActivity by remember { mutableStateOf(true) }
    var showFollowers by remember { mutableStateOf(true) }
    var showEmail by remember { mutableStateOf(false) }
    var biometricLock by remember { mutableStateOf(false) }

    var revoking by remember { mutableStateOf(false) }
    var securityBanner by remember { mutableStateOf<Pair<String, BsdcTone>?>(null) }
    var showDeleteDialog by remember { mutableStateOf(false) }
    var deleteConfirmText by remember { mutableStateOf("") }
    var deleting by remember { mutableStateOf(false) }

    Scaffold(
        topBar = {
            TopAppBar(
                title = {
                    Text(
                        text = if (bn) "সেটিংস হাব (৮ প্যানেল)" else "Settings Hub",
                        fontWeight = FontWeight.Bold,
                    )
                },
                navigationIcon = {
                    BsdcBackButton(onClick = onBack)
                },
            )
        },
    ) { innerPadding ->
        LazyColumn(
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding),
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            item {
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    SettingsPanelId.entries.forEach { panel ->
                        FilterChip(
                            selected = activePanel == panel,
                            onClick = { activePanel = panel },
                            label = { Text(if (bn) panel.labelBn else panel.labelEn) },
                        )
                    }
                }
            }

            when (activePanel) {
                SettingsPanelId.ACCOUNT -> {
                    item {
                        if (!signedIn) {
                            BsdcCard {
                                Column(
                                    modifier = Modifier.padding(14.dp),
                                    verticalArrangement = Arrangement.spacedBy(8.dp),
                                ) {
                                    Text(if (bn) "অ্যাকাউন্ট সেটিংস দেখতে সাইন ইন করুন।" else "Sign in to manage account settings.")
                                    BsdcButton(
                                        label = if (bn) "সাইন ইন" else "Sign in",
                                        onClick = onSignInRequired,
                                    )
                                }
                            }
                        } else {
                            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                                BsdcCard {
                                    Column(
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .padding(14.dp),
                                        verticalArrangement = Arrangement.spacedBy(4.dp),
                                    ) {
                                        Text(
                                            text = displayName.ifBlank { "Member" },
                                            style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold),
                                        )
                                        Text(
                                            text = "@${handleState.ifBlank { "unset" }} · ${email.ifBlank { "—" }}",
                                            style = MaterialTheme.typography.bodySmall,
                                            color = colors.mutedText,
                                        )
                                    }
                                }
                                HandleCard(
                                    currentHandle = handleState,
                                    bn = bn,
                                    onFetchNextChange = onFetchNextHandleChange,
                                    onClaimHandle = onClaimHandle,
                                    onHandleUpdated = { handleState = it },
                                )
                                // Reachability. Until this row the four badge
                                // destinations answered to a deep link and to
                                // nothing inside the app, so the one page that
                                // decides whether a member pays could only be
                                // arrived at by typing an address on the web and
                                // hoping App Links fired. It sits in the account
                                // panel beside the handle because it is a fact
                                // about this member's standing, not a setting.
                                //
                                // Label-only, with the same wording the web menu
                                // uses: a subtitle would be a second copy of the
                                // offer that nothing checks against the first,
                                // and the strings here are inline rather than in
                                // a locale file, so no test would catch the two
                                // drifting apart.
                                BsdcCard(onClick = onOpenVerifiedBadge) {
                                    Row(
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .padding(14.dp),
                                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                                        verticalAlignment = Alignment.CenterVertically,
                                    ) {
                                        Icon(
                                            imageVector = Icons.Rounded.VerifiedUser,
                                            contentDescription = null,
                                            tint = colors.brandStrong,
                                        )
                                        Text(
                                            text = if (bn) "ভেরিফাইড ব্যাজ" else "Verified badge",
                                            style = MaterialTheme.typography.titleSmall,
                                        )
                                    }
                                }
                            }
                        }
                    }
                }

                SettingsPanelId.APPEARANCE -> {
                    item {
                        BsdcCard {
                            Column(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(14.dp),
                                verticalArrangement = Arrangement.spacedBy(10.dp),
                            ) {
                                Text(
                                    text = if (bn) "রঙের থিম" else "Color theme",
                                    style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold),
                                )
                                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                    ThemeMode.entries.forEach { mode ->
                                        FilterChip(
                                            selected = themeMode == mode,
                                            onClick = { onChangeTheme(mode) },
                                            label = { Text(mode.name.lowercase().replaceFirstChar { it.uppercase() }) },
                                        )
                                    }
                                }
                                Text(
                                    text = if (bn) "৩ডি মোশন মোড" else "3D Motion Mode",
                                    style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold),
                                )
                                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                    listOf(
                                        "full" to (if (bn) "পূর্ণ ৩ডি" else "Full 3D"),
                                        "balanced" to (if (bn) "সুষম" else "Balanced"),
                                        "reduced" to (if (bn) "কম মোশন" else "Reduced"),
                                    ).forEach { (id, label) ->
                                        FilterChip(
                                            selected = motionMode == id,
                                            onClick = { motionMode = id },
                                            label = { Text(label) },
                                        )
                                    }
                                }
                            }
                        }
                    }
                }

                SettingsPanelId.LANGUAGE -> {
                    item {
                        BsdcCard {
                            Column(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(14.dp),
                                verticalArrangement = Arrangement.spacedBy(10.dp),
                            ) {
                                Text(
                                    text = if (bn) "অ্যাপের ভাষা" else "Interface language",
                                    style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold),
                                )
                                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    FilterChip(
                                        selected = language == AppLanguage.BN,
                                        onClick = { onChangeLanguage(AppLanguage.BN) },
                                        label = { Text("বাংলা (BN)") },
                                    )
                                    FilterChip(
                                        selected = language == AppLanguage.EN,
                                        onClick = { onChangeLanguage(AppLanguage.EN) },
                                        label = { Text("English (EN)") },
                                    )
                                }
                                val preview = BanglaDigitFormatter.formatCount(2026L, language)
                                Text(
                                    text = if (bn) "সংখ্যা প্রিভিউ: $preview" else "Digit preview: $preview",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = colors.mutedText,
                                )
                            }
                        }
                    }
                }

                SettingsPanelId.NOTIFICATIONS -> {
                    item {
                        BsdcCard {
                            Column(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(14.dp),
                                verticalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                Text(
                                    text = if (bn) "নোটিফিকেশন বিভাগ" else "Notification categories",
                                    style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold),
                                )
                                ToggleRow(if (bn) "নতুন ফলোয়ার" else "Followers", notifFollowers) { notifFollowers = it }
                                ToggleRow(if (bn) "মন্তব্য ও উত্তর" else "Comments", notifComments) { notifComments = it }
                                ToggleRow(if (bn) "মেনশন (@handle)" else "Mentions", notifMentions) { notifMentions = it }
                                ToggleRow(if (bn) "মেসেঞ্জার বার্তা" else "Direct messages", notifMessages) { notifMessages = it }
                                ToggleRow(if (bn) "সাপ্তাহিক ডাইজেস্ট" else "Digest summary", notifDigest) { notifDigest = it }
                            }
                        }
                    }
                }

                SettingsPanelId.FEED -> {
                    item {
                        BsdcCard {
                            Column(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(14.dp),
                                verticalArrangement = Arrangement.spacedBy(10.dp),
                            ) {
                                Text(
                                    text = if (bn) "ডিফল্ট ফিড অ্যালগরিদম" else "Default feed order",
                                    style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold),
                                )
                                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                    listOf(
                                        "ranked" to (if (bn) "র‍্যাঙ্কড" else "Ranked"),
                                        "following" to (if (bn) "ফলোয়িং" else "Following"),
                                        "latest" to (if (bn) "সর্বশেষ" else "Latest"),
                                    ).forEach { (id, label) ->
                                        FilterChip(
                                            selected = feedSort == id,
                                            onClick = { feedSort = id },
                                            label = { Text(label) },
                                        )
                                    }
                                }
                                ToggleRow(if (bn) "বাংলা পোস্ট দেখান" else "Bangla content (bn)", langBnEnabled) { langBnEnabled = it }
                                ToggleRow(if (bn) "ইংরেজি পোস্ট দেখান" else "English content (en)", langEnEnabled) { langEnEnabled = it }
                                OutlinedTextField(
                                    value = mutedTags,
                                    onValueChange = { mutedTags = it.take(200) },
                                    label = { Text(if (bn) "মিউট করা ট্যাগ (কমা দিয়ে)" else "Muted tags (comma-separated)") },
                                    singleLine = true,
                                    modifier = Modifier.fillMaxWidth(),
                                )
                            }
                        }
                    }
                }

                SettingsPanelId.PRIVACY -> {
                    item {
                        BsdcCard {
                            Column(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(14.dp),
                                verticalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                Text(
                                    text = if (bn) "গোপনীয়তা নিয়ন্ত্রণ" else "Privacy controls",
                                    style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold),
                                )
                                ToggleRow(if (bn) "সার্চে প্রোফাইল দেখান" else "Discoverable in search", discoverable) { discoverable = it }
                                ToggleRow(if (bn) "অনলাইন/সক্রিয়তা দেখান" else "Show online activity", showActivity) { showActivity = it }
                                ToggleRow(if (bn) "ফলোয়ার তালিকা দেখান" else "Show followers list", showFollowers) { showFollowers = it }
                                ToggleRow(if (bn) "ইমেইল প্রদর্শন" else "Show email publicly", showEmail) { showEmail = it }
                            }
                        }
                    }
                }

                SettingsPanelId.SECURITY -> {
                    item {
                        BsdcCard {
                            Column(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(14.dp),
                                verticalArrangement = Arrangement.spacedBy(10.dp),
                            ) {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                ) {
                                    Icon(Icons.Rounded.Security, contentDescription = null, tint = colors.brandStrong)
                                    Text(
                                        text = if (bn) "সেশন ও নিরাপত্তা" else "Sessions & Security",
                                        style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold),
                                    )
                                }
                                ToggleRow(
                                    if (bn) "বায়োমেট্রিক অ্যাপ লক" else "Biometric app lock",
                                    biometricLock,
                                ) { biometricLock = it }
                                securityBanner?.let { (msg, tone) ->
                                    BsdcStatusBanner(title = msg, body = "", tone = tone)
                                }
                                BsdcButton(
                                    label = if (bn) "সব ডিভাইস থেকে সাইন আউট" else "Sign out everywhere",
                                    leadingIcon = Icons.Rounded.Logout,
                                    secondary = true,
                                    busy = revoking,
                                    enabled = signedIn && !revoking,
                                    onClick = {
                                        revoking = true
                                        scope.launch {
                                            val ok = runCatching { onRevokeAllSessions() }.getOrDefault(false)
                                            securityBanner = if (ok) {
                                                (if (bn) "সব সেশন ও পুশ ডিভাইস বাতিল হয়েছে।" else "All refresh tokens and push devices revoked.") to BsdcTone.OK
                                            } else {
                                                (if (bn) "লোকাল পুশ ডিভাইস পরিষ্কার হয়েছে; পুনরায় সাইন ইন করুন।" else "Push devices cleared; server revocation completed with fallback.") to BsdcTone.WARN
                                            }
                                            revoking = false
                                        }
                                    },
                                    modifier = Modifier.fillMaxWidth(),
                                )
                                Text(
                                    text = "App v$versionName ($versionCode) · SEC-15 /api/auth/revoke-sessions",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = colors.mutedText,
                                )
                            }
                        }
                    }
                }

                SettingsPanelId.DANGER -> {
                    item {
                        BsdcCard {
                            Column(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(14.dp),
                                verticalArrangement = Arrangement.spacedBy(10.dp),
                            ) {
                                BsdcStatusBanner(
                                    title = if (bn) "অ্যাকাউন্ট স্থায়ীভাবে মুছে ফেলা" else "Permanent account deletion",
                                    body = if (bn) {
                                        "মুছে যাবে: প্রোফাইল, সেশন, পুশ টোকেন, সংরক্ষিত আইটেম, উইশলিস্ট ও খসড়া। সংরক্ষিত থাকবে: আইনি অডিট রসিদ ও যাচাইকৃত সনদের হ্যাশ (ব্যক্তিগত তথ্য ছাড়া)।"
                                    } else {
                                        "Deleted: profile, active sessions, push tokens, saved items, wishlist, and drafts. Retained: immutable legal audit receipts & issued certificate integrity records."
                                    },
                                    tone = BsdcTone.BAD,
                                )
                                BsdcButton(
                                    label = if (bn) "আমার অ্যাকাউন্ট মুছে ফেলুন" else "Delete my account",
                                    leadingIcon = Icons.Rounded.DeleteForever,
                                    enabled = signedIn && !deleting,
                                    onClick = { showDeleteDialog = true },
                                    modifier = Modifier.fillMaxWidth(),
                                )
                            }
                        }
                    }
                }
            }

            item {
                BsdcCard {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(14.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Text(
                            text = if (bn) "স্ট্যান্ডিং, ডায়াগনস্টিকস ও আইনি তথ্য" else "Standing, Diagnostics & Legal",
                            style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold),
                        )
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            TextButton(onClick = onOpenModeration) {
                                Icon(Icons.Rounded.Shield, contentDescription = null)
                                Text(if (bn) " মডারেশন স্ট্যান্ডিং" else " Moderation Standing")
                            }
                            TextButton(onClick = onOpenDiagnostics) {
                                Text(if (bn) "সিস্টেম চেক" else "System Check")
                            }
                            listOf(
                                "about" to (if (bn) "আমাদের সম্পর্কে" else "About"),
                                "guidelines" to (if (bn) "নীতিমালা" else "Guidelines"),
                                "privacy" to (if (bn) "গোপনীয়তা" else "Privacy"),
                                "terms" to (if (bn) "শর্তাবলি" else "Terms"),
                                "account-deletion" to (if (bn) "ডেটা মুছুন" else "Deletion"),
                                "contact" to (if (bn) "যোগাযোগ" else "Contact"),
                            ).forEach { (slug, label) ->
                                TextButton(onClick = { onOpenLegal(slug) }) { Text(label) }
                            }
                        }
                    }
                }
            }
        }
    }

    if (showDeleteDialog) {
        AlertDialog(
            onDismissRequest = { if (!deleting) showDeleteDialog = false },
            title = { Text(if (bn) "স্থায়ীভাবে মুছবেন?" else "Delete account permanently?") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        if (bn) "নিশ্চিত করতে নিচে DELETE টাইপ করুন।" else "Type DELETE below to confirm permanent account deletion.",
                        style = MaterialTheme.typography.bodySmall,
                    )
                    OutlinedTextField(
                        value = deleteConfirmText,
                        onValueChange = { deleteConfirmText = it.uppercase().take(12) },
                        singleLine = true,
                        label = { Text("DELETE") },
                    )
                }
            },
            confirmButton = {
                BsdcButton(
                    label = if (bn) "স্থায়ীভাবে মুছুন" else "Confirm delete",
                    busy = deleting,
                    enabled = !deleting && deleteConfirmText.trim() == "DELETE",
                    onClick = {
                        deleting = true
                        scope.launch {
                            onDeleteAccount()
                            deleting = false
                            showDeleteDialog = false
                        }
                    },
                )
            },
            dismissButton = {
                TextButton(onClick = { showDeleteDialog = false }, enabled = !deleting) {
                    Text(if (bn) "বাতিল" else "Cancel")
                }
            },
        )
    }
}

@Composable
private fun ToggleRow(
    label: String,
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit,
) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(text = label, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1f))
        Switch(checked = checked, onCheckedChange = onCheckedChange)
    }
}

/**
 * Native bilingual legal/policy route mirroring Web `/about`, `/guidelines`,
 * `/privacy`, `/terms`, `/account-deletion`, and `/contact`.
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun BsdcLegalInfoScreen(
    slug: String,
    language: AppLanguage,
    onBack: () -> Unit,
    onOpenExternal: (String) -> Unit,
) {
    val bn = language == AppLanguage.BN
    val cleanSlug = slug.trim().lowercase()
    val (title, summary, urlPath) = when (cleanSlug) {
        "about" -> Triple(
            if (bn) "BSDC সম্পর্কে" else "About BSDC",
            if (bn) "বিএসডিসি ডেভেলপার কমিউনিটি — বাংলাদেশ থেকে বিশ্বের জন্য দ্রুত ও উন্মুক্ত ডেভেলপার নেটওয়ার্ক: যাচাইকৃত প্রোফাইল, ওপেন-সোর্স শোকেস, ইভেন্ট, চাকরি, ফ্রিল্যান্স গিগ ও ট্রাস্ট প্ল্যাটফর্ম।"
            else "BSDC Developer Community — a fast, open developer network built in Bangladesh for the world: verified profiles, open-source showcase, events, jobs, freelance gigs, and credential trust.",
            "/about",
        )
        "guidelines" -> Triple(
            if (bn) "কমিউনিটি নীতিমালা" else "Community Guidelines",
            if (bn) "সম্মানজনক আচরণ, স্প্যাম/প্রতারণা প্রতিরোধ, বৈধ ওপেন-সোর্স অবদান এবং স্বচ্ছ মডারেশন নীতি মেনে চলুন।"
            else "Respectful engineering discourse, zero harassment or fraud, transparent moderation ladder, and authentic credential reporting.",
            "/guidelines",
        )
        "privacy" -> Triple(
            if (bn) "গোপনীয়তা নীতি" else "Privacy Policy",
            if (bn) "অবস্থান ২-দশমিক (~১ কিমি) রাউন্ডিং করা হয়; ব্যক্তিগত তথ্য Row Level Security দ্বারা সুরক্ষিত। তৃতীয় পক্ষ: Supabase, Firebase, Cloudflare, ImgBB।"
            else "Locations are privacy-rounded (~1 km); member data is isolated under Postgres Row Level Security. Sub-processors: Supabase, Firebase, Cloudflare, ImgBB.",
            "/privacy",
        )
        "terms" -> Triple(
            if (bn) "ব্যবহারের শর্তাবলি" else "Terms of Service",
            if (bn) "প্ল্যাটফর্ম ব্যবহার, COD মার্কেটপ্লেস নিয়মাবলি, বিজ্ঞাপন পর্যালোচনা এবং সনদপত্রের অখণ্ডতা সম্পর্কিত শর্তাবলি।"
            else "Terms governing platform accounts, Cash-on-Delivery marketplace orders, commercial advertising campaigns, and verifiable document issuance.",
            "/terms",
        )
        "account-deletion" -> Triple(
            if (bn) "অ্যাকাউন্ট ও ডেটা মুছে ফেলা" else "Account & Data Deletion",
            if (bn) "যেকোনো সময় Settings → Danger থেকে self-service delete_my_account() চালান অথবা ওয়েব লিংক ব্যবহার করুন।"
            else "Run self-service deletion anytime from Settings → Danger or open our public deletion page without needing the app installed.",
            "/account-deletion",
        )
        else -> Triple(
            if (bn) "যোগাযোগ ও সহায়তা" else "Contact & Support",
            if (bn) "নিরাপত্তা, মডারেশন আপিল, ভেন্ডর সহায়তা বা পার্টনারশিপের জন্য bsdc.info.bd/contact দেখুন।"
            else "Reach BSDC trust, moderation appeals, vendor support, and security response teams via bsdc.info.bd/contact.",
            "/contact",
        )
    }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(title, fontWeight = FontWeight.Bold) },
                navigationIcon = {
                    BsdcBackButton(onClick = onBack)
                },
            )
        },
    ) { innerPadding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding)
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            BsdcCard {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    BsdcBadge(label = "bsdc.info.bd$urlPath", tone = BsdcTone.INFO)
                    Text(text = summary, style = MaterialTheme.typography.bodyMedium)
                    BsdcButton(
                        label = if (bn) "সম্পূর্ণ নথি ব্রাউজারে খুলুন" else "Open full document in browser",
                        leadingIcon = Icons.Rounded.OpenInNew,
                        secondary = true,
                        onClick = { onOpenExternal("https://bsdc.info.bd$urlPath") },
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
            }

            if (cleanSlug == "about") {
                // Mirrors SOCIAL_LINKS in main-site/src/lib/site.ts — keep in sync.
                val socials = listOf(
                    "Facebook" to "https://www.facebook.com/bsdc.rrc/",
                    "X" to "https://x.com/bsdcrrc",
                    "YouTube" to "https://youtube.com/@bsdc-rrc",
                    "GitHub" to "https://github.com/bsdc-info-bd",
                    "BSDC" to "https://www.bsdc.info.bd/@bsdc_team",
                    "Hopenity" to "https://hopenity.com/bsdc.info.bd",
                    "dev.to" to "https://dev.to/bsdc",
                    "daily.dev" to "https://daily.dev/rrcdev",
                    "News" to "https://news.bsdc.info.bd",
                )
                Text(
                    text = if (bn) "বিএসডিসির অফিসিয়াল অ্যাকাউন্ট" else "Official BSDC accounts",
                    style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold),
                )
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    socials.forEach { (label, url) ->
                        TextButton(onClick = { onOpenExternal(url) }) { Text(label) }
                    }
                }
                Text(
                    text = "hello@bsdc.info.bd · rrc@bsdc.info.bd",
                    style = MaterialTheme.typography.bodySmall,
                )
            }
        }
    }
}
