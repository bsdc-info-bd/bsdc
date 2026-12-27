package bd.info.bsdc.app.feature.compose

import androidx.lifecycle.ViewModel
import bd.info.bsdc.app.core.designsystem.EditorCommand
import bd.info.bsdc.app.core.designsystem.EditorDocument
import bd.info.bsdc.app.core.designsystem.EditorFormatCommand
import bd.info.bsdc.app.core.designsystem.MarkdownEditorState
import bd.info.bsdc.app.core.designsystem.MarkdownFormat
import bd.info.bsdc.app.core.designsystem.UndoRedoManager
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/** StateFlow owner for Markdown editing intents; rendering remains in Compose. */
class MarkdownEditorViewModel : ViewModel() {
    private val history = UndoRedoManager()
    private val mutableState = MutableStateFlow(history.state)
    val uiState: StateFlow<MarkdownEditorState> = mutableState.asStateFlow()

    fun onDocumentChanged(document: EditorDocument) {
        history.update(document)
        publish()
    }

    fun onCommand(command: EditorCommand) {
        history.execute(command)
        publish()
    }

    fun onFormat(format: MarkdownFormat) {
        onCommand(EditorFormatCommand(format))
    }

    fun onUndo() {
        history.undo()
        publish()
    }

    fun onRedo() {
        history.redo()
        publish()
    }

    fun onRestore(document: EditorDocument) {
        history.restore(document)
        publish()
    }

    private fun publish() {
        mutableState.value = history.state
    }
}
