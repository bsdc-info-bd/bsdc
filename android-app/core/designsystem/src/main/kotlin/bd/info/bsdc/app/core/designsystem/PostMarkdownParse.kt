package bd.info.bsdc.app.core.designsystem

/**
 * Unified BSDC Markdown block grammar (100% parity with Web `markdown.ts`).
 *
 * Supports:
 *  - Headings H1–H6 (`#` through `######`)
 *  - Blockquotes (`> `, consecutive lines merged into one quote)
 *  - Unordered bullets (`- `, `* `, `+ `)
 *  - Ordered lists (`1. `, `1) ` preserving author index)
 *  - GFM task list boxes (`- [ ]`, `- [x]`)
 *  - GFM pipe tables (`| col | col |` with `:---`, `:---:`, `---:` alignment)
 *  - Horizontal rules (`---`, `***`, `___`)
 *  - Fenced code blocks (```` ``` ```` and `~~~`) with 15-language highlighting
 *  - Standalone image lines (`![alt](url)`) as their own picture block
 *  - Paragraphs
 */
internal enum class TableAlignment {
    LEFT,
    CENTER,
    RIGHT,
}

internal sealed interface MarkdownBlock {
    data class Heading(val level: Int, val text: String) : MarkdownBlock
    data class Quote(val text: String) : MarkdownBlock
    data class Bullet(val text: String) : MarkdownBlock

    /** An `1.` item keeping the author's explicit start index. */
    data class Ordered(val index: Int, val text: String) : MarkdownBlock

    /** A `- [x]` / `- [ ]` task list item. */
    data class Task(val checked: Boolean, val text: String) : MarkdownBlock

    /** A GFM pipe table with parsed header cells, column alignments, and body rows. */
    data class Table(
        val headers: List<String>,
        val alignments: List<TableAlignment>,
        val rows: List<List<String>>,
    ) : MarkdownBlock

    data object HorizontalRule : MarkdownBlock
    data class CodeFence(val language: String, val code: String) : MarkdownBlock

    /** A picture alone on its line, so the renderer can show it, not describe it. */
    data class Image(val url: String, val alt: String) : MarkdownBlock

    data class Paragraph(val text: String) : MarkdownBlock
}

private val HEADING_ITEM = Regex("""^(#{1,6})\s+(.*)$""")
private val ORDERED_ITEM = Regex("""^(\d{1,9})[.)]\s+(.*)$""")
private val TASK_ITEM = Regex("""^[-*+]\s*\[([ xX])]\s*(.*)$""")
private val HR_ITEM = Regex("""^(?:-\s*-\s*-+|\*\s*\*\s*\*+|_\s*_\s*_+)\s*$""")
private val IMAGE_ITEM = Regex("""^!\[([^\]]*)\]\(\s*([^)\s]+)(?:\s+"[^"]*")?\s*\)$""")
private val TABLE_ALIGN_CELL = Regex("""^:?-{1,}:?$""")

private fun splitTableRow(raw: String): List<String> {
    var s = raw.trim()
    if (s.startsWith('|')) s = s.drop(1)
    if (s.endsWith('|') && !s.endsWith("\\|")) s = s.dropLast(1)
    val cells = mutableListOf<String>()
    val cur = StringBuilder()
    var escaped = false
    for (ch in s) {
        if (escaped) {
            cur.append(ch)
            escaped = false
        } else if (ch == '\\') {
            escaped = true
        } else if (ch == '|') {
            cells += cur.toString().trim()
            cur.setLength(0)
        } else {
            cur.append(ch)
        }
    }
    cells += cur.toString().trim()
    return cells
}

private fun parseAlignmentRow(raw: String): List<TableAlignment>? {
    val trimmed = raw.trim()
    if (!trimmed.contains('|') && !trimmed.contains('-')) return null
    val cells = splitTableRow(trimmed)
    if (cells.isEmpty() || !cells.all { TABLE_ALIGN_CELL.matches(it) }) return null
    return cells.map { cell ->
        val left = cell.startsWith(':')
        val right = cell.endsWith(':')
        when {
            left && right -> TableAlignment.CENTER
            right -> TableAlignment.RIGHT
            else -> TableAlignment.LEFT
        }
    }
}

internal fun parseMarkdownBlocks(raw: String): List<MarkdownBlock> {
    if (raw.isBlank()) return emptyList()
    val lines = raw.replace("\r\n", "\n").lines()
    val out = mutableListOf<MarkdownBlock>()
    val paraBuffer = mutableListOf<String>()
    var inCode = false
    var fenceMarker = "```"
    var codeLang = ""
    val codeBuffer = mutableListOf<String>()

    fun flushPara() {
        if (paraBuffer.isNotEmpty()) {
            out += MarkdownBlock.Paragraph(paraBuffer.joinToString("\n"))
            paraBuffer.clear()
        }
    }

    var i = 0
    while (i < lines.size) {
        val line = lines[i]
        val trimmed = line.trim()

        if (!inCode && (trimmed.startsWith("```") || trimmed.startsWith("~~~"))) {
            flushPara()
            inCode = true
            fenceMarker = if (trimmed.startsWith("~~~")) "~~~" else "```"
            codeLang = trimmed.removePrefix(fenceMarker).trim()
            i += 1
            continue
        }
        if (inCode && trimmed.startsWith(fenceMarker)) {
            out += MarkdownBlock.CodeFence(codeLang, codeBuffer.joinToString("\n"))
            codeBuffer.clear()
            codeLang = ""
            inCode = false
            i += 1
            continue
        }
        if (inCode) {
            codeBuffer += line
            i += 1
            continue
        }
        if (trimmed.isEmpty()) {
            flushPara()
            i += 1
            continue
        }

        // GFM pipe table: header row containing `|` followed by alignment divider row.
        if (trimmed.contains('|') && i + 1 < lines.size) {
            val alignments = parseAlignmentRow(lines[i + 1])
            if (alignments != null) {
                val headers = splitTableRow(trimmed)
                if (headers.size == alignments.size && headers.isNotEmpty()) {
                    flushPara()
                    val rows = mutableListOf<List<String>>()
                    i += 2
                    while (i < lines.size) {
                        val rowLine = lines[i].trim()
                        if (rowLine.isEmpty() || !rowLine.contains('|')) break
                        val parsed = splitTableRow(rowLine)
                        val normalized = List(headers.size) { idx -> parsed.getOrElse(idx) { "" } }
                        rows += normalized
                        i += 1
                    }
                    out += MarkdownBlock.Table(headers = headers, alignments = alignments, rows = rows)
                    continue
                }
            }
        }

        val headingMatch = HEADING_ITEM.matchEntire(trimmed)
        when {
            headingMatch != null -> {
                flushPara()
                out += MarkdownBlock.Heading(
                    level = headingMatch.groupValues[1].length.coerceIn(1, 6),
                    text = headingMatch.groupValues[2].trim(),
                )
            }
            HR_ITEM.matches(trimmed) -> {
                flushPara()
                out += MarkdownBlock.HorizontalRule
            }
            trimmed.startsWith(">") -> {
                flushPara()
                // Consecutive quoted lines are one quote on the web; collecting
                // them here keeps `> first\n> second` from rendering as two.
                val quoted = mutableListOf<String>()
                var q = i
                while (q < lines.size && lines[q].trim().startsWith(">")) {
                    var content = lines[q].trim().removePrefix(">")
                    if (content.startsWith(" ")) content = content.drop(1)
                    quoted += content.trim()
                    q += 1
                }
                out += MarkdownBlock.Quote(quoted.joinToString("\n"))
                i = q
                continue
            }
            IMAGE_ITEM.matches(trimmed) -> {
                flushPara()
                val match = IMAGE_ITEM.matchEntire(trimmed)!!
                out += MarkdownBlock.Image(
                    url = match.groupValues[2].trim().trim('<', '>'),
                    alt = match.groupValues[1].trim(),
                )
            }
            TASK_ITEM.matches(trimmed) -> {
                flushPara()
                val match = TASK_ITEM.matchEntire(trimmed)!!
                out += MarkdownBlock.Task(
                    checked = match.groupValues[1].lowercase() == "x",
                    text = match.groupValues[2].trim(),
                )
            }
            trimmed.startsWith("- ") || trimmed.startsWith("* ") || trimmed.startsWith("+ ") -> {
                flushPara()
                out += MarkdownBlock.Bullet(trimmed.drop(2).trim())
            }
            ORDERED_ITEM.matches(trimmed) -> {
                flushPara()
                val match = ORDERED_ITEM.matchEntire(trimmed)!!
                out += MarkdownBlock.Ordered(
                    index = match.groupValues[1].toIntOrNull() ?: 1,
                    text = match.groupValues[2].trim(),
                )
            }
            else -> paraBuffer += line
        }
        i += 1
    }

    if (inCode && codeBuffer.isNotEmpty()) {
        out += MarkdownBlock.CodeFence(codeLang, codeBuffer.joinToString("\n"))
    }
    flushPara()
    return out
}
