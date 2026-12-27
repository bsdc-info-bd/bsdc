package bd.info.bsdc.app.core.designsystem

/**
 * One run of inline text with the styles that carry it.
 *
 * The renderer used to know two shapes — bold and code — and print everything else as
 * source, which is why a post with a link in it read like raw markdown on Android and
 * like a link on the web. This is the flat, testable middle layer: the parser decides
 * the runs on the JVM, the renderer only paints them.
 */
data class InlineSpan(
    val text: String,
    val bold: Boolean = false,
    val italic: Boolean = false,
    val strike: Boolean = false,
    val underline: Boolean = false,
    val code: Boolean = false,
    val highlight: Boolean = false,
    /** Address a tap opens; empty when the run is not tappable. */
    val url: String = "",
    /** True for an @mention or #tag, so the renderer can colour it. */
    val mention: Boolean = false,
    val tag: Boolean = false,
    /** True when [url] points inside the site (starts with `/`). */
    val internal: Boolean = false,
)

/**
 * Parses inline markdown into styled runs, with the same grammar the web renderer
 * shows: emphasis, strikethrough, underline, inline code, links, images, autolinks,
 * and the mention/tag decorators the web applies before markdown runs.
 *
 * Unbalanced markers stay literal text — a stray `*` must never eat the paragraph.
 * This function is pure and JVM-testable; only the renderer needs a device.
 */
fun parseInlineMarkdown(source: String): List<InlineSpan> =
    parseRuns(source, InlineSpan(text = ""))

private fun isWordChar(c: Char): Boolean = c.isLetterOrDigit() || c == '_'

/** The ASCII word class the web's `\b` and entity regexes operate in. */
private fun isAsciiWord(c: Char): Boolean = c in 'a'..'z' || c in 'A'..'Z' || c in '0'..'9' || c == '_'

private fun isAsciiHandle(c: Char): Boolean = c in 'a'..'z' || c in '0'..'9' || c == '_'

private fun isAsciiTagChar(c: Char): Boolean = c in 'a'..'z' || c in '0'..'9' || c == '-'

private fun parseRuns(text: String, base: InlineSpan): List<InlineSpan> {
    val out = ArrayList<InlineSpan>()
    val plain = StringBuilder()

    fun flush() {
        if (plain.isNotEmpty()) {
            out.add(base.copy(text = plain.toString()))
            plain.setLength(0)
        }
    }

    var i = 0
    val n = text.length
    while (i < n) {
        val ch = text[i]

        // Inline code: literal content, never re-parsed. ``` ``code`` ``` is a
        // two-backtick run, so the closing run must match the opening length.
        if (ch == '`') {
            var run = 0
            while (i + run < n && text[i + run] == '`') run++
            val close = text.indexOf("`".repeat(run), i + run)
            if (close >= 0) {
                val after = close + run
                if (after >= n || text[after] != '`') {
                    flush()
                    var content = text.substring(i + run, close)
                    // CommonMark strips one space from each side when the span
                    // both begins and ends with one — the rule marked applies.
                    if (
                        content.length >= 3 &&
                            content.startsWith(" ") &&
                            content.endsWith(" ") &&
                            content.any { it != ' ' }
                    ) {
                        content = content.substring(1, content.length - 1)
                    }
                    if (content.isNotEmpty()) out.add(base.copy(text = content, code = true))
                    i = after
                    continue
                }
            }
        }

        // Image: ![alt](url) — the alt text becomes the tappable label.
        if (ch == '!' && i + 1 < n && text[i + 1] == '[') {
            val parsed = parseLinkLike(text, i + 1)
            if (parsed != null) {
                flush()
                val (label, url, next) = parsed
                out.addAll(parseRuns(label, base.copy(url = url, internal = url.startsWith("/"))))
                i = next
                continue
            }
        }

        // Link: [label](url) — the label keeps its own emphasis.
        if (ch == '[') {
            val parsed = parseLinkLike(text, i)
            if (parsed != null) {
                flush()
                val (label, url, next) = parsed
                out.addAll(parseRuns(label, base.copy(url = url, internal = url.startsWith("/"))))
                i = next
                continue
            }
        }

        // Bold (** / __), and the triple forms (***) that carry em together with strong.
        if ((ch == '*' || ch == '_') && i + 1 < n && text[i + 1] == ch) {
            val marker = "${ch}${ch}"
            if (i + 2 < n && text[i + 2] == ch) {
                val triple = "$marker$ch"
                val close = text.indexOf(triple, i + 3)
                if (close >= 0) {
                    flush()
                    val inner = text.substring(i + 3, close)
                    if (inner.isNotEmpty()) {
                        out.addAll(parseRuns(inner, base.copy(bold = true, italic = true)))
                    }
                    i = close + 3
                    continue
                }
            }
            val close = text.indexOf(marker, i + 2)
            if (close >= 0) {
                flush()
                val inner = text.substring(i + 2, close)
                if (inner.isNotEmpty()) out.addAll(parseRuns(inner, base.copy(bold = true)))
                i = close + 2
                continue
            }
        }

        // Strikethrough: ~~text~~.
        if (ch == '~' && i + 1 < n && text[i + 1] == '~') {
            val close = text.indexOf("~~", i + 2)
            if (close >= 0) {
                flush()
                val inner = text.substring(i + 2, close)
                if (inner.isNotEmpty()) out.addAll(parseRuns(inner, base.copy(strike = true)))
                i = close + 2
                continue
            }
        }

        // Underline: <u>text</u> — the shape the web editor's underline button writes.
        if (ch == '<' && text.startsWith("<u>", i)) {
            val close = text.indexOf("</u>", i + 3)
            if (close >= 0) {
                flush()
                val inner = text.substring(i + 3, close)
                if (inner.isNotEmpty()) out.addAll(parseRuns(inner, base.copy(underline = true)))
                i = close + 4
                continue
            }
        }

        // Italic: *text* or _text_. Underscores only open at a word boundary, so
        // snake_case_name survives; the closing marker must sit on a non-space.
        if (ch == '*' || ch == '_') {
            val underscore = ch == '_'
            val opens =
                i + 1 < n &&
                    !text[i + 1].isWhitespace() &&
                    (!underscore || i == 0 || !isWordChar(text[i - 1]))
            if (opens) {
                var close = i + 2 // at least one content character
                var found = -1
                while (close < n) {
                    close = text.indexOf(ch, close)
                    if (close < 0) break
                    val prev = text[close - 1]
                    val afterOk = !underscore || close + 1 >= n || !isWordChar(text[close + 1])
                    if (!prev.isWhitespace() && afterOk) {
                        found = close
                        break
                    }
                    close += 1
                }
                if (found >= 0) {
                    flush()
                    val inner = text.substring(i + 1, found)
                    out.addAll(parseRuns(inner, base.copy(italic = true)))
                    i = found + 1
                    continue
                }
            }
        }

        // Autolink: a bare address, the way a pasted URL appears in prose — not
        // when it is glued to a larger word (`xhttps://…` stays literal).
        if (
            (text.startsWith("http://", i) || text.startsWith("https://", i) ||
                text.startsWith("www.", i)) &&
                (i == 0 || !isAsciiWord(text[i - 1]))
        ) {
            var j = i
            while (j < n && !text[j].isWhitespace() && text[j] !in "<>\"'`[]") j++
            var match = text.substring(i, j)
            // Trailing sentence punctuation is not part of the address; a closing
            // parenthesis only counts as prose when the address never opened one.
            while (match.isNotEmpty() && match.last() in ".,;:!?*_~") match = match.dropLast(1)
            while (
                match.isNotEmpty() && match.last() == ')' && match.count { it == ')' } > match.count { it == '(' }
            ) {
                match = match.dropLast(1)
            }
            if (match.length >= 7 || (match.startsWith("www.") && match.length >= 5)) {
                flush()
                val url = if (match.startsWith("www.")) "https://$match" else match
                out.add(base.copy(text = match, url = url))
                i += match.length
                continue
            }
        }

        // @mention — the exact shape the web links: 3–24 lowercase handle characters,
        // at a word boundary, so `@Ada` and `ada@x` stay literal in both renderers.
        if (ch == '@' && (i == 0 || !isAsciiWord(text[i - 1]))) {
            var j = i + 1
            while (j < n && isAsciiHandle(text[j])) j++
            val handle = text.substring(i + 1, j)
            val boundary = j >= n || !isAsciiWord(text[j])
            if (handle.length in 3..24 && boundary) {
                flush()
                out.add(
                    base.copy(
                        text = "@$handle",
                        mention = true,
                        url = if (base.url.isEmpty()) "/@$handle" else base.url,
                        internal = if (base.url.isEmpty()) true else base.internal,
                    ),
                )
                i = j
                continue
            }
        }

        // #tag — lowercase handle with hyphens (2–32), the shape the web links to
        // /tag/. Trailing hyphens stay outside the tag, as they do on the web.
        if (ch == '#' && (i == 0 || !isAsciiWord(text[i - 1]))) {
            var j = i + 1
            while (j < n && isAsciiTagChar(text[j])) j++
            var end = j
            while (end > i + 1 && text[end - 1] == '-') end--
            val tag = text.substring(i + 1, end)
            val boundary = j >= n || !isAsciiWord(text[j])
            if (
                tag.length in 2..32 &&
                    tag.first().isLetterOrDigit() &&
                    boundary &&
                    tag.none { it in 'A'..'Z' }
            ) {
                flush()
                out.add(
                    base.copy(
                        text = "#$tag",
                        tag = true,
                        url = if (base.url.isEmpty()) "/tag/$tag" else base.url,
                        internal = if (base.url.isEmpty()) true else base.internal,
                    ),
                )
                i = end
                continue
            }
        }

        plain.append(ch)
        i++
    }

    flush()
    return out
}

/**
 * The first [max] characters of a body as plain prose, for feed previews: links
 * become their label, pictures their alt text, headings and list markers fall
 * away, and code fences are skipped whole. A card that shows `**bold**` as
 * source is a card that never learned the syntax it advertises.
 */
fun markdownExcerpt(source: String, max: Int = 240): String {
    val out = StringBuilder()
    var inFence = false
    for (rawLine in source.replace("\r\n", "\n").lines()) {
        if (out.length >= max) break
        val trimmed = rawLine.trim()
        if (trimmed.startsWith("```") || trimmed.startsWith("~~~")) {
            inFence = !inFence
            continue
        }
        if (inFence || trimmed.isEmpty()) continue
        // Rules and table dividers carry no words; table cells do.
        if (trimmed.matches(Regex("""^[\s|:-]+$"""))) continue
        val line =
            if (trimmed.startsWith("|")) {
                trimmed.replace('|', ' ')
            } else {
                trimmed
                    .replace(Regex("""^#{1,6}\s+"""), "")
                    .replace(Regex("""^>\s?"""), "")
                    .replace(Regex("""^[-*+]\s+(\[[ xX]\]\s+)?"""), "")
                    .replace(Regex("""^\d{1,9}[.)]\s+"""), "")
            }
        for (span in parseInlineMarkdown(line)) {
            if (out.length >= max) break
            out.append(span.text.take(max - out.length))
        }
        if (out.length < max) out.append(' ')
    }
    return out.toString().trim()
}

/**
 * Projects source-ranged AST inline nodes into the renderer's styled runs.
 * [contentStart] and [contentEnd] exclude block markers such as heading hashes or
 * quote prefixes. Gaps between nodes are retained as text, including newlines.
 */
internal fun parseInlineAst(
    source: String,
    nodes: List<MarkdownInlineNode>,
    contentStart: Int = 0,
    contentEnd: Int = source.length,
): List<InlineSpan> = AstInlineSpanBuilder(source).parse(nodes, contentStart, contentEnd)

private class AstInlineSpanBuilder(private val source: String) {
    private val output = mutableListOf<InlineSpan>()

    fun parse(
        nodes: List<MarkdownInlineNode>,
        requestedStart: Int,
        requestedEnd: Int,
    ): List<InlineSpan> {
        output.clear()
        val start = requestedStart.coerceIn(0, source.length)
        val end = requestedEnd.coerceIn(start, source.length)
        if (start < end) renderRange(nodes, start, end, InlineSpan(text = ""))
        return output.toList()
    }

    private fun renderRange(
        nodes: List<MarkdownInlineNode>,
        rangeStart: Int,
        rangeEnd: Int,
        base: InlineSpan,
    ) {
        var cursor = rangeStart
        val ordered = nodes
            .filter { it.span.end > rangeStart && it.span.start < rangeEnd }
            .sortedBy { it.span.start }
        for (node in ordered) {
            val nodeStart = node.span.start.coerceIn(rangeStart, rangeEnd)
            val nodeEnd = node.span.end.coerceIn(nodeStart, rangeEnd)
            if (nodeEnd <= cursor) continue
            if (nodeStart > cursor) append(source.substring(cursor, nodeStart), base)
            val visibleStart = maxOf(nodeStart, cursor)
            renderNode(node, base, visibleStart, nodeEnd)
            cursor = maxOf(cursor, nodeEnd)
        }
        if (cursor < rangeEnd) append(source.substring(cursor, rangeEnd), base)
    }

    private fun renderNode(
        node: MarkdownInlineNode,
        base: InlineSpan,
        visibleStart: Int,
        visibleEnd: Int,
    ) {
        if (visibleEnd <= visibleStart) return
        when (node.kind) {
            MarkdownInlineKind.TEXT -> append(
                source.substring(visibleStart, visibleEnd),
                base,
            )
            MarkdownInlineKind.INLINE_CODE -> {
                val (contentStart, contentEnd) = intersect(contentRange(node), visibleStart, visibleEnd)
                if (contentStart < contentEnd) {
                    append(source.substring(contentStart, contentEnd), base.copy(code = true))
                }
            }
            MarkdownInlineKind.BOLD,
            MarkdownInlineKind.ITALIC,
            MarkdownInlineKind.BOLD_ITALIC,
            MarkdownInlineKind.STRIKETHROUGH,
            MarkdownInlineKind.UNDERLINE,
            MarkdownInlineKind.HIGHLIGHT,
            -> {
                val style = base.copy(
                    bold = base.bold || node.kind == MarkdownInlineKind.BOLD ||
                        node.kind == MarkdownInlineKind.BOLD_ITALIC,
                    italic = base.italic || node.kind == MarkdownInlineKind.ITALIC ||
                        node.kind == MarkdownInlineKind.BOLD_ITALIC,
                    strike = base.strike || node.kind == MarkdownInlineKind.STRIKETHROUGH,
                    underline = base.underline || node.kind == MarkdownInlineKind.UNDERLINE,
                    highlight = base.highlight || node.kind == MarkdownInlineKind.HIGHLIGHT,
                )
                val (contentStart, contentEnd) = intersect(contentRange(node), visibleStart, visibleEnd)
                if (contentStart >= contentEnd) return
                if (node.children.isEmpty()) {
                    append(source.substring(contentStart, contentEnd), style)
                } else {
                    renderRange(node.children, contentStart, contentEnd, style)
                }
            }
            MarkdownInlineKind.LINK,
            MarkdownInlineKind.IMAGE,
            -> {
                val address = node.url.orEmpty()
                val linkBase = base.copy(
                    url = address,
                    internal = address.startsWith('/'),
                )
                val (contentStart, contentEnd) = intersect(contentRange(node), visibleStart, visibleEnd)
                if (contentStart >= contentEnd) return
                if (node.children.isEmpty()) {
                    append(source.substring(contentStart, contentEnd), linkBase)
                } else {
                    renderRange(node.children, contentStart, contentEnd, linkBase)
                }
            }
            MarkdownInlineKind.MENTION,
            MarkdownInlineKind.TAG,
            -> {
                val address = node.url.orEmpty()
                val targetBase = if (base.url.isNotEmpty()) base else base.copy(
                    url = address,
                    internal = address.startsWith('/'),
                )
                append(
                    source.substring(visibleStart, visibleEnd),
                    targetBase.copy(
                        mention = node.kind == MarkdownInlineKind.MENTION,
                        tag = node.kind == MarkdownInlineKind.TAG,
                    ),
                )
            }
        }
    }

    private fun intersect(range: Pair<Int, Int>, start: Int, end: Int): Pair<Int, Int> {
        val clippedStart = range.first.coerceAtLeast(start).coerceAtMost(end)
        val clippedEnd = range.second.coerceAtMost(end).coerceAtLeast(clippedStart)
        return clippedStart to clippedEnd
    }

    /** Returns the inner source range, excluding Markdown delimiters where present. */
    private fun contentRange(node: MarkdownInlineNode): Pair<Int, Int> {
        val start = node.span.start.coerceIn(0, source.length)
        val end = node.span.end.coerceIn(start, source.length)
        fun delimited(opening: Int, closing: Int): Pair<Int, Int> {
            val contentStart = (start + opening).coerceAtMost(end)
            val contentEnd = (end - closing).coerceAtLeast(contentStart)
            return contentStart to contentEnd
        }
        return when (node.kind) {
            MarkdownInlineKind.INLINE_CODE -> {
                var run = 0
                while (start + run < end && source[start + run] == '`') run++
                delimited(run, run)
            }
            MarkdownInlineKind.BOLD_ITALIC -> delimited(3, 3)
            MarkdownInlineKind.BOLD -> delimited(2, 2)
            MarkdownInlineKind.ITALIC -> delimited(1, 1)
            MarkdownInlineKind.STRIKETHROUGH -> delimited(2, 2)
            MarkdownInlineKind.UNDERLINE -> delimited(3, 4)
            MarkdownInlineKind.HIGHLIGHT -> delimited(2, 2)
            MarkdownInlineKind.LINK,
            MarkdownInlineKind.IMAGE,
            -> when {
                start < end && source[start] == '[' -> delimited(1, node.span.end - (start + 1 + node.text.length))
                start + 1 < end && source[start] == '!' && source[start + 1] == '[' ->
                    delimited(2, node.span.end - (start + 2 + node.text.length))
                start < end && source[start] == '<' -> delimited(1, 1)
                else -> start to end
            }
            else -> start to end
        }
    }

    private fun append(text: String, base: InlineSpan) {
        if (text.isNotEmpty()) output += base.copy(text = text)
    }
}

/**
 * Reads `[label](url)` starting at the bracket, returning the label, the address and
 * the index just past the closing paren — or null when the shape is not a link, so
 * the caller can print the bracket as text.
 */
private fun parseLinkLike(text: String, start: Int): Triple<String, String, Int>? {
    val closeBracket = text.indexOf("](", start + 1)
    if (closeBracket < 0) return null
    val closeParen = text.indexOf(')', closeBracket + 2)
    if (closeParen < 0) return null
    val label = text.substring(start + 1, closeBracket)
    var url = text.substring(closeBracket + 2, closeParen).trim()
    // An optional title after the address: `](url "title")`.
    val space = url.indexOfFirst { it.isWhitespace() }
    if (space >= 0) url = url.substring(0, space)
    url = url.trim('<', '>')
    if (url.isEmpty()) return null
    return Triple(label, url, closeParen + 1)
}
