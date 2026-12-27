package bd.info.bsdc.app.core.designsystem

import androidx.compose.runtime.Immutable

/** An intent which transforms an editor document without mutating it. */
@Immutable
interface EditorCommand {
    val label: String
    fun execute(document: EditorDocument): EditorDocument
}

/** Replaces a UTF-16 range; null bounds use the document's current selection. */
@Immutable
data class EditorTextCommand(
    val replacement: String,
    val start: Int? = null,
    val end: Int? = null,
    val selection: EditorSelection? = null,
    override val label: String = "Edit text",
) : EditorCommand {
    override fun execute(document: EditorDocument): EditorDocument = MarkdownEditorEngine.replace(
        document = document,
        start = start ?: document.selection.start,
        end = end ?: document.selection.end,
        replacement = replacement,
        selection = selection,
    )
}

@Immutable
data class EditorFormatCommand(
    val format: MarkdownFormat,
    override val label: String = "Format text",
) : EditorCommand {
    override fun execute(document: EditorDocument): EditorDocument =
        MarkdownEditorEngine.applyFormat(document, format)
}

/** Replaces the complete document, useful for slash commands and structured insertions. */
@Immutable
data class EditorReplaceDocumentCommand(
    val document: EditorDocument,
    override val label: String = "Replace document",
) : EditorCommand {
    override fun execute(document: EditorDocument): EditorDocument = this.document
}

/**
 * Command-pattern entry point for editor history.
 *
 * Commands execute against the current immutable document. [MarkdownEditorState] remains the
 * memento store: it records before/after snapshots, so undo never has to replay a stale command.
 * The manager is a façade over that one stack rather than a second history implementation.
 */
class UndoRedoManager(
    private val historyLimit: Int = MarkdownEditorState.DEFAULT_HISTORY_LIMIT,
) {
    private var currentState = MarkdownEditorState()

    val state: MarkdownEditorState get() = currentState
    val canUndo: Boolean get() = currentState.canUndo
    val canRedo: Boolean get() = currentState.canRedo

    fun update(document: EditorDocument): EditorDocument {
        currentState = currentState.update(document, historyLimit)
        return currentState.document
    }

    fun execute(command: EditorCommand): EditorDocument = update(command.execute(currentState.document))

    fun undo(): EditorDocument {
        currentState = currentState.undo(historyLimit)
        return currentState.document
    }

    fun redo(): EditorDocument {
        currentState = currentState.redo(historyLimit)
        return currentState.document
    }

    fun restore(document: EditorDocument): EditorDocument {
        currentState = currentState.restore(document)
        return currentState.document
    }

    /** Clears history without losing the current document. */
    fun clear() {
        currentState = currentState.restore(currentState.document)
    }
}
