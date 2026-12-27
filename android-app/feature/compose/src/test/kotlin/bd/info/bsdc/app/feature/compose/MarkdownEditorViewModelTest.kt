package bd.info.bsdc.app.feature.compose

import bd.info.bsdc.app.core.designsystem.EditorDocument
import bd.info.bsdc.app.core.designsystem.EditorSelection
import bd.info.bsdc.app.core.designsystem.MarkdownFormat
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class MarkdownEditorViewModelTest {
    @Test
    fun `document and formatting events publish immutable StateFlow values`() {
        val viewModel = MarkdownEditorViewModel()
        viewModel.onDocumentChanged(EditorDocument("hello", EditorSelection(0, 5)))
        assertEquals("hello", viewModel.uiState.value.document.text)

        viewModel.onFormat(MarkdownFormat.BOLD)
        assertEquals("**hello**", viewModel.uiState.value.document.text)
        assertTrue(viewModel.uiState.value.canUndo)
    }

    @Test
    fun `undo redo and restore are explicit events`() {
        val viewModel = MarkdownEditorViewModel()
        viewModel.onDocumentChanged(EditorDocument("first", EditorSelection(5)))
        viewModel.onDocumentChanged(EditorDocument("second", EditorSelection(6)))
        viewModel.onUndo()
        assertEquals("first", viewModel.uiState.value.document.text)
        viewModel.onRedo()
        assertEquals("second", viewModel.uiState.value.document.text)

        viewModel.onRestore(EditorDocument("restored", EditorSelection(8)))
        assertEquals("restored", viewModel.uiState.value.document.text)
        assertFalse(viewModel.uiState.value.canUndo)
        assertFalse(viewModel.uiState.value.canRedo)
    }
}
