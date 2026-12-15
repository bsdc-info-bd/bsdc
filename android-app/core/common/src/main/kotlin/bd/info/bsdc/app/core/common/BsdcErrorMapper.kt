package bd.info.bsdc.app.core.common

import bd.info.bsdc.app.core.model.BsdcError
import bd.info.bsdc.app.core.model.BsdcDomainException
import bd.info.bsdc.app.core.model.BsdcHttpStatusFailure
import java.io.IOException
import java.util.concurrent.CancellationException

/** Maps implementation exceptions to stable domain errors without retaining their messages. */
object BsdcErrorMapper {
    fun from(cause: Throwable): BsdcError {
        var current: Throwable? = cause
        repeat(MAX_CAUSE_DEPTH) {
            val error = current ?: return BsdcError.Unknown
            if (error is CancellationException) throw error
            if (error is BsdcDomainException) return error.error
            if (error is BsdcHttpStatusFailure) return fromHttpStatus(error.statusCode)
            if (error is IOException) return BsdcError.Offline
            if (error is IllegalArgumentException) return BsdcError.Validation
            current = error.cause?.takeUnless { it === error }
        }
        return BsdcError.Unknown
    }

    fun fromHttpStatus(statusCode: Int): BsdcError = when (statusCode) {
        400, 422 -> BsdcError.Validation
        401 -> BsdcError.Unauthorized
        403 -> BsdcError.Forbidden
        404 -> BsdcError.NotFound
        408, 425 -> BsdcError.Offline
        409 -> BsdcError.Conflict
        429 -> BsdcError.RateLimited
        in 500..599 -> BsdcError.Server(statusCode)
        else -> BsdcError.Server(statusCode.takeIf { it in 100..599 })
    }

    private const val MAX_CAUSE_DEPTH = 8
}
