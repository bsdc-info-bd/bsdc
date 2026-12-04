package bd.info.undal.app.vendor.statement

import bd.info.undal.app.net.ApiError
import bd.info.undal.app.net.ApiResult
import bd.info.undal.app.vendor.data.StatementDto
import bd.info.undal.app.vendor.data.VendorApiContract
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/**
 * The fourth tab — what the shop earned, and what was withheld.
 *
 * Three rules, each of which is a sentence a vendor would otherwise have to ask support
 * for:
 *
 *  1. **A statement that does not reconcile is not shown.** The residual is the platform's
 *     own proof that the lines add up; if it is non-zero the screen says so and offers no
 *     figure, because a wrong number on a payout screen is worse than no number.
 *  2. **A quiet week is a statement, not an error.** Zero orders is `Loaded` with a
 *     sentence, so a new shop does not read "failed" on its first Monday.
 *  3. **The period is named on screen.** "This week" is ambiguous on a Thursday; the actual
 *     dates are drawn from the server's period, never computed from the device clock.
 */
sealed interface StatementState {
    data object Loading : StatementState

    data class Loaded(val statement: StatementDto) : StatementState

    /** No figure at all, and the reason. */
    data class Unusable(val reason: String) : StatementState

    /** No statement for this week, which is different from "you earned nothing". */
    data object Absent : StatementState

    data class Failed(val message: String) : StatementState
}

class StatementViewModel(
    private val api: VendorApiContract,
    private val scope: CoroutineScope,
    private val storeId: () -> String?,
) {
    private val _state = MutableStateFlow<StatementState>(StatementState.Loading)
    val state: StateFlow<StatementState> = _state.asStateFlow()

    fun refresh(saturday: String? = null) {
        val id = storeId()
        if (id == null) {
            _state.value = StatementState.Failed("Choose a store first.")
            return
        }
        _state.value = StatementState.Loading

        scope.launch {
            when (val result = api.statement(id, saturday)) {
                is ApiResult.Ok -> {
                    val statement = result.value
                    _state.value = when {
                        !statement.reconciles -> StatementState.Unusable(
                            "This statement does not add up to the ledger " +
                                "(${statement.residualPoisha} poisha unexplained). " +
                                "Support has been notified — do not pay against it.",
                        )
                        statement.orderCount == 0 && statement.grossPoisha == 0L -> StatementState.Absent
                        else -> StatementState.Loaded(statement)
                    }
                }
                is ApiResult.Err -> _state.value = result.error.toState()
            }
        }
    }

    private fun ApiError.toState(): StatementState = when (this) {
        is ApiError.Offline -> StatementState.Failed("You are offline. The statement is not on this device.")
        is ApiError.Unauthorized -> StatementState.Failed("Your session ended. Sign in again.")
        is ApiError.Transient -> StatementState.Failed("The platform did not answer. Try again.")
        is ApiError.Refused ->
            // A 400 here is "that date is not a Saturday" — a client bug the API refuses
            // by name, and the message is already the sentence to show.
            if (status == 400) StatementState.Failed(message)
            else StatementState.Failed(message)
    }
}
