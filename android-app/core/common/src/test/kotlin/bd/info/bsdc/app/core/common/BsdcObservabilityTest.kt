package bd.info.bsdc.app.core.common

import bd.info.bsdc.app.core.model.BsdcError
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class BsdcObservabilityTest {
    @Test
    fun `logger keeps only approved bounded structured fields`() {
        var written: BsdcLogRecord? = null
        val logger = SafeBsdcLogger(BsdcLogSink { written = it })

        logger.log(
            BsdcLogLevel.WARNING,
            "Diagnostics.Refresh",
            mapOf(
                "component" to "system_diagnostics",
                "error_code" to "server",
                "http_status" to "503",
                "email" to "member@example.com",
                "url" to "https://api.example.test/?token=secret",
                "message" to "Bearer firebase-secret-value",
                "device_uid" to "member-123",
            ),
        )

        assertEquals("diagnostics.refresh", written?.event)
        assertEquals(
            mapOf("component" to "system_diagnostics", "error_code" to "server", "http_status" to "503"),
            written?.attributes,
        )
    }

    @Test
    fun `logger drops bearer jwt and key shaped values even in allowed fields`() {
        val captured = mutableListOf<BsdcLogRecord>()
        val logger = SafeBsdcLogger(BsdcLogSink(captured::add))
        logger.log(
            BsdcLogLevel.ERROR,
            "request.failed",
            mapOf(
                "error_code" to "Bearer firebase-token-value",
                "result" to "eyJabcdefghijk.eyJabcdefghijk.signature",
                "operation" to "read_feed",
                "retry_count" to "2",
            ),
        )

        assertEquals(mapOf("operation" to "read_feed", "retry_count" to "2"), captured.single().attributes)
    }

    @Test
    fun `crash reporter receives a typed error and only sanitized fields`() {
        var recorded: Pair<BsdcError, Map<String, String>>? = null
        val reporter = SafeBsdcCrashReporter(object : BsdcCrashReporter {
            override fun record(error: BsdcError, attributes: Map<String, String>) {
                recorded = error to attributes
            }

            override fun breadcrumb(event: String, attributes: Map<String, String>) = Unit
        })

        reporter.record(
            BsdcError.Unknown,
            mapOf("component" to "system_diagnostics", "access_token" to "secret", "state" to "refreshing"),
        )

        assertEquals(BsdcError.Unknown, recorded?.first)
        assertEquals(mapOf("component" to "system_diagnostics", "state" to "refreshing"), recorded?.second)
    }

    @Test
    fun `sensitive free form text is redacted`() {
        assertEquals("[redacted]", BsdcTelemetrySanitizer.redactSensitiveText("Bearer firebase-id-token"))
        assertTrue(BsdcTelemetrySanitizer.safeAttributes(mapOf("uid" to "member-123")).isEmpty())
    }
}
