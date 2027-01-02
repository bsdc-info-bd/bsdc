package bd.info.bsdc.app.ui

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.activity.compose.BackHandler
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
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.key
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
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.navigation.toRoute
import bd.info.bsdc.app.BuildConfig
import bd.info.bsdc.app.ExternalLinkHandler
import bd.info.bsdc.app.R
import bd.info.bsdc.app.core.auth.AuthGateState
import bd.info.bsdc.app.core.common.BanglaDigitFormatter
import bd.info.bsdc.app.core.common.VerifiedBadgeRule
import bd.info.bsdc.app.core.designsystem.BsdcBrandWordmark
import bd.info.bsdc.app.core.designsystem.bsdcShouldUseNavigationRail
import bd.info.bsdc.app.core.designsystem.BsdcFloatingNavCapsule
import bd.info.bsdc.app.core.designsystem.BsdcMotionSpecs
import bd.info.bsdc.app.core.designsystem.BsdcNavCapsuleItem
import bd.info.bsdc.app.core.designsystem.BsdcSmartAlertIsland
import bd.info.bsdc.app.core.designsystem.BsdcThemeTokens
import bd.info.bsdc.app.core.media.BsdcAvatar
import bd.info.bsdc.app.core.media.BsdcMediaRepository
import bd.info.bsdc.app.core.media.BsdcMediaGalleryStudioScreen
import bd.info.bsdc.app.core.model.AppLanguage
import bd.info.bsdc.app.core.model.BsdcHosts
import bd.info.bsdc.app.core.model.FeedPost
import bd.info.bsdc.app.core.model.LinkDestination
import bd.info.bsdc.app.core.model.MotionPreference
import bd.info.bsdc.app.core.model.NotificationPrefs
import bd.info.bsdc.app.core.model.PendingDeepLink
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
import bd.info.bsdc.app.feature.compose.ComposerUploadStaging
import bd.info.bsdc.app.feature.compose.CreateHubMode
import bd.info.bsdc.app.feature.compose.CreateHubScreen
import bd.info.bsdc.app.feature.discover.BadgesScreen
import bd.info.bsdc.app.feature.discover.BadgeDetailScreen
import bd.info.bsdc.app.feature.discover.DigestScreen
import bd.info.bsdc.app.feature.discover.DiscoverHubScreen
import bd.info.bsdc.app.feature.discover.DiscoverSection
import bd.info.bsdc.app.feature.discover.EventDetailScreen
import bd.info.bsdc.app.feature.discover.TipsListScreen
import bd.info.bsdc.app.feature.discover.TipDetailScreen
import bd.info.bsdc.app.feature.discover.LeaderboardScreen
import bd.info.bsdc.app.feature.discover.GigDetailScreen
import bd.info.bsdc.app.feature.discover.GroupDetailScreen
import bd.info.bsdc.app.feature.discover.JobDetailScreen
import bd.info.bsdc.app.feature.discover.MemberProfileScreen
import bd.info.bsdc.app.feature.discover.MiniAiScreen
import bd.info.bsdc.app.feature.discover.ProjectDetailScreen
import bd.info.bsdc.app.feature.discover.StreakScreen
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
import bd.info.bsdc.app.feature.news.LoadSystemDiagnosticsUseCase
import bd.info.bsdc.app.feature.news.NewsReaderScreen
import bd.info.bsdc.app.feature.news.SystemCheckScreen
import bd.info.bsdc.app.feature.news.SystemDiagnosticsAndSettingsScreen
import bd.info.bsdc.app.feature.news.SystemDiagnosticsViewModel
import bd.info.bsdc.app.feature.news.SystemDiagnosticsViewModelFactory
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
    pendingDeepLink: PendingDeepLink? = null,
    language: AppLanguage,
    motionPreference: MotionPreference = MotionPreference.FULL_3D,
    onChangeLanguage: (AppLanguage) -> Unit,
    onChangeMotion: (MotionPreference) -> Unit = {},
    onRouteEvaluated: (LinkDestination) -> Unit,
    onPendingDeepLinkConsumed: (Long) -> Unit = {},
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val useRail = bsdcShouldUseNavigationRail(LocalConfiguration.current.screenWidthDp)
    val navController = rememberNavController()
    var navHostReady by remember { mutableStateOf(false) }
    val reducedMotion = BsdcThemeTokens.reducedMotion

    val authState by container.authRepository.state.collectAsStateWithLifecycle()
    val syncSettings by container.syncPrefsStore.settingsFlow().collectAsState(initial = OfflineSyncSettings())
    val permissionCoordinator = rememberPermissionCoordinator()
    val permissionStore = remember(context) { PermissionPreferencesStore(context.applicationContext) }
    val onboardingSeen by permissionStore.onboardingSeenFlow().collectAsState(initial = true)

    // Root tab + modal sheet state (all 14 full-screen routes live in `navController`).
    var selectedTab by rememberSaveable { mutableStateOf(MainTab.HOME) }
    var guestBrowsing by rememberSaveable { mutableStateOf(false) }
    var dismissedProtectedLinkNonce by rememberSaveable { mutableStateOf<Long?>(null) }
    var showAuthModal by rememberSaveable { mutableStateOf(false) }
    var showPermissionSheet by rememberSaveable { mutableStateOf(false) }
    var showCommandPalette by rememberSaveable { mutableStateOf(false) }
    var showAccountSheet by rememberSaveable { mutableStateOf(false) }
    var liveStaffRole by remember { mutableStateOf<bd.info.bsdc.app.core.model.BsdcRole?>(null) }

    var discoverSection by rememberSaveable { mutableStateOf(DiscoverSection.SEARCH) }
    var pendingMessengerTarget by rememberSaveable { mutableStateOf<String?>(null) }
    var pendingMessengerConversationId by rememberSaveable { mutableStateOf<String?>(null) }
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

    fun openMemberInsightPath(path: String) {
        when (path) {
            "/streak" -> openRoute(BsdcRoute.Streak)
            "/mini-ai" -> openRoute(BsdcRoute.MiniAi)
            else -> onRouteEvaluated(LinkDestination.NativeRoute(path))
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
        BsdcMediaRepository.clearOutboxImages(context.applicationContext)
        ComposerUploadStaging(context.applicationContext).deleteAll()
        // Wish list, recently viewed, and active order tracker state are per-device
        // and must not outlive the account on a shared phone.
        MkSavedStore.get(context).clear()
        MkOrderTracker.clear(context)
    }

    fun signOutAndClearAccountData(onComplete: () -> Unit = {}) {
        scope.launch {
            // Unregister under the current credential before atomically signing out and wiping local data.
            container.pushRegistrationManager.unregisterOnSignOut(authState.session?.uid)
            container.authRepository.atomicSignOut { wipeLocalAccountData() }
            onComplete()
        }
    }

    suspend fun revokeAllSessionsAndClearAccountData(): Boolean {
        container.pushRegistrationManager.unregisterOnSignOut(authState.session?.uid)
        return container.authRepository.revokeAllSessions { wipeLocalAccountData() }
    }

    fun revokeSessionsAndClearAccountData() {
        scope.launch { revokeAllSessionsAndClearAccountData() }
    }

    // Enforce live account/network suspension gate only after the authenticated NavHost exists.
    LaunchedEffect(authState.gate, authState.session?.uid, navHostReady) {
        val uid = authState.session?.uid
            ?.takeIf { it.isNotBlank() && authState.gate == AuthGateState.READY && navHostReady }
            ?: return@LaunchedEffect
        container.platformApi.fetchMySecurityAccess().onSuccess { status ->
            if (!status.allowed && authState.gate == AuthGateState.READY &&
                authState.session?.uid == uid && navHostReady
            ) {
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

    // A public destination may explicitly switch a signed-out visitor into guest browsing.
    // Protected destinations stay queued until the auth flow reaches READY.
    LaunchedEffect(pendingDeepLink, authState.gate, guestBrowsing, dismissedProtectedLinkNonce) {
        val pending = pendingDeepLink ?: return@LaunchedEffect
        when {
            DeepLinkNavigationPolicy.shouldStartGuestBrowsing(
                authGate = authState.gate,
                destination = pending.destination,
                guestBrowsing = guestBrowsing,
            ) -> guestBrowsing = true
            DeepLinkNavigationPolicy.shouldPromptForSignIn(
                authGate = authState.gate,
                destination = pending.destination,
                guestBrowsing = guestBrowsing,
                wasDismissedForCurrentLink = dismissedProtectedLinkNonce == pending.nonce,
            ) -> showAuthModal = true
        }
    }

    // Do not touch NavController until a destination in its NavHost has composed. The
    // pending model survives gate screens and is consumed only after a successful route
    // decision, so cold links wait through auth, onboarding, and process recreation.
    LaunchedEffect(pendingDeepLink, authState.gate, navHostReady, guestBrowsing, showAuthModal) {
        val pending = pendingDeepLink ?: return@LaunchedEffect
        val destination = pending.destination

        // Untrusted browser links from exported intents are never auto-opened. The user
        // can open external HTTPS links from an explicit in-app action via ExternalLinkHandler.
        if (destination is LinkDestination.ExternalBrowser || destination is LinkDestination.Ignored) {
            onPendingDeepLinkConsumed(pending.nonce)
            return@LaunchedEffect
        }
        if (showAuthModal || !DeepLinkNavigationPolicy.canConsume(
                authGate = authState.gate,
                navHostReady = navHostReady,
                guestBrowsing = guestBrowsing,
                destination = destination,
            )
        ) {
            return@LaunchedEffect
        }

        when (destination) {
            is LinkDestination.NativeRoute -> {
                val resolved = resolveNativePath(destination.path)
                if (resolved.discoverSection != null) discoverSection = resolved.discoverSection
                if (resolved.tab != null) selectedTab = resolved.tab
                pendingMessengerConversationId = resolved.messengerConversationId
                if (!navController.popBackStack<BsdcRoute.TabRoot>(inclusive = false)) {
                    navController.navigate(BsdcRoute.TabRoot) {
                        popUpTo(navController.graph.startDestinationId) { inclusive = false }
                        launchSingleTop = true
                    }
                }
                resolved.stack.forEach { route ->
                    if (route is BsdcRoute.PostDetail) cachedDetailPost = null
                    navController.navigate(route) { launchSingleTop = true }
                }
            }
            is LinkDestination.NewsReader -> {
                if (!navController.popBackStack<BsdcRoute.TabRoot>(inclusive = false)) {
                    navController.navigate(BsdcRoute.TabRoot) {
                        popUpTo(navController.graph.startDestinationId) { inclusive = false }
                        launchSingleTop = true
                    }
                }
                openRoute(BsdcRoute.NewsReader(destination.url))
            }
            is LinkDestination.AdminWebOnly -> {
                // The router's admin classification and native path resolution converge
                // on one staff route; StaffConsole performs live server-side RBAC checks.
                if (!navController.popBackStack<BsdcRoute.TabRoot>(inclusive = false)) {
                    navController.navigate(BsdcRoute.TabRoot) {
                        popUpTo(navController.graph.startDestinationId) { inclusive = false }
                        launchSingleTop = true
                    }
                }
                openRoute(resolveAdminRoute(destination.path))
            }
            is LinkDestination.ExternalBrowser,
            is LinkDestination.Ignored -> Unit // consumed above
        }
        onPendingDeepLinkConsumed(pending.nonce)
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
            SideEffect { navHostReady = false }
            Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                CircularProgressIndicator()
            }
            return
        }
        authState.gate == AuthGateState.NEEDS_EMAIL_VERIFICATION -> {
            SideEffect { navHostReady = false }
            VerifyEmailGateScreen(
                email = authState.session?.email.orEmpty(),
                authState = authState,
                authRepository = container.authRepository,
                language = language,
                onSwitchAccount = { signOutAndClearAccountData() },
            )
            return
        }
        authState.gate == AuthGateState.NEEDS_ONBOARDING -> {
            SideEffect { navHostReady = false }
            OnboardingWizardScreen(
                authState = authState,
                authRepository = container.authRepository,
                platformApi = container.platformApi,
                permissionCoordinator = permissionCoordinator,
                language = language,
                onLanguageSelected = onChangeLanguage,
                onSignOut = { signOutAndClearAccountData() },
            )
            return
        }
        authState.gate == AuthGateState.PROFILE_LOAD_FAILED -> {
            SideEffect { navHostReady = false }
            ProfileSyncRecoveryScreen(
                authState = authState,
                authRepository = container.authRepository,
                language = language,
                onContinueAsGuest = {
                    signOutAndClearAccountData {
                        dismissedProtectedLinkNonce = pendingDeepLink?.nonce
                        guestBrowsing = true
                    }
                },
                onSwitchAccount = { signOutAndClearAccountData() },
            )
            return
        }
        (authState.gate == AuthGateState.SIGNED_OUT && !guestBrowsing) || showAuthModal -> {
            SideEffect { navHostReady = false }
            BackHandler(enabled = showAuthModal) {
                showAuthModal = false
                dismissedProtectedLinkNonce = pendingDeepLink?.nonce
            }
            BsdcAuthScreen(
                authState = authState,
                authRepository = container.authRepository,
                language = language,
                onContinueAsGuest = {
                    showAuthModal = false
                    dismissedProtectedLinkNonce = pendingDeepLink?.nonce
                    guestBrowsing = true
                },
            )
            return
        }
    }

    // Compose SideEffects run after this complete tree is applied, so this becomes true only
    // after NavHost has installed its graph. Gate branches above explicitly set it back to false.
    SideEffect { navHostReady = true }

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
                                    // The one display name, everywhere: web's
                                    // common.brandFull renders these same words.
                                    subtitle = if (language == AppLanguage.BN) {
                                        "বিএসডিসি ডেভেলপার কমিউনিটি"
                                    } else {
                                        "BSDC DEVELOPER COMMUNITY"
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
                                containerColor = MaterialTheme.colorScheme.surface,
                                titleContentColor = MaterialTheme.colorScheme.onSurface,
                                navigationIconContentColor = MaterialTheme.colorScheme.onSurface,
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
                                        viewerIsAdmin = liveStaffRole ==
                                            bd.info.bsdc.app.core.model.BsdcRole.ADMIN ||
                                            liveStaffRole ==
                                            bd.info.bsdc.app.core.model.BsdcRole.OWNER,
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
                                        onOpenExternal = { url -> ExternalLinkHandler.open(context, url) },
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
                                            ?.takeIf { path ->
                                                val routePath = path.substringBefore('?').substringBefore('#').trimEnd('/')
                                                routePath == "/notices" || routePath == "/verify" || routePath.startsWith("/verify/")
                                            }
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
                                            (incomingDestination.path.startsWith("/create") ||
                                                incomingDestination.path.substringBefore('?').substringBefore('#').trimEnd('/') == "/projects/new")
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
                                        MessengerRootScreen(
                                            viewerUid = authState.session?.uid,
                                            repository = container.messengerRepository,
                                            realtimeTransport = container.messengerRealtimeTransport,
                                            mediaRepository = container.mediaRepository,
                                            imageLoader = container.imageLoader,
                                            language = language,
                                            initialConversationId = pendingMessengerConversationId,
                                            onConsumeInitialConversation = { pendingMessengerConversationId = null },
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
                                        onOpenExternal = { url -> ExternalLinkHandler.open(context, url) },
                                        onOpenMarketplace = {
                                            openRoute(BsdcRoute.Marketplace(MarketSection.SHOP.name))
                                        },
                                        onOpenNewsReader = {
                                            openRoute(BsdcRoute.NewsReader(BsdcHosts.NEWS_ORIGIN))
                                        },
                                        onOpenCreateHub = { selectedTab = MainTab.CREATE },
                                        onOpenAchievements = { openRoute(BsdcRoute.Badges) },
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
                    focusCommentId = route.commentId,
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
                    onOpenPost = { selected -> openRoute(BsdcRoute.PostDetail(selected.slug)) },
                    onOpenExternal = { url -> ExternalLinkHandler.open(context, url) },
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

            composable<BsdcRoute.Streak> {
                // Keep one insight state per signed-in member. A sign-out or
                // account switch must not reveal the previous member's draft,
                // history, or suggested next actions on the next account's page.
                key(authState.session?.uid) {
                    StreakScreen(
                        repository = container.memberInsightsRepository,
                        language = language,
                        signedIn = !authState.session?.uid.isNullOrBlank(),
                        onBack = { safeNavigateBack() },
                        onOpenMiniAi = { openRoute(BsdcRoute.MiniAi) },
                        onSignInRequired = { showAuthModal = true },
                        onNavigatePath = ::openMemberInsightPath,
                    )
                }
            }

            composable<BsdcRoute.MiniAi> {
                key(authState.session?.uid) {
                    MiniAiScreen(
                        repository = container.memberInsightsRepository,
                        language = language,
                        signedIn = !authState.session?.uid.isNullOrBlank(),
                        onBack = { safeNavigateBack() },
                        onOpenStreak = { openRoute(BsdcRoute.Streak) },
                        onSignInRequired = { showAuthModal = true },
                        onNavigatePath = ::openMemberInsightPath,
                    )
                }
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
                    onOpenExternal = { url -> ExternalLinkHandler.open(context, url) },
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
                    onOpenExternal = { url -> ExternalLinkHandler.open(context, url) },
                    mediaRepository = container.mediaRepository,
                )
            }

            composable<BsdcRoute.Tips> {
                TipsListScreen(
                    repository = container.discoverRepository,
                    language = language,
                    onBack = { safeNavigateBack() },
                    onOpenTip = { slug -> openRoute(BsdcRoute.TipDetail(slug)) },
                )
            }

            composable<BsdcRoute.TipDetail> { entry ->
                val route = entry.toRoute<BsdcRoute.TipDetail>()
                TipDetailScreen(
                    slug = route.slug,
                    repository = container.discoverRepository,
                    language = language,
                    onBack = { safeNavigateBack() },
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
                    onOpenExternal = { url -> ExternalLinkHandler.open(context, url) },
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
                    onOpenExternal = { url -> ExternalLinkHandler.open(context, url) },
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
                    onOpenExternal = { url -> ExternalLinkHandler.open(context, url) },
                    mediaRepository = container.mediaRepository,
                    onOpenPost = ::openPostDetail,
                    onOpenProfile = { target -> openRoute(BsdcRoute.MemberProfile(target)) },
                    onProfileUpdated = {
                        scope.launch { container.authRepository.refreshSessionAndProfile() }
                    },
                    onOpenBadgeOffer = { openRoute(BsdcRoute.BadgeOffer) },
                    achievementRepository = container.achievementRepository,
                    onOpenAchievementBadge = { slug -> openRoute(BsdcRoute.BadgeDetail(slug)) },
                )
            }

            composable<BsdcRoute.NewsReader> { entry ->
                val route = entry.toRoute<BsdcRoute.NewsReader>()
                NewsReaderScreen(
                    initialUrl = route.url,
                    language = language,
                    onBack = { safeNavigateBack() },
                    onRouteNativeUrl = { nativeUrl ->
                        onRouteEvaluated(DeepLinkRouter.resolve(nativeUrl))
                    },
                    onOpenExternal = { extUrl -> ExternalLinkHandler.open(context, extUrl) },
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
                    onOpenExternal = { url -> ExternalLinkHandler.open(context, url) },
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
                    onOpenExternal = { url -> ExternalLinkHandler.open(context, url) },
                )
            }

            composable<BsdcRoute.Settings> {
                val cachedEntities by container.database.postDao()
                    .observeFeed("latest")
                    .collectAsState(initial = emptyList())
                SystemDiagnosticsAndSettingsScreen(
                    language = language,
                    syncSettings = syncSettings,
                    cachedPostCount = cachedEntities.size,
                    incomingDestination = incomingDestination,
                    versionName = BuildConfig.VERSION_NAME,
                    versionCode = BuildConfig.VERSION_CODE,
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
                    onOpenSystemDiagnostics = { openRoute(BsdcRoute.SystemDiagnostics) },
                    onTestRoute = { url ->
                        onRouteEvaluated(DeepLinkRouter.resolve(url))
                    },
                    onOpenExternal = { url -> ExternalLinkHandler.open(context, url) },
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

            composable<BsdcRoute.SystemDiagnostics> {
                val diagnosticsFactory = remember(
                    container.systemDiagnosticsRepository,
                    container.logger,
                    container.crashReporter,
                ) {
                    SystemDiagnosticsViewModelFactory(
                        loadDiagnostics = LoadSystemDiagnosticsUseCase(container.systemDiagnosticsRepository),
                        logger = container.logger,
                        crashReporter = container.crashReporter,
                    )
                }
                val diagnosticsViewModel: SystemDiagnosticsViewModel = viewModel(factory = diagnosticsFactory)
                val diagnosticsState by diagnosticsViewModel.uiState.collectAsStateWithLifecycle()
                SystemCheckScreen(
                    state = diagnosticsState,
                    language = language,
                    onBack = { safeNavigateBack() },
                    onRefresh = diagnosticsViewModel::refresh,
                    onCopyReport = { report ->
                        val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                        clipboard?.setPrimaryClip(ClipData.newPlainText("BSDC system diagnostics", report))
                    },
                )
            }

            composable<BsdcRoute.TagFeed> { entry ->
                val route = entry.toRoute<BsdcRoute.TagFeed>()
                bd.info.bsdc.app.feature.feed.TagFeedScreen(
                    tagSlug = route.slug,
                    repository = container.feedRepository,
                    viewerUid = authState.session?.uid,
                    language = language,
                    onBack = { safeNavigateBack() },
                    onOpenPost = { post ->
                        cachedDetailPost = post
                        openRoute(BsdcRoute.PostDetail(post.slug.ifBlank { post.id }))
                    },
                    onSignInRequired = { showAuthModal = true },
                    onOpenTag = { slug -> openRoute(BsdcRoute.TagFeed(slug)) },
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
                    onOpenExternal = { url -> ExternalLinkHandler.open(context, url) },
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
                    onOpenExternal = { url -> ExternalLinkHandler.open(context, url) },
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
                    signedIn = authState.session?.uid != null,
                    currentHandle = authState.profile?.username.orEmpty(),
                    displayName = authState.profile?.displayName.orEmpty(),
                    email = authState.session?.email.orEmpty(),
                    versionName = BuildConfig.VERSION_NAME,
                    versionCode = BuildConfig.VERSION_CODE,
                    onBack = { safeNavigateBack() },
                    onChangeLanguage = onChangeLanguage,
                    onFetchNextHandleChange = { container.platformApi.fetchNextUsernameChange() },
                    onClaimHandle = { next ->
                        container.platformApi.claimHandle(next).also { res ->
                            if (res.isSuccess) container.authRepository.refreshSessionAndProfile()
                        }
                    },
                    onRevokeAllSessions = { revokeAllSessionsAndClearAccountData() },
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
                    onOpenExternal = { url -> ExternalLinkHandler.open(context, url) },
                )
            }

            composable<BsdcRoute.AccessRestricted> { entry ->
                val route = entry.toRoute<BsdcRoute.AccessRestricted>()
                bd.info.bsdc.app.feature.notifications.AccessRestrictedScreen(
                    reason = route.reason,
                    legalNotice = route.legalNotice,
                    language = language,
                    onSignOut = {
                        signOutAndClearAccountData { safeNavigateBack() }
                    },
                    onOpenExternal = { url -> ExternalLinkHandler.open(context, url) },
                )
            }

            composable<BsdcRoute.LegalPage> { entry ->
                val route = entry.toRoute<BsdcRoute.LegalPage>()
                bd.info.bsdc.app.feature.news.BsdcLegalInfoScreen(
                    slug = route.slug,
                    language = language,
                    onBack = { safeNavigateBack() },
                    onOpenExternal = { url -> ExternalLinkHandler.open(context, url) },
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
                    onOpenExternal = { url -> ExternalLinkHandler.open(context, url) },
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
                    onOpenExternal = { url -> ExternalLinkHandler.open(context, url) },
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
                    onOpenExternal = { url -> ExternalLinkHandler.open(context, url) },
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
                    onOpenExternal = { url -> ExternalLinkHandler.open(context, url) },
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
                    onOpenExternal = { url -> ExternalLinkHandler.open(context, url) },
                )
            }

            composable<BsdcRoute.Badges> {
                BadgesScreen(
                    repository = container.achievementRepository,
                    viewerUid = authState.session?.uid,
                    language = language,
                    onBack = { safeNavigateBack() },
                    onOpenBadge = { slug -> openRoute(BsdcRoute.BadgeDetail(slug)) },
                    onOpenLeaderboard = { openRoute(BsdcRoute.Leaderboard) },
                    onOpenDigest = { openRoute(BsdcRoute.Digest) },
                    onSignInRequired = { showAuthModal = true },
                )
            }

            composable<BsdcRoute.BadgeDetail> { entry ->
                val route = entry.toRoute<BsdcRoute.BadgeDetail>()
                BadgeDetailScreen(
                    slug = route.slug,
                    viewerUid = authState.session?.uid,
                    repository = container.achievementRepository,
                    imageLoader = container.imageLoader,
                    language = language,
                    onBack = { safeNavigateBack() },
                    onOpenBadge = { slug -> openRoute(BsdcRoute.BadgeDetail(slug)) },
                    onOpenProfile = { target -> openRoute(BsdcRoute.MemberProfile(target)) },
                    onOpenLeaderboard = { openRoute(BsdcRoute.Leaderboard) },
                    onOpenCatalog = { openRoute(BsdcRoute.Badges) },
                    onSignInRequired = { showAuthModal = true },
                )
            }

            composable<BsdcRoute.Leaderboard> {
                LeaderboardScreen(
                    repository = container.achievementRepository,
                    viewerUid = authState.session?.uid,
                    imageLoader = container.imageLoader,
                    language = language,
                    onBack = { safeNavigateBack() },
                    onOpenProfile = { target -> openRoute(BsdcRoute.MemberProfile(target)) },
                    onOpenBadges = { openRoute(BsdcRoute.Badges) },
                )
            }

            composable<BsdcRoute.Digest> {
                DigestScreen(
                    repository = container.achievementRepository,
                    imageLoader = container.imageLoader,
                    language = language,
                    onBack = { safeNavigateBack() },
                    onOpenBadge = { slug -> openRoute(BsdcRoute.BadgeDetail(slug)) },
                    onOpenProfile = { target -> openRoute(BsdcRoute.MemberProfile(target)) },
                    onOpenTag = { slug -> openRoute(BsdcRoute.TagFeed(slug)) },
                    onOpenLeaderboard = { openRoute(BsdcRoute.Leaderboard) },
                    onOpenBadges = { openRoute(BsdcRoute.Badges) },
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
                        ExternalLinkHandler.open(context, "${container.backendConfig.siteUrl}/verified/help")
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
            onOpenMiniAi = { openRoute(BsdcRoute.MiniAi) },
            onOpenStreak = { openRoute(BsdcRoute.Streak) },
            onChangeLanguage = onChangeLanguage,
            onChangeMotion = onChangeMotion,
            onSignOut = { signOutAndClearAccountData() },
            onRevokeAllSessions = { revokeSessionsAndClearAccountData() },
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
        ExternalLinkHandler.open(context, url)
    }
}
