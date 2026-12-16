package bd.info.bsdc.app.diagnostics

import android.content.Context
import android.content.pm.verify.domain.DomainVerificationManager
import android.content.pm.verify.domain.DomainVerificationUserState
import android.os.Build
import androidx.annotation.RequiresApi
import bd.info.bsdc.app.BuildConfig
import bd.info.bsdc.app.core.database.BsdcDatabase
import bd.info.bsdc.app.core.model.BsdcBackendConfig
import bd.info.bsdc.app.core.model.BsdcHosts
import bd.info.bsdc.app.core.sync.OfflineSyncPreferencesStore
import bd.info.bsdc.app.feature.news.AppLinksVerificationSummary
import bd.info.bsdc.app.feature.news.DiagnosticsDeviceClass
import bd.info.bsdc.app.feature.news.DiagnosticsStatus
import bd.info.bsdc.app.feature.news.SystemDiagnosticsRepository
import bd.info.bsdc.app.feature.news.SystemDiagnosticsSnapshot
import com.google.firebase.FirebaseApp
import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** Android implementation of the feature-owned, fakeable diagnostics repository contract. */
class AndroidSystemDiagnosticsRepository(
    private val context: Context,
    private val backendConfig: BsdcBackendConfig,
    private val database: BsdcDatabase,
    private val syncPreferences: OfflineSyncPreferencesStore,
) : SystemDiagnosticsRepository {
    private val appContext = context.applicationContext

    override suspend fun loadSnapshot(): SystemDiagnosticsSnapshot = withContext(Dispatchers.IO) {
        val syncSettings = syncPreferences.getSettings()
        SystemDiagnosticsSnapshot(
            appVersionName = BuildConfig.VERSION_NAME,
            appVersionCode = BuildConfig.VERSION_CODE,
            androidApiLevel = Build.VERSION.SDK_INT,
            deviceClass = resolveDeviceClass(),
            backendStatus = if (backendConfig.isSupabaseConfigured) {
                DiagnosticsStatus.READY
            } else {
                DiagnosticsStatus.NOT_CONFIGURED
            },
            firebaseStatus = firebaseStatus(),
            appLinks = appLinksSummary(),
            pendingOutboxCount = database.outboxMessageDao().countFlushable(),
            databaseBytes = databaseStorageBytes(),
            imageCacheBytes = imageCacheStorageBytes(),
            lastSyncEpochMillis = syncSettings.lastSyncEpochMs.takeIf { it > 0L },
            // Registration status would require member identity/token inspection. Keep this
            // explicitly unknown rather than reading or exporting a device token for diagnostics.
            pushRegistrationStatus = DiagnosticsStatus.NOT_CHECKED,
            remoteProbeStatus = DiagnosticsStatus.NOT_CHECKED,
        )
    }

    private fun resolveDeviceClass(): DiagnosticsDeviceClass {
        val widthDp = appContext.resources.configuration.smallestScreenWidthDp
        return when {
            widthDp >= TABLET_MIN_WIDTH_DP -> DiagnosticsDeviceClass.LARGE_SCREEN
            widthDp > 0 -> DiagnosticsDeviceClass.PHONE
            else -> DiagnosticsDeviceClass.UNKNOWN
        }
    }

    private fun firebaseStatus(): DiagnosticsStatus = try {
        if (FirebaseApp.getApps(appContext).isNotEmpty()) DiagnosticsStatus.READY else DiagnosticsStatus.UNKNOWN
    } catch (_: RuntimeException) {
        DiagnosticsStatus.UNKNOWN
    }

    private fun appLinksSummary(): AppLinksVerificationSummary {
        val expectedHosts = BsdcHosts.NATIVE_HOSTS.size + BsdcHosts.NEWS_HOSTS.size
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
            return AppLinksVerificationSummary(
                platformSupported = false,
                verifiedHostCount = null,
                expectedHostCount = expectedHosts,
            )
        }
        return try {
            readDomainVerificationSummary(expectedHosts)
        } catch (_: RuntimeException) {
            AppLinksVerificationSummary(
                platformSupported = true,
                verifiedHostCount = null,
                expectedHostCount = expectedHosts,
            )
        }
    }

    @RequiresApi(Build.VERSION_CODES.S)
    private fun readDomainVerificationSummary(expectedHosts: Int): AppLinksVerificationSummary {
        val manager = appContext.getSystemService(DomainVerificationManager::class.java)
            ?: return AppLinksVerificationSummary(true, null, expectedHosts)
        val userState = manager.getDomainVerificationUserState(appContext.packageName)
            ?: return AppLinksVerificationSummary(true, null, expectedHosts)
        val verifiedCount = userState.hostToStateMap.values.count { state ->
            state == DomainVerificationUserState.DOMAIN_STATE_VERIFIED
        }
        return AppLinksVerificationSummary(
            platformSupported = true,
            verifiedHostCount = verifiedCount,
            expectedHostCount = expectedHosts,
        )
    }

    private fun databaseStorageBytes(): Long? = runCatching {
        val databaseNames = appContext.databaseList().toList().ifEmpty { listOf(DATABASE_NAME) }
        databaseNames.sumOf { name ->
            val file = appContext.getDatabasePath(name)
            file.length() + File("${file.path}-wal").length() + File("${file.path}-shm").length()
        }
    }.getOrNull()

    private fun imageCacheStorageBytes(): Long? = runCatching {
        val imageCache = File(appContext.cacheDir, IMAGE_CACHE_DIRECTORY)
        if (!imageCache.exists()) 0L else imageCache.walkTopDown().filter(File::isFile).sumOf(File::length)
    }.getOrNull()

    private companion object {
        const val DATABASE_NAME = "bsdc_offline.db"
        const val IMAGE_CACHE_DIRECTORY = "bsdc_image_cache"
        const val TABLET_MIN_WIDTH_DP = 600
    }
}
