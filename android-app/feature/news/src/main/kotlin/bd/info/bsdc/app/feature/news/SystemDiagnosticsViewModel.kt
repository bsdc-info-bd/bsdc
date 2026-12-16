package bd.info.bsdc.app.feature.news

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import bd.info.bsdc.app.core.common.BsdcCrashReporter
import bd.info.bsdc.app.core.common.BsdcLogLevel
import bd.info.bsdc.app.core.common.BsdcLogger
import bd.info.bsdc.app.core.model.BsdcResult
import bd.info.bsdc.app.core.model.BsdcUiState
import bd.info.bsdc.app.core.model.toUiState
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/** First incremental ViewModel/StateFlow migration; repositories remain constructor-injected. */
class SystemDiagnosticsViewModel(
    private val loadDiagnostics: LoadSystemDiagnosticsUseCase,
    private val logger: BsdcLogger,
    private val crashReporter: BsdcCrashReporter,
) : ViewModel() {
    private val _uiState = MutableStateFlow<BsdcUiState<SystemDiagnosticsSnapshot>>(BsdcUiState.Loading)
    val uiState: StateFlow<BsdcUiState<SystemDiagnosticsSnapshot>> = _uiState.asStateFlow()

    private var refreshJob: Job? = null

    init {
        refresh()
    }

    fun refresh() {
        refreshJob?.cancel()
        val previous = _uiState.value
        _uiState.value = when (previous) {
            is BsdcUiState.Content -> previous.copy(refreshing = true)
            is BsdcUiState.Offline -> previous
            else -> BsdcUiState.Loading
        }
        refreshJob = viewModelScope.launch {
            when (val result = loadDiagnostics()) {
                is BsdcResult.Success -> _uiState.value = BsdcUiState.Content(result.value)
                is BsdcResult.Failure -> {
                    logger.log(
                        level = BsdcLogLevel.WARNING,
                        event = "diagnostics.refresh.failed",
                        attributes = mapOf(
                            "component" to "system_diagnostics",
                            "error_code" to result.error.code,
                        ),
                    )
                    crashReporter.record(
                        error = result.error,
                        attributes = mapOf("component" to "system_diagnostics", "operation" to "refresh"),
                    )
                    _uiState.value = result.error.toUiState()
                }
            }
        }
    }
}

class SystemDiagnosticsViewModelFactory(
    private val loadDiagnostics: LoadSystemDiagnosticsUseCase,
    private val logger: BsdcLogger,
    private val crashReporter: BsdcCrashReporter,
) : ViewModelProvider.Factory {
    override fun <T : ViewModel> create(modelClass: Class<T>): T {
        if (!modelClass.isAssignableFrom(SystemDiagnosticsViewModel::class.java)) {
            throw IllegalArgumentException("Unsupported ViewModel type")
        }
        @Suppress("UNCHECKED_CAST")
        return SystemDiagnosticsViewModel(loadDiagnostics, logger, crashReporter) as T
    }
}
