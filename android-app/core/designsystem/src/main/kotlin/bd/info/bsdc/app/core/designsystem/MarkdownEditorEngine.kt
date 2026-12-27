package bd.info.bsdc.app.core.designsystem

import androidx.compose.runtime.Immutable

/** A half-open UTF-16 selection, matching Compose's TextRange coordinate system. */
@Immutable
data class EditorSelection(val anchor: Int = 0, val focus: Int = anchor) {
    val start: Int get() = minOf(anchor, focus)
    val end: Int get() = maxOf(anchor, focus)
    val isCollapsed: Boolean get() = anchor == focus
}

/** An immutable editor value. Selection changes do not create undo entries. */
@Immutable
data class EditorDocument(
    val text: String = "",
    val selection: EditorSelection = EditorSelection(),
    val composition: EditorSelection? = null,
) {
    val length: Int get() = text.length
}

/**
 * Immutable MVI state for an editor and its bounded undo/redo stacks.
 *
 * [past] and [future] contain snapshots rather than mutable diffs. A new text
 * edit clears redo history; a selection-only update leaves both stacks intact.
 */
@Immutable
data class MarkdownEditorState(
    val document: EditorDocument = EditorDocument(),
    val past: List<EditorDocument> = emptyList(),
    val future: List<EditorDocument> = emptyList(),
    val revision: Long = 0L,
) {
    val canUndo: Boolean get() = past.isNotEmpty()
    val canRedo: Boolean get() = future.isNotEmpty()

    fun update(next: EditorDocument, historyLimit: Int = DEFAULT_HISTORY_LIMIT): MarkdownEditorState {
        val normalized = MarkdownEditorEngine.normalize(next)
        if (normalized == document) return this
        val textChanged = normalized.text != document.text
        return copy(
            document = normalized,
            past = if (textChanged) (past + document).takeLast(historyLimit.coerceAtLeast(1)) else past,
            future = if (textChanged) emptyList() else future,
            // Cursor, selection, and IME composition changes must not restart parsing.
            revision = if (textChanged) revision + 1L else revision,
        )
    }

    fun undo(historyLimit: Int = DEFAULT_HISTORY_LIMIT): MarkdownEditorState {
        val previous = past.lastOrNull() ?: return this
        return copy(
            document = previous,
            past = past.dropLast(1),
            future = (listOf(document) + future).take(historyLimit.coerceAtLeast(1)),
            revision = revision + 1L,
        )
    }

    fun redo(historyLimit: Int = DEFAULT_HISTORY_LIMIT): MarkdownEditorState {
        val next = future.firstOrNull() ?: return this
        return copy(
            document = next,
            past = (past + document).takeLast(historyLimit.coerceAtLeast(1)),
            future = future.drop(1),
            revision = revision + 1L,
        )
    }

    /** Restores a saved/server value without making the restore itself undoable. */
    fun restore(next: EditorDocument): MarkdownEditorState =
        copy(
            document = MarkdownEditorEngine.normalize(next),
            past = emptyList(),
            future = emptyList(),
            revision = revision + 1L,
        )

    companion object {
        const val DEFAULT_HISTORY_LIMIT = 100
    }
}

/** Formatting operations understood by the shared toolbar. */
enum class MarkdownFormat {
    BOLD,
    ITALIC,
    STRIKETHROUGH,
    INLINE_CODE,
    HEADING,
    QUOTE,
    BULLET_LIST,
    ORDERED_LIST,
    LINK,
    IMAGE,
    CODE_BLOCK,
    TABLE,
}

/** A slash command located at the caret, with the exact replacement range. */
@Immutable
data class SlashCommandQuery(
    val command: String,
    val start: Int,
    val end: Int,
)

@Immutable
data class MarkdownDocumentMetrics(
    val characters: Int = 0,
    val words: Int = 0,
    val lines: Int = 1,
    val headings: Int = 0,
    val readingMinutes: Int = 0,
    val hasUnclosedFence: Boolean = false,
)

/**
 * Cursor-safe editing and defensive paste handling shared by all Markdown fields.
 *
 * This object intentionally has no Android or Compose-runtime dependency beyond
 * the immutable annotation, so its behavior is deterministic on the JVM.
 */
object MarkdownEditorEngine {
    private const val WORDS_PER_MINUTE = 200
    private const val MAX_PASTE_CHARACTERS = 100_000

    fun normalize(document: EditorDocument): EditorDocument {
        val text = document.text
        val start = safeOffset(text, document.selection.start)
        val end = safeOffset(text, document.selection.end)
        val composition = document.composition?.let { active ->
            val compositionStart = safeOffset(text, active.start)
            val compositionEnd = safeOffset(text, active.end)
            EditorSelection(
                anchor = if (active.anchor <= active.focus) compositionStart else compositionEnd,
                focus = if (active.anchor <= active.focus) compositionEnd else compositionStart,
            )
        }
        return EditorDocument(
            text = text,
            selection = EditorSelection(
                anchor = if (document.selection.anchor <= document.selection.focus) start else end,
                focus = if (document.selection.anchor <= document.selection.focus) end else start,
            ),
            composition = composition,
        )
    }

    fun replace(
        document: EditorDocument,
        start: Int = document.selection.start,
        end: Int = document.selection.end,
        replacement: String,
        selection: EditorSelection? = null,
    ): EditorDocument {
        val current = normalize(document)
        val from = safeOffset(current.text, start)
        val to = safeOffset(current.text, end).coerceAtLeast(from)
        val nextText = current.text.substring(0, from) + replacement + current.text.substring(to)
        val nextSelection = selection ?: EditorSelection(from + replacement.length)
        return normalize(EditorDocument(nextText, nextSelection))
    }

    fun applyFormat(document: EditorDocument, format: MarkdownFormat): EditorDocument = when (format) {
        MarkdownFormat.BOLD -> toggleWrap(document, "**", "**", "bold text")
        MarkdownFormat.ITALIC -> toggleWrap(document, "*", "*", "italic text")
        MarkdownFormat.STRIKETHROUGH -> toggleWrap(document, "~~", "~~", "strikethrough")
        MarkdownFormat.INLINE_CODE -> toggleWrap(document, "`", "`", "code")
        MarkdownFormat.HEADING -> linePrefix(document, "## ")
        MarkdownFormat.QUOTE -> linePrefix(document, "> ")
        MarkdownFormat.BULLET_LIST -> linePrefix(document, "- ")
        MarkdownFormat.ORDERED_LIST -> linePrefix(document, "1. ")
        MarkdownFormat.LINK -> link(document)
        MarkdownFormat.IMAGE -> image(document)
        MarkdownFormat.CODE_BLOCK -> codeBlock(document)
        MarkdownFormat.TABLE -> table(document)
    }

    fun toggleWrap(
        document: EditorDocument,
        before: String,
        after: String,
        placeholder: String = "",
    ): EditorDocument {
        require(before.isNotEmpty() && after.isNotEmpty()) { "Markdown delimiters must not be empty" }
        val current = normalize(document)
        val text = current.text
        val from = current.selection.start
        val to = current.selection.end
        val inside = from >= before.length &&
            to + after.length <= text.length &&
            text.substring(from - before.length, from) == before &&
            text.substring(to, to + after.length) == after
        if (inside) {
            val innerStart = from - before.length
            val innerEnd = to + after.length
            val next = text.substring(0, innerStart) + text.substring(from, to) + text.substring(innerEnd)
            return normalize(
                EditorDocument(
                    next,
                    EditorSelection(innerStart, innerStart + (to - from)),
                ),
            )
        }
        val body = text.substring(from, to).ifEmpty { placeholder }
        val inserted = before + body + after
        val next = text.substring(0, from) + inserted + text.substring(to)
        val bodyStart = from + before.length
        return normalize(EditorDocument(next, EditorSelection(bodyStart, bodyStart + body.length)))
    }

    /** Adds/removes a prefix on every touched nonblank line and keeps the caret in its line. */
    fun linePrefix(document: EditorDocument, prefix: String): EditorDocument {
        val current = normalize(document)
        val text = current.text
        if (prefix.isEmpty()) return current
        val firstStart = lineStart(text, current.selection.start)
        val lastEnd = lineEnd(text, current.selection.end)
        val block = text.substring(firstStart, lastEnd)
        val oldLines = block.split('\n')
        val meaningful = oldLines.filter { it.isNotBlank() }
        val remove = meaningful.isNotEmpty() && meaningful.all { it.startsWith(prefix) }
        val newLines = oldLines.map { line ->
            when {
                line.isBlank() -> line
                remove -> line.removePrefix(prefix)
                else -> prefix + line
            }
        }
        val newBlock = newLines.joinToString("\n")
        val next = text.substring(0, firstStart) + newBlock + text.substring(lastEnd)
        val mappedStart = mapLineOffset(oldLines, newLines, current.selection.start - firstStart, firstStart)
        val mappedEnd = mapLineOffset(oldLines, newLines, current.selection.end - firstStart, firstStart)
        return normalize(
            EditorDocument(
                next,
                EditorSelection(
                    anchor = if (current.selection.anchor <= current.selection.focus) mappedStart else mappedEnd,
                    focus = if (current.selection.anchor <= current.selection.focus) mappedEnd else mappedStart,
                ),
            ),
        )
    }

    fun link(document: EditorDocument, url: String = ""): EditorDocument {
        val current = normalize(document)
        val label = current.text.substring(current.selection.start, current.selection.end)
        val safeUrl = sanitizeUrl(url).orEmpty()
        if (label.isEmpty()) {
            val inserted = "[link text]($safeUrl)"
            val next = current.text.substring(0, current.selection.start) + inserted +
                current.text.substring(current.selection.end)
            val labelStart = current.selection.start + 1
            return normalize(EditorDocument(next, EditorSelection(labelStart, labelStart + "link text".length)))
        }
        val inserted = "[$label]($safeUrl)"
        val next = current.text.substring(0, current.selection.start) + inserted +
            current.text.substring(current.selection.end)
        val urlStart = current.selection.start + label.length + 3
        return normalize(EditorDocument(next, EditorSelection(urlStart, urlStart + safeUrl.length)))
    }

    fun image(document: EditorDocument, url: String = "", alt: String = ""): EditorDocument {
        val current = normalize(document)
        val safeUrl = sanitizeUrl(url).orEmpty()
        val prefix = if (current.selection.start == 0 || current.text[current.selection.start - 1] == '\n') "" else "\n\n"
        val inserted = "$prefix![$alt]($safeUrl)\n"
        return replace(
            current,
            start = current.selection.start,
            end = current.selection.start,
            replacement = inserted,
            selection = EditorSelection(current.selection.start + inserted.length),
        )
    }

    fun codeBlock(document: EditorDocument, language: String = ""): EditorDocument {
        val current = normalize(document)
        val body = current.text.substring(current.selection.start, current.selection.end)
        val inserted = "```$language\n$body\n```"
        val next = current.text.substring(0, current.selection.start) + inserted +
            current.text.substring(current.selection.end)
        val caret = if (body.isEmpty()) current.selection.start + 4 + language.length else current.selection.start + inserted.length
        return normalize(EditorDocument(next, EditorSelection(caret)))
    }

    fun table(document: EditorDocument, columns: Int = 3, rows: Int = 2): EditorDocument {
        val current = normalize(document)
        val safeColumns = columns.coerceIn(2, 6)
        val safeRows = rows.coerceIn(1, 10)
        val header = (1..safeColumns).joinToString(" | ", "| ", " |") { "Column $it" }
        val divider = (1..safeColumns).joinToString(" | ", "| ", " |") { "---" }
        val body = (1..safeRows).joinToString("\n") {
            (1..safeColumns).joinToString(" | ", "| ", " |") { "   " }
        }
        val prefix = if (current.selection.start == 0 || current.text[current.selection.start - 1] == '\n') "" else "\n\n"
        val inserted = "$prefix$header\n$divider\n$body\n"
        val headerStart = current.selection.start + prefix.length + 2
        return replace(
            current,
            start = current.selection.start,
            end = current.selection.start,
            replacement = inserted,
            selection = EditorSelection(headerStart, headerStart + "Column 1".length),
        )
    }

    /** Continues a list on Enter, or removes an empty list item and returns to its line. */
    fun continueList(document: EditorDocument): EditorDocument? {
        val current = normalize(document)
        if (!current.selection.isCollapsed) return null
        val caret = current.selection.start
        val start = lineStart(current.text, caret)
        val end = lineEnd(current.text, caret)
        // Enter continues a list only at its end. Splitting in the middle would
        // silently turn the remaining text into a new item.
        if (current.text.substring(caret, end).isNotBlank()) return null
        val line = current.text.substring(start, caret)
        val ordered = Regex("^(\\s*)(\\d+[.)])\\s(.*)$").find(line)
        val unordered = Regex("^(\\s*)([-*+])\\s(.*)$").find(line)
        val quote = Regex("^(\\s*)(>)\\s?(.*)$").find(line)
        val match = ordered ?: unordered ?: quote ?: return null
        val indent = match.groupValues[1]
        val marker = match.groupValues[2]
        val rest = match.groupValues[3]
        if (rest.isBlank()) {
            val removeEnd = if (end < current.text.length && current.text[end] == '\n') end + 1 else end
            val next = current.text.removeRange(start, removeEnd)
            return normalize(EditorDocument(next, EditorSelection(start)))
        }
        val nextMarker = if (ordered != null) {
            val number = marker.dropLast(1).toInt() + 1
            "$number${marker.last()}"
        } else {
            marker
        }
        val inserted = "\n$indent$nextMarker "
        val next = current.text.substring(0, caret) + inserted + current.text.substring(caret)
        return normalize(EditorDocument(next, EditorSelection(caret + inserted.length)))
    }

    /** Finds a slash command only when the caret is at the end of its current word. */
    fun slashCommandAt(document: EditorDocument): SlashCommandQuery? {
        val current = normalize(document)
        if (!current.selection.isCollapsed) return null
        val caret = current.selection.start
        if (caret < current.text.length && isCommandCharacter(current.text[caret])) return null

        var wordStart = caret
        while (wordStart > 0 && isCommandCharacter(current.text[wordStart - 1])) wordStart--
        val slashStart = wordStart - 1
        if (slashStart < 0 || current.text[slashStart] != '/') return null
        if (slashStart > 0 && !current.text[slashStart - 1].isWhitespace()) return null

        val command = current.text.substring(slashStart + 1, caret)
        if (command.length > 32 || command.any { it.isWhitespace() || it == '/' }) return null
        return SlashCommandQuery(command, slashStart, caret)
    }

    fun replaceSlashCommand(document: EditorDocument, replacement: String): EditorDocument? {
        val query = slashCommandAt(document) ?: return null
        return replace(document, query.start, query.end, replacement, EditorSelection(query.start + replacement.length))
    }

    /**
     * Normalizes pasted text without interpreting it as Android HTML.
     * Script/style bodies and unsafe controls are removed; Unicode prose is retained.
     */
    fun sanitizePaste(raw: String, markdown: Boolean = true): String {
        if (raw.isEmpty()) return raw
        var value = raw.replace("\r\n", "\n").replace('\r', '\n')
        value = Regex("(?is)<(script|style)\\b[^>]*>.*?</\\1\\s*>").replace(value, "")
        value = if (markdown) {
            // The reader supports only <u> as inline HTML. Remove every other tag.
            Regex("(?i)</?(?!u\\b)[a-z][^>]*>").replace(value, "")
        } else {
            Regex("(?s)<[^>]*>").replace(value, "")
        }
        value = buildString(value.length) {
            for (character in value) {
                if (character == '\n' || character == '\t' || !Character.isISOControl(character)) {
                    append(character)
                }
            }
        }
        value = value.take(MAX_PASTE_CHARACTERS)
        if (value.lastOrNull()?.isHighSurrogate() == true) value = value.dropLast(1)
        return if (markdown) sanitizeMarkdownUrls(value) else value
    }

    /** Allows only explicit web/mail addresses and same-site absolute paths. */
    fun sanitizeUrl(raw: String): String? {
        val value = raw.trim()
        if (value.isEmpty() || value.length > 2_048 || value.any { Character.isISOControl(it) || it.isWhitespace() }) {
            return null
        }
        val lower = value.lowercase()
        return when {
            lower.startsWith("https://") && value.length > "https://".length -> value
            lower.startsWith("http://") && value.length > "http://".length -> value
            lower.startsWith("mailto:") && value.length > "mailto:".length -> value
            value.startsWith("/") && !value.startsWith("//") -> value
            else -> null
        }
    }

    /** Linear-time metrics suitable for a debounced Default-dispatcher analysis. */
    fun analyze(source: String): MarkdownDocumentMetrics {
        if (source.isEmpty()) return MarkdownDocumentMetrics()
        val characters = source.length
        var words = 0
        var lines = 1
        var headings = 0
        var inFence = false
        var fence = ""
        var wordInProgress = false
        var index = 0
        while (index < source.length) {
            val character = source[index]
            if (character == '\n') {
                lines++
                wordInProgress = false
                index++
                continue
            }
            if (character.isWhitespace()) {
                wordInProgress = false
                index++
                continue
            }
            if (!wordInProgress) {
                words++
                wordInProgress = true
            }
            index++
        }
        val rawLines = source.split('\n')
        for (raw in rawLines) {
            val line = raw.trim()
            if (line.startsWith("```") || line.startsWith("~~~")) {
                val marker = line.take(3)
                if (!inFence) {
                    inFence = true
                    fence = marker
                } else if (marker == fence) {
                    inFence = false
                }
                continue
            }
            if (!inFence && Regex("^#{1,6}(?:\\s+|$)").containsMatchIn(line)) headings++
        }
        val minutes = if (words == 0) 0 else maxOf(1, (words + WORDS_PER_MINUTE - 1) / WORDS_PER_MINUTE)
        return MarkdownDocumentMetrics(
            characters = characters,
            words = words,
            lines = lines,
            headings = headings,
            readingMinutes = minutes,
            hasUnclosedFence = inFence,
        )
    }

    private fun sanitizeMarkdownUrls(value: String): String {
        val output = StringBuilder(value.length)
        var copyFrom = 0
        var index = 0
        while (index < value.length) {
            val bracket = when {
                value[index] == '!' && index + 1 < value.length && value[index + 1] == '[' -> index + 1
                value[index] == '[' -> index
                else -> null
            }
            if (bracket == null) {
                index++
                continue
            }
            val labelEnd = findLabelEnd(value, bracket)
            if (labelEnd < 0 || labelEnd + 1 >= value.length || value[labelEnd + 1] != '(') {
                index = bracket + 1
                continue
            }

            var cursor = labelEnd + 2
            while (cursor < value.length && value[cursor].isWhitespace()) cursor++
            val destinationBegin = cursor
            var destinationEnd = -1
            var outerEnd = -1
            var depth = 0
            var escaped = false
            while (cursor < value.length) {
                val character = value[cursor]
                if (escaped) {
                    escaped = false
                    cursor++
                    continue
                }
                if (character == '\\') {
                    escaped = true
                    cursor++
                    continue
                }
                when (character) {
                    '(' -> {
                        depth++
                        cursor++
                    }
                    ')' -> {
                        if (depth == 0) {
                            outerEnd = cursor
                            break
                        }
                        depth--
                        cursor++
                    }
                    else -> {
                        if (character.isWhitespace() && depth == 0 && destinationEnd < 0) {
                            destinationEnd = cursor
                        }
                        cursor++
                    }
                }
            }
            if (outerEnd < 0 || depth != 0) {
                index = bracket + 1
                continue
            }
            if (destinationEnd < 0) destinationEnd = outerEnd
            val destination = value.substring(destinationBegin, destinationEnd)
                .trim()
                .removeSurrounding("<", ">")
            if (sanitizeUrl(destination) == null) {
                output.append(value.substring(copyFrom, bracket))
                output.append(value.substring(bracket, labelEnd + 1))
                output.append("()")
                copyFrom = outerEnd + 1
            }
            index = outerEnd + 1
        }
        output.append(value.substring(copyFrom))
        return output.toString()
    }

    private fun findLabelEnd(value: String, start: Int): Int {
        var depth = 0
        var escaped = false
        for (index in start + 1 until value.length) {
            val character = value[index]
            if (escaped) {
                escaped = false
                continue
            }
            when (character) {
                '\\' -> escaped = true
                '[' -> depth++
                ']' -> {
                    if (depth == 0) return index
                    depth--
                }
            }
        }
        return -1
    }

    private fun safeOffset(text: String, requested: Int): Int {
        var offset = requested.coerceIn(0, text.length)
        // Never leave a cursor between the two UTF-16 code units of a surrogate pair.
        if (offset > 0 && offset < text.length &&
            text[offset - 1].isHighSurrogate() && text[offset].isLowSurrogate()
        ) {
            offset--
        }
        return offset
    }

    private fun lineStart(text: String, offset: Int): Int =
        if (offset == 0) 0 else text.lastIndexOf('\n', offset - 1) + 1

    private fun lineEnd(text: String, offset: Int): Int {
        val next = text.indexOf('\n', offset)
        return if (next < 0) text.length else next
    }

    private fun mapLineOffset(
        oldLines: List<String>,
        newLines: List<String>,
        offset: Int,
        blockStart: Int,
    ): Int {
        if (oldLines.isEmpty()) return blockStart
        var oldPosition = 0
        var newPosition = blockStart
        for (index in oldLines.indices) {
            val oldLine = oldLines[index]
            val newLine = newLines.getOrElse(index) { "" }
            val lineEnd = oldPosition + oldLine.length
            if (offset <= lineEnd || index == oldLines.lastIndex) {
                val column = (offset - oldPosition).coerceIn(0, oldLine.length)
                val delta = newLine.length - oldLine.length
                val mappedColumn = (column + delta).coerceIn(0, newLine.length)
                return newPosition + mappedColumn
            }
            oldPosition = lineEnd + 1
            newPosition += newLine.length + 1
        }
        return blockStart + offset.coerceAtMost(newLines.joinToString("\n").length)
    }

    private fun isCommandCharacter(character: Char): Boolean =
        character.isLetterOrDigit() || character == '_' || character == '-'
}
