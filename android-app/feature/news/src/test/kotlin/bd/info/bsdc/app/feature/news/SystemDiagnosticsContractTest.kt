package bd.info.bsdc.app.feature.news

import bd.info.bsdc.app.core.model.BsdcResult
import java.util.concurrent.CancellationException
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SystemDiagnosticsContractTest {
    @Test
    fun `repository is injected through a replaceable fake contract`() = runBlocking {
        val expected = sampleSnapshot()
        val repository = FakeSystemDiagnosticsRepository { expected }
        val result = LoadSystemDiagnosticsUseCase(repository)()

        assertEquals(BsdcResult.Success(expected), result)
        assertEquals(1, repository.readCount)
    }

    @Test
    fun `use case maps implementation failures without exposing exception text`() = runBlocking {
        val repository = FakeSystemDiagnosticsRepository {
            throw IllegalStateException("Bearer firebase-secret-token")
        }

        val result = LoadSystemDiagnosticsUseCase(repository)()

        assertEquals(BsdcResult.Failure(bd.info.bsdc.app.core.model.BsdcError.Unknown), result)
        assertFalse(result.toString().contains("firebase-secret-token"))
    }

    @Test(expected = CancellationException::class)
    fun `use case preserves cancellation`() = runBlocking {
        val repository = FakeSystemDiagnosticsRepository { throw CancellationException("cancel") }
        LoadSystemDiagnosticsUseCase(repository)()
        Unit
    }

    @Test
    fun `diagnostics report redacts token shaped version metadata and exports status only`() {
        val snapshot = sampleSnapshot().copy(
            appVersionName = "Bearer firebase-secret-token",
            appLinks = AppLinksVerificationSummary(
                platformSupported = true,
                verifiedHostCount = 99,
                expectedHostCount = 5,
            ),
        )

        val report = SystemDiagnosticsReportFormatter.format(snapshot)

        assertTrue(report.contains("app_version=redacted"))
        assertTrue(report.contains("backend_config=ready"))
        assertTrue(report.contains("firebase_sdk=ready"))
        assertTrue(report.contains("app_links_verified=5/5"))
        assertTrue(report.contains("remote_probes=not_checked"))
        assertTrue(report.contains("credentials_included=false"))
        assertFalse(report.contains("firebase-secret-token"))
        assertFalse(report.contains("Bearer"))
        assertFalse(report.contains("publishable"))
    }

    @Test
    fun `report omits invalid metadata and never includes a session or device token field`() {
        val report = SystemDiagnosticsReportFormatter.format(
            sampleSnapshot().copy(appVersionName = "1.2.3 eyJabcdefghijk.part.signature"),
        )

        assertTrue(report.contains("app_version=redacted"))
        assertFalse(report.contains("eyJabcdefghijk"))
        assertFalse(report.contains("access_token"))
        assertFalse(report.contains("fcm_token"))
    }

    private class FakeSystemDiagnosticsRepository(
        private val result: suspend () -> SystemDiagnosticsSnapshot,
    ) : SystemDiagnosticsRepository {
        var readCount: Int = 0
            private set

        override suspend fun loadSnapshot(): SystemDiagnosticsSnapshot {
            readCount += 1
            return result()
        }
    }

    private fun sampleSnapshot() = SystemDiagnosticsSnapshot(
        appVersionName = "1.2.3",
        appVersionCode = 123,
        androidApiLevel = 35,
        deviceClass = DiagnosticsDeviceClass.PHONE,
        backendStatus = DiagnosticsStatus.READY,
        firebaseStatus = DiagnosticsStatus.READY,
        appLinks = AppLinksVerificationSummary(true, 2, 5),
        pendingOutboxCount = 1,
        databaseBytes = 1_024,
        imageCacheBytes = 2_048,
        lastSyncEpochMillis = 1_700_000_000_000L,
    )
}
