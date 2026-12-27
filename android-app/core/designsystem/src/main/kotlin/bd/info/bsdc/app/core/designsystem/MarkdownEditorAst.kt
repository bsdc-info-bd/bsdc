package bd.info.bsdc.app.core.designsystem

import androidx.compose.runtime.Immutable

/** A half-open UTF-16 range into the original editor source. */
@Immutable
data class MarkdownSourceSpan(
    val start: Int,
    val end: Int,
) {
    init {
        require(start >= 0 && end >= start) { "Invalid Markdown source span: $start..$end" }
    }

    val isEmpty: Boolean get() = start == end
    fun contains(offset: Int): Boolean = offset >= start && offset < end
    fun overlaps(other: MarkdownSourceSpan): Boolean = start < other.end && other.start < end
}

@Immutable
sealed interface MarkdownNode {
    val span: MarkdownSourceSpan
}

@Immutable
enum class MarkdownInlineKind {
    TEXT,
    BOLD,
    ITALIC,
    BOLD_ITALIC,
    STRIKETHROUGH,
    UNDERLINE,
    HIGHLIGHT,
    INLINE_CODE,
    LINK,
    IMAGE,
    MENTION,
    TAG,
}

/** Inline nodes retain both the complete source span and the parsed content span implicitly. */
@Immutable
data class MarkdownInlineNode(
    val kind: MarkdownInlineKind,
    override val span: MarkdownSourceSpan,
    val text: String,
    val url: String? = null,
    val children: List<MarkdownInlineNode> = emptyList(),
) : MarkdownNode

@Immutable
enum class MarkdownBlockKind {
    HEADING,
    PARAGRAPH,
    BULLET_LIST,
    ORDERED_LIST,
    TASK_LIST,
    QUOTE,
    CALLOUT,
    CODE_BLOCK,
    TABLE,
    HORIZONTAL_RULE,
    IMAGE,
}

@Immutable
data class MarkdownListItemNode(
    override val span: MarkdownSourceSpan,
    val contentSpan: MarkdownSourceSpan,
    val marker: String,
    val checked: Boolean? = null,
) : MarkdownNode

@Immutable
data class MarkdownBlockNode(
    val kind: MarkdownBlockKind,
    override val span: MarkdownSourceSpan,
    val level: Int = 0,
    val language: String = "",
    val checked: Boolean? = null,
    val children: List<MarkdownInlineNode> = emptyList(),
    val items: List<MarkdownListItemNode> = emptyList(),
) : MarkdownNode

@Immutable
data class MarkdownAst(
    val source: String,
    val blocks: List<MarkdownBlockNode>,
    val revision: Long = 0L,
) {
    /** Returns the block under a cursor, including the caret at a block's end. */
    fun blockAt(offset: Int): MarkdownBlockNode? =
        blocks.lastOrNull { it.span.start <= offset && offset <= it.span.end }

    /** Returns the deepest inline node under a cursor, not merely its formatting parent. */
    fun inlineAt(offset: Int): MarkdownInlineNode? {
        val block = blockAt(offset) ?: return null
        return findDeepestInline(block.children, offset)
    }

    private fun findDeepestInline(
        nodes: List<MarkdownInlineNode>,
        offset: Int,
    ): MarkdownInlineNode? {
        for (node in nodes.asReversed()) {
            val child = findDeepestInline(node.children, offset)
            if (child != null) return child
            if (node.span.contains(offset) || (node.span.isEmpty && offset == node.span.start)) {
                return node
            }
        }
        return null
    }
}

fun MarkdownInlineNode.flatten(): List<MarkdownInlineNode> =
    listOf(this) + children.flatMap { it.flatten() }

/**
 * Deterministic source-ranged editor grammar.
 *
 * This parser deliberately does not normalize line endings or text before recording offsets.
 * Compose uses UTF-16 indices, and Kotlin String indices have the same coordinate system. The
 * display renderer can therefore consume either this AST or its existing styled-run projection.
 */
object MarkdownEditorAstParser {
    private data class SourceLine(
        val start: Int,
        val contentEnd: Int,
        val end: Int,
        val text: String,
    )

    private data class ListItemMatch(
        val start: Int,
        val ordered: Boolean,
        val marker: String,
        val contentStart: Int,
        val contentEnd: Int,
        val checked: Boolean?,
    )

    private data class LinkMatch(
        val end: Int,
        val labelStart: Int,
        val labelEnd: Int,
        val destination: String,
        val image: Boolean,
    )

    private data class StyleMatch(
        val delimiter: String,
        val kind: MarkdownInlineKind,
    )

    private val heading = Regex("^ {0,3}(#{1,6})[\\t ]+(.+?)\\s*$")
    private val horizontalRule = Regex(
        "^ {0,3}(?:(?:-[\\t ]*){3,}|(?:\\*[\\t ]*){3,}|(?:_[\\t ]*){3,})$",
    )
    private val listItem = Regex("^(\\s*)([-+*]|\\d{1,9}[.)])[\\t ]+(.*)$")
    private val taskMarker = Regex("^\\[([ xX])][\\t ]*(.*)$")
    private val quotePrefix = Regex("^ {0,3}>[\\t ]?")
    private val imageLine = Regex("^ {0,3}!\\[[^]]*\\]\\([^)]*\\)\\s*$")
    private val tableAlignmentCell = Regex("^:?-{1,}:?$")
    private val callout = Regex("^\\[!(info|warning|tip)\\]", RegexOption.IGNORE_CASE)

    fun parse(source: String, revision: Long = 0L): MarkdownAst {
        val lines = sourceLines(source)
        val blocks = mutableListOf<MarkdownBlockNode>()
        var index = 0
        while (index < lines.size) {
            val line = lines[index]
            if (line.text.isBlank()) {
                index++
                continue
            }
            val trimmed = line.text.trim()

            if (trimmed.startsWith("```") || trimmed.startsWith("~~~")) {
                index = parseFence(source, lines, index, blocks)
                continue
            }

            val headingMatch = heading.matchEntire(line.text)
            if (headingMatch != null) {
                val content = headingMatch.groups[2]!!
                blocks += MarkdownBlockNode(
                    kind = MarkdownBlockKind.HEADING,
                    span = MarkdownSourceSpan(line.start, line.contentEnd),
                    level = headingMatch.groupValues[1].length,
                    children = parseInline(
                        source,
                        line.start + content.range.first,
                        line.start + content.range.last + 1,
                    ),
                )
                index++
                continue
            }

            if (horizontalRule.matches(line.text)) {
                blocks += MarkdownBlockNode(
                    kind = MarkdownBlockKind.HORIZONTAL_RULE,
                    span = MarkdownSourceSpan(line.start, line.contentEnd),
                )
                index++
                continue
            }

            if (quotePrefix.containsMatchIn(line.text)) {
                index = parseQuote(source, lines, index, blocks)
                continue
            }

            if (isTableStart(lines, index)) {
                index = parseTable(source, lines, index, blocks)
                continue
            }

            val listMatch = listItem.matchEntire(line.text)
            if (listMatch != null) {
                index = parseList(source, lines, index, listMatch, blocks)
                continue
            }

            if (imageLine.matches(line.text)) {
                blocks += MarkdownBlockNode(
                    kind = MarkdownBlockKind.IMAGE,
                    span = MarkdownSourceSpan(line.start, line.contentEnd),
                    children = parseInline(source, line.start, line.contentEnd),
                )
                index++
                continue
            }

            index = parseParagraph(source, lines, index, blocks)
        }
        return MarkdownAst(source = source, blocks = blocks, revision = revision)
    }

    private fun parseFence(
        source: String,
        lines: List<SourceLine>,
        openingIndex: Int,
        blocks: MutableList<MarkdownBlockNode>,
    ): Int {
        val opening = lines[openingIndex]
        val trimmed = opening.text.trim()
        val marker = if (trimmed.startsWith("```")) "```" else "~~~"
        val language = trimmed.removePrefix(marker).trim().substringBefore(' ')
        var closingIndex = openingIndex + 1
        while (closingIndex < lines.size && !isClosingFence(lines[closingIndex].text, marker)) {
            closingIndex++
        }
        val closed = closingIndex < lines.size
        val contentStart = lines.getOrNull(openingIndex + 1)?.start ?: opening.contentEnd
        val rawContentEnd = if (closed) lines[closingIndex].start else source.length
        val contentEnd = withoutFinalLineBreak(source, contentStart, rawContentEnd)
        val blockEnd = if (closed) lines[closingIndex].contentEnd else source.length
        val codeSpan = MarkdownSourceSpan(contentStart, contentEnd.coerceAtLeast(contentStart))
        blocks += MarkdownBlockNode(
            kind = MarkdownBlockKind.CODE_BLOCK,
            span = MarkdownSourceSpan(opening.start, blockEnd),
            language = language,
            children = if (codeSpan.isEmpty) emptyList() else listOf(
                MarkdownInlineNode(
                    kind = MarkdownInlineKind.INLINE_CODE,
                    span = codeSpan,
                    text = source.substring(codeSpan.start, codeSpan.end),
                ),
            ),
        )
        return if (closed) closingIndex + 1 else lines.size
    }

    private fun parseQuote(
        source: String,
        lines: List<SourceLine>,
        openingIndex: Int,
        blocks: MutableList<MarkdownBlockNode>,
    ): Int {
        val children = mutableListOf<MarkdownInlineNode>()
        var cursor = openingIndex
        var isCallout = false
        var last = lines[openingIndex]
        while (cursor < lines.size) {
            val line = lines[cursor]
            val prefix = quotePrefix.find(line.text) ?: break
            val contentStart = line.start + prefix.range.last + 1
            val contentEnd = line.contentEnd
            if (contentStart <= contentEnd) {
                val content = source.substring(contentStart, contentEnd)
                if (cursor == openingIndex && callout.containsMatchIn(content)) isCallout = true
                children += parseInline(source, contentStart, contentEnd)
            }
            last = line
            cursor++
        }
        blocks += MarkdownBlockNode(
            kind = if (isCallout) MarkdownBlockKind.CALLOUT else MarkdownBlockKind.QUOTE,
            span = MarkdownSourceSpan(lines[openingIndex].start, last.contentEnd),
            children = children,
        )
        return cursor
    }

    private fun parseTable(
        source: String,
        lines: List<SourceLine>,
        openingIndex: Int,
        blocks: MutableList<MarkdownBlockNode>,
    ): Int {
        val children = mutableListOf<MarkdownInlineNode>()
        var cursor = openingIndex
        var last = lines[openingIndex]
        // Header and body rows carry inline content; the alignment row remains in the block span.
        while (cursor < lines.size) {
            val line = lines[cursor]
            if (cursor != openingIndex + 1 && (line.text.isBlank() || !line.text.contains('|'))) break
            if (cursor != openingIndex + 1 || !isTableDivider(line.text)) {
                children += parseInline(source, line.start, line.contentEnd)
            }
            last = line
            cursor++
            if (cursor >= lines.size || lines[cursor].text.isBlank()) break
            if (cursor > openingIndex + 1 && !lines[cursor].text.contains('|')) break
        }
        blocks += MarkdownBlockNode(
            kind = MarkdownBlockKind.TABLE,
            span = MarkdownSourceSpan(lines[openingIndex].start, last.contentEnd),
            children = children,
        )
        return cursor
    }

    private fun parseList(
        source: String,
        lines: List<SourceLine>,
        openingIndex: Int,
        openingMatch: MatchResult,
        blocks: MutableList<MarkdownBlockNode>,
    ): Int {
        val first = parseListItem(lines[openingIndex], openingMatch)
        val items = mutableListOf<ListItemMatch>()
        var cursor = openingIndex
        while (cursor < lines.size) {
            val match = listItem.matchEntire(lines[cursor].text) ?: break
            val item = parseListItem(lines[cursor], match)
            if (item.ordered != first.ordered || (item.checked != null) != (first.checked != null)) break
            items += item
            cursor++
        }
        val children = items.flatMap { item ->
            parseInline(source, item.contentStart, item.contentEnd)
        }
        val last = lines[cursor - 1]
        blocks += MarkdownBlockNode(
            kind = when {
                first.checked != null -> MarkdownBlockKind.TASK_LIST
                first.ordered -> MarkdownBlockKind.ORDERED_LIST
                else -> MarkdownBlockKind.BULLET_LIST
            },
            span = MarkdownSourceSpan(lines[openingIndex].start, last.contentEnd),
            checked = if (items.size == 1) first.checked else null,
            children = children,
            items = items.map { item ->
                MarkdownListItemNode(
                    span = MarkdownSourceSpan(item.start, item.contentEnd),
                    contentSpan = MarkdownSourceSpan(item.contentStart, item.contentEnd),
                    marker = item.marker,
                    checked = item.checked,
                )
            },
        )
        return cursor
    }

    private fun parseParagraph(
        source: String,
        lines: List<SourceLine>,
        openingIndex: Int,
        blocks: MutableList<MarkdownBlockNode>,
    ): Int {
        val paragraphLines = mutableListOf<SourceLine>()
        var cursor = openingIndex
        while (cursor < lines.size && lines[cursor].text.isNotBlank()) {
            if (cursor > openingIndex && startsBlock(lines, cursor)) break
            paragraphLines += lines[cursor]
            cursor++
        }
        if (paragraphLines.isEmpty()) {
            paragraphLines += lines[openingIndex]
            cursor = openingIndex + 1
        }
        val last = paragraphLines.last()
        blocks += MarkdownBlockNode(
            kind = MarkdownBlockKind.PARAGRAPH,
            span = MarkdownSourceSpan(lines[openingIndex].start, last.contentEnd),
            children = paragraphLines.flatMap { parseInline(source, it.start, it.contentEnd) },
        )
        return cursor
    }

    private fun parseListItem(line: SourceLine, match: MatchResult): ListItemMatch {
        val marker = match.groupValues[2]
        val contentGroup = match.groups[3]!!
        val contentStart = line.start + contentGroup.range.first
        val contentEnd = line.start + contentGroup.range.last + 1
        val content = sourceText(line, contentStart, contentEnd)
        val task = taskMarker.matchEntire(content)
        if (task == null) {
            return ListItemMatch(
                start = line.start,
                ordered = marker.firstOrNull()?.isDigit() == true,
                marker = marker,
                contentStart = contentStart,
                contentEnd = contentEnd,
                checked = null,
            )
        }
        val taskContent = task.groups[2]!!
        val taskStart = contentStart + taskContent.range.first
        val taskEnd = contentStart + taskContent.range.last + 1
        return ListItemMatch(
            start = line.start,
            ordered = marker.firstOrNull()?.isDigit() == true,
            marker = marker,
            contentStart = taskStart,
            contentEnd = taskEnd,
            checked = task.groupValues[1].lowercase() == "x",
        )
    }

    private fun parseInline(
        source: String,
        start: Int,
        end: Int,
        depth: Int = 0,
    ): List<MarkdownInlineNode> {
        if (start >= end) return emptyList()
        if (depth > 8) {
            return listOf(
                MarkdownInlineNode(
                    kind = MarkdownInlineKind.TEXT,
                    span = MarkdownSourceSpan(start, end),
                    text = source.substring(start, end),
                ),
            )
        }
        val nodes = mutableListOf<MarkdownInlineNode>()
        var plainStart = start
        var index = start

        fun flushPlain(until: Int) {
            if (plainStart < until) {
                nodes += MarkdownInlineNode(
                    kind = MarkdownInlineKind.TEXT,
                    span = MarkdownSourceSpan(plainStart, until),
                    text = source.substring(plainStart, until),
                )
            }
        }

        while (index < end) {
            val char = source[index]
            if (char == '\\' && index + 1 < end) {
                index += 2
                continue
            }

            if (char == '`') {
                var run = 1
                while (index + run < end && source[index + run] == '`') run++
                val delimiter = "`".repeat(run)
                val close = findClosing(source, index + run, end, delimiter)
                if (close >= 0) {
                    flushPlain(index)
                    nodes += MarkdownInlineNode(
                        kind = MarkdownInlineKind.INLINE_CODE,
                        span = MarkdownSourceSpan(index, close + run),
                        text = source.substring(index + run, close),
                    )
                    index = close + run
                    plainStart = index
                    continue
                }
            }

            val image = char == '!' && index + 1 < end && source[index + 1] == '['
            if (char == '[' || image) {
                val link = parseLink(source, index, end, image)
                if (link != null) {
                    flushPlain(index)
                    nodes += MarkdownInlineNode(
                        kind = if (link.image) MarkdownInlineKind.IMAGE else MarkdownInlineKind.LINK,
                        span = MarkdownSourceSpan(index, link.end),
                        text = source.substring(link.labelStart, link.labelEnd),
                        url = MarkdownEditorEngine.sanitizeUrl(link.destination),
                        children = parseInline(source, link.labelStart, link.labelEnd, depth + 1),
                    )
                    index = link.end
                    plainStart = index
                    continue
                }
            }

            if (source.startsWith("<u>", index) && index + 3 <= end) {
                val close = source.indexOf("</u>", index + 3)
                if (close > index + 3 && close + 4 <= end) {
                    flushPlain(index)
                    nodes += MarkdownInlineNode(
                        kind = MarkdownInlineKind.UNDERLINE,
                        span = MarkdownSourceSpan(index, close + 4),
                        text = source.substring(index + 3, close),
                        children = parseInline(source, index + 3, close, depth + 1),
                    )
                    index = close + 4
                    plainStart = index
                    continue
                }
            }

            val style = styleAt(source, index, end)
            if (style != null) {
                val contentStart = index + style.delimiter.length
                val close = findClosing(source, contentStart, end, style.delimiter)
                if (close > contentStart && close + style.delimiter.length <= end &&
                    validStyleBoundary(source, index, close, style.delimiter)
                ) {
                    flushPlain(index)
                    nodes += MarkdownInlineNode(
                        kind = style.kind,
                        span = MarkdownSourceSpan(index, close + style.delimiter.length),
                        text = source.substring(contentStart, close),
                        children = parseInline(source, contentStart, close, depth + 1),
                    )
                    index = close + style.delimiter.length
                    plainStart = index
                    continue
                }
            }

            if (char == '<') {
                val close = source.indexOf('>', index + 1)
                if (close > index + 1 && close < end) {
                    val address = source.substring(index + 1, close)
                    val url = MarkdownEditorEngine.sanitizeUrl(address)
                    if (url != null && (address.startsWith("http://") || address.startsWith("https://"))) {
                        flushPlain(index)
                        nodes += MarkdownInlineNode(
                            kind = MarkdownInlineKind.LINK,
                            span = MarkdownSourceSpan(index, close + 1),
                            text = address,
                            url = url,
                        )
                        index = close + 1
                        plainStart = index
                        continue
                    }
                }
            }

            if (isBareUrlStart(source, index, end)) {
                var urlEnd = index
                while (urlEnd < end && !source[urlEnd].isWhitespace() &&
                    source[urlEnd] !in charArrayOf('<', '>', '\\', '"', '\'', '`', '[', ']')
                ) urlEnd++
                while (urlEnd > index && source[urlEnd - 1] in ".,;:!?") urlEnd--
                val address = source.substring(index, urlEnd)
                val url = MarkdownEditorEngine.sanitizeUrl(
                    if (address.startsWith("www.")) "https://$address" else address,
                )
                if (url != null && address.length >= 7) {
                    flushPlain(index)
                    nodes += MarkdownInlineNode(
                        kind = MarkdownInlineKind.LINK,
                        span = MarkdownSourceSpan(index, urlEnd),
                        text = address,
                        url = url,
                    )
                    index = urlEnd
                    plainStart = index
                    continue
                }
            }

            if (char == '@' || char == '#') {
                val handle = parseHandle(source, index, end, char)
                if (handle != null) {
                    flushPlain(index)
                    nodes += MarkdownInlineNode(
                        kind = if (char == '@') MarkdownInlineKind.MENTION else MarkdownInlineKind.TAG,
                        span = MarkdownSourceSpan(index, handle),
                        text = source.substring(index + 1, handle),
                        url = if (char == '@') "/@${source.substring(index + 1, handle)}"
                        else "/tag/${source.substring(index + 1, handle)}",
                    )
                    index = handle
                    plainStart = index
                    continue
                }
            }
            index++
        }
        flushPlain(end)
        return nodes
    }

    private fun parseLink(
        source: String,
        start: Int,
        end: Int,
        image: Boolean,
    ): LinkMatch? {
        val labelStart = start + if (image) 2 else 1
        var cursor = labelStart
        var bracketDepth = 0
        var labelEnd = -1
        while (cursor < end) {
            when (source[cursor]) {
                '\\' -> cursor++
                '[' -> bracketDepth++
                ']' -> {
                    if (bracketDepth == 0) {
                        labelEnd = cursor
                        break
                    }
                    bracketDepth--
                }
            }
            cursor++
        }
        if (labelEnd < 0 || labelEnd + 1 >= end || source[labelEnd + 1] != '(') return null
        val destinationStart = labelEnd + 2
        cursor = destinationStart
        var parenthesisDepth = 0
        var destinationEnd = -1
        while (cursor < end) {
            when (source[cursor]) {
                '\\' -> cursor++
                '(' -> parenthesisDepth++
                ')' -> {
                    if (parenthesisDepth == 0) {
                        destinationEnd = cursor
                        break
                    }
                    parenthesisDepth--
                }
            }
            cursor++
        }
        if (destinationEnd < 0) return null
        val destination = source.substring(destinationStart, destinationEnd)
            .trim()
            .substringBefore(' ')
            .removeSurrounding("<", ">")
        return LinkMatch(
            end = destinationEnd + 1,
            labelStart = labelStart,
            labelEnd = labelEnd,
            destination = destination,
            image = image,
        )
    }

    private fun styleAt(source: String, index: Int, end: Int): StyleMatch? {
        fun matches(delimiter: String): Boolean = index + delimiter.length <= end &&
            source.startsWith(delimiter, index)
        return when {
            matches("***") -> StyleMatch("***", MarkdownInlineKind.BOLD_ITALIC)
            matches("___") -> StyleMatch("___", MarkdownInlineKind.BOLD_ITALIC)
            matches("**") -> StyleMatch("**", MarkdownInlineKind.BOLD)
            matches("__") -> StyleMatch("__", MarkdownInlineKind.BOLD)
            matches("~~") -> StyleMatch("~~", MarkdownInlineKind.STRIKETHROUGH)
            matches("==") -> StyleMatch("==", MarkdownInlineKind.HIGHLIGHT)
            matches("*") -> StyleMatch("*", MarkdownInlineKind.ITALIC)
            matches("_") -> StyleMatch("_", MarkdownInlineKind.ITALIC)
            else -> null
        }
    }

    private fun findClosing(
        source: String,
        from: Int,
        end: Int,
        delimiter: String,
    ): Int {
        var cursor = from
        while (cursor < end) {
            val found = source.indexOf(delimiter, cursor)
            if (found < 0 || found + delimiter.length > end) return -1
            if (!isEscaped(source, found)) return found
            cursor = found + 1
        }
        return -1
    }

    private fun validStyleBoundary(
        source: String,
        opening: Int,
        closing: Int,
        delimiter: String,
    ): Boolean {
        val contentStart = opening + delimiter.length
        if (contentStart >= closing || source[contentStart].isWhitespace() ||
            source[closing - 1].isWhitespace()
        ) return false
        if (delimiter == "_" || delimiter == "__" || delimiter == "___") {
            if (opening > 0 && isWordChar(source[opening - 1])) return false
            val after = closing + delimiter.length
            if (after < source.length && isWordChar(source[after])) return false
        }
        return true
    }

    private fun parseHandle(source: String, start: Int, end: Int, marker: Char): Int? {
        if (start > 0 && isAsciiWord(source[start - 1])) return null
        var cursor = start + 1
        while (cursor < end && isHandleChar(source[cursor], marker)) cursor++
        val length = cursor - start - 1
        val validLength = if (marker == '@') length in 3..24 else length in 2..32
        val validBoundary = cursor >= end || !isAsciiWord(source[cursor])
        return if (validLength && validBoundary && length > 0) cursor else null
    }

    private fun isBareUrlStart(source: String, index: Int, end: Int): Boolean {
        if (index > 0 && isAsciiWord(source[index - 1])) return false
        return (index + 7 <= end && source.startsWith("http://", index)) ||
            (index + 8 <= end && source.startsWith("https://", index)) ||
            (index + 4 <= end && source.startsWith("www.", index))
    }

    private fun isClosingFence(text: String, marker: String): Boolean {
        val trimmed = text.trim()
        return trimmed.startsWith(marker) && trimmed.removePrefix(marker).isBlank()
    }

    private fun isTableStart(lines: List<SourceLine>, index: Int): Boolean =
        index + 1 < lines.size && lines[index].text.contains('|') &&
            isTableDivider(lines[index + 1].text)

    private fun isTableDivider(text: String): Boolean {
        val cells = splitTableRow(text)
        return cells.isNotEmpty() && cells.all { tableAlignmentCell.matches(it) }
    }

    private fun splitTableRow(raw: String): List<String> {
        var value = raw.trim()
        if (value.startsWith('|')) value = value.drop(1)
        if (value.endsWith('|') && !value.endsWith("\\|")) value = value.dropLast(1)
        val cells = mutableListOf<String>()
        val current = StringBuilder()
        var escaped = false
        for (character in value) {
            when {
                escaped -> {
                    current.append(character)
                    escaped = false
                }
                character == '\\' -> escaped = true
                character == '|' -> {
                    cells += current.toString().trim()
                    current.setLength(0)
                }
                else -> current.append(character)
            }
        }
        cells += current.toString().trim()
        return cells
    }

    private fun startsBlock(lines: List<SourceLine>, index: Int): Boolean {
        val text = lines[index].text
        val trimmed = text.trim()
        return trimmed.startsWith("```") || trimmed.startsWith("~~~") ||
            trimmed.startsWith(">") || heading.matches(text) || horizontalRule.matches(text) ||
            listItem.matches(text) || imageLine.matches(text) || isTableStart(lines, index)
    }

    private fun withoutFinalLineBreak(source: String, start: Int, end: Int): Int {
        var result = end
        if (result > start && source[result - 1] == '\n') {
            result--
            if (result > start && source[result - 1] == '\r') result--
        } else if (result > start && source[result - 1] == '\r') {
            result--
        }
        return result
    }

    private fun sourceText(line: SourceLine, start: Int, end: Int): String =
        line.text.substring(
            (start - line.start).coerceIn(0, line.text.length),
            (end - line.start).coerceIn(0, line.text.length),
        )

    private fun sourceLines(source: String): List<SourceLine> {
        if (source.isEmpty()) return listOf(SourceLine(0, 0, 0, ""))
        val lines = mutableListOf<SourceLine>()
        var start = 0
        var index = 0
        while (index < source.length) {
            val character = source[index]
            if (character != '\n' && character != '\r') {
                index++
                continue
            }
            val contentEnd = index
            if (character == '\r' && index + 1 < source.length && source[index + 1] == '\n') {
                index += 2
            } else {
                index++
            }
            lines += SourceLine(start, contentEnd, index, source.substring(start, contentEnd))
            start = index
        }
        if (start < source.length) {
            lines += SourceLine(start, source.length, source.length, source.substring(start))
        } else if (source.last() == '\n' || source.last() == '\r') {
            lines += SourceLine(start, source.length, source.length, "")
        }
        return lines
    }

    private fun isEscaped(source: String, offset: Int): Boolean {
        var slashes = 0
        var cursor = offset - 1
        while (cursor >= 0 && source[cursor] == '\\') {
            slashes++
            cursor--
        }
        return slashes % 2 == 1
    }

    private fun isWordChar(character: Char): Boolean = character.isLetterOrDigit() || character == '_'

    private fun isHandleChar(character: Char, marker: Char): Boolean =
        character in 'a'..'z' || character in '0'..'9' || character == '_' ||
            (marker == '#' && character == '-')

    private fun isAsciiWord(character: Char): Boolean =
        character in 'a'..'z' || character in 'A'..'Z' || character in '0'..'9' || character == '_'
}
