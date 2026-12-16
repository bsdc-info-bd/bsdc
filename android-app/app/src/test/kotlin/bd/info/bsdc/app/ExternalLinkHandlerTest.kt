package bd.info.bsdc.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ExternalLinkHandlerTest {
    @Test
    fun `explicit HTTPS links are retained for browser launch`() {
        assertEquals(
            "https://example.com/docs?q=android#links",
            ExternalLinkHandler.safeHttpsUri("  https://example.com/docs?q=android#links  ")?.toASCIIString(),
        )
    }

    @Test
    fun `non HTTPS and malformed links are rejected`() {
        listOf(
            "http://example.com",
            "javascript:alert(1)",
            "file:///etc/passwd",
            "//example.com/path",
            "https:/missing-host",
            "not a URL",
        ).forEach { raw ->
            assertNull("must reject $raw", ExternalLinkHandler.safeHttpsUri(raw))
        }
    }

    @Test
    fun `credentials control characters backslashes and oversized inputs are rejected`() {
        listOf(
            "https://user:password@example.com/",
            "https://@example.com/",
            "https://example.com/\nnext",
            "https://example.com\\@evil.test/",
            "https://example.com/" + "x".repeat(2048),
        ).forEach { raw ->
            assertNull("must reject unsafe URL", ExternalLinkHandler.safeHttpsUri(raw))
        }
    }
}
