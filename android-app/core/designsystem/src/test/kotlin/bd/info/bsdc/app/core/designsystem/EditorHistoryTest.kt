package bd.info.bsdc.app.core.designsystem

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class EditorHistoryTest {
    @Test
    fun `commands execute and undo redo without replaying stale transformations`() {
        val history = UndoRedoManager()
        history.update(EditorDocument("hello", EditorSelection(0, 5)))

        history.execute(EditorFormatCommand(MarkdownFormat.BOLD))
        assertEquals("**hello**", history.state.document.text)
        assertTrue(history.canUndo)

        history.undo()
        assertEquals("hello", history.state.document.text)
        assertTrue(history.canRedo)
        history.redo()
        assertEquals("**hello**", history.state.document.text)
        assertFalse(history.canRedo)
    }

    @Test
    fun `text commands replace only the requested UTF-16 range`() {
        val history = UndoRedoManager()
        history.update(EditorDocument("one two", EditorSelection(4, 7)))
        history.execute(EditorTextCommand(replacement="two!", label="Punctuate"))

        assertEquals("one two!", history.state.document.text)
        history.undo()
        assertEquals("one two", history.state.document.text)
    }

    @Test
    fun `selection updates preserve redo and restore clears both stacks`() {
        val history = UndoRedoManager()
        history.update(EditorDocument("a"))
        history.update(EditorDocument("ab", EditorSelection(2)))
        history.undo()
        assertTrue(history.canRedo)

        history.update(history.state.document.copy(selection = EditorSelection(1)))
        assertTrue(history.canRedo)
        history.restore(EditorDocument("saved", EditorSelection(5)))
        assertFalse(history.canUndo)
        assertFalse(history.canRedo)
        assertEquals("saved", history.state.document.text)
    }
}
