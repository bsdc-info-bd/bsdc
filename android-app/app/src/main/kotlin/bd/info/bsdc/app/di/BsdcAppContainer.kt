package bd.info.bsdc.app.di

import android.content.Context
import bd.info.bsdc.app.BuildConfig
import bd.info.bsdc.app.diagnostics.AndroidSystemDiagnosticsRepository
import bd.info.bsdc.app.observability.AndroidBsdcLogSink
import bd.info.bsdc.app.core.auth.AuthRepository
import bd.info.bsdc.app.core.common.BsdcCrashReporter
import bd.info.bsdc.app.core.common.BsdcLogger
import bd.info.bsdc.app.core.common.DisabledBsdcCrashReporter
import bd.info.bsdc.app.core.common.SafeBsdcCrashReporter
import bd.info.bsdc.app.core.common.SafeBsdcLogger
import bd.info.bsdc.app.core.auth.DataAccessBootstrapManager
import bd.info.bsdc.app.core.database.BsdcDatabase
import bd.info.bsdc.app.core.media.BsdcMediaRepository
import bd.info.bsdc.app.core.model.BsdcBackendConfig
import bd.info.bsdc.app.core.network.BsdcHttpClientFactory
import bd.info.bsdc.app.core.network.BsdcPlatformApi
import bd.info.bsdc.app.core.network.SupabaseRestClient
import bd.info.bsdc.app.core.push.BsdcPushRegistrationManager
import bd.info.bsdc.app.core.sync.FeedPrefetchService
import bd.info.bsdc.app.core.sync.OfflineSyncPreferencesStore
import bd.info.bsdc.app.feature.badge.BadgeRepository
import bd.info.bsdc.app.feature.compose.ComposeRepository
import bd.info.bsdc.app.feature.discover.AchievementRepository
import bd.info.bsdc.app.feature.discover.DiscoverRepository
import bd.info.bsdc.app.feature.discover.MemberInsightsRepository
import bd.info.bsdc.app.feature.feed.FeedRepository
import bd.info.bsdc.app.feature.market.AdsRepository
import bd.info.bsdc.app.feature.market.MkRepository
import bd.info.bsdc.app.feature.news.SystemDiagnosticsRepository
import bd.info.bsdc.app.feature.messenger.MessengerRepository
import bd.info.bsdc.app.feature.messenger.SupabaseRealtimeTransport
import bd.info.bsdc.app.feature.notifications.NotificationsRepository
import bd.info.bsdc.app.feature.staff.StaffRepository
import bd.info.bsdc.app.feature.verify.VerifyRepository
import coil3.ImageLoader
import com.google.firebase.FirebaseApp
import com.google.firebase.auth.FirebaseAuth
import io.ktor.client.HttpClient
import okhttp3.OkHttpClient

/**
 * Application-scoped dependency container wired across :core:* and :feature:* modules.
 */
class BsdcAppContainer(appContext: Context) {

    val backendConfig: BsdcBackendConfig = BsdcBackendConfig(
        supabaseUrl = BuildConfig.SUPABASE_URL,
        supabasePublishableKey = BuildConfig.SUPABASE_PUBLISHABLE_KEY,
        siteUrl = BuildConfig.SITE_ORIGIN,
        vfUrl = BuildConfig.VF_ORIGIN,
        pushWorkerUrl = BuildConfig.PUSH_WORKER_ORIGIN,
        firebaseWebClientId = BuildConfig.GOOGLE_WEB_CLIENT_ID,
    )

    /** Manual composition root remains active; feature-facing contracts are constructor-injected. */
    val logger: BsdcLogger by lazy { SafeBsdcLogger(AndroidBsdcLogSink()) }
    val crashReporter: BsdcCrashReporter by lazy { SafeBsdcCrashReporter(DisabledBsdcCrashReporter) }

    val systemDiagnosticsRepository: SystemDiagnosticsRepository by lazy {
        AndroidSystemDiagnosticsRepository(
            context = appContext,
            backendConfig = backendConfig,
            database = database,
            syncPreferences = syncPrefsStore,
        )
    }

    val okHttpClient: OkHttpClient by lazy {
        BsdcHttpClientFactory.createOkHttpClient(enableDebugLogs = BuildConfig.DEBUG)
    }

    val ktorClient: HttpClient by lazy {
        BsdcHttpClientFactory.createKtorClient(okHttpClient)
    }

    val firebaseAuth: FirebaseAuth by lazy {
        if (FirebaseApp.getApps(appContext).isEmpty()) {
            FirebaseApp.initializeApp(appContext)
        }
        FirebaseAuth.getInstance()
    }

    val supabaseRestClient: SupabaseRestClient by lazy {
        SupabaseRestClient(
            config = backendConfig,
            httpClient = ktorClient,
            tokenProvider = { dataAccessBootstrapManager.currentSupabaseToken() },
        )
    }

    val platformApi: BsdcPlatformApi by lazy {
        BsdcPlatformApi(
            config = backendConfig,
            httpClient = ktorClient,
            supabase = supabaseRestClient,
        )
    }

    val dataAccessBootstrapManager: DataAccessBootstrapManager by lazy {
        DataAccessBootstrapManager(
            firebaseAuth = firebaseAuth,
            platformApi = platformApi,
        )
    }

    val authRepository: AuthRepository by lazy {
        AuthRepository(
            appContext = appContext,
            config = backendConfig,
            firebaseAuth = firebaseAuth,
            platformApi = platformApi,
            bootstrapManager = dataAccessBootstrapManager,
        )
    }

    val database: BsdcDatabase by lazy {
        BsdcDatabase.getInstance(appContext)
    }

    val mediaRepository: BsdcMediaRepository by lazy {
        BsdcMediaRepository(
            context = appContext,
            config = backendConfig,
            okHttpClient = okHttpClient,
            firebaseAuth = firebaseAuth,
            bootstrapManager = dataAccessBootstrapManager,
            supabase = supabaseRestClient,
        )
    }

    val imageLoader: ImageLoader by lazy {
        mediaRepository.createImageLoader(maxCacheMb = 150)
    }

    val syncPrefsStore: OfflineSyncPreferencesStore by lazy {
        OfflineSyncPreferencesStore(appContext)
    }

    val feedPrefetchService: FeedPrefetchService by lazy {
        FeedPrefetchService(
            context = appContext,
            supabase = supabaseRestClient,
            database = database,
            imageLoader = imageLoader,
            prefsStore = syncPrefsStore,
            mediaRepository = mediaRepository,
        )
    }

    val feedRepository: FeedRepository by lazy {
        FeedRepository(
            supabase = supabaseRestClient,
            database = database,
        )
    }

    val composeRepository: ComposeRepository by lazy {
        ComposeRepository(
            supabase = supabaseRestClient,
            database = database,
        )
    }

    val messengerRealtimeTransport: SupabaseRealtimeTransport by lazy {
        SupabaseRealtimeTransport(
            okHttpClient = okHttpClient,
            supabase = supabaseRestClient,
        )
    }

    val messengerRepository: MessengerRepository by lazy {
        MessengerRepository(
            supabase = supabaseRestClient,
            database = database,
            mediaRepository = mediaRepository,
        )
    }

    val pushRegistrationManager: BsdcPushRegistrationManager by lazy {
        BsdcPushRegistrationManager(
            appContext = appContext,
            supabase = supabaseRestClient,
        )
    }

    val notificationsRepository: NotificationsRepository by lazy {
        NotificationsRepository(
            supabase = supabaseRestClient,
        )
    }

    val verifyRepository: VerifyRepository by lazy {
        VerifyRepository(
            supabase = supabaseRestClient,
            database = database,
        )
    }

    val discoverRepository: DiscoverRepository by lazy {
        DiscoverRepository(
            supabase = supabaseRestClient,
            platformApi = platformApi,
            database = database,
        )
    }

    /** Member-owned streaks, deterministic Mini AI and local reminder preferences. */
    val memberInsightsRepository: MemberInsightsRepository by lazy {
        MemberInsightsRepository(supabase = supabaseRestClient)
    }

    /** Automatic achievements (migration 0213), separate from paid verification. */
    val achievementRepository: AchievementRepository by lazy {
        AchievementRepository(supabase = supabaseRestClient)
    }

    val adsRepository: AdsRepository by lazy {
        AdsRepository(
            supabase = supabaseRestClient,
        )
    }

    val mkRepository: MkRepository by lazy {
        MkRepository(
            supabase = supabaseRestClient,
        )
    }

    val staffRepository: StaffRepository by lazy {
        StaffRepository(
            supabase = supabaseRestClient,
            platformApi = platformApi,
        )
    }

    /**
     * The paid verified badge. Nine functions in migration 0208, all of them
     * security definer, because the table behind them holds identity documents
     * and denies every direct read.
     */
    val badgeRepository: BadgeRepository by lazy {
        BadgeRepository(
            supabase = supabaseRestClient,
        )
    }
}
