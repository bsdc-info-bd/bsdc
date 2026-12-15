package bd.info.bsdc.app.feature.news

import bd.info.bsdc.app.core.common.BsdcCrashReporter
import bd.info.bsdc.app.core.common.BsdcLogLevel
import bd.info.bsdc.app.core.common.BsdcLogger
import bd.info.bsdc.app.core.model.BsdcError
import bd.info.bsdc.app.core.model.BsdcHttpStatusFailure
import bd.info.bsdc.app.core.model.BsdcUiState
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestDispatcher
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Before
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class SystemDiagnosticsViewModelTest {
    private lateinit var mainDispatcher: TestDispatcher

    @Before
    fun setUp() {
        mainDispatcher = UnconfinedTestDispatcher()
        Dispatchers.setMain(mainDispatcher)
    }

    @After
    fun tearDown() {
        Dispatchers.resetMain()
    }

    @Test
    fun `success publishes a content UiState and refresh re-reads the repository`() = runTest(mainDispatcher) {
        val snapshots = ArrayDeque(listOf(sampleSnapshot(), sampleSnapshot().copy(appVersionName = "2.0.0")))
        val repository = FakeSystemDiagnosticsRepository { snapshots.removeFirst() }
        val viewModel = viewModel(repository)

        assertEquals(BsdcUiState.Content(sampleSnapshot()), viewModel.uiState.value)
        viewModel.refresh()

        assertEquals(BsdcUiState.Content(sampleSnapshot().copy(appVersionName = "2.0.0")), viewModel.uiState.value)
        assertEquals(2, repository.readCount)
    }

    @Test
    fun `forbidden failure maps to restricted state and logs only a stable code`() = runTest(mainDispatcher) {
        val repository = FakeSystemDiagnosticsRepository {
            throw FakeHttpFailure(403, "Bearer must-not-reach-UI")
        }
        val logger = CapturingLogger()
        val crashReporter = CapturingCrashReporter()
        val viewModel = viewModel(repository, logger, crashReporter)

        assertEquals(BsdcUiState.Restricted, viewModel.uiState.value)
        assertEquals("forbidden", logger.records.single().attributes["error_code"])
        assertEquals(BsdcError.Forbidden, crashReporter.errors.single())
        assertFalse(viewModel.uiState.value.toString().contains("must-not-reach-UI"))
    }

    @Test
    fun `unknown errors become a generic error state without raw exception message`() = runTest(mainDispatcher) {
        val repository = FakeSystemDiagnosticsRepository { throw IllegalStateException("private stack text") }
        val viewModel = viewModel(repository)

        assertEquals(BsdcUiState.Error(BsdcError.Unknown), viewModel.uiState.value)
        assertFalse(viewModel.uiState.value.toString().contains("private stack text"))
    }

    private fun viewModel(
        repository: SystemDiagnosticsRepository,
        logger: BsdcLogger = CapturingLogger(),
        crashReporter: BsdcCrashReporter = CapturingCrashReporter(),
    ) = SystemDiagnosticsViewModel(LoadSystemDiagnosticsUseCase(repository), logger, crashReporter)

    private class FakeSystemDiagnosticsRepository(
        private val load: suspend () -> SystemDiagnosticsSnapshot,
    ) : SystemDiagnosticsRepository {
        var readCount = 0
            private set

        override suspend fun loadSnapshot(): SystemDiagnosticsSnapshot {
            readCount += 1
            return load()
        }
    }

    private class CapturingLogger : BsdcLogger {
        data class Entry(val level: BsdcLogLevel, val event: String, val attributes: Map<String, String>)
        val records = mutableListOf<Entry>()

        override fun log(level: BsdcLogLevel, event: String, attributes: Map<String, String>) {
            records += Entry(level, event, attributes)
        }
    }

    private class CapturingCrashReporter : BsdcCrashReporter {
        val errors = mutableListOf<BsdcError>()

        override fun record(error: BsdcError, attributes: Map<String, String>) {
            errors += error
        }

        override fun breadcrumb(event: String, attributes: Map<String, String>) = Unit
    }

    private data class FakeHttpFailure(
        override val statusCode: Int,
        val diagnostic: String,
    ) : RuntimeException(diagnostic), BsdcHttpStatusFailure

    private fun sampleSnapshot() = SystemDiagnosticsSnapshot(
        appVersionName = "1.0.0",
        appVersionCode = 100,
        androidApiLevel = 35,
        deviceClass = DiagnosticsDeviceClass.PHONE,
        backendStatus = DiagnosticsStatus.READY,
        firebaseStatus = DiagnosticsStatus.READY,
        appLinks = AppLinksVerificationSummary(true, 5, 5),
        pendingOutboxCount = 0,
        databaseBytes = 0,
        imageCacheBytes = 0,
        lastSyncEpochMillis = null,
    )
}
