package bd.info.bsdc.app.ui

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.browser.customtabs.CustomTabColorSchemeParams
import androidx.browser.customtabs.CustomTabsIntent
import androidx.compose.animation.AnimatedContent
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.AccountCircle
import androidx.compose.material.icons.rounded.AddCircleOutline
import androidx.compose.material.icons.rounded.ChatBubbleOutline
import androidx.compose.material.icons.rounded.Explore
import androidx.compose.material.icons.rounded.Home
import androidx.compose.material.icons.rounded.Notifications
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material.icons.rounded.VerifiedUser
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationRail
import androidx.compose.material3.NavigationRailItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.navigation.toRoute
import bd.info.bsdc.app.BuildConfig
import bd.info.bsdc.app.R
import bd.info.bsdc.app.core.auth.AuthGateState
import bd.info.bsdc.app.core.common.AppLinkUriRouter
import bd.info.bsdc.app.core.common.BanglaDigitFormatter
import bd.info.bsdc.app.core.common.VerifiedBadgeRule
import bd.info.bsdc.app.core.designsystem.BsdcBrandWordmark
import bd.info.bsdc.app.core.designsystem.BsdcFloatingNavCapsule
import bd.info.bsdc.app.core.designsystem.BsdcMotionSpecs
import bd.info.bsdc.app.core.designsystem.BsdcNavCapsuleItem
import bd.info.bsdc.app.core.designsystem.BsdcPalette
import bd.info.bsdc.app.core.designsystem.BsdcSmartAlertIsland
import bd.info.bsdc.app.core.designsystem.BsdcThemeTokens
import bd.info.bsdc.app.core.media.BsdcAvatar
import bd.info.bsdc.app.core.media.BsdcMediaGalleryStudioScreen
import bd.info.bsdc.app.core.model.AppLanguage
import bd.info.bsdc.app.core.model.BsdcHosts
import bd.info.bsdc.app.core.model.FeedPost
import bd.info.bsdc.app.core.model.LinkDestination
import bd.info.bsdc.app.core.model.MotionPreference
import bd.info.bsdc.app.core.model.NotificationPrefs
import bd.info.bsdc.app.core.model.ThemeMode
import bd.info.bsdc.app.core.permissions.PermissionPreferencesStore
import bd.info.bsdc.app.core.permissions.PermissionReadinessModalSheet
import bd.info.bsdc.app.core.permissions.PersistentPermissionReadinessBanner
import bd.info.bsdc.app.core.permissions.rememberPermissionCoordinator
import bd.info.bsdc.app.core.push.OrderAlarmService
import bd.info.bsdc.app.core.push.PushEventBus
import bd.info.bsdc.app.core.push.PushNotificationRouter
import bd.info.bsdc.app.core.push.PushRegistrationSyncWorker
import bd.info.bsdc.app.core.sync.OfflineSyncSettings
import bd.info.bsdc.app.core.sync.SyncScheduler
import bd.info.bsdc.app.di.BsdcAppContainer
import bd.info.bsdc.app.feature.compose.CreateHubMode
import bd.info.bsdc.app.feature.compose.CreateHubScreen
import bd.info.bsdc.app.feature.discover.DiscoverHubScreen
import bd.info.bsdc.app.feature.discover.DiscoverSection
import bd.info.bsdc.app.feature.discover.EventDetailScreen
import bd.info.bsdc.app.feature.discover.GigDetailScreen
import bd.info.bsdc.app.feature.discover.GroupDetailScreen
import bd.info.bsdc.app.feature.discover.JobDetailScreen
import bd.info.bsdc.app.feature.discover.MemberProfileScreen
import bd.info.bsdc.app.feature.discover.ProjectDetailScreen
import bd.info.bsdc.app.feature.feed.ChannelFeedScreen
import bd.info.bsdc.app.feature.feed.FeedScreen
import bd.info.bsdc.app.feature.feed.FeedSuggestionRailData
import bd.info.bsdc.app.feature.feed.PostDetailScreen
import bd.info.bsdc.app.feature.market.AdsDashboardScreen
import bd.info.bsdc.app.feature.market.MarketSection
import bd.info.bsdc.app.feature.market.MkMarketScreen
import bd.info.bsdc.app.feature.market.MkOrderTracker
import bd.info.bsdc.app.feature.market.MkSavedStore
import bd.info.bsdc.app.feature.messenger.LiveChannelStatus
import bd.info.bsdc.app.feature.messenger.MessengerRootScreen
import bd.info.bsdc.app.feature.messenger.SupabaseRealtimeTransport
import bd.info.bsdc.app.feature.news.NewsReaderScreen
import bd.info.bsdc.app.feature.news.SystemDiagnosticsAndSettingsScreen
import bd.info.bsdc.app.feature.notifications.NotificationsScreen
import bd.info.bsdc.app.feature.onboarding.BsdcAuthScreen
import bd.info.bsdc.app.feature.onboarding.OnboardingWizardScreen
import bd.info.bsdc.app.feature.onboarding.ProfileSyncRecoveryScreen
import bd.info.bsdc.app.feature.onboarding.VerifyEmailGateScreen
import bd.info.bsdc.app.feature.verify.VerifyHubScreen
import kotlinx.coroutines.launch

enum class MainTab(
    val titleRes: Int,
    val icon: ImageVector,
) {
    HOME(R.string.tab_home, Icons.Rounded.Home),
    VERIFY(R.string.tab_verify, Icons.Rounded.VerifiedUser),
    CREATE(R.string.tab_create, Icons.Rounded.AddCircleOutline),
    MESSAGES(R.string.tab_messenger, Icons.Rounded.ChatBubbleOutline),
    EXPLORE(R.string.tab_explore, Icons.Rounded.Explore),
}

/**
 * How long one back press guards against a second.
 *
 * The nav transitions run 180-220ms, so a member who taps an arrow and sees the screen still there
 * for a frame often taps again; without a guard that second tap pops a second screen and skips
 * something they wanted. The guard is armed only by a press that actually moved - see
 * `safeNavigateBack`.
 */
private const val BACK_DEBOUNCE_MS = 180L

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BsdcAppShell(
    container: BsdcAppContainer,
    incomingDestination: LinkDestination,
    destinationNonce: Long = 0L,
    language: AppLanguage,
    themeMode: ThemeMode,
    motionPreference: MotionPreference = MotionPreference.FULL_3D,
    onChangeLanguage: (AppLanguage) -> Unit,
    onChangeTheme: (ThemeMode) -> Unit,
    onChangeMotion: (MotionPreference) -> Unit = {},
    onRouteEvaluated: (LinkDestination) -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val useRail = LocalConfiguration.current.screenWidthDp >= 600
    val navController = rememberNavController()
    val reducedMotion = BsdcThemeTokens.reducedMotion

    val authState by container.authRepository.state.collectAsStateWithLifecycle()
    val syncSettings by container.syncPrefsStore.settingsFlow().collectAsState(initial = OfflineSyncSettings())
    val permissionCoordinator = rememberPermissionCoordinator()
    val permissionStore = remember(context) { PermissionPreferencesStore(context.applicationContext) }
    val onboardingSeen by permissionStore.onboardingSeenFlow().collectAsState(initial = true)

    // Root tab + modal sheet state (all 14 full-screen routes live in `navController`).
    var selectedTab by rememberSaveable { mutableStateOf(MainTab.HOME) }
    var guestBrowsing by rememberSaveable { mutableStateOf(false) }
    var showAuthModal by rememberSaveable { mutableStateOf(false) }
    var showPermissionSheet by rememberSaveable { mutableStateOf(false) }
    var showCommandPalette by rememberSaveable { mutableStateOf(false) }
    var showAccountSheet by rememberSaveable { mutableStateOf(false) }
    var liveStaffRole by remember { mutableStateOf<bd.info.bsdc.app.core.model.BsdcRole?>(null) }

    var discoverSection by rememberSaveable { mutableStateOf(DiscoverSection.SEARCH) }
    var pendingMessengerTarget by rememberSaveable { mutableStateOf<String?>(null) }
    /** Transient pre-loaded post to avoid skeleton flash when opening PostDetail. */
    var cachedDetailPost by remember { mutableStateOf<FeedPost?>(null) }
    /**
     * Channel target carried from a group/channel screen to the composer.
     * Deliberately not `rememberSaveable` so process death never traps the member
     * inside a half-targeted group post.
     */
    var createChannelTarget by remember { mutableStateOf<Pair<String, String>?>(null) }

    var unreadNotifications by remember { mutableIntStateOf(0) }
    var unreadMessages by remember { mutableIntStateOf(0) }
    var notificationsLiveNonce by remember { mutableIntStateOf(0) }
    var lastHandledNonce by rememberSaveable { mutableStateOf(-1L) }

    var lastBackAtMs by remember { mutableStateOf(0L) }

    // Personalised home-feed suggestion rails. Keys are compared by value, so this refetches only
    // when the signed-in member or their skills/city actually change - never per frame. It fails
    // soft to an empty list, so a suggestion source can never blank or crash the feed itself.
    var suggestionRails by remember { mutableStateOf<List<FeedSuggestionRailData>>(emptyList()) }
    LaunchedEffect(authState.session?.uid, authState.profile?.skills, authState.profile?.location) {
        if (authState.session?.uid == null && authState.profile == null) {
            suggestionRails = emptyList()
        } else {
            suggestionRails = runCatching {
                FeedSuggestionsAggregator.build(
                    discover = container.discoverRepository,
                    mk = container.mkRepository,
                    compose = container.composeRepository,
                    feed = container.feedRepository,
                    memberSkills = authState.profile?.skills ?: emptyList(),
                    memberLocation = authState.profile?.location ?: "",
                )
            }.getOrDefault(emptyList())
        }
    }

    fun openRoute(route: BsdcRoute) {
        navController.navigate(route) {
            launchSingleTop = true
        }
    }

    fun returnToTab(tab: MainTab) {
        selectedTab = tab
        if (!navController.popBackStack<BsdcRoute.TabRoot>(inclusive = false)) {
            navController.navigate(BsdcRoute.TabRoot) {
                popUpTo(navController.graph.startDestinationId) { inclusive = false }
                launchSingleTop = true
            }
        }
    }

    /**
     * Guaranteed back navigation for every top-bar arrow and `onBack` callback:
     * debounces accidental rapid double-taps during a transition and falls back
     * to `TabRoot` (Home) when opened directly from a deep link or notification.
     *
     * The debounce is armed *after* the press has moved somewhere, never before. Arming it first
     * means a press that could not move - nothing left to pop while already on Home - still
     * swallows the next one for 180ms, and a member who taps twice because the first tap looked
     * dead gets two no-ops instead of one. That is the difference between "back is slow" and
     * "back does nothing".
     */
    fun safeNavigateBack() {
        val now = android.os.SystemClock.elapsedRealtime()
        if (now - lastBackAtMs < BACK_DEBOUNCE_MS) return
        val popped = navController.popBackStack()
        if (!popped && selectedTab == MainTab.HOME) {
            // Nowhere to go: this press cannot change what is on screen, so it must not arm the
            // guard and eat the member's next tap.
            return
        }
        if (!popped) {
            selectedTab = MainTab.HOME
            navController.navigate(BsdcRoute.TabRoot) {
                popUpTo(navController.graph.startDestinationId) { inclusive = false }
                launchSingleTop = true
            }
        }
        lastBackAtMs = now
    }

    fun openPostDetail(post: FeedPost) {
        cachedDetailPost = post
        openRoute(BsdcRoute.PostDetail(post.slug.ifBlank { post.id }))
    }

    fun openPostSlug(slugOrId: String) {
        cachedDetailPost = null
        openRoute(BsdcRoute.PostDetail(slugOrId))
    }

    fun refreshBadges() {
        scope.launch {
            unreadNotifications = container.notificationsRepository.fetchUnreadCount()
            unreadMessages = container.messengerRepository.fetchUnreadTotal()
        }
    }

    suspend fun wipeLocalAccountData() {
        container.database.wipeUserScopedTables()
        // Wish list, recently viewed, and active order tracker state are per-device
        // and must not outlive the account on a shared phone.
        MkSavedStore.get(context).clear()
        MkOrderTracker.clear(context)
    }

    // Enforce live account/network suspension gate on Android using `my_security_access` RPC.
    LaunchedEffect(authState.session?.uid) {
        val uid = authState.session?.uid ?: return@LaunchedEffect
        if (uid.isBlank()) return@LaunchedEffect
        container.platformApi.fetchMySecurityAccess().onSuccess { status ->
            if (!status.allowed) {
                openRoute(
                    BsdcRoute.AccessRestricted(
                        reason = status.reason.orEmpty(),
                        legalNotice = status.legalNotice.orEmpty(),
                    ),
                )
            }
        }
    }

    LaunchedEffect(onboardingSeen, permissionCoordinator.allGranted, authState.gate) {
        if (!onboardingSeen && !permissionCoordinator.allGranted && authState.gate != AuthGateState.INITIALIZING) {
            showPermissionSheet = true
            permissionStore.markOnboardingSeen()
        }
    }

    // Route incoming deep links, push taps, and internal path hops onto the NavHost stack.
    LaunchedEffect(incomingDestination, destinationNonce) {
        if (destinationNonce == 0L && lastHandledNonce == 0L) return@LaunchedEffect
        val isInitialHome = destinationNonce == 0L &&
            incomingDestination is LinkDestination.NativeRoute &&
            incomingDestination.path == "/"
        lastHandledNonce = destinationNonce
        if (isInitialHome) return@LaunchedEffect

        when (incomingDestination) {
            is LinkDestination.NativeRoute -> {
                val resolved = resolveNativePath(incomingDestination.path)
                if (resolved.allowGuest) guestBrowsing = true
                if (resolved.discoverSection != null) discoverSection = resolved.discoverSection
                if (resolved.tab != null) selectedTab = resolved.tab
                navController.popBackStack<BsdcRoute.TabRoot>(inclusive = false)
                resolved.stack.forEach { route ->
                    if (route is BsdcRoute.PostDetail) cachedDetailPost = null
                    navController.navigate(route) { launchSingleTop = true }
                }
            }
            is LinkDestination.NewsReader -> {
                guestBrowsing = true
                navController.popBackStack<BsdcRoute.TabRoot>(inclusive = false)
                openRoute(BsdcRoute.NewsReader(incomingDestination.url))
            }
            is LinkDestination.AdminWebOnly -> {
                // Opens the strictly RBAC-gated native Staff Console (renders localized
                // 403 Access Denied for any non-staff, demoted, or suspended account).
                navController.popBackStack<BsdcRoute.TabRoot>(inclusive = false)
                openRoute(BsdcRoute.StaffConsole("overview"))
            }
            // SEC-10: Never auto-proxy arbitrary third-party URLs from external exported
            // intents into a BSDC-branded Chrome Custom Tab phishing surface.
            is LinkDestination.ExternalBrowser -> Unit
            else -> Unit
        }
    }

    // Resolve live server-verified `my_role()` so the Staff Console drawer entry is
    // strictly hidden from all regular members and cleared immediately on sign-out.
    LaunchedEffect(authState.gate, authState.session?.uid) {
        liveStaffRole = if (authState.gate == AuthGateState.READY && !authState.session?.uid.isNullOrBlank()) {
            val fetched = container.platformApi.fetchMyRole()
            if (fetched == bd.info.bsdc.app.core.model.BsdcRole.MODERATOR ||
                fetched == bd.info.bsdc.app.core.model.BsdcRole.MANAGER ||
                fetched == bd.info.bsdc.app.core.model.BsdcRole.ADMIN ||
                fetched == bd.info.bsdc.app.core.model.BsdcRole.OWNER
            ) {
                fetched
            } else {
                null
            }
        } else {
            null
        }
    }

    // Register FCM token and refresh both notification & message unread badges on auth ready.
    LaunchedEffect(authState.gate, authState.session?.uid, language) {
        if (authState.gate == AuthGateState.READY) {
            showAuthModal = false
            val uid = authState.session?.uid
            if (!uid.isNullOrBlank()) {
                container.pushRegistrationManager.registerCurrentDevice(uid, language)
                PushRegistrationSyncWorker.enqueueImmediate(context)
                unreadNotifications = container.notificationsRepository.fetchUnreadCount()
                unreadMessages = container.messengerRepository.fetchUnreadTotal()
            }
        } else if (authState.gate == AuthGateState.SIGNED_OUT) {
            unreadNotifications = 0
            unreadMessages = 0
        }
    }

    // Re-sync unread message count whenever entering or leaving the Messages tab.
    LaunchedEffect(selectedTab, authState.gate) {
        if (authState.gate == AuthGateState.READY) {
            unreadMessages = container.messengerRepository.fetchUnreadTotal()
        }
    }

    // Real-time Supabase WebSocket notification stream + live foreground FCM event bus.
    val readyUid = authState.session?.uid?.takeIf { authState.gate == AuthGateState.READY && it.isNotBlank() }
    DisposableEffect(readyUid) {
        if (readyUid == null) {
            onDispose { }
        } else {
            val stop = container.messengerRealtimeTransport.joinNotificationStream(
                viewerUid = readyUid,
                listener = object : SupabaseRealtimeTransport.NotificationStreamListener {
                    override fun onNotificationChange() {
                        notificationsLiveNonce++
                        refreshBadges()
                    }

                    override fun onNotificationInserted(
                        record: SupabaseRealtimeTransport.LiveNotificationRecord,
                    ) {
                        if (!record.read && PushNotificationRouter.isOrderAlarm(null, record.url)) {
                            OrderAlarmService.start(
                                context = context.applicationContext,
                                notificationId = record.id.takeIf { it.isNotBlank() },
                                body = record.body.takeIf { it.isNotBlank() },
                            )
                        }
                    }

                    override fun onStatusChanged(status: LiveChannelStatus) = Unit
                },
            )
            onDispose { stop() }
        }
    }

    LaunchedEffect(readyUid) {
        if (readyUid == null) return@LaunchedEffect
        PushEventBus.events.collect {
            notificationsLiveNonce++
            unreadNotifications = container.notificationsRepository.fetchUnreadCount()
            unreadMessages = container.messengerRepository.fetchUnreadTotal()
        }
    }

    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) {
        if (readyUid != null) {
            notificationsLiveNonce++
            refreshBadges()
            PushRegistrationSyncWorker.enqueueImmediate(context)
        }
    }

    // Gate screens rendered before entering the NavHost shell.
    when {
        authState.gate == AuthGateState.INITIALIZING -> {
            Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                CircularProgressIndicator()
            }
            return
        }
        authState.gate == AuthGateState.NEEDS_EMAIL_VERIFICATION -> {
            VerifyEmailGateScreen(
                email = authState.session?.email.orEmpty(),
                authState = authState,
                authRepository = container.authRepository,
                language = language,
            )
            return
        }
        authState.gate == AuthGateState.NEEDS_ONBOARDING -> {
            OnboardingWizardScreen(
                authState = authState,
                authRepository = container.authRepository,
                platformApi = container.platformApi,
                permissionCoordinator = permissionCoordinator,
                language = language,
                onLanguageSelected = onChangeLanguage,
            )
            return
        }
        authState.gate == AuthGateState.PROFILE_LOAD_FAILED -> {
            ProfileSyncRecoveryScreen(
                authState = authState,
                authRepository = container.authRepository,
                language = language,
                onContinueAsGuest = { guestBrowsing = true },
            )
            return
        }
        (authState.gate == AuthGateState.SIGNED_OUT && !guestBrowsing) || showAuthModal -> {
            BackHandler(enabled = showAuthModal) {
                showAuthModal = false
            }
            BsdcAuthScreen(
                authState = authState,
                authRepository = container.authRepository,
                language = language,
                onContinueAsGuest = {
                    showAuthModal = false
                    guestBrowsing = true
                },
            )
            return
        }
    }

    // Direct NavHost (no unused global SharedTransitionLayout lookahead pass on every frame).
    NavHost(
        navController = navController,
        startDestination = BsdcRoute.TabRoot,
        modifier = Modifier.fillMaxSize(),
        enterTransition = { BsdcNavTransitions.enter(reducedMotion) },
        exitTransition = { BsdcNavTransitions.exit(reducedMotion) },
        popEnterTransition = { BsdcNavTransitions.popEnter(reducedMotion) },
        popExitTransition = { BsdcNavTransitions.popExit(reducedMotion) },
    ) {
            composable<BsdcRoute.TabRoot> {
                // Pressing back on a secondary tab unwinds cleanly to Home before exiting.
                BackHandler(enabled = selectedTab != MainTab.HOME) {
                    selectedTab = MainTab.HOME
                }

                val navItems = MainTab.entries.map { tab ->
                    BsdcNavCapsuleItem(
                        id = tab,
                        label = stringResource(tab.titleRes),
                        icon = tab.icon,
                        badgeCount = if (tab == MainTab.MESSAGES) unreadMessages else 0,
                    )
                }

                val topAvatarUrl = authState.profile?.avatarUrl?.takeIf { it.isNotBlank() }
                    ?: authState.session?.photoUrl.orEmpty()
                val topDisplayName = authState.profile?.displayName?.takeIf { it.isNotBlank() }
                    ?: authState.session?.displayName
                    ?: "U"
                val isSignedIn = authState.gate == AuthGateState.READY

                Scaffold(
                    topBar = {
                        TopAppBar(
                            title = {
                                BsdcBrandWordmark(
                                    subtitle = if (language == AppLanguage.BN) {
                                        "বাংলাদেশ ডেভেলপার কমিউনিটি"
                                    } else {
                                        "BANGLADESH DEVELOPER COMMUNITY"
                                    },
                                )
                            },
                            // UX-01: Streamlined to 3 high-clarity touch targets that never overflow on 360dp screens.
                            actions = {
                                IconButton(onClick = { showCommandPalette = true }) {
                                    Icon(
                                        imageVector = Icons.Rounded.Search,
                                        contentDescription = if (language == AppLanguage.BN) {
                                            "দ্রুত খুঁজুন ও কমান্ড"
                                        } else {
                                            "Quick jump and search"
                                        },
                                    )
                                }
                                IconButton(onClick = { openRoute(BsdcRoute.Notifications) }) {
                                    BadgedBox(
                                        badge = {
                                            if (unreadNotifications > 0) {
                                                Badge {
                                                    val text = BanglaDigitFormatter.formatCount(
                                                        unreadNotifications.coerceAtMost(99).toLong(),
                                                        language,
                                                    )
                                                    Text(if (unreadNotifications > 99) "$text+" else text)
                                                }
                                            }
                                        },
                                    ) {
                                        Icon(
                                            imageVector = Icons.Rounded.Notifications,
                                            contentDescription = if (language == AppLanguage.BN) {
                                                "বিজ্ঞপ্তি"
                                            } else {
                                                "Notifications"
                                            },
                                        )
                                    }
                                }
                                IconButton(onClick = { showAccountSheet = true }) {
                                    BadgedBox(
                                        badge = {
                                            if (!permissionCoordinator.allGranted) {
                                                Badge(containerColor = BsdcThemeTokens.colors.warn)
                                            }
                                        },
                                    ) {
                                        if (isSignedIn) {
                                            BsdcAvatar(
                                                avatarUrl = topAvatarUrl,
                                                displayName = topDisplayName,
                                                imageLoader = container.imageLoader,
                                                size = 32.dp,
                                            )
                                        } else {
                                            Icon(
                                                imageVector = Icons.Rounded.AccountCircle,
                                                contentDescription = if (language == AppLanguage.BN) {
                                                    "অ্যাকাউন্ট ও সেটিংস"
                                                } else {
                                                    "Account & settings"
                                                },
                                            )
                                        }
                                    }
                                }
                            },
                            colors = TopAppBarDefaults.topAppBarColors(
                                containerColor = BsdcThemeTokens.colors.glassBg,
                            ),
                        )
                    },
                    bottomBar = {
                        if (!useRail) {
                            BsdcFloatingNavCapsule(
                                items = navItems,
                                selectedId = selectedTab,
                                language = language,
                                onSelect = { selectedTab = it },
                            )
                        }
                    },
                    contentWindowInsets = WindowInsets(0, 0, 0, 0),
                ) { innerPadding ->
                    Row(
                        modifier = Modifier
                            .fillMaxSize()
                            .padding(innerPadding)
                            .consumeWindowInsets(innerPadding)
                            .imePadding(),
                    ) {
                        if (useRail) {
                            NavigationRail(
                                containerColor = MaterialTheme.colorScheme.surfaceVariant,
                            ) {
                                navItems.forEach { item ->
                                    NavigationRailItem(
                                        selected = selectedTab == item.id,
                                        onClick = { selectedTab = item.id },
                                        icon = {
                                            BadgedBox(
                                                badge = {
                                                    if (item.badgeCount > 0) {
                                                        Badge {
                                                            val txt = BanglaDigitFormatter.formatCount(
                                                                item.badgeCount.coerceAtMost(99).toLong(),
                                                                language,
                                                            )
                                                            Text(if (item.badgeCount > 99) "$txt+" else txt)
                                                        }
                                                    }
                                                },
                                            ) {
                                                Icon(item.icon, contentDescription = item.label)
                                            }
                                        },
                                        label = { Text(item.label, maxLines = 1) },
                                    )
                                }
                            }
                        }

                        Column(modifier = Modifier.fillMaxSize()) {
                            PersistentPermissionReadinessBanner(
                                coordinator = permissionCoordinator,
                                language = language,
                                onOpenSheet = { showPermissionSheet = true },
                                modifier = Modifier.padding(horizontal = 16.dp, vertical = 6.dp),
                            )

                            AnimatedContent(
                                targetState = selectedTab,
                                transitionSpec = {
                                    BsdcMotionSpecs.tabTransition(
                                        reducedMotion = reducedMotion,
                                        direction = targetState.ordinal - initialState.ordinal,
                                    )
                                },
                                label = "mainTabTransition",
                            ) { tab ->
                                when (tab) {
                                    MainTab.HOME -> FeedScreen(
                                        repository = container.feedRepository,
                                        imageLoader = container.imageLoader,
                                        viewerUid = authState.session?.uid,
                                        language = language,
                                        suggestionRails = suggestionRails,
                                        onOpenSuggestion = { token ->
                                            val i = token.indexOf(':')
                                            if (i > 0) {
                                                val rest = token.substring(i + 1)
                                                when (token.substring(0, i)) {
                                                    "person" -> openRoute(BsdcRoute.MemberProfile(rest))
                                                    "job" -> openRoute(BsdcRoute.JobDetail(rest))
                                                    "event" -> openRoute(BsdcRoute.EventDetail(rest))
                                                    "gig" -> openRoute(BsdcRoute.GigDetail(rest))
                                                    "group" -> openRoute(BsdcRoute.GroupDetail(rest))
                                                    "vendor" -> openRoute(BsdcRoute.MarketVendor(rest))
                                                    // Channel tokens are composite: "<groupSlug>/<channelSlug>".
                                                    "channel" -> {
                                                        val p = rest.split('/')
                                                        if (p.size == 2 && p[0].isNotBlank() && p[1].isNotBlank()) {
                                                            openRoute(BsdcRoute.ChannelFeed(p[0], p[1]))
                                                        }
                                                    }
                                                    "post" -> openRoute(BsdcRoute.PostDetail(rest))
                                                    "product" -> openRoute(BsdcRoute.MarketProduct(rest))
                                                }
                                            }
                                        },
                                        onOpenPost = ::openPostDetail,
                                        onOpenProfile = { target ->
                                            openRoute(BsdcRoute.MemberProfile(target))
                                        },
                                        onOpenExternal = { url -> openInCustomTab(context, url) },
                                        onEditPost = { postId ->
                                            openRoute(BsdcRoute.EditPost(postId))
                                        },
                                        onOpenTag = { slug ->
                                            openRoute(BsdcRoute.TagFeed(slug))
                                        },
                                    )
                                    MainTab.VERIFY -> {
                                        val verifyRoute = (incomingDestination as? LinkDestination.NativeRoute)
                                            ?.path
                                            ?.takeIf { it.startsWith("/verify") }
                                        VerifyHubScreen(
                                            repository = container.verifyRepository,
                                            viewerUid = authState.session?.uid,
                                            language = language,
                                            initialRoutePath = verifyRoute,
                                            onSignInRequired = { showAuthModal = true },
                                        )
                                    }
                                    MainTab.CREATE -> CreateHubScreen(
                                        viewerUid = authState.session?.uid,
                                        initialChannelId = createChannelTarget?.first,
                                        initialChannelName = createChannelTarget?.second,
                                        composeRepository = container.composeRepository,
                                        mediaRepository = container.mediaRepository,
                                        imageLoader = container.imageLoader,
                                        language = language,
                                        initialMode = if (incomingDestination is LinkDestination.NativeRoute &&
                                            incomingDestination.path.startsWith("/create")
                                        ) {
                                            CreateHubMode.fromRoute(incomingDestination.path)
                                        } else {
                                            CreateHubMode.POST
                                        },
                                        onSignInRequired = { showAuthModal = true },
                                        onPostPublished = { res ->
                                            createChannelTarget = null
                                            selectedTab = MainTab.HOME
                                            openPostSlug(res.slug.ifBlank { res.id })
                                        },
                                        onDirectoryCreated = { mode, _ ->
                                            discoverSection = when (mode) {
                                                CreateHubMode.EVENT -> DiscoverSection.EVENTS
                                                CreateHubMode.JOB -> DiscoverSection.JOBS
                                                CreateHubMode.GIG -> DiscoverSection.GIGS
                                                CreateHubMode.PROJECT -> DiscoverSection.PROJECTS
                                                CreateHubMode.GROUP -> DiscoverSection.GROUPS
                                                CreateHubMode.POST -> DiscoverSection.SEARCH
                                            }
                                            selectedTab = MainTab.EXPLORE
                                        },
                                    )
                                    MainTab.MESSAGES -> {
                                        val deepConversationId = (incomingDestination as? LinkDestination.NativeRoute)
                                            ?.path
                                            ?.takeIf { it.startsWith("/messages/") }
                                            ?.removePrefix("/messages/")
                                            ?.trim('/')
                                            ?.takeIf { it.isNotBlank() }
                                        MessengerRootScreen(
                                            viewerUid = authState.session?.uid,
                                            repository = container.messengerRepository,
                                            realtimeTransport = container.messengerRealtimeTransport,
                                            mediaRepository = container.mediaRepository,
                                            imageLoader = container.imageLoader,
                                            language = language,
                                            initialConversationId = deepConversationId,
                                            initialPeerHandleOrUid = pendingMessengerTarget,
                                            onConsumeInitialPeer = { pendingMessengerTarget = null },
                                            onSignInRequired = { showAuthModal = true },
                                            onOpenProfileHandle = { target ->
                                                openRoute(BsdcRoute.MemberProfile(target))
                                            },
                                        )
                                    }
                                    MainTab.EXPLORE -> DiscoverHubScreen(
                                        repository = container.discoverRepository,
                                        imageLoader = container.imageLoader,
                                        viewerUid = authState.session?.uid,
                                        language = language,
                                        viewerSkills = authState.profile?.skills ?: emptyList(),
                                        initialSection = discoverSection,
                                        onSignInRequired = { showAuthModal = true },
                                        onOpenPost = ::openPostSlug,
                                        onOpenProfile = { target ->
                                            openRoute(BsdcRoute.MemberProfile(target))
                                        },
                                        onOpenProject = { slug ->
                                            openRoute(BsdcRoute.ProjectDetail(slug))
                                        },
                                        onOpenJob = { slug ->
                                            openRoute(BsdcRoute.JobDetail(slug))
                                        },
                                        onOpenGig = { slug ->
                                            openRoute(BsdcRoute.GigDetail(slug))
                                        },
                                        onOpenEvent = { slug ->
                                            openRoute(BsdcRoute.EventDetail(slug))
                                        },
                                        onOpenGroup = { slug ->
                                            openRoute(BsdcRoute.GroupDetail(slug))
                                        },
                                        onOpenVerifyCode = { code ->
                                            onRouteEvaluated(LinkDestination.NativeRoute("/verify?code=$code"))
                                        },
                                        onOpenExternal = { url -> openInCustomTab(context, url) },
                                        onOpenMarketplace = {
                                            openRoute(BsdcRoute.Marketplace(MarketSection.SHOP.name))
                                        },
                                        onOpenNewsReader = {
                                            openRoute(BsdcRoute.NewsReader(BsdcHosts.NEWS_ORIGIN))
                                        },
                                        onOpenCreateHub = { selectedTab = MainTab.CREATE },
                                    )
                                }
                            }
                        }
                    }
                }
            }

            composable<BsdcRoute.PostDetail> { entry ->
                val route = entry.toRoute<BsdcRoute.PostDetail>()
                val initial = cachedDetailPost?.takeIf {
                    it.slug == route.slugOrId || it.id == route.slugOrId
                }
                PostDetailScreen(
                    postSlugOrId = route.slugOrId,
                    initialPost = initial,
                    repository = container.feedRepository,
                    imageLoader = container.imageLoader,
                    viewerUid = authState.session?.uid,
                    mediaRepository = container.mediaRepository,
                    language = language,
                    onBack = {
                        cachedDetailPost = null
                        safeNavigateBack()
                    },
                    onOpenProfile = { target -> openRoute(BsdcRoute.MemberProfile(target)) },
                    onOpenExternal = { url -> openInCustomTab(context, url) },
                    onEditPost = { postId -> openRoute(BsdcRoute.EditPost(postId)) },
                )
            }

            composable<BsdcRoute.Notifications> {
                NotificationsScreen(
                    viewerUid = authState.session?.uid,
                    initialPrefs = authState.profile?.notifications ?: NotificationPrefs(),
                    repository = container.notificationsRepository,
                    pushManager = container.pushRegistrationManager,
                    imageLoader = container.imageLoader,
                    language = language,
                    onBack = {
                        refreshBadges()
                        safeNavigateBack()
                    },
                    onSignInRequired = { showAuthModal = true },
                    onNavigatePath = { destPath ->
                        onRouteEvaluated(LinkDestination.NativeRoute(destPath))
                    },
                    liveRefreshNonce = notificationsLiveNonce,
                    // The inbox already receives the signed-in member's profile
                    // for its notification preferences, so the recommendation
                    // costs no extra query: the cover is read off the row the
                    // session holds. A null profile - signed out, or still
                    // loading - suppresses the card rather than guessing.
                    badgeCover = VerifiedBadgeRule.Cover.of(authState.profile),
                )
            }

            composable<BsdcRoute.ChannelFeed> { entry ->
                val route = entry.toRoute<BsdcRoute.ChannelFeed>()
                ChannelFeedScreen(
                    repository = container.feedRepository,
                    groupSlug = route.groupSlug,
                    channelSlug = route.channelSlug,
                    language = language,
                    imageLoader = container.imageLoader,
                    onBack = { safeNavigateBack() },
                    onOpenPost = ::openPostDetail,
                    onWriteHere = { channelId, channelName ->
                        createChannelTarget = channelId to channelName
                        returnToTab(MainTab.CREATE)
                    },
                )
            }

            composable<BsdcRoute.GroupDetail> { entry ->
                val route = entry.toRoute<BsdcRoute.GroupDetail>()
                GroupDetailScreen(
                    slug = route.slug,
                    viewerUid = authState.session?.uid,
                    repository = container.discoverRepository,
                    imageLoader = container.imageLoader,
                    language = language,
                    onBack = { safeNavigateBack() },
                    onSignInRequired = { showAuthModal = true },
                    onOpenProfile = { username -> openRoute(BsdcRoute.MemberProfile(username)) },
                    onOpenExternal = { url -> openInCustomTab(context, url) },
                    canWriteInChannels = authState.session?.uid != null,
                    canOpenChannels = true,
                    mediaRepository = container.mediaRepository,
                    onOpenChannel = { channelSlug ->
                        openRoute(BsdcRoute.ChannelFeed(route.slug, channelSlug))
                    },
                    onWriteInChannel = { channelId, channelName ->
                        createChannelTarget = channelId to channelName
                        returnToTab(MainTab.CREATE)
                    },
                )
            }

            composable<BsdcRoute.EventDetail> { entry ->
                val route = entry.toRoute<BsdcRoute.EventDetail>()
                EventDetailScreen(
                    slug = route.slug,
                    viewerUid = authState.session?.uid,
                    repository = container.discoverRepository,
                    imageLoader = container.imageLoader,
                    language = language,
                    onBack = { safeNavigateBack() },
                    onSignInRequired = { showAuthModal = true },
                    onOpenExternal = { url -> openInCustomTab(context, url) },
                    mediaRepository = container.mediaRepository,
                )
            }

            composable<BsdcRoute.JobDetail> { entry ->
                val route = entry.toRoute<BsdcRoute.JobDetail>()
                JobDetailScreen(
                    slug = route.slug,
                    viewerUid = authState.session?.uid,
                    viewerSkills = authState.profile?.skills ?: emptyList(),
                    repository = container.discoverRepository,
                    imageLoader = container.imageLoader,
                    language = language,
                    onBack = { safeNavigateBack() },
                    onSignInRequired = { showAuthModal = true },
                    onOpenExternal = { url -> openInCustomTab(context, url) },
                    mediaRepository = container.mediaRepository,
                )
            }

            composable<BsdcRoute.GigDetail> { entry ->
                val route = entry.toRoute<BsdcRoute.GigDetail>()
                GigDetailScreen(
                    slug = route.slug,
                    viewerUid = authState.session?.uid,
                    viewerSkills = authState.profile?.skills ?: emptyList(),
                    repository = container.discoverRepository,
                    imageLoader = container.imageLoader,
                    language = language,
                    onBack = { safeNavigateBack() },
                    onSignInRequired = { showAuthModal = true },
                    onOpenProfile = { target -> openRoute(BsdcRoute.MemberProfile(target)) },
                    mediaRepository = container.mediaRepository,
                )
            }

            composable<BsdcRoute.ProjectDetail> { entry ->
                val route = entry.toRoute<BsdcRoute.ProjectDetail>()
                ProjectDetailScreen(
                    slug = route.slug,
                    viewerUid = authState.session?.uid,
                    repository = container.discoverRepository,
                    imageLoader = container.imageLoader,
                    language = language,
                    onBack = { safeNavigateBack() },
                    onSignInRequired = { showAuthModal = true },
                    onOpenExternal = { url -> openInCustomTab(context, url) },
                    mediaRepository = container.mediaRepository,
                )
            }

            composable<BsdcRoute.MemberProfile> { entry ->
                val route = entry.toRoute<BsdcRoute.MemberProfile>()
                MemberProfileScreen(
                    usernameOrUid = route.usernameOrUid,
                    viewerUid = authState.session?.uid,
                    repository = container.discoverRepository,
                    imageLoader = container.imageLoader,
                    language = language,
                    onBack = { safeNavigateBack() },
                    onSignInRequired = { showAuthModal = true },
                    onOpenMessages = {
                        pendingMessengerTarget = route.usernameOrUid
                        returnToTab(MainTab.MESSAGES)
                    },
                    onOpenExternal = { url -> openInCustomTab(context, url) },
                    mediaRepository = container.mediaRepository,
                    onOpenPost = ::openPostDetail,
                    onOpenProfile = { target -> openRoute(BsdcRoute.MemberProfile(target)) },
                    onProfileUpdated = {
                        scope.launch { container.authRepository.refreshSessionAndProfile() }
                    },
                    onOpenBadgeOffer = { openRoute(BsdcRoute.BadgeOffer) },
                )
            }

            composable<BsdcRoute.NewsReader> { entry ->
                val route = entry.toRoute<BsdcRoute.NewsReader>()
                NewsReaderScreen(
                    initialUrl = route.url,
                    language = language,
                    onBack = { safeNavigateBack() },
                    onRouteNativeUrl = { nativeUrl ->
                        onRouteEvaluated(AppLinkUriRouter.resolveLink(nativeUrl))
                    },
                    onOpenExternal = { extUrl -> openInCustomTab(context, extUrl) },
                )
            }

            composable<BsdcRoute.Marketplace> { entry ->
                val route = entry.toRoute<BsdcRoute.Marketplace>()
                MkMarketScreen(
                    repository = container.mkRepository,
                    mediaRepository = container.mediaRepository,
                    imageLoader = container.imageLoader,
                    viewerUid = authState.session?.uid,
                    language = language,
                    onBack = { safeNavigateBack() },
                    onSignInRequired = { showAuthModal = true },
                    onOpenExternal = { url -> openInCustomTab(context, url) },
                    onOpenGoogleMaps = { url -> openInMaps(context, url) },
                    onOpenAds = { openRoute(BsdcRoute.AdsDashboard) },
                    initialSection = parseMarketSection(route.sectionName),
                )
            }

            composable<BsdcRoute.AdsDashboard> {
                AdsDashboardScreen(
                    repository = container.adsRepository,
                    bn = language == AppLanguage.BN,
                    signedIn = authState.session != null,
                    onBack = { safeNavigateBack() },
                    onSignInRequired = { showAuthModal = true },
                    onOpenExternal = { url -> openInCustomTab(context, url) },
                )
            }

            composable<BsdcRoute.Settings> {
                val cachedEntities by container.database.postDao()
                    .observeFeed("latest")
                    .collectAsState(initial = emptyList())
                SystemDiagnosticsAndSettingsScreen(
                    language = language,
                    themeMode = themeMode,
                    syncSettings = syncSettings,
                    cachedPostCount = cachedEntities.size,
                    incomingDestination = incomingDestination,
                    versionName = BuildConfig.VERSION_NAME,
                    versionCode = BuildConfig.VERSION_CODE,
                    onChangeTheme = onChangeTheme,
                    onChangeLanguage = onChangeLanguage,
                    onChangeSyncPolicy = { policy ->
                        scope.launch {
                            container.syncPrefsStore.setNetworkPolicy(policy)
                            SyncScheduler.applyPeriodicPolicy(context, policy)
                        }
                    },
                    onTriggerSync = { SyncScheduler.triggerImmediateSync(context, forceManual = true) },
                    onOpenPermissionSheet = { showPermissionSheet = true },
                    onOpenNotifications = { openRoute(BsdcRoute.Notifications) },
                    onOpenMarketplace = {
                        openRoute(BsdcRoute.Marketplace(MarketSection.SHOP.name))
                    },
                    onOpenNewsReader = {
                        openRoute(BsdcRoute.NewsReader(BsdcHosts.NEWS_ORIGIN))
                    },
                    onTestRoute = { url ->
                        onRouteEvaluated(AppLinkUriRouter.resolveLink(url))
                    },
                    onOpenExternal = { url -> openInCustomTab(context, url) },
                    onBack = { safeNavigateBack() },
                    privacyPrefs = authState.profile?.privacy,
                    onUpdatePrivacy = authState.session?.uid?.let { uid ->
                        { nextPrivacy ->
                            scope.launch {
                                container.discoverRepository.updatePrivacyPrefs(uid, nextPrivacy)
                                    .onSuccess { container.authRepository.refreshSessionAndProfile() }
                            }
                        }
                    },
                    onDeleteAccount = if (authState.session?.uid != null) {
                        { container.authRepository.deleteMyAccount() }
                    } else {
                        null
                    },
                    motionPreference = motionPreference,
                    onChangeMotion = onChangeMotion,
                )
            }

            composable<BsdcRoute.TagFeed> { entry ->
                val route = entry.toRoute<BsdcRoute.TagFeed>()
                bd.info.bsdc.app.feature.feed.TagFeedScreen(
                    tagSlug = route.slug,
                    repository = container.feedRepository,
                    language = language,
                    onBack = { safeNavigateBack() },
                    onOpenPost = { post ->
                        cachedDetailPost = post
                        openRoute(BsdcRoute.PostDetail(post.slug.ifBlank { post.id }))
                    },
                )
            }

            composable<BsdcRoute.Bookmarks> {
                bd.info.bsdc.app.feature.feed.BookmarksScreen(
                    viewerUid = authState.session?.uid,
                    repository = container.feedRepository,
                    language = language,
                    onBack = { safeNavigateBack() },
                    onOpenPost = { post ->
                        cachedDetailPost = post
                        openRoute(BsdcRoute.PostDetail(post.slug.ifBlank { post.id }))
                    },
                    onSignInRequired = { showAuthModal = true },
                )
            }

            composable<BsdcRoute.Trash> {
                bd.info.bsdc.app.feature.feed.TrashScreen(
                    viewerUid = authState.session?.uid,
                    repository = container.feedRepository,
                    language = language,
                    onBack = { safeNavigateBack() },
                    onSignInRequired = { showAuthModal = true },
                )
            }

            composable<BsdcRoute.EditPost> { entry ->
                val route = entry.toRoute<BsdcRoute.EditPost>()
                val uid = authState.session?.uid
                if (uid != null) {
                    bd.info.bsdc.app.feature.compose.PostComposerScreen(
                        authorUid = uid,
                        composeRepository = container.composeRepository,
                        mediaRepository = container.mediaRepository,
                        imageLoader = container.imageLoader,
                        language = language,
                        editPostId = route.postId,
                        onBack = ::safeNavigateBack,
                        onPublished = { published ->
                            val slug = published.slug.ifBlank { published.id }
                            navController.popBackStack()
                            if (slug.isNotBlank()) openRoute(BsdcRoute.PostDetail(slug))
                        },
                    )
                } else {
                    LaunchedEffect(route.postId) {
                        showAuthModal = true
                        safeNavigateBack()
                    }
                }
            }

            composable<BsdcRoute.MediaGallery> {
                BsdcMediaGalleryStudioScreen(
                    mediaRepository = container.mediaRepository,
                    imageLoader = container.imageLoader,
                    language = language,
                    onBack = { safeNavigateBack() },
                )
            }

            composable<BsdcRoute.Playground> {
                bd.info.bsdc.app.feature.discover.PlaygroundScreen(
                    language = language,
                    onBack = { safeNavigateBack() },
                    onPostAsSnippet = { _, _ ->
                        safeNavigateBack()
                        returnToTab(MainTab.CREATE)
                    },
                )
            }

            composable<BsdcRoute.MyJobApplications> {
                bd.info.bsdc.app.feature.discover.MyJobApplicationsScreen(
                    viewerUid = authState.session?.uid,
                    repository = container.discoverRepository,
                    language = language,
                    onBack = { safeNavigateBack() },
                    onOpenJob = { slug -> openRoute(BsdcRoute.JobDetail(slug)) },
                    onSignInRequired = { showAuthModal = true },
                )
            }

            composable<BsdcRoute.JobApplications> { entry ->
                val route = entry.toRoute<BsdcRoute.JobApplications>()
                bd.info.bsdc.app.feature.discover.JobApplicationsScreen(
                    jobSlug = route.slug,
                    repository = container.discoverRepository,
                    imageLoader = container.imageLoader,
                    language = language,
                    onBack = { safeNavigateBack() },
                    onOpenProfile = { handle -> openRoute(BsdcRoute.MemberProfile(handle)) },
                    onOpenExternal = { url -> openInCustomTab(context, url) },
                    onMessageUser = { _ -> returnToTab(MainTab.MESSAGES) },
                )
            }

            composable<BsdcRoute.GigProposals> { entry ->
                val route = entry.toRoute<BsdcRoute.GigProposals>()
                bd.info.bsdc.app.feature.discover.GigProposalsScreen(
                    gigSlug = route.slug,
                    repository = container.discoverRepository,
                    imageLoader = container.imageLoader,
                    language = language,
                    onBack = { safeNavigateBack() },
                    onOpenProfile = { handle -> openRoute(BsdcRoute.MemberProfile(handle)) },
                    onMessageUser = { _ -> returnToTab(MainTab.MESSAGES) },
                )
            }

            composable<BsdcRoute.ProjectEdit> { entry ->
                val route = entry.toRoute<BsdcRoute.ProjectEdit>()
                ProjectDetailScreen(
                    slug = route.slug,
                    viewerUid = authState.session?.uid,
                    repository = container.discoverRepository,
                    imageLoader = container.imageLoader,
                    language = language,
                    onBack = { safeNavigateBack() },
                    onSignInRequired = { showAuthModal = true },
                    onOpenExternal = { url -> openInCustomTab(context, url) },
                    mediaRepository = container.mediaRepository,
                    openEditorInitially = true,
                )
            }

            composable<BsdcRoute.SavedOpportunities> {
                bd.info.bsdc.app.feature.discover.SavedOpportunitiesScreen(
                    viewerUid = authState.session?.uid,
                    repository = container.discoverRepository,
                    language = language,
                    onBack = { safeNavigateBack() },
                    onSignInRequired = { showAuthModal = true },
                )
            }

            composable<BsdcRoute.SettingsPanel> { entry ->
                val route = entry.toRoute<BsdcRoute.SettingsPanel>()
                bd.info.bsdc.app.feature.news.SettingsHubScreen(
                    initialPanel = bd.info.bsdc.app.feature.news.SettingsPanelId.fromSlug(route.panel),
                    language = language,
                    themeMode = themeMode,
                    signedIn = authState.session?.uid != null,
                    currentHandle = authState.profile?.username.orEmpty(),
                    displayName = authState.profile?.displayName.orEmpty(),
                    email = authState.session?.email.orEmpty(),
                    versionName = BuildConfig.VERSION_NAME,
                    versionCode = BuildConfig.VERSION_CODE,
                    onBack = { safeNavigateBack() },
                    onChangeTheme = onChangeTheme,
                    onChangeLanguage = onChangeLanguage,
                    onFetchNextHandleChange = { container.platformApi.fetchNextUsernameChange() },
                    onClaimHandle = { next ->
                        container.platformApi.claimHandle(next).also { res ->
                            if (res.isSuccess) container.authRepository.refreshSessionAndProfile()
                        }
                    },
                    onRevokeAllSessions = { container.authRepository.revokeAllSessions() },
                    onDeleteAccount = { container.authRepository.deleteMyAccount() },
                    onOpenDiagnostics = { openRoute(BsdcRoute.Settings) },
                    onOpenModeration = { openRoute(BsdcRoute.UserModeration()) },
                    onOpenVerifiedBadge = { openRoute(BsdcRoute.BadgeOffer) },
                    onOpenLegal = { slug -> openRoute(BsdcRoute.LegalPage(slug)) },
                    onSignInRequired = { showAuthModal = true },
                )
            }

            composable<BsdcRoute.UserModeration> { entry ->
                val route = entry.toRoute<BsdcRoute.UserModeration>()
                bd.info.bsdc.app.feature.notifications.UserModerationScreen(
                    platformApi = container.platformApi,
                    signedIn = authState.session?.uid != null,
                    language = language,
                    initialUtcDate = route.utcDate,
                    initialReportId = route.reportId,
                    onBack = { safeNavigateBack() },
                    onSignInRequired = { showAuthModal = true },
                    onOpenExternal = { url -> openInCustomTab(context, url) },
                )
            }

            composable<BsdcRoute.AccessRestricted> { entry ->
                val route = entry.toRoute<BsdcRoute.AccessRestricted>()
                bd.info.bsdc.app.feature.notifications.AccessRestrictedScreen(
                    reason = route.reason,
                    legalNotice = route.legalNotice,
                    language = language,
                    onSignOut = {
                        scope.launch {
                            container.pushRegistrationManager.unregisterOnSignOut(authState.session?.uid)
                            container.authRepository.atomicSignOut { wipeLocalAccountData() }
                            safeNavigateBack()
                        }
                    },
                    onOpenExternal = { url -> openInCustomTab(context, url) },
                )
            }

            composable<BsdcRoute.LegalPage> { entry ->
                val route = entry.toRoute<BsdcRoute.LegalPage>()
                bd.info.bsdc.app.feature.news.BsdcLegalInfoScreen(
                    slug = route.slug,
                    language = language,
                    onBack = { safeNavigateBack() },
                    onOpenExternal = { url -> openInCustomTab(context, url) },
                )
            }

            composable<BsdcRoute.MarketShop> { entry ->
                val route = entry.toRoute<BsdcRoute.MarketShop>()
                MkMarketScreen(
                    repository = container.mkRepository,
                    mediaRepository = container.mediaRepository,
                    imageLoader = container.imageLoader,
                    viewerUid = authState.session?.uid,
                    language = language,
                    onBack = { safeNavigateBack() },
                    onSignInRequired = { showAuthModal = true },
                    onOpenExternal = { url -> openInCustomTab(context, url) },
                    onOpenGoogleMaps = { url -> openInMaps(context, url) },
                    onOpenAds = { openRoute(BsdcRoute.AdsDashboard) },
                    initialSection = MarketSection.SHOP,
                    initialDeepRoute = bd.info.bsdc.app.feature.market.MkRoute.Vendor(route.slug),
                )
            }

            composable<BsdcRoute.MarketVendor> { entry ->
                val route = entry.toRoute<BsdcRoute.MarketVendor>()
                MkMarketScreen(
                    repository = container.mkRepository,
                    mediaRepository = container.mediaRepository,
                    imageLoader = container.imageLoader,
                    viewerUid = authState.session?.uid,
                    language = language,
                    onBack = { safeNavigateBack() },
                    onSignInRequired = { showAuthModal = true },
                    onOpenExternal = { url -> openInCustomTab(context, url) },
                    onOpenGoogleMaps = { url -> openInMaps(context, url) },
                    onOpenAds = { openRoute(BsdcRoute.AdsDashboard) },
                    initialSection = MarketSection.SHOP,
                    initialDeepRoute = bd.info.bsdc.app.feature.market.MkRoute.VendorDetails(route.slug),
                )
            }

            composable<BsdcRoute.MarketProduct> { entry ->
                val route = entry.toRoute<BsdcRoute.MarketProduct>()
                MkMarketScreen(
                    repository = container.mkRepository,
                    mediaRepository = container.mediaRepository,
                    imageLoader = container.imageLoader,
                    viewerUid = authState.session?.uid,
                    language = language,
                    onBack = { safeNavigateBack() },
                    onSignInRequired = { showAuthModal = true },
                    onOpenExternal = { url -> openInCustomTab(context, url) },
                    onOpenGoogleMaps = { url -> openInMaps(context, url) },
                    onOpenAds = { openRoute(BsdcRoute.AdsDashboard) },
                    initialSection = MarketSection.SHOP,
                    initialDeepRoute = bd.info.bsdc.app.feature.market.MkRoute.Product(route.productId),
                )
            }

            composable<BsdcRoute.MarketCheckout> { entry ->
                val route = entry.toRoute<BsdcRoute.MarketCheckout>()
                MkMarketScreen(
                    repository = container.mkRepository,
                    mediaRepository = container.mediaRepository,
                    imageLoader = container.imageLoader,
                    viewerUid = authState.session?.uid,
                    language = language,
                    onBack = { safeNavigateBack() },
                    onSignInRequired = { showAuthModal = true },
                    onOpenExternal = { url -> openInCustomTab(context, url) },
                    onOpenGoogleMaps = { url -> openInMaps(context, url) },
                    onOpenAds = { openRoute(BsdcRoute.AdsDashboard) },
                    initialSection = MarketSection.CART,
                    initialDeepRoute = bd.info.bsdc.app.feature.market.MkRoute.Checkout(
                        vendorSlug = route.slug,
                        vendorName = route.slug,
                        direct = null,
                    ),
                )
            }

            composable<BsdcRoute.StaffConsole> { entry ->
                val route = entry.toRoute<BsdcRoute.StaffConsole>()
                bd.info.bsdc.app.feature.staff.StaffConsoleScreen(
                    repository = container.staffRepository,
                    signedIn = authState.gate == AuthGateState.READY && !authState.session?.uid.isNullOrBlank(),
                    language = language,
                    initialPanel = bd.info.bsdc.app.feature.staff.StaffPanelId.fromSlug(route.panel),
                    onBack = { safeNavigateBack() },
                    onOpenExternal = { url -> openInCustomTab(context, url) },
                )
            }

            composable<BsdcRoute.BadgeOffer> {
                bd.info.bsdc.app.feature.badge.BadgeOfferScreen(
                    repository = container.badgeRepository,
                    viewerUid = authState.session?.uid,
                    language = language,
                    onBack = { safeNavigateBack() },
                    onApply = { plan -> openRoute(BsdcRoute.BadgeApply(plan)) },
                    onSeeStatus = { openRoute(BsdcRoute.BadgeStatus) },
                    // There is no native help screen yet, and the web one is
                    // written, indexed and translated, so it opens in a Custom
                    // Tab rather than the feature shipping without answers.
                    onOpenHelp = {
                        openInCustomTab(context, "${container.backendConfig.siteUrl}/verified/help")
                    },
                    onSignInRequired = { showAuthModal = true },
                )
            }

            composable<BsdcRoute.BadgeApply> { entry ->
                val route = entry.toRoute<BsdcRoute.BadgeApply>()
                bd.info.bsdc.app.feature.badge.BadgeApplyScreen(
                    repository = container.badgeRepository,
                    viewerUid = authState.session?.uid,
                    language = language,
                    initialPlanId = route.plan,
                    onBack = { safeNavigateBack() },
                    onSubmitted = { openRoute(BsdcRoute.BadgeHistory) },
                    onSignInRequired = { showAuthModal = true },
                )
            }

            composable<BsdcRoute.BadgeStatus> {
                bd.info.bsdc.app.feature.badge.BadgeStatusScreen(
                    repository = container.badgeRepository,
                    viewerUid = authState.session?.uid,
                    language = language,
                    onBack = { safeNavigateBack() },
                    onRenew = { openRoute(BsdcRoute.BadgeApply("")) },
                    onSeeRequests = { openRoute(BsdcRoute.BadgeHistory) },
                    onSignInRequired = { showAuthModal = true },
                )
            }

            composable<BsdcRoute.BadgeHistory> {
                bd.info.bsdc.app.feature.badge.BadgeHistoryScreen(
                    repository = container.badgeRepository,
                    viewerUid = authState.session?.uid,
                    language = language,
                    onBack = { safeNavigateBack() },
                    onSignInRequired = { showAuthModal = true },
                )
            }
    }

    BsdcSmartAlertIsland(
        isBangla = language == AppLanguage.BN,
        onNavigateRoute = { path ->
            when {
                path.startsWith("/vendor") -> openRoute(BsdcRoute.Marketplace(MarketSection.VENDOR.name))
                path.startsWith("/market") -> openRoute(BsdcRoute.Marketplace(MarketSection.SHOP.name))
                path.startsWith("/ads") -> openRoute(BsdcRoute.AdsDashboard)
                path.startsWith("/settings") -> openRoute(BsdcRoute.Settings)
                path.startsWith("/notifications") -> openRoute(BsdcRoute.Notifications)
                path.startsWith("/messages") -> returnToTab(MainTab.MESSAGES)
                else -> returnToTab(MainTab.HOME)
            }
        },
    )

    if (showCommandPalette) {
        BsdcCommandPaletteSheet(
            language = language,
            themeMode = themeMode,
            motionPreference = motionPreference,
            signedIn = authState.gate == AuthGateState.READY,
            onDismiss = { showCommandPalette = false },
            onSelectTab = ::returnToTab,
            onOpenDiscoverSection = { section ->
                discoverSection = section
                returnToTab(MainTab.EXPLORE)
            },
            onOpenMarketplace = { openRoute(BsdcRoute.Marketplace(MarketSection.SHOP.name)) },
            onOpenAds = { openRoute(BsdcRoute.AdsDashboard) },
            onOpenNews = { openRoute(BsdcRoute.NewsReader(BsdcHosts.NEWS_ORIGIN)) },
            onOpenNotifications = { openRoute(BsdcRoute.Notifications) },
            onOpenSettings = { openRoute(BsdcRoute.Settings) },
            onChangeTheme = onChangeTheme,
            onChangeMotion = onChangeMotion,
            onChangeLanguage = onChangeLanguage,
        )
    }

    if (showAccountSheet) {
        val isSignedIn = authState.gate == AuthGateState.READY
        val sheetAvatarUrl = authState.profile?.avatarUrl?.takeIf { it.isNotBlank() }
            ?: authState.session?.photoUrl.orEmpty()
        val sheetDisplayName = authState.profile?.displayName?.takeIf { it.isNotBlank() }
            ?: authState.session?.displayName.orEmpty()
        val profileTarget = authState.profile?.username?.takeIf { it.isNotBlank() }
            ?: authState.session?.uid

        BsdcAccountDrawerSheet(
            signedIn = isSignedIn,
            displayName = sheetDisplayName,
            handle = authState.profile?.username?.takeIf { it.isNotBlank() },
            avatarUrl = sheetAvatarUrl,
            imageLoader = container.imageLoader,
            allPermissionsGranted = permissionCoordinator.allGranted,
            language = language,
            themeMode = themeMode,
            motionPreference = motionPreference,
            onDismiss = { showAccountSheet = false },
            onOpenProfile = {
                if (!profileTarget.isNullOrBlank()) {
                    openRoute(BsdcRoute.MemberProfile(profileTarget))
                }
            },
            onOpenSignIn = { showAuthModal = true },
            onOpenMarketplace = { openRoute(BsdcRoute.Marketplace(MarketSection.SHOP.name)) },
            onOpenAds = { openRoute(BsdcRoute.AdsDashboard) },
            onOpenNews = { openRoute(BsdcRoute.NewsReader(BsdcHosts.NEWS_ORIGIN)) },
            onOpenPermissions = { showPermissionSheet = true },
            onOpenSettings = { openRoute(BsdcRoute.SettingsPanel("account")) },
            onChangeLanguage = onChangeLanguage,
            onChangeTheme = onChangeTheme,
            onChangeMotion = onChangeMotion,
            onSignOut = {
                scope.launch {
                    container.pushRegistrationManager.unregisterOnSignOut(authState.session?.uid)
                    container.authRepository.atomicSignOut { wipeLocalAccountData() }
                }
            },
            onRevokeAllSessions = {
                scope.launch {
                    container.pushRegistrationManager.unregisterOnSignOut(authState.session?.uid)
                    container.authRepository.revokeAllSessions { wipeLocalAccountData() }
                }
            },
            staffRoleLabel = liveStaffRole?.wireValue?.uppercase(),
            onOpenStaffConsole = if (liveStaffRole != null) {
                { openRoute(BsdcRoute.StaffConsole("overview")) }
            } else {
                null
            },
        )
    }

    if (showPermissionSheet) {
        PermissionReadinessModalSheet(
            coordinator = permissionCoordinator,
            language = language,
            onDismiss = { showPermissionSheet = false },
        )
    }
}

private fun openInMaps(context: Context, url: String) {
    val parsed = runCatching { Uri.parse(url) }.getOrNull() ?: return
    if (parsed.scheme != "https") return
    runCatching {
        context.startActivity(
            Intent(Intent.ACTION_VIEW, parsed).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
    }.onFailure {
        openInCustomTab(context, url)
    }
}

private fun openInCustomTab(context: Context, url: String) {
    val parsed = runCatching { Uri.parse(url) }.getOrNull() ?: return
    if (parsed.scheme != "https") return
    val params = CustomTabColorSchemeParams.Builder()
        .setToolbarColor(BsdcPalette.LightGreen800.toArgb())
        .build()
    runCatching {
        CustomTabsIntent.Builder()
            .setDefaultColorSchemeParams(params)
            .setShowTitle(true)
            .build()
            .launchUrl(context, parsed)
    }.onFailure {
        runCatching {
            context.startActivity(Intent(Intent.ACTION_VIEW, parsed))
        }
    }
}
