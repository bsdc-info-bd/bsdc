package bd.info.bsdc.app.core.designsystem

import androidx.compose.ui.graphics.Color
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class PostSyntaxHighlighterTest {
    @Test
    fun `supports the same fifteen canonical languages as the web renderer`() {
        assertEquals(
            setOf(
                "typescript",
                "javascript",
                "php",
                "python",
                "dart",
                "java",
                "kotlin",
                "go",
                "rust",
                "sql",
                "bash",
                "json",
                "xml",
                "css",
                "yaml",
            ),
            PostSyntaxHighlighter.SUPPORTED_LANGUAGES,
        )
    }

    @Test
    fun `normalizes common language aliases`() {
        assertEquals("typescript", PostSyntaxHighlighter.canonicalLanguage("TSX"))
        assertEquals("javascript", PostSyntaxHighlighter.canonicalLanguage("mjs"))
        assertEquals("kotlin", PostSyntaxHighlighter.canonicalLanguage("kts"))
        assertEquals("sql", PostSyntaxHighlighter.canonicalLanguage("postgresql"))
        assertEquals("xml", PostSyntaxHighlighter.canonicalLanguage("svg"))
        assertEquals("yaml", PostSyntaxHighlighter.canonicalLanguage("yml"))
        assertEquals("", PostSyntaxHighlighter.canonicalLanguage("unknown"))
    }

    @Test
    fun `highlights code keywords and numeric literals without changing source`() {
        val source = "val count = 42"

        val highlighted = PostSyntaxHighlighter.highlight(source, "kt")

        assertEquals(source, highlighted.text)
        assertTrue(highlighted.spanStyles.any { it.item.color == Color(0xFF6EE7B7) })
        assertTrue(highlighted.spanStyles.any { it.item.color == Color(0xFF93C5FD) })
    }

    @Test
    fun `large snippets remain complete and are not tokenized`() {
        val source = "x".repeat(24_001)

        val highlighted = PostSyntaxHighlighter.highlight(source, "kotlin")

        assertEquals(source, highlighted.text)
        assertTrue(highlighted.spanStyles.none { it.item.color == Color(0xFF6EE7B7) })
        assertTrue(highlighted.spanStyles.none { it.item.color == Color(0xFF93C5FD) })
    }
}
