package bd.info.bsdc.app.feature.notifications

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.DeleteSweep
import androidx.compose.material.icons.rounded.DoneAll
import androidx.compose.material.icons.rounded.NotificationsActive
import androidx.compose.material.icons.rounded.NotificationsNone
import androidx.compose.material.icons.rounded.PhoneAndroid
import androidx.compose.material.icons.rounded.Tune
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Scaffold
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.tween
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import bd.info.bsdc.app.core.common.BanglaDigitFormatter
import bd.info.bsdc.app.core.common.VerifiedBadgeRule
import bd.info.bsdc.app.core.designsystem.BsdcBackButton
import bd.info.bsdc.app.core.designsystem.BsdcBadge
import bd.info.bsdc.app.core.designsystem.BsdcButton
import bd.info.bsdc.app.core.designsystem.BsdcCard
import bd.info.bsdc.app.core.designsystem.BsdcEmptyState
import bd.info.bsdc.app.core.designsystem.BsdcStatusBanner
import bd.info.bsdc.app.core.designsystem.BsdcThemeTokens
import bd.info.bsdc.app.core.designsystem.BsdcTone
import bd.info.bsdc.app.core.designsystem.BsdcVerifiedNudgeCard
import bd.info.bsdc.app.core.media.BsdcAvatar
import bd.info.bsdc.app.core.model.AppLanguage
import bd.info.bsdc.app.core.model.NotificationPrefs
import bd.info.bsdc.app.core.network.AppUiPreferences
import bd.info.bsdc.app.core.push.BsdcPushRegistrationManager
import bd.info.bsdc.app.core.push.PushEventBus
import bd.info.bsdc.app.core.push.RegisteredFcmDevice
import coil3.ImageLoader
import java.time.Instant
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun NotificationsScreen(
    viewerUid: String?,
    initialPrefs: NotificationPrefs,
    repository: NotificationsRepository,
    pushManager: BsdcPushRegistrationManager,
    imageLoader: ImageLoader,
    language: AppLanguage,
    onBack: () -> Unit,
    onSignInRequired: () -> Unit,
    onNavigatePath: (String) -> Unit,
    liveRefreshNonce: Int = 0,
    /**
     * The signed-in member's own badge cover, or null while their profile has
     * not loaded — the distinction the recommendation rule needs, because an
     * unloaded profile must not be read as "this member has no badge" and then
     * sold one. `VerifiedBadgeRule.Cover.of(authState.profile)` at the call site.
     */
    badgeCover: VerifiedBadgeRule.Cover? = null,
) {
    val bn = language == AppLanguage.BN
    val scope = rememberCoroutineScope()
    // The badge recommendation keeps its dismissal in the device preference
    // store, so this screen needs the context it was previously happy without.
    val context = LocalContext.current

    // When this member last chose "not now" on the badge recommendation: a
    // preference of this device, stored beside the theme and language choices.
    var badgeNudgeDismissedAt by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(Unit) {
        badgeNudgeDismissedAt = withContext(Dispatchers.IO) {
            AppUiPreferences.getBadgeNudgeDismissedAt(context)
        }
    }

    var items by remember { mutableStateOf<List<NotificationInboxItem>>(emptyList()) }
    var devices by remember { mutableStateOf<List<RegisteredFcmDevice>>(emptyList()) }
    var webDevices by remember { mutableStateOf<List<RegisteredWebPushDevice>>(emptyList()) }
    var quietHours by remember { mutableStateOf(QuietHoursPrefs()) }
    var smartPrefs by remember { mutableStateOf(SmartNotificationPrefs()) }
    var prefs by remember(initialPrefs) { mutableStateOf(initialPrefs) }
    var filter by rememberSaveable { mutableStateOf(NotificationsFilterEngine.CategoryFilter.ALL) }
    var refreshing by remember { mutableStateOf(false) }
    var errorMsg by remember { mutableStateOf<String?>(null) }
    var pushMsg by remember { mutableStateOf<String?>(null) }
    var showPrefsSheet by remember { mutableStateOf(false) }
    var refreshNonce by remember { mutableIntStateOf(0) }

    LaunchedEffect(viewerUid) {
        if (viewerUid.isNullOrBlank()) return@LaunchedEffect
        PushEventBus.events.collect {
            refreshNonce++
        }
    }

    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) {
        if (!viewerUid.isNullOrBlank()) {
            refreshNonce++
        }
    }

    LaunchedEffect(viewerUid, refreshNonce, liveRefreshNonce) {
        if (viewerUid.isNullOrBlank()) return@LaunchedEffect
        refreshing = true
        runCatching { repository.fetchInbox() }
            .onSuccess { list ->
                items = list
                errorMsg = null
            }
            .onFailure { err -> errorMsg = err.message }
        devices = runCatching { pushManager.listMyDevices() }.getOrDefault(emptyList())
        webDevices = runCatching { repository.fetchWebPushDevices() }.getOrDefault(emptyList())
        quietHours = runCatching { repository.fetchQuietHours() }.getOrDefault(quietHours)
        smartPrefs = runCatching { repository.fetchSmartNotificationPreferences() }.getOrDefault(smartPrefs)
        refreshing = false
    }

    Scaffold(
        topBar = {
            TopAppBar(
                navigationIcon = {
                    BsdcBackButton(onClick = onBack)
                },
                title = {
                    Text(if (bn) "বিজ্ঞপ্তি" else "Notifications")
                },
                actions = {
                    if (items.any { it.isUnread }) {
                        IconButton(
                            onClick = {
                                scope.launch {
                                    runCatching { repository.markInboxRead(null) }
                                        .onSuccess { refreshNonce++ }
                                        .onFailure { err -> errorMsg = err.message ?: (if (bn) "আপডেট ব্যর্থ" else "Failed to mark read.") }
                                }
                            },
                        ) {
                            Icon(
                                Icons.Rounded.DoneAll,
                                contentDescription = if (bn) "সব পঠিত" else "Mark all read",
                            )
                        }
                    }
                    if (items.any { !it.isUnread }) {
                        IconButton(
                            onClick = {
                                scope.launch {
                                    runCatching { repository.clearInbox() }
                                        .onSuccess { refreshNonce++ }
                                        .onFailure { err -> errorMsg = err.message ?: (if (bn) "মুছে ফেলা যায়নি" else "Failed to clear notifications.") }
                                }
                            },
                        ) {
                            Icon(
                                Icons.Rounded.DeleteSweep,
                                contentDescription = if (bn) "পঠিত মুছুন" else "Clear read",
                            )
                        }
                    }
                    if (!viewerUid.isNullOrBlank()) {
                        IconButton(onClick = { showPrefsSheet = true }) {
                            Icon(
                                Icons.Rounded.Tune,
                                contentDescription = if (bn) "বিজ্ঞপ্তি সেটিংস" else "Notification settings",
                            )
                        }
                    }
                },
            )
        },
    ) { inner ->
        if (viewerUid.isNullOrBlank()) {
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(inner)
                    .padding(16.dp),
                verticalArrangement = Arrangement.Center,
            ) {
                BsdcEmptyState(
                    icon = Icons.Rounded.NotificationsNone,
                    title = if (bn) "বিজ্ঞপ্তি দেখতে সাইন ইন করুন" else "Sign in to view notifications",
                    subtitle = if (bn) {
                        "মন্তব্য, উত্তর, মেনশন, মেসেঞ্জার এবং অর্ডার পুশ বিজ্ঞপ্তি এখানে দেখা যাবে।"
                    } else {
                        "Comments, replies, mentions, Messenger messages, and verification alerts appear here."
                    },
                    actionLabel = if (bn) "সাইন ইন" else "Sign In",
                    onAction = onSignInRequired,
                )
            }
            return@Scaffold
        }

        val filtered = remember(items, filter) {
            items.filter { NotificationsFilterEngine.matchesFilter(it.kind, it.isUnread, filter) }
        }

        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(inner),
        ) {
            LazyRow(
                contentPadding = PaddingValues(horizontal = 16.dp, vertical = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                items(NotificationsFilterEngine.CategoryFilter.entries) { f ->
                    val label = when (f) {
                        NotificationsFilterEngine.CategoryFilter.ALL -> if (bn) "সব" else "All"
                        NotificationsFilterEngine.CategoryFilter.UNREAD -> if (bn) "অপঠিত" else "Unread"
                        NotificationsFilterEngine.CategoryFilter.SOCIAL -> if (bn) "সামাজিক" else "Community"
                        NotificationsFilterEngine.CategoryFilter.MESSAGES -> if (bn) "বার্তা" else "Messages"
                        NotificationsFilterEngine.CategoryFilter.ALERTS -> if (bn) "সতর্কতা" else "Alerts"
                    }
                    FilterChip(selected = filter == f, onClick = { filter = f }, label = { Text(label) })
                }
            }

            pushMsg?.let { msg ->
                BsdcStatusBanner(
                    title = if (bn) "পুশ ডিভাইস" else "Push registration",
                    body = msg,
                    tone = BsdcTone.INFO,
                    modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
                )
            }

            errorMsg?.let { err ->
                BsdcStatusBanner(
                    title = if (bn) "লোড ব্যর্থ হয়েছে" else "Failed to load",
                    body = err,
                    tone = BsdcTone.BAD,
                    modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
                )
            }

            PullToRefreshBox(
                isRefreshing = refreshing,
                onRefresh = { refreshNonce++ },
                modifier = Modifier.weight(1f),
            ) {
                if (filtered.isEmpty() && !refreshing) {
                    LazyColumn(
                        modifier = Modifier.fillMaxSize(),
                        contentPadding = PaddingValues(16.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        item {
                            PushReadinessCard(
                                bn = bn,
                                devicesCount = devices.count { it.state == "live" },
                                language = language,
                                onRegisterNow = {
                                    scope.launch {
                                        pushManager.registerCurrentDevice(viewerUid, language)
                                            .onSuccess {
                                                pushMsg = if (bn) "এই Android ডিভাইস FCM-এ নিবন্ধিত হয়েছে।" else "Registered this Android device for FCM push."
                                                refreshNonce++
                                            }
                                            .onFailure { e ->
                                                pushMsg = e.message
                                            }
                                    }
                                },
                                onOpenPrefs = { showPrefsSheet = true },
                            )
                        }
                        item {
                            BsdcEmptyState(
                                icon = Icons.Rounded.NotificationsNone,
                                title = if (bn) "সবকিছু দেখা হয়ে গেছে" else "You're all caught up",
                                subtitle = if (bn) "কোনো নতুন বিজ্ঞপ্তি নেই।" else "No notifications match this filter.",
                            )
                        }
                    }
                } else {
                    LazyColumn(
                        modifier = Modifier.fillMaxSize(),
                        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 8.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        item {
                            PushReadinessCard(
                                bn = bn,
                                devicesCount = devices.count { it.state == "live" },
                                language = language,
                                onRegisterNow = {
                                    scope.launch {
                                        pushManager.registerCurrentDevice(viewerUid, language)
                                            .onSuccess {
                                                pushMsg = if (bn) "এই Android ডিভাইস নিবন্ধিত হয়েছে।" else "Android push device updated."
                                                refreshNonce++
                                            }
                                            .onFailure { e -> pushMsg = e.message }
                                    }
                                },
                                onOpenPrefs = { showPrefsSheet = true },
                            )
                        }
                        // A recommendation, not a notification: no row was
                        // written to my_inbox and nothing scheduled this. It sits
                        // above the inbox because it is the one card here that is
                        // about the member rather than about something that
                        // happened to them, and the shared rule decides whether it
                        // appears at all — the same rule the member's own profile
                        // asks, so the two surfaces cannot disagree.
                        item(key = "badgeNudge") {
                            BsdcVerifiedNudgeCard(
                                cover = badgeCover,
                                dismissedAt = badgeNudgeDismissedAt,
                                onSeePlans = { onNavigatePath("/verified") },
                                onDismiss = {
                                    val at = Instant.now().toString()
                                    badgeNudgeDismissedAt = at
                                    scope.launch {
                                        withContext(Dispatchers.IO) {
                                            AppUiPreferences.setBadgeNudgeDismissedAt(context, at)
                                        }
                                    }
                                },
                            )
                        }
                        items(filtered, key = { it.id }) { item ->
                            // Reading a notification removes its emphasis, and a filter removes the row:
                            // both are shown as movement, so the list keeps its shape under a thumb.
                            NotificationRowCard(
                                modifier = Modifier.animateItem(),
                                item = item,
                                imageLoader = imageLoader,
                                language = language,
                                onClick = {
                                    if (item.isUnread) {
                                        scope.launch {
                                            runCatching { repository.markInboxRead(listOf(item.id)) }
                                                .onSuccess { refreshNonce++ }
                                                .onFailure { err -> errorMsg = err.message }
                                        }
                                    }
                                    val dest = NotificationsFilterEngine.sanitizeTargetPath(
                                        item.kind,
                                        item.targetUrl,
                                        item.actor?.username,
                                    )
                                    onNavigatePath(dest)
                                },
                            )
                        }
                    }
                }
            }
        }
    }

    if (showPrefsSheet && !viewerUid.isNullOrBlank()) {
        ModalBottomSheet(onDismissRequest = { showPrefsSheet = false }) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Text(
                    text = if (bn) "বিজ্ঞপ্তি ও ডিভাইস পছন্দ" else "Notification Preferences & Devices",
                    style = MaterialTheme.typography.titleLarge,
                )
                PrefToggleRow(
                    title = if (bn) "মেসেঞ্জার বার্তা" else "Messenger messages",
                    checked = prefs.messages,
                    onCheckedChange = { v ->
                        val prev = prefs
                        val next = prefs.copy(messages = v)
                        prefs = next
                        scope.launch {
                            runCatching { repository.updateNotificationPrefs(viewerUid, next) }
                                .onFailure { err ->
                                    prefs = prev
                                    pushMsg = err.message ?: (if (bn) "পছন্দ সংরক্ষণ ব্যর্থ" else "Could not save notification preferences.")
                                }
                        }
                    },
                )
                PrefToggleRow(
                    title = if (bn) "মন্তব্য ও উত্তর" else "Comments & replies",
                    checked = prefs.comments,
                    onCheckedChange = { v ->
                        val prev = prefs
                        val next = prefs.copy(comments = v)
                        prefs = next
                        scope.launch {
                            runCatching { repository.updateNotificationPrefs(viewerUid, next) }
                                .onFailure { err ->
                                    prefs = prev
                                    pushMsg = err.message ?: (if (bn) "পছন্দ সংরক্ষণ ব্যর্থ" else "Could not save notification preferences.")
                                }
                        }
                    },
                )
                PrefToggleRow(
                    title = if (bn) "মেনশন (@উল্লেখ)" else "Mentions (@handle)",
                    checked = prefs.mentions,
                    onCheckedChange = { v ->
                        val prev = prefs
                        val next = prefs.copy(mentions = v)
                        prefs = next
                        scope.launch {
                            runCatching { repository.updateNotificationPrefs(viewerUid, next) }
                                .onFailure { err ->
                                    prefs = prev
                                    pushMsg = err.message ?: (if (bn) "পছন্দ সংরক্ষণ ব্যর্থ" else "Could not save notification preferences.")
                                }
                        }
                    },
                )
                PrefToggleRow(
                    title = if (bn) "নতুন অনুসরণকারী" else "Followers",
                    checked = prefs.followers,
                    onCheckedChange = { v ->
                        val prev = prefs
                        val next = prefs.copy(followers = v)
                        prefs = next
                        scope.launch {
                            runCatching { repository.updateNotificationPrefs(viewerUid, next) }
                                .onFailure { err ->
                                    prefs = prev
                                    pushMsg = err.message ?: (if (bn) "পছন্দ সংরক্ষণ ব্যর্থ" else "Could not save notification preferences.")
                                }
                        }
                    },
                )
                PrefToggleRow(
                    title = if (bn) "সাপ্তাহিক ডাইজেস্ট" else "Community digest",
                    checked = prefs.digest,
                    onCheckedChange = { v ->
                        val prev = prefs
                        val next = prefs.copy(digest = v)
                        prefs = next
                        scope.launch {
                            runCatching { repository.updateNotificationPrefs(viewerUid, next) }
                                .onFailure { err ->
                                    prefs = prev
                                    pushMsg = err.message ?: (if (bn) "পছন্দ সংরক্ষণ ব্যর্থ" else "Could not save notification preferences.")
                                }
                        }
                    },
                )
                HorizontalDivider()
                Text(
                    text = if (bn) "নীরব সময় (Quiet Hours)" else "Quiet hours & digest",
                    style = MaterialTheme.typography.titleMedium,
                )
                PrefToggleRow(
                    title = if (bn) "নীরব সময় (${quietHours.start}–${quietHours.end})" else "Quiet hours (${quietHours.start}–${quietHours.end})",
                    checked = quietHours.enabled,
                    onCheckedChange = { enabled ->
                        val prev = quietHours
                        val next = quietHours.copy(enabled = enabled)
                        quietHours = next
                        scope.launch {
                            runCatching { repository.updateQuietHours(next) }
                                .onSuccess { quietHours = it }
                                .onFailure { err ->
                                    quietHours = prev
                                    pushMsg = err.message ?: (if (bn) "নীরব সময় সংরক্ষণ ব্যর্থ" else "Could not save quiet hours.")
                                }
                        }
                    },
                )
                PrefToggleRow(
                    title = if (bn) "অর্ডার অ্যালার্ম সবসময় বাজবে" else "Always ring vendor order alarms",
                    checked = quietHours.bypassOrderAlarm,
                    onCheckedChange = { bypass ->
                        val prev = quietHours
                        val next = quietHours.copy(bypassOrderAlarm = bypass)
                        quietHours = next
                        scope.launch {
                            runCatching { repository.updateQuietHours(next) }
                                .onSuccess { quietHours = it }
                                .onFailure { quietHours = prev }
                        }
                    },
                )
                PrefToggleRow(
                    title = if (bn) "নিরাপত্তা সতর্কতা সবসময় আসবে" else "Always deliver security alerts",
                    checked = quietHours.bypassSecurity,
                    onCheckedChange = { bypass ->
                        val prev = quietHours
                        val next = quietHours.copy(bypassSecurity = bypass)
                        quietHours = next
                        scope.launch {
                            runCatching { repository.updateQuietHours(next) }
                                .onSuccess { quietHours = it }
                                .onFailure { quietHours = prev }
                        }
                    },
                )
                HorizontalDivider()
                Text(
                    text = if (bn) "ব্যক্তিগত সুপারিশ" else "Smart recommendations",
                    style = MaterialTheme.typography.titleMedium,
                )
                PrefToggleRow(
                    title = if (bn) "স্বয়ংক্রিয় সুপারিশ চালু" else "Automatic recommendations",
                    checked = smartPrefs.enabled,
                    onCheckedChange = { enabled ->
                        val previous = smartPrefs
                        val next = smartPrefs.copy(enabled = enabled)
                        smartPrefs = next
                        scope.launch {
                            runCatching { repository.updateSmartNotificationPreferences(next) }
                                .onSuccess { smartPrefs = it }
                                .onFailure {
                                    smartPrefs = previous
                                    pushMsg = if (bn) "সুপারিশ পছন্দ সংরক্ষণ ব্যর্থ" else "Could not save recommendation preferences."
                                }
                        }
                    },
                )
                PrefToggleRow(
                    title = if (bn) "অপ্রাসঙ্গিক মিল কম হলে সাধারণ কার্যকলাপ দিয়ে পূরণ" else "Fill unused slots with general activity",
                    checked = smartPrefs.fallbackEnabled,
                    onCheckedChange = { fallback ->
                        val previous = smartPrefs
                        val next = smartPrefs.copy(fallbackEnabled = fallback)
                        smartPrefs = next
                        scope.launch {
                            runCatching { repository.updateSmartNotificationPreferences(next) }
                                .onSuccess { smartPrefs = it }
                                .onFailure { smartPrefs = previous }
                        }
                    },
                )
                Text(
                    text = if (bn) "দৈনিক লক্ষ্য (৫–২০)" else "Daily target (5–20)",
                    style = MaterialTheme.typography.bodyMedium,
                )
                LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    items((5..20).toList()) { target ->
                        FilterChip(
                            selected = smartPrefs.dailyTarget == target,
                            onClick = {
                                val previous = smartPrefs
                                val next = smartPrefs.copy(dailyTarget = target)
                                smartPrefs = next
                                scope.launch {
                                    runCatching { repository.updateSmartNotificationPreferences(next) }
                                        .onSuccess { smartPrefs = it }
                                        .onFailure { smartPrefs = previous }
                                }
                            },
                            label = { Text(target.toString()) },
                        )
                    }
                }
                if (devices.isNotEmpty() || webDevices.isNotEmpty()) {
                    HorizontalDivider()
                    Text(
                        text = if (bn) "সকল পুশ ডিভাইস (FCM ও ওয়েব)" else "All push devices (FCM & Web)",
                        style = MaterialTheme.typography.titleMedium,
                    )
                    devices.forEach { dev ->
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            Icon(Icons.Rounded.PhoneAndroid, contentDescription = null)
                            Column(modifier = Modifier.weight(1f)) {
                                Text(dev.userAgent.ifBlank { dev.platform }, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                Text(
                                    "FCM · ${dev.platform} · ${dev.language}",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = BsdcThemeTokens.colors.mutedText,
                                )
                            }
                            BsdcBadge(
                                label = dev.state,
                                tone = when (dev.state) {
                                    "live" -> BsdcTone.OK
                                    "invalid" -> BsdcTone.WARN
                                    else -> BsdcTone.BAD
                                },
                            )
                            IconButton(
                                onClick = {
                                    scope.launch {
                                        runCatching { repository.forgetFcmDevice(dev.tokenHash) }
                                            .onSuccess {
                                                devices = devices.filterNot { it.tokenHash == dev.tokenHash }
                                            }
                                    }
                                },
                            ) {
                                Icon(
                                    Icons.Rounded.DeleteSweep,
                                    contentDescription = if (bn) "ডিভাইস মুছুন" else "Revoke device",
                                )
                            }
                        }
                    }
                    webDevices.forEach { dev ->
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            Icon(Icons.Rounded.NotificationsActive, contentDescription = null)
                            Column(modifier = Modifier.weight(1f)) {
                                Text(dev.userAgent.ifBlank { "Web browser" }, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                Text(
                                    "Web Push · ${dev.language}",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = BsdcThemeTokens.colors.mutedText,
                                )
                            }
                            BsdcBadge(
                                label = dev.state,
                                tone = when (dev.state) {
                                    "live" -> BsdcTone.OK
                                    "invalid" -> BsdcTone.WARN
                                    else -> BsdcTone.BAD
                                },
                            )
                            IconButton(
                                onClick = {
                                    scope.launch {
                                        runCatching { repository.forgetWebPushDevice(dev.endpoint) }
                                            .onSuccess {
                                                webDevices = webDevices.filterNot { it.endpoint == dev.endpoint }
                                            }
                                    }
                                },
                            ) {
                                Icon(
                                    Icons.Rounded.DeleteSweep,
                                    contentDescription = if (bn) "ব্রাউজার মুছুন" else "Revoke browser",
                                )
                            }
                        }
                    }
                }
                Spacer(Modifier.height(16.dp))
            }
        }
    }
}

@Composable
private fun PushReadinessCard(
    bn: Boolean,
    devicesCount: Int,
    language: AppLanguage,
    onRegisterNow: () -> Unit,
    onOpenPrefs: () -> Unit,
) {
    val countText = BanglaDigitFormatter.formatCount(devicesCount.toLong(), language)
    BsdcCard {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Icon(
                Icons.Rounded.NotificationsActive,
                contentDescription = null,
                tint = MaterialTheme.colorScheme.primary,
            )
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = if (bn) "FCM HTTP v1 পুশ সক্রিয় ($countText ডিভাইস)" else "FCM HTTP v1 Push ($countText live devices)",
                    style = MaterialTheme.typography.titleSmall,
                )
                Text(
                    text = if (bn) "৫টি Android চ্যানেল ও লক-স্ক্রিন দ্রুত উত্তর সমর্থিত।" else "5 Android O+ channels & lock-screen inline replies ready.",
                    style = MaterialTheme.typography.bodySmall,
                    color = BsdcThemeTokens.colors.mutedText,
                )
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            BsdcButton(
                label = if (bn) "ডিভাইস সিঙ্ক" else "Sync Device",
                onClick = onRegisterNow,
                secondary = true,
            )
            BsdcButton(
                label = if (bn) "ক্যাটাগরি পছন্দ" else "Preferences",
                onClick = onOpenPrefs,
                secondary = true,
            )
        }
    }
}

@Composable
private fun NotificationRowCard(
    item: NotificationInboxItem,
    imageLoader: ImageLoader,
    language: AppLanguage,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val bn = language == AppLanguage.BN
    val actorName = item.actor?.displayName.orEmpty()
    val summaryText = NotificationsFilterEngine.describeNotificationAction(item.kind, actorName, bn)
    val extraCount = (item.occurrences - 1).coerceAtLeast(0)

    val unread = item.isUnread
    // Marking a notification read changes two properties of the same row at once; tweening them
    // together is what makes the row look answered rather than replaced.
    val reducedMotion = BsdcThemeTokens.reducedMotion
    val surfaceColor by animateColorAsState(
        targetValue = if (unread) BsdcThemeTokens.colors.surfaceElevated else MaterialTheme.colorScheme.surfaceVariant,
        animationSpec = if (reducedMotion) snap() else tween(220),
        label = "notificationSurface",
    )
    val borderColor by animateColorAsState(
        targetValue = if (unread) MaterialTheme.colorScheme.primary.copy(alpha = 0.45f) else BsdcThemeTokens.colors.border,
        animationSpec = if (reducedMotion) snap() else tween(220),
        label = "notificationBorder",
    )

    Surface(
        modifier = modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .clickable(onClick = onClick),
        shape = RoundedCornerShape(16.dp),
        color = surfaceColor,
        border = BorderStroke(1.dp, borderColor),
    ) {
        Row(
            modifier = Modifier.padding(12.dp),
            verticalAlignment = Alignment.Top,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            val avatarUrl = item.actor?.avatarUrl.orEmpty()
            BsdcAvatar(
                avatarUrl = avatarUrl,
                displayName = actorName.ifBlank { "B" },
                imageLoader = imageLoader,
                size = 40.dp,
            )
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                val extraLabel = if (extraCount > 0) {
                    val c = BanglaDigitFormatter.formatCount(extraCount.toLong(), language)
                    if (bn) " (+ আরও ${c}টি)" else " (+$c more)"
                } else ""
                Text(
                    text = summaryText + extraLabel,
                    style = MaterialTheme.typography.bodyMedium.copy(
                        fontWeight = if (item.isUnread) FontWeight.Bold else FontWeight.Normal,
                    ),
                )
                if (item.body.isNotBlank()) {
                    Text(
                        text = item.body,
                        style = MaterialTheme.typography.bodySmall,
                        color = BsdcThemeTokens.colors.mutedText,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
            if (item.isUnread) {
                Surface(
                    modifier = Modifier.size(8.dp),
                    shape = CircleShape,
                    color = MaterialTheme.colorScheme.primary,
                ) {}
            }
        }
    }
}

@Composable
private fun PrefToggleRow(
    title: String,
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit,
) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        Text(title, style = MaterialTheme.typography.bodyLarge)
        Switch(checked = checked, onCheckedChange = onCheckedChange)
    }
}
