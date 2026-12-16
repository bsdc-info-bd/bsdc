package bd.info.bsdc.app.feature.news

import bd.info.bsdc.app.core.common.BsdcErrorMapper
import bd.info.bsdc.app.core.common.BsdcTelemetrySanitizer
import bd.info.bsdc.app.core.model.BsdcError
import bd.info.bsdc.app.core.model.BsdcResult
import java.util.concurrent.CancellationException

/** The diagnostics boundary exposes local status only; it never returns credentials or user data. */
interface SystemDiagnosticsRepository {
    suspend fun loadSnapshot(): SystemDiagnosticsSnapshot
}

enum class DiagnosticsDeviceClass { PHONE, LARGE_SCREEN, UNKNOWN }
enum class DiagnosticsStatus { READY, NOT_CONFIGURED, UNKNOWN, NOT_CHECKED }

data class AppLinksVerificationSummary(
    val platformSupported: Boolean,
    val verifiedHostCount: Int?,
    val expectedHostCount: Int,
)

data class SystemDiagnosticsSnapshot(
    val appVersionName: String,
    val appVersionCode: Int,
    val androidApiLevel: Int,
    val deviceClass: DiagnosticsDeviceClass,
    val backendStatus: DiagnosticsStatus,
    val firebaseStatus: DiagnosticsStatus,
    val appLinks: AppLinksVerificationSummary,
    val pendingOutboxCount: Int?,
    val databaseBytes: Long?,
    val imageCacheBytes: Long?,
    val lastSyncEpochMillis: Long?,
    /** Intentionally NOT_CHECKED; diagnostics never reads, hashes, or exports an FCM token. */
    val pushRegistrationStatus: DiagnosticsStatus = DiagnosticsStatus.NOT_CHECKED,
    /** Remote network probes are not run by this local-only first iteration. */
    val remoteProbeStatus: DiagnosticsStatus = DiagnosticsStatus.NOT_CHECKED,
)

/** Use-case boundary catches implementation failures and preserves coroutine cancellation. */
class LoadSystemDiagnosticsUseCase(
    private val repository: SystemDiagnosticsRepository,
) {
    suspend operator fun invoke(): BsdcResult<SystemDiagnosticsSnapshot> = try {
        BsdcResult.Success(repository.loadSnapshot())
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (failure: Exception) {
        BsdcResult.Failure(BsdcErrorMapper.from(failure))
    }
}

/**
 * Produces a copyable support report from a closed set of local, non-secret fields.
 * No token, user identity, URL, request body, raw exception, or free-form server text is accepted.
 */
object SystemDiagnosticsReportFormatter {
    private val versionPattern = Regex("^[a-zA-Z0-9][a-zA-Z0-9.+_-]{0,63}$")

    fun format(snapshot: SystemDiagnosticsSnapshot): String {
        val safeVersion = BsdcTelemetrySanitizer.redactSensitiveText(snapshot.appVersionName)
            .takeIf(versionPattern::matches)
            ?: "redacted"
        val verifiedLinks = snapshot.appLinks.verifiedHostCount
            ?.coerceIn(0, snapshot.appLinks.expectedHostCount.coerceAtLeast(0))
            ?.toString()
            ?: "unknown"
        val expectedLinks = snapshot.appLinks.expectedHostCount.coerceAtLeast(0)
        return buildString {
            appendLine("BSDC system diagnostics")
            appendLine("app_version=$safeVersion")
            appendLine("version_code=${snapshot.appVersionCode.coerceAtLeast(0)}")
            appendLine("android_api=${snapshot.androidApiLevel.coerceAtLeast(0)}")
            appendLine("device_class=${snapshot.deviceClass.name.lowercase()}")
            appendLine("backend_config=${snapshot.backendStatus.name.lowercase()}")
            appendLine("firebase_sdk=${snapshot.firebaseStatus.name.lowercase()}")
            appendLine("app_links_verified=$verifiedLinks/$expectedLinks")
            appendLine("pending_outbox=${snapshot.pendingOutboxCount?.coerceAtLeast(0) ?: "unknown"}")
            appendLine("room_bytes=${snapshot.databaseBytes?.coerceAtLeast(0) ?: "unknown"}")
            appendLine("image_cache_bytes=${snapshot.imageCacheBytes?.coerceAtLeast(0) ?: "unknown"}")
            appendLine("last_sync_available=${snapshot.lastSyncEpochMillis?.let { it > 0L } ?: false}")
            appendLine("push_registration=${snapshot.pushRegistrationStatus.name.lowercase()}")
            appendLine("remote_probes=${snapshot.remoteProbeStatus.name.lowercase()}")
            append("credentials_included=false")
        }
    }
}
