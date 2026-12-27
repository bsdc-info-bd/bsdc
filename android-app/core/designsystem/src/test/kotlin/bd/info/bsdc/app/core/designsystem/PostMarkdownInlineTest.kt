package bd.info.bsdc.app.core.designsystem

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The inline grammar, tested where it is decided.
 *
 * This is the layer that used to know only bold and code, so a post with a link
 * in it read like raw markdown on Android while the same post read like a link
 * on the web. Every construct the web renderer shows is pinned here, including
 * the ones that must stay literal — a stray marker never eats the paragraph.
 */
class PostMarkdownInlineTest {
    private fun spans(source: String) = parseInlineMarkdown(source)

    /** The text as the reader sees it: the runs concatenated back together. */
    private fun visible(source: String): String = spans(source).joinToString("") { it.text }

    @Test
    fun `plain text arrives as one run`() {
        assertEquals(listOf(InlineSpan("a sentence")), spans("a sentence"))
    }

    @Test
    fun `bold italic strike and code are styled runs`() {
        assertEquals(listOf(InlineSpan("b", bold = true)), spans("**b**"))
        assertEquals(listOf(InlineSpan("i", italic = true)), spans("*i*"))
        assertEquals(listOf(InlineSpan("s", strike = true)), spans("~~s~~"))
        assertEquals(listOf(InlineSpan("c", code = true)), spans("`c`"))
    }

    @Test
    fun `emphasis nests inside emphasis`() {
        val parsed = spans("**bold *italic* mix**")
        assertEquals(3, parsed.size)
        assertEquals(InlineSpan("bold ", bold = true), parsed[0])
        assertEquals(InlineSpan("italic", bold = true, italic = true), parsed[1])
        assertEquals(InlineSpan(" mix", bold = true), parsed[2])
    }

    @Test
    fun `triple markers carry bold and italic together`() {
        assertEquals(listOf(InlineSpan("x", bold = true, italic = true)), spans("***x***"))
    }

    @Test
    fun `double backticks keep single backticks literal`() {
        assertEquals(listOf(InlineSpan("`x`", code = true)), spans("`` `x` ``"))
    }

    @Test
    fun `links keep their label and address`() {
        val parsed = spans("see [docs](https://x.com/a) now")
        assertEquals(3, parsed.size)
        assertEquals(InlineSpan("see "), parsed[0])
        assertEquals(InlineSpan("docs", url = "https://x.com/a"), parsed[1])
        assertEquals(InlineSpan(" now"), parsed[2])
    }

    @Test
    fun `an image becomes its alt text with the picture's address`() {
        assertEquals(
            listOf(InlineSpan("pic", url = "https://i.ibb.co/x.jpg")),
            spans("![pic](https://i.ibb.co/x.jpg)"),
        )
    }

    @Test
    fun `a link's label keeps its own emphasis`() {
        val parsed = spans("[**big**](https://x.com)")
        assertEquals(listOf(InlineSpan("big", bold = true, url = "https://x.com")), parsed)
    }

    @Test
    fun `bare addresses become links and prose punctuation stays prose`() {
        val parsed = spans("go https://x.com/a. now")
        assertEquals(3, parsed.size)
        assertEquals(InlineSpan("go "), parsed[0])
        assertEquals(InlineSpan("https://x.com/a", url = "https://x.com/a"), parsed[1])
        assertEquals(InlineSpan(". now"), parsed[2])
    }

    @Test
    fun `www addresses open over https`() {
        val parsed = spans("www.example.com")
        assertEquals(listOf(InlineSpan("www.example.com", url = "https://www.example.com")), parsed)
    }

    @Test
    fun `an address glued to a word stays literal`() {
        assertEquals(listOf(InlineSpan("xhttps://x.com")), spans("xhttps://x.com"))
    }

    @Test
    fun `mentions and tags carry their site paths`() {
        assertEquals(
            listOf(InlineSpan("@ada", mention = true, url = "/@ada", internal = true)),
            spans("@ada"),
        )
        assertEquals(
            listOf(InlineSpan("#react", tag = true, url = "/tag/react", internal = true)),
            spans("#react"),
        )
    }

    @Test
    fun `entity rules match the web exactly`() {
        // Short, upper-cased, and glued handles stay literal, as on the web.
        assertEquals(listOf(InlineSpan("@ad")), spans("@ad"))
        assertEquals(listOf(InlineSpan("@Ada")), spans("@Ada"))
        assertEquals(listOf(InlineSpan("mail ada@example.com")), spans("mail ada@example.com"))
        assertEquals(listOf(InlineSpan("#React")), spans("#React"))
        // A trailing hyphen belongs to the prose, not the tag.
        assertEquals(
            listOf(
                InlineSpan("#tag", tag = true, url = "/tag/tag", internal = true),
                InlineSpan("-"),
            ),
            spans("#tag-"),
        )
    }

    @Test
    fun `underline is the shape the web editor writes`() {
        assertEquals(listOf(InlineSpan("now", underline = true)), spans("<u>now</u>"))
    }

    @Test
    fun `code keeps its source verbatim`() {
        val parsed = spans("`**x**`")
        assertEquals(listOf(InlineSpan("**x**", code = true)), parsed)
    }

    @Test
    fun `unbalanced markers stay literal instead of eating the paragraph`() {
        assertEquals(listOf(InlineSpan("a * b")), spans("a * b"))
        assertEquals(listOf(InlineSpan("**")), spans("**"))
        assertEquals(listOf(InlineSpan("~~x")), spans("~~x"))
        assertEquals(listOf(InlineSpan("[broken](text")), spans("[broken](text"))
        // An unwrapped snake_case name is prose — intraword underscores never open.
        assertEquals(listOf(InlineSpan("snake_case_name")), spans("snake_case_name"))
        // Wrapped, it is emphasis, exactly as CommonMark reads it.
        assertEquals(
            listOf(InlineSpan("snake_case_name", italic = true)),
            spans("_snake_case_name_"),
        )
    }

    @Test
    fun `the visible text is the source, minus nothing a reader typed`() {
        val sample = "Hi @ada, read #react and [docs](https://x.com) — **now**."
        assertTrue(visible(sample).contains("docs"))
        assertTrue(visible(sample).contains("@ada"))
        assertTrue(visible(sample).contains("**now**").not())
    }

    @Test
    fun `bangla text passes through untouched`() {
        assertEquals(listOf(InlineSpan("বাংলা লেখা #ট্যাগ")), spans("বাংলা লেখা #ট্যাগ"))
    }

    @Test
    fun `AST projection retains nested styles and source newlines`() {
        val source = "one\r\ntwo **bold and ==highlight==**"
        val paragraph = MarkdownEditorAstParser.parse(source).blocks.single()
        val projected = parseInlineAst(source, paragraph.children)

        assertTrue(projected.joinToString("") { it.text }.contains("\r\n"))
        assertTrue(projected.any { it.text == "bold and " && it.bold })
        assertTrue(projected.any { it.text == "highlight" && it.bold && it.highlight })
    }

    @Test
    fun `AST projection keeps mentions and rejects unsafe link targets`() {
        val source = "@member [bad](javascript:alert(1))"
        val paragraph = MarkdownEditorAstParser.parse(source).blocks.single()
        val projected = parseInlineAst(source, paragraph.children)

        assertTrue(projected.any { it.text == "@member" && it.mention && it.url == "/@member" })
        assertTrue(projected.any { it.text == "bad" && it.url.isEmpty() })
    }

    @Test
    fun `AST projection keeps bare URLs and clips nested source ranges`() {
        val urlSource = "Visit https://x.com/a now"
        val urlParagraph = MarkdownEditorAstParser.parse(urlSource).blocks.single()
        val urlProjection = parseInlineAst(urlSource, urlParagraph.children)
        assertEquals(urlSource, urlProjection.joinToString("") { it.text })
        assertTrue(urlProjection.any { it.url == "https://x.com/a" })

        val styledSource = "before **bold** after"
        val styledParagraph = MarkdownEditorAstParser.parse(styledSource).blocks.single()
        val boldStart = styledSource.indexOf("bold") + 1
        val clipped = parseInlineAst(
            source = styledSource,
            nodes = styledParagraph.children,
            contentStart = boldStart,
            contentEnd = boldStart + 2,
        )
        assertEquals("ol", clipped.joinToString("") { it.text })
        assertTrue(clipped.all { it.bold })
    }

    @Test
    fun `a feed excerpt reads as prose, never as source`() {
        val body = buildString {
            appendLine("## Title")
            appendLine()
            appendLine("Use **bold** and [docs](https://x.com) here.")
            appendLine()
            appendLine("```kotlin")
            appendLine("val x = 1")
            appendLine("```")
            append("- item")
        }
        val excerpt = markdownExcerpt(body)
        assertTrue(excerpt.startsWith("Title"))
        assertTrue(excerpt.contains("bold"))
        assertTrue(excerpt.contains("docs"))
        assertTrue(excerpt.contains("item"))
        assertFalse(excerpt.contains("**"))
        assertFalse(excerpt.contains("```"))
        assertFalse(excerpt.contains("https://"))
    }
}
