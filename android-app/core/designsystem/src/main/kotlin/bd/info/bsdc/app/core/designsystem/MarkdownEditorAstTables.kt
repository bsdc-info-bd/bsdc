package bd.info.bsdc.app.core.designsystem

/** Source line with UTF-16 offsets into the original, unnormalized Markdown. */
internal data class AstSourceLine(
    val start: Int,
    val contentEnd: Int,
    val end: Int,
    val text: String,
)

internal data class AstTableCell(
    val start: Int,
    val end: Int,
    val text: String,
)

internal data class AstTableData(
    val headers: List<AstTableCell>,
    val alignments: List<TableAlignment>,
    val rows: List<List<AstTableCell>>,
)

/** Reads a table block without invoking the legacy block parser. */
internal fun astTableData(ast: MarkdownAst, block: MarkdownBlockNode): AstTableData? {
    val lines = astSourceLines(ast.source)
        .filter {
            it.start >= block.span.start && it.contentEnd <= block.span.end &&
                it.text.isNotBlank()
        }
    if (lines.size < 2) return null

    val headerCells = splitAstTableRow(lines.first())
    val dividerCells = splitAstTableRow(lines[1])
    if (headerCells.size != dividerCells.size || headerCells.isEmpty()) return null
    val alignments = dividerCells.map { cell ->
        when {
            !AST_TABLE_ALIGNMENT.matches(cell.text) -> return null
            cell.text.startsWith(':') && cell.text.endsWith(':') -> TableAlignment.CENTER
            cell.text.endsWith(':') -> TableAlignment.RIGHT
            else -> TableAlignment.LEFT
        }
    }

    fun normalizeRow(line: AstSourceLine): List<AstTableCell> {
        val cells = splitAstTableRow(line).take(headerCells.size)
        return List(headerCells.size) { index ->
            cells.getOrElse(index) { AstTableCell(line.contentEnd, line.contentEnd, "") }
        }
    }

    return AstTableData(
        headers = headerCells,
        alignments = alignments,
        rows = lines.drop(2).filter { it.text.contains('|') }.map(::normalizeRow),
    )
}

/** Splits a pipe row while retaining UTF-16 source ranges for AST inline projection. */
internal fun splitAstTableRow(line: AstSourceLine): List<AstTableCell> {
    var value = line.text
    var base = line.start
    if (value.startsWith('|')) {
        value = value.drop(1)
        base++
    }
    if (value.endsWith('|') && !value.endsWith("\\|")) value = value.dropLast(1)

    val cells = mutableListOf<AstTableCell>()
    var cellStart = 0
    var escaped = false

    fun addCell(end: Int) {
        val raw = value.substring(cellStart, end)
        val leading = raw.indexOfFirst { !it.isWhitespace() }.let { if (it < 0) raw.length else it }
        val trailing = raw.indexOfLast { !it.isWhitespace() }
        val contentStart = if (trailing < 0) cellStart + raw.length else cellStart + leading
        val contentEnd = if (trailing < 0) contentStart else cellStart + trailing + 1
        cells += AstTableCell(
            start = base + contentStart,
            end = base + contentEnd,
            text = value.substring(contentStart, contentEnd),
        )
    }

    value.forEachIndexed { index, character ->
        when {
            escaped -> escaped = false
            character == '\\' -> escaped = true
            character == '|' -> {
                addCell(index)
                cellStart = index + 1
            }
        }
    }
    addCell(value.length)
    return cells
}

private val AST_TABLE_ALIGNMENT = Regex("^:?-+:?$")

/**
 * Projects one table cell without losing its original source offsets. Table splitting removes
 * Markdown escapes from cell content, so apply the same visible-text rule after AST projection;
 * code spans are literal and must keep their backslashes.
 */
internal fun astTableCellSpans(
    ast: MarkdownAst,
    nodes: List<MarkdownInlineNode>,
    cell: AstTableCell,
): List<InlineSpan> = parseInlineAst(ast.source, nodes, cell.start, cell.end).map { span ->
    if (span.code) span else span.copy(text = unescapeTableCellText(span.text))
}

private fun unescapeTableCellText(text: String): String {
    if (!text.contains('\\')) return text
    return buildString(text.length) {
        var index = 0
        while (index < text.length) {
            val character = text[index]
            val next = text.getOrNull(index + 1)
            if (character == '\\' && next != null && next.isAsciiPunctuation()) {
                append(next)
                index += 2
            } else {
                append(character)
                index++
            }
        }
    }
}

private fun Char.isAsciiPunctuation(): Boolean =
    this in '!'..'/' || this in ':'..'@' || this in '['..'`' || this in '{'..'~'

internal fun astSourceLines(source: String): List<AstSourceLine> {
    if (source.isEmpty()) return emptyList()
    val result = mutableListOf<AstSourceLine>()
    var start = 0
    var index = 0
    while (index < source.length) {
        if (source[index] != '\n' && source[index] != '\r') {
            index++
            continue
        }
        val contentEnd = index
        index = if (source[index] == '\r' && index + 1 < source.length && source[index + 1] == '\n') {
            index + 2
        } else {
            index + 1
        }
        result += AstSourceLine(start, contentEnd, index, source.substring(start, contentEnd))
        start = index
    }
    if (start < source.length) {
        result += AstSourceLine(start, source.length, source.length, source.substring(start))
    }
    return result
}
