package bd.info.bsdc.app.core.media

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class BillboardContentSafetyTest {
    @Test
    fun `unsafe markup and destinations are removed`() {
        val markdown = BillboardContentSafety.htmlToMarkdown(
            "<script>alert(1)</script><p onclick=\"x\">Hello</p>" +
                "<a href=\"javascript:alert(1)\">bad</a>" +
                "<img src=\"https://img.example/safe.jpg\" onerror=\"x\">",
        )
        assertTrue(!markdown.contains("script", ignoreCase = true))
        assertTrue(!markdown.contains("javascript", ignoreCase = true))
        assertTrue(markdown.contains("Hello"))
        assertTrue(markdown.contains("https://img.example/safe.jpg"))
    }

    @Test
    fun `raw markdown receives the same markup filter`() {
        val markdown = BillboardContentSafety.markdownToSafeMarkdown(
            "Hello <script>alert(1)</script><a href=\"javascript:alert(1)\" onclick=\"x\">bad</a>",
        )
        assertTrue(!markdown.contains("script", ignoreCase = true))
        assertTrue(!markdown.contains("javascript", ignoreCase = true))
        assertTrue(!markdown.contains("onclick", ignoreCase = true))
        assertTrue(markdown.contains("Hello"))
        assertTrue(markdown.contains("bad"))
    }

    @Test
    fun `only https images and safe local links pass`() {
        assertNull(BillboardContentSafety.safeUrl("javascript:alert(1)"))
        assertNull(BillboardContentSafety.safeUrl("http://img.example/x.jpg", image = true))
        assertEquals("/p/example", BillboardContentSafety.safeUrl("/p/example"))
        assertEquals("https://example.com", BillboardContentSafety.safeUrl("https://example.com"))
    }
}
