package bd.info.bsdc.app.core.designsystem

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class MarkdownEditorAstTest {
    @Test
    fun `blocks and inline nodes retain original UTF-16 ranges`() {
        val source = "# Hello\n\n**bold** and @member"
        val ast = MarkdownEditorAstParser.parse(source, revision = 7)

        assertEquals(7L, ast.revision)
        assertEquals(2, ast.blocks.size)
        val heading = ast.blocks[0]
        assertEquals(MarkdownBlockKind.HEADING, heading.kind)
        assertEquals(1, heading.level)
        assertEquals(MarkdownSourceSpan(0, 7), heading.span)

        val paragraph = ast.blocks[1]
        assertEquals(MarkdownSourceSpan(9, source.length), paragraph.span)
        val bold = paragraph.children.first { it.kind == MarkdownInlineKind.BOLD }
        assertEquals(MarkdownSourceSpan(9, 17), bold.span)
        assertEquals("bold", bold.text)
        val mention = paragraph.children.first { it.kind == MarkdownInlineKind.MENTION }
        assertEquals("member", mention.text)
        assertEquals(source.indexOf("@member"), mention.span.start)
        assertEquals(source.length, mention.span.end)
        assertEquals(mention, ast.inlineAt(mention.span.start + 1))
    }

    @Test
    fun `CRLF input keeps offsets in the original source`() {
        val source = "one\r\ntwo"
        val ast = MarkdownEditorAstParser.parse(source)

        assertEquals(1, ast.blocks.size)
        assertEquals(MarkdownSourceSpan(0, source.length), ast.blocks.single().span)
        val text = ast.blocks.single().children.filter { it.kind == MarkdownInlineKind.TEXT }
        assertEquals(listOf("one", "two"), text.map { it.text })
        assertEquals(5, text[1].span.start)
        assertEquals(source.length, text[1].span.end)
    }

    @Test
    fun `links retain labels and reject unsafe destinations`() {
        val source = "[ok](https://example.com) [bad](javascript:alert(1))"
        val paragraph = MarkdownEditorAstParser.parse(source).blocks.single()
        val links = paragraph.children.filter { it.kind == MarkdownInlineKind.LINK }

        assertEquals(2, links.size)
        assertEquals("ok", links[0].text)
        assertEquals("https://example.com", links[0].url)
        assertEquals("bad", links[1].text)
        assertNull(links[1].url)
    }

    @Test
    fun `tasks code fences tables and callouts are distinct blocks`() {
        val source = "- [x] done\n```kotlin\nval x = 1\n```\n| A | B |\n| --- | --- |\n| 1 | 2 |\n> [!INFO]\n> hello"
        val blocks = MarkdownEditorAstParser.parse(source).blocks

        assertEquals(
            listOf(
                MarkdownBlockKind.TASK_LIST,
                MarkdownBlockKind.CODE_BLOCK,
                MarkdownBlockKind.TABLE,
                MarkdownBlockKind.CALLOUT,
            ),
            blocks.map { it.kind },
        )
        assertEquals(true, blocks[0].checked)
        assertEquals("kotlin", blocks[1].language)
        assertEquals("val x = 1", blocks[1].children.single().text)
        assertEquals(2, blocks[2].children.size)
        assertTrue(blocks[3].children.isNotEmpty())
    }

    @Test
    fun `list items retain their own source lines`() {
        val source = "- one\n- two"
        val list = MarkdownEditorAstParser.parse(source).blocks.single()

        assertEquals(MarkdownBlockKind.BULLET_LIST, list.kind)
        assertEquals(2, list.items.size)
        assertEquals(MarkdownSourceSpan(0, 5), list.items[0].span)
        assertEquals(MarkdownSourceSpan(6, 11), list.items[1].span)
        assertEquals("one", list.items[0].contentSpan.let { source.substring(it.start, it.end) })
        assertEquals("two", list.items[1].contentSpan.let { source.substring(it.start, it.end) })
    }

    @Test
    fun `UTF-16 offsets survive emoji and unmatched delimiters`() {
        val source = "😀 **bold** and *open"
        val ast = MarkdownEditorAstParser.parse(source)
        val bold = ast.blocks.single().children.first { it.kind == MarkdownInlineKind.BOLD }

        assertEquals(source.indexOf("**bold**"), bold.span.start)
        assertEquals(source.indexOf("**bold**") + "**bold**".length, bold.span.end)
        assertEquals("bold", bold.text)
        assertTrue(ast.blocks.single().children.any { it.kind == MarkdownInlineKind.TEXT })
    }

    @Test
    fun `handles use the reader ASCII lowercase boundary rules`() {
        val source = "@Ada @adaবাংলা #React #react"
        val paragraph = MarkdownEditorAstParser.parse(source).blocks.single()

        assertEquals(1, paragraph.children.count { it.kind == MarkdownInlineKind.MENTION })
        assertEquals("ada", paragraph.children.single { it.kind == MarkdownInlineKind.MENTION }.text)
        assertEquals(1, paragraph.children.count { it.kind == MarkdownInlineKind.TAG })
        assertEquals("react", paragraph.children.single { it.kind == MarkdownInlineKind.TAG }.text)
    }

    @Test
    fun `nested emphasis and highlight retain child ranges`() {
        val source = "**bold and ==highlight==**"
        val paragraph = MarkdownEditorAstParser.parse(source).blocks.single()
        val bold = paragraph.children.single { it.kind == MarkdownInlineKind.BOLD }
        val highlight = bold.children.single { it.kind == MarkdownInlineKind.HIGHLIGHT }

        assertEquals("bold and ==highlight==", bold.text)
        assertEquals("highlight", highlight.text)
        assertEquals(source.indexOf("highlight"), highlight.span.start + 2)
        assertEquals(source.indexOf("highlight") + "highlight".length, highlight.span.end - 2)
    }
}
