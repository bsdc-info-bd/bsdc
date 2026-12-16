package bd.info.bsdc.app.core.model

/** Stable, privacy-safe failure categories shared by data and presentation layers. */
sealed interface BsdcError {
    val code: String

    data object Offline : BsdcError { override val code: String = "offline" }
    data object Unauthorized : BsdcError { override val code: String = "unauthorized" }
    data object Forbidden : BsdcError { override val code: String = "forbidden" }
    data object NotFound : BsdcError { override val code: String = "not_found" }
    data object Validation : BsdcError { override val code: String = "validation" }
    data object Conflict : BsdcError { override val code: String = "conflict" }
    data object RateLimited : BsdcError { override val code: String = "rate_limited" }
    data object Configuration : BsdcError { override val code: String = "configuration" }
    data object AccountDeletionPending : BsdcError { override val code: String = "account_deletion_pending" }
    data object AccountDeletionBlocked : BsdcError { override val code: String = "account_deletion_blocked" }
    data class Server(val statusCode: Int? = null) : BsdcError { override val code: String = "server" }
    data object Unknown : BsdcError { override val code: String = "unknown" }
}

/** Carries a domain error across a legacy Result boundary without exposing raw backend text. */
class BsdcDomainException(
    val error: BsdcError,
    cause: Throwable? = null,
) : Exception(error.code, cause)

/** Marker implemented by transport exceptions so core:common need not depend on a network SDK. */
interface BsdcHttpStatusFailure {
    val statusCode: Int
}

/** A typed result used at repository/use-case boundaries; it never carries raw exception text. */
sealed interface BsdcResult<out T> {
    data class Success<T>(val value: T) : BsdcResult<T>
    data class Failure(val error: BsdcError) : BsdcResult<Nothing>
}

/** Common screen states for incremental ViewModel/StateFlow migrations. */
sealed interface BsdcUiState<out T> {
    data object Loading : BsdcUiState<Nothing>
    data class Content<T>(val value: T, val refreshing: Boolean = false) : BsdcUiState<T>
    data object Empty : BsdcUiState<Nothing>
    data class Offline<T>(val cachedValue: T? = null) : BsdcUiState<T>
    data class Error(val error: BsdcError) : BsdcUiState<Nothing>
    data object Unauthorized : BsdcUiState<Nothing>
    data object Restricted : BsdcUiState<Nothing>
}

fun BsdcError.toUiState(): BsdcUiState<Nothing> = when (this) {
    BsdcError.Offline -> BsdcUiState.Offline()
    BsdcError.Unauthorized -> BsdcUiState.Unauthorized
    BsdcError.Forbidden -> BsdcUiState.Restricted
    else -> BsdcUiState.Error(this)
}
