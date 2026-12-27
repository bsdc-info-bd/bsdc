package bd.info.bsdc.app.core.designsystem

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class MarkdownEditorEngineTest {
    @Test
    fun `selection is clamped without splitting a surrogate pair`() {
        val document = EditorDocument("A😀B", EditorSelection(-10, 99))
        val normalized = MarkdownEditorEngine.normalize(document)
        assertEquals(0, normalized.selection.start)
        assertEquals(4, normalized.selection.end)
        assertEquals("A😀B", normalized.text)

        val insidePair = MarkdownEditorEngine.normalize(
            EditorDocument("A😀B", EditorSelection(2)),
        )
        assertEquals(1, insidePair.selection.start)
    }

    @Test
    fun `wrap toggles delimiters and keeps the inner selection`() {
        val wrapped = MarkdownEditorEngine.toggleWrap(
            EditorDocument("say hello", EditorSelection(4, 9)),
            "**",
            "**",
            "bold text",
        )
        assertEquals("say **hello**", wrapped.text)
        assertEquals(6, wrapped.selection.start)
        assertEquals(11, wrapped.selection.end)

        val unwrapped = MarkdownEditorEngine.toggleWrap(wrapped, "**", "**")
        assertEquals("say hello", unwrapped.text)
        assertEquals(4, unwrapped.selection.start)
        assertEquals(9, unwrapped.selection.end)
    }

    @Test
    fun `line prefix moves an end caret to the new line end`() {
        val result = MarkdownEditorEngine.linePrefix(
            EditorDocument("one\ntwo", EditorSelection(0, 7)),
            "- ",
        )
        assertEquals("- one\n- two", result.text)
        assertEquals(result.text.length, result.selection.end)

        val collapsed = MarkdownEditorEngine.linePrefix(
            EditorDocument("one\ntwo", EditorSelection(7)),
            "- ",
        )
        assertEquals("one\n- two", collapsed.text)
        assertEquals(collapsed.text.length, collapsed.selection.start)
    }

    @Test
    fun `multiple undo and redo operations use stack order`() {
        var state = MarkdownEditorState(EditorDocument("one"))
        state = state.update(EditorDocument("one two", EditorSelection(7)))
        state = state.update(EditorDocument("one two!", EditorSelection(8)))

        state = state.undo()
        assertEquals("one two", state.document.text)
        state = state.undo()
        assertEquals("one", state.document.text)
        state = state.redo()
        assertEquals("one two", state.document.text)
        state = state.redo()
        assertEquals("one two!", state.document.text)
        assertFalse(state.canRedo)
    }

    @Test
    fun `selection changes do not create history and new edits clear redo`() {
        var state = MarkdownEditorState(EditorDocument("abc"))
        state = state.update(EditorDocument("abcd", EditorSelection(4)))
        state = state.undo()
        val pastSize = state.past.size
        val revisionBeforeSelection = state.revision
        state = state.update(state.document.copy(selection = EditorSelection(2)))
        assertEquals(pastSize, state.past.size)
        assertEquals(revisionBeforeSelection, state.revision)
        assertTrue(state.canRedo)
        state = state.update(EditorDocument("abX", EditorSelection(3)))
        assertFalse(state.canRedo)
    }

    @Test
    fun `IME composition survives an ordinary state update`() {
        val state = MarkdownEditorState()
            .update(
                EditorDocument(
                    text = "কা",
                    selection = EditorSelection(2),
                    composition = EditorSelection(0, 2),
                ),
            )
        assertEquals(EditorSelection(0, 2), state.document.composition)
    }

    @Test
    fun `paste sanitization retains Bengali and removes active content`() {
        val result = MarkdownEditorEngine.sanitizePaste(
            "<script>alert(1)</script>বাংলা\u0000 <b>লেখা</b> [x](javascript:alert(1))",
        )
        assertFalse(result.contains("script", ignoreCase = true))
        assertFalse(result.contains("<b>"))
        assertFalse(result.contains('\u0000'))
        assertTrue(result.contains("বাংলা"))
        assertTrue(result.contains("[x]()"))
    }

    @Test
    fun `url policy permits web mail and same site paths only`() {
        assertEquals("https://example.com/a", MarkdownEditorEngine.sanitizeUrl(" https://example.com/a "))
        assertEquals("mailto:member@example.com", MarkdownEditorEngine.sanitizeUrl("mailto:member@example.com"))
        assertEquals("/tag/kotlin", MarkdownEditorEngine.sanitizeUrl("/tag/kotlin"))
        assertNull(MarkdownEditorEngine.sanitizeUrl("javascript:alert(1)"))
        assertNull(MarkdownEditorEngine.sanitizeUrl("//example.com/path"))
        assertNull(MarkdownEditorEngine.sanitizeUrl("data:text/html,hello"))
    }

    @Test
    fun `slash command replacement is limited to the active token`() {
        val document = EditorDocument("before /he after", EditorSelection(10))
        val query = MarkdownEditorEngine.slashCommandAt(document)
        assertEquals(SlashCommandQuery("he", 7, 10), query)
        val replaced = MarkdownEditorEngine.replaceSlashCommand(document, "## ")
        assertEquals("before ##  after", replaced?.text)

        assertEquals(
            SlashCommandQuery("", 0, 1),
            MarkdownEditorEngine.slashCommandAt(EditorDocument("/", EditorSelection(1))),
        )
        assertNull(
            MarkdownEditorEngine.slashCommandAt(EditorDocument("/he", EditorSelection(2))),
        )
        assertNull(
            MarkdownEditorEngine.slashCommandAt(EditorDocument("/one/two", EditorSelection(8))),
        )
    }

    @Test
    fun `list continuation respects line boundaries and marker style`() {
        assertNull(
            MarkdownEditorEngine.continueList(
                EditorDocument("- first", EditorSelection(3)),
            ),
        )
        assertEquals(
            "1) first\n2) ",
            MarkdownEditorEngine.continueList(
                EditorDocument("1) first", EditorSelection(8)),
            )?.text,
        )
        val emptyItem = MarkdownEditorEngine.continueList(
            EditorDocument("- \nnext", EditorSelection(2)),
        )
        assertEquals("next", emptyItem?.text)
        assertEquals(EditorSelection(0), emptyItem?.selection)
    }

    @Test
    fun `large document analysis is linear and reports an open fence`() {
        val source = "word ".repeat(2_000) + "\n```kotlin\nval x = 1"
        val metrics = MarkdownEditorEngine.analyze(source)
        assertTrue(metrics.characters > 10_000)
        assertEquals(2_005, metrics.words)
        assertTrue(metrics.hasUnclosedFence)
        assertTrue(metrics.readingMinutes >= 10)
    }
}
