package bd.info.bsdc.app.core.common

import bd.info.bsdc.app.core.model.BsdcError

/** Log levels accepted at the platform-neutral observability boundary. */
enum class BsdcLogLevel { DEBUG, INFO, WARNING, ERROR }

data class BsdcLogRecord(
    val level: BsdcLogLevel,
    val event: String,
    val attributes: Map<String, String>,
)

fun interface BsdcLogSink {
    fun write(record: BsdcLogRecord)
}

/** Structured application logging. Callers provide stable identifiers, never exception messages. */
interface BsdcLogger {
    fun log(
        level: BsdcLogLevel,
        event: String,
        attributes: Map<String, String> = emptyMap(),
    )
}

/** Receives typed failures and sanitized context, never a Throwable or raw request/response body. */
interface BsdcCrashReporter {
    fun record(error: BsdcError, attributes: Map<String, String> = emptyMap())
    fun breadcrumb(event: String, attributes: Map<String, String> = emptyMap())
}

/** Safe default until a reviewed, consent-aware crash SDK adapter is configured. */
object DisabledBsdcCrashReporter : BsdcCrashReporter {
    override fun record(error: BsdcError, attributes: Map<String, String>) = Unit
    override fun breadcrumb(event: String, attributes: Map<String, String>) = Unit
}

/**
 * Enforces an allowlist and bounded identifier formats before values reach Logcat or a crash SDK.
 * Unknown fields (including user IDs, URLs, emails, tokens and free-form messages) are dropped.
 */
object BsdcTelemetrySanitizer {
    private val identifier = Regex("^[a-z0-9][a-z0-9_.:-]{0,47}$")
    private val integer = Regex("^\\d{1,10}$")
    private val sensitiveValue = Regex(
        "(?i)(?:https?://|\\bbearer\\s|\\bbasic\\s|\\beyJ[a-z0-9_-]{8,}\\.[a-z0-9_-]+\\.[a-z0-9_-]+|" +
            "\\b(?:sb_(?:secret|publishable)_|AIza|gh[pousr]_)|\\b(?:access|refresh)[_-]?token\\b|" +
            "\\b(?:password|passwd|client_secret|api[_-]?key)\\b|[\\w.+-]+@[\\w.-]+\\.[a-z]{2,})",
    )
    private val safeFields = mapOf(
        "component" to identifier,
        "feature" to identifier,
        "operation" to identifier,
        "result" to identifier,
        "state" to identifier,
        "error_code" to identifier,
        "screen" to identifier,
        "http_status" to integer,
        "duration_ms" to integer,
        "retry_count" to integer,
    )

    fun safeEvent(raw: String): String {
        val normalized = raw.trim().lowercase()
        return normalized.takeIf { identifier.matches(it) && !isSensitive(it) } ?: "redacted.event"
    }

    fun safeAttributes(raw: Map<String, String>): Map<String, String> = buildMap {
        raw.forEach { (rawKey, rawValue) ->
            val key = rawKey.trim().lowercase()
            val validator = safeFields[key] ?: return@forEach
            val value = rawValue.trim().lowercase()
            if (value.isNotEmpty() && value.length <= MAX_ATTRIBUTE_LENGTH &&
                validator.matches(value) && !isSensitive(value)
            ) {
                put(key, value)
            }
        }
    }.toSortedMap()

    fun redactSensitiveText(raw: String): String = if (isSensitive(raw)) "[redacted]" else raw

    private fun isSensitive(value: String): Boolean = sensitiveValue.containsMatchIn(value) || value.length > MAX_ATTRIBUTE_LENGTH

    private const val MAX_ATTRIBUTE_LENGTH = 64
}

/** Applies the sanitizer before invoking the platform-specific log sink. */
class SafeBsdcLogger(
    private val sink: BsdcLogSink,
    private val enabled: Boolean = true,
) : BsdcLogger {
    override fun log(level: BsdcLogLevel, event: String, attributes: Map<String, String>) {
        if (!enabled) return
        sink.write(
            BsdcLogRecord(
                level = level,
                event = BsdcTelemetrySanitizer.safeEvent(event),
                attributes = BsdcTelemetrySanitizer.safeAttributes(attributes),
            ),
        )
    }
}

/** Applies the same allowlist at the crash-reporting boundary. */
class SafeBsdcCrashReporter(private val delegate: BsdcCrashReporter) : BsdcCrashReporter {
    override fun record(error: BsdcError, attributes: Map<String, String>) {
        delegate.record(error, BsdcTelemetrySanitizer.safeAttributes(attributes))
    }

    override fun breadcrumb(event: String, attributes: Map<String, String>) {
        delegate.breadcrumb(
            BsdcTelemetrySanitizer.safeEvent(event),
            BsdcTelemetrySanitizer.safeAttributes(attributes),
        )
    }
}
