package bd.info.bsdc.app.core.designsystem

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.isMetaPressed
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flowOf

/**
 * The shared rich Markdown writing surface.
 *
 * The public value remains a Compose [TextFieldValue], so existing screens can
 * adopt it without changing their draft models. Internally all edits pass through
 * immutable [MarkdownEditorState], which supplies bounded undo/redo and preserves
 * selection and IME composition. Parsing is debounced and latest-wins; clients
 * that need the source-ranged AST can receive it through [onParseResult].
 */
@Composable
fun MasterpieceMarkdownEditor(
    value: TextFieldValue,
    onValueChange: (TextFieldValue) -> Unit,
    modifier: Modifier = Modifier,
    /** Stable document identity used to isolate saved history when hosts reuse this composable. */
    saveableKey: String? = null,
    label: String = "",
    placeholder: String = "",
    bn: Boolean = false,
    enabled: Boolean = true,
    showToolbar: Boolean = true,
    showMetrics: Boolean = true,
    minLines: Int = 8,
    maxLines: Int = 20,
    shape: Shape? = null,
    showSlashCommands: Boolean = true,
    commands: List<SlashCommand> = DefaultSlashCommands,
    /** Opt-in preview for hosts that do not already have a separate preview destination. */
    showLivePreview: Boolean = false,
    parseDebounceMs: Long = 250L,
    /** Receives the same immutable AST/metrics snapshot used by the editor. */
    onParseResult: ((MarkdownParseResult) -> Unit)? = null,
    /** Enables Ctrl/Cmd+S without taking over the shortcut when no save action exists. */
    onSave: (() -> Unit)? = null,
) {
    val tokens = LocalEditorTokens.current
    val clipboard = LocalClipboardManager.current
    var editorState by rememberSaveable(key = saveableKey, stateSaver = MarkdownEditorStateSaver) {
        mutableStateOf(MarkdownEditorState(value.toEditorDocument()))
    }
    var parsedResult by remember { mutableStateOf<MarkdownParseResult?>(null) }
    var pendingLocalValues by remember { mutableStateOf<List<EditorDocument>>(emptyList()) }
    var analyzing by remember { mutableStateOf(false) }
    var slashDismissed by remember { mutableStateOf(false) }
    val currentOnParseResult by rememberUpdatedState(onParseResult)
    val currentOnSave by rememberUpdatedState(onSave)
    val shouldAnalyze = showMetrics || showLivePreview || onParseResult != null
    val pipeline = remember(parseDebounceMs) { MarkdownParsePipeline(debounceMs = parseDebounceMs) }

    // A parent may restore a draft or move the caret from the outline. Text
    // changes restore history deliberately; selection-only changes do not.
    LaunchedEffect(value) {
        val incoming = MarkdownEditorEngine.normalize(value.toEditorDocument())
        val ownEchoIndex = pendingLocalValues.indexOfLast { pending ->
            MarkdownEditorEngine.normalize(pending) == incoming
        }
        if (ownEchoIndex >= 0) {
            // A delayed callback for an older edit must not restore that older document over a
            // newer local edit. Keep only callbacks emitted after the matched one.
            val isLatestEcho = ownEchoIndex == pendingLocalValues.lastIndex
            pendingLocalValues = pendingLocalValues.drop(ownEchoIndex + 1).takeLast(20)
            if (isLatestEcho && incoming != editorState.document) {
                editorState = editorState.copy(document = incoming)
            }
        } else if (incoming.text != editorState.document.text) {
            pendingLocalValues = emptyList()
            editorState = editorState.restore(incoming)
            parsedResult = null
        } else if (incoming != editorState.document) {
            editorState = editorState.copy(document = incoming)
        }
    }

    // Each keystroke cancels the previous LaunchedEffect. The pipeline also uses
    // mapLatest internally, and the source check protects an already queued result.
    LaunchedEffect(editorState.document.text, editorState.revision, shouldAnalyze, pipeline) {
        if (!shouldAnalyze) {
            analyzing = false
            parsedResult = null
            return@LaunchedEffect
        }
        analyzing = true
        val source = editorState.document.text
        val revision = editorState.revision
        val result = pipeline.observe(
            flowOf(MarkdownParseRequest(source = source, revision = revision)),
        ).first()
        if (editorState.document.text == source && editorState.revision == revision) {
            parsedResult = result
            currentOnParseResult?.invoke(result)
        }
        analyzing = false
    }

    fun publish(next: MarkdownEditorState) {
        if (next == editorState) return
        val nextDocument = MarkdownEditorEngine.normalize(next.document)
        if (nextDocument.text != editorState.document.text) parsedResult = null
        pendingLocalValues = (pendingLocalValues + nextDocument).takeLast(20)
        editorState = next.copy(document = nextDocument)
        onValueChange(nextDocument.toTextFieldValue())
    }

    fun updateFromField(nextValue: TextFieldValue) {
        publish(editorState.update(nextValue.toEditorDocument()))
    }

    val slashQuery = remember(editorState.document) {
        MarkdownEditorEngine.slashCommandAt(editorState.document)
    }
    LaunchedEffect(slashQuery?.start, slashQuery?.command) {
        slashDismissed = false
    }
    val visibleSlashQuery = if (slashDismissed) null else slashQuery
    val fieldModifier = Modifier
        .fillMaxWidth()
        .onPreviewKeyEvent { event ->
            val current = editorState.document
            val commandModifier = event.isCtrlPressed || event.isMetaPressed
            if (!enabled || event.type != KeyEventType.KeyDown || current.composition != null) {
                return@onPreviewKeyEvent false
            }
            when {
                event.key == Key.Escape && visibleSlashQuery != null -> {
                    slashDismissed = true
                    true
                }
                commandModifier && event.key == Key.Z -> {
                    publish(if (event.isShiftPressed) editorState.redo() else editorState.undo())
                    true
                }
                commandModifier && event.key == Key.Y -> {
                    publish(editorState.redo())
                    true
                }
                commandModifier && event.key == Key.B -> {
                    publish(editorState.update(MarkdownEditorEngine.applyFormat(current, MarkdownFormat.BOLD)))
                    true
                }
                commandModifier && event.key == Key.I -> {
                    publish(editorState.update(MarkdownEditorEngine.applyFormat(current, MarkdownFormat.ITALIC)))
                    true
                }
                commandModifier && event.key == Key.K -> {
                    publish(editorState.update(MarkdownEditorEngine.link(current)))
                    true
                }
                commandModifier && event.key == Key.S && currentOnSave != null -> {
                    currentOnSave!!()
                    true
                }
                event.key == Key.Enter && !event.isShiftPressed -> {
                    val continued = MarkdownEditorEngine.continueList(current)
                    if (continued == null) {
                        false
                    } else {
                        publish(editorState.update(continued))
                        true
                    }
                }
                event.key == Key.V && commandModifier -> {
                    val pasted = clipboard.getText()?.text.orEmpty()
                    val sanitized = MarkdownEditorEngine.sanitizePaste(pasted)
                    if (sanitized == pasted) {
                        false
                    } else {
                        publish(editorState.update(MarkdownEditorEngine.replace(current, replacement = sanitized)))
                        true
                    }
                }
                else -> false
            }
        }

    MaterialTheme(colorScheme = BsdcLightColorScheme, typography = BsdcTypography) {
        CompositionLocalProvider(
            LocalBsdcColors provides LightExtendedColors,
            LocalEditorTokens provides LightEditorTokens,
        ) {
            Box(modifier = modifier.fillMaxWidth()) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            if (showToolbar) {
                FluidFormatToolbar(
                    onFormat = { format ->
                        publish(editorState.update(MarkdownEditorEngine.applyFormat(editorState.document, format)))
                    },
                    onUndo = { publish(editorState.undo()) },
                    onRedo = { publish(editorState.redo()) },
                    canUndo = editorState.canUndo,
                    canRedo = editorState.canRedo,
                    bn = bn,
                    enabled = enabled,
                )
            }
            SmartInputField(
                value = editorState.document.toTextFieldValue(),
                onValueChange = ::updateFromField,
                modifier = fieldModifier,
                enabled = enabled,
                label = { Text(label.ifBlank { if (bn) "Markdown-এ লিখুন" else "Write in Markdown" }) },
                placeholder = {
                    Text(placeholder.ifBlank { if (bn) "আপনার লেখা শুরু করুন…" else "Start writing…" })
                },
                textStyle = tokens.typography.body,
                shape = shape ?: RoundedCornerShape(tokens.shapes.editor),
                colors = OutlinedTextFieldDefaults.colors(
                    focusedBorderColor = tokens.colors.accent,
                    unfocusedBorderColor = tokens.colors.border,
                    focusedTextColor = tokens.colors.ink,
                    unfocusedTextColor = tokens.colors.ink,
                    cursorColor = tokens.colors.accent,
                ),
                minLines = minLines,
                maxLines = maxLines,
                accessibilityLabel = if (bn) "Markdown সম্পাদক" else "Markdown editor",
                adjustForIme = true,
            )
            if (showLivePreview) {
                val source = editorState.document.text
                if (source.isBlank()) {
                    Text(
                        text = if (bn) "প্রিভিউ দেখানোর মতো কিছু নেই…" else "Nothing to preview yet.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = tokens.colors.inkSecondary,
                    )
                } else {
                    PostMarkdownRenderer(
                        markdown = source,
                        modifier = Modifier.fillMaxWidth(),
                        style = tokens.typography.body,
                        lazy = false,
                        // Render the current source immediately; the debounced AST replaces this
                        // compatibility path as soon as it belongs to the same document.
                        ast = parsedResult?.ast?.takeIf { it.source == source },
                    )
                }
            }
            if (showMetrics) {
                val metrics = parsedResult?.metrics ?: MarkdownDocumentMetrics()
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Text(
                        text = if (bn) {
                            "${metrics.words} শব্দ · ${metrics.characters} অক্ষর"
                        } else {
                            "${metrics.words} words · ${metrics.characters} characters"
                        },
                        style = MaterialTheme.typography.labelSmall,
                        color = tokens.colors.inkSecondary,
                    )
                    Text(
                        text = when {
                            analyzing && bn -> "বিশ্লেষণ হচ্ছে…"
                            analyzing -> "Analyzing…"
                            metrics.hasUnclosedFence && bn -> "কোড ব্লক বন্ধ হয়নি"
                            metrics.hasUnclosedFence -> "Code fence is not closed"
                            else -> ""
                        },
                        style = MaterialTheme.typography.labelSmall,
                        color = if (metrics.hasUnclosedFence) tokens.colors.warning else tokens.colors.inkSecondary,
                    )
                }
            }
        }
        if (showSlashCommands) {
            SlashCommandPopup(
                query = visibleSlashQuery,
                commands = commands,
                bn = bn,
                onDismiss = { slashDismissed = true },
                onSelect = { command ->
                    val query = visibleSlashQuery
                    if (query != null) {
                        val replaced = MarkdownEditorEngine.replaceSlashCommand(editorState.document, command.insertText)
                        if (replaced != null) {
                            val selection = commandSelection(command, query, replaced)
                            slashDismissed = true
                            publish(editorState.update(replaced.copy(selection = selection, composition = null)))
                        }
                    }
                },
            )
        }
            }
        }
    }
}

private fun commandSelection(
    command: SlashCommand,
    query: SlashCommandQuery,
    document: EditorDocument,
): EditorSelection {
    val body = when (command.id) {
        "bold" -> "bold text" to 2
        "code" -> "code" to 4
        "link" -> "link text" to 1
        "table" -> "Column 1" to 2
        else -> null
    } ?: return document.selection
    val start = (query.start + body.second).coerceIn(0, document.text.length)
    return EditorSelection(start, (start + body.first.length).coerceAtMost(document.text.length))
}

private fun TextFieldValue.toEditorDocument(): EditorDocument = MarkdownEditorEngine.normalize(
    EditorDocument(
        text = text,
        selection = EditorSelection(selection.start, selection.end),
        composition = composition?.let { EditorSelection(it.start, it.end) },
    ),
)

private fun EditorDocument.toTextFieldValue(): TextFieldValue {
    val normalized = MarkdownEditorEngine.normalize(this)
    return TextFieldValue(
        text = normalized.text,
        selection = TextRange(normalized.selection.anchor, normalized.selection.focus),
        composition = normalized.composition?.let {
            TextRange(it.anchor, it.focus)
        },
    )
}

/** Save the complete document and both history stacks without parceling Compose types. */
private val MarkdownEditorStateSaver = Saver<MarkdownEditorState, List<Any?>>(
    save = { state ->
        listOf(
            encodeEditorDocument(state.document),
            state.past.map(::encodeEditorDocument),
            state.future.map(::encodeEditorDocument),
            state.revision,
        )
    },
    restore = { saved ->
        val document = decodeEditorDocument(saved.getOrNull(0))
        if (document == null) {
            MarkdownEditorState()
        } else {
            MarkdownEditorState(
                document = document,
                past = decodeEditorDocuments(saved.getOrNull(1)),
                future = decodeEditorDocuments(saved.getOrNull(2)),
                revision = saved.getOrNull(3) as? Long ?: 0L,
            )
        }
    },
)

private fun encodeEditorDocument(document: EditorDocument): List<Any?> = listOf(
    document.text,
    document.selection.anchor,
    document.selection.focus,
    document.composition?.anchor,
    document.composition?.focus,
)

private fun decodeEditorDocuments(value: Any?): List<EditorDocument> =
    (value as? List<*>)?.mapNotNull(::decodeEditorDocument).orEmpty()

private fun decodeEditorDocument(value: Any?): EditorDocument? {
    val values = value as? List<*> ?: return null
    val text = values.getOrNull(0) as? String ?: return null
    val anchor = values.getOrNull(1) as? Int ?: text.length
    val focus = values.getOrNull(2) as? Int ?: anchor
    val compositionAnchor = values.getOrNull(3) as? Int
    val compositionFocus = values.getOrNull(4) as? Int
    val composition = if (compositionAnchor != null && compositionFocus != null) {
        EditorSelection(compositionAnchor, compositionFocus)
    } else {
        null
    }
    return MarkdownEditorEngine.normalize(
        EditorDocument(text, EditorSelection(anchor, focus), composition),
    )
}
