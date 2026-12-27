package bd.info.bsdc.app.core.designsystem

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp

/**
 * Renders the editor's debounced AST without running the legacy block parser again.
 * The regular [PostMarkdownRenderer] remains the compatibility path for existing post and
 * comment call sites; the shared editor opts into this path with its parsed result.
 */
@Composable
internal fun PostMarkdownAstRenderer(
    ast: MarkdownAst,
    modifier: Modifier = Modifier,
    style: TextStyle = MaterialTheme.typography.bodyLarge,
    imageBlock: (@Composable (url: String, alt: String) -> Unit)? = null,
    urlResolver: (String) -> String? = ::resolveMarkdownUrl,
    lazy: Boolean = false,
) {
    val tokens = BsdcThemeTokens.colors
    val primaryText = MaterialTheme.colorScheme.onSurface
    if (lazy) {
        LazyColumn(
            modifier = modifier,
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            items(
                items = ast.blocks,
                key = { block -> "${block.span.start}:${block.span.end}" },
            ) { block ->
                AstBlockContent(
                    ast = ast,
                    block = block,
                    tokens = tokens,
                    primaryText = primaryText,
                    style = style,
                    imageBlock = imageBlock,
                    urlResolver = urlResolver,
                )
            }
        }
    } else {
        Column(
            modifier = modifier,
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            ast.blocks.forEach { block ->
                AstBlockContent(
                    ast = ast,
                    block = block,
                    tokens = tokens,
                    primaryText = primaryText,
                    style = style,
                    imageBlock = imageBlock,
                    urlResolver = urlResolver,
                )
            }
        }
    }
}

@Composable
private fun AstBlockContent(
    ast: MarkdownAst,
    block: MarkdownBlockNode,
    tokens: BsdcExtendedColors,
    primaryText: androidx.compose.ui.graphics.Color,
    style: TextStyle,
    imageBlock: (@Composable (url: String, alt: String) -> Unit)?,
    urlResolver: (String) -> String?,
) {
    when (block.kind) {
        MarkdownBlockKind.HEADING -> {
            val raw = ast.slice(block.span)
            val prefix = AST_HEADING_PREFIX.find(raw)?.value.orEmpty()
            val content = raw.substring(prefix.length).trimEnd()
            val contentStart = block.span.start + prefix.length
            Text(
                text = astInlineText(ast, block.children, contentStart, contentStart + content.length, tokens, urlResolver),
                style = when (block.level) {
                    1 -> MaterialTheme.typography.headlineMedium.copy(fontWeight = FontWeight.Bold)
                    2 -> MaterialTheme.typography.titleLarge.copy(fontWeight = FontWeight.Bold)
                    3 -> MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.SemiBold)
                    4 -> MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.SemiBold)
                    else -> MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.SemiBold)
                },
                color = if (block.level >= 6) tokens.mutedText else primaryText,
            )
        }

        MarkdownBlockKind.PARAGRAPH -> Text(
            text = astInlineText(ast, block.children, block.span.start, block.span.end, tokens, urlResolver),
            style = style,
            color = primaryText,
        )

        MarkdownBlockKind.BULLET_LIST,
        MarkdownBlockKind.ORDERED_LIST,
        MarkdownBlockKind.TASK_LIST,
        -> AstListContent(ast, block, tokens, primaryText, style, urlResolver)

        MarkdownBlockKind.QUOTE,
        MarkdownBlockKind.CALLOUT,
        -> AstQuoteContent(ast, block, tokens, urlResolver)

        MarkdownBlockKind.CODE_BLOCK -> PostMarkdownBlockContent(
            block = MarkdownBlock.CodeFence(
                language = block.language,
                code = block.children.singleOrNull()?.text.orEmpty(),
            ),
            tokens = tokens,
            primaryText = primaryText,
            style = style,
            imageBlock = imageBlock,
            urlResolver = urlResolver,
        )

        MarkdownBlockKind.IMAGE -> {
            val image = block.children.firstOrNull { it.kind == MarkdownInlineKind.IMAGE }
            if (image == null) {
                Text(
                    text = astInlineText(ast, block.children, block.span.start, block.span.end, tokens, urlResolver),
                    style = style,
                    color = primaryText,
                )
            } else {
                PostMarkdownBlockContent(
                    block = MarkdownBlock.Image(url = image.url.orEmpty(), alt = image.text),
                    tokens = tokens,
                    primaryText = primaryText,
                    style = style,
                    imageBlock = imageBlock,
                    urlResolver = urlResolver,
                )
            }
        }

        MarkdownBlockKind.TABLE -> {
            val table = astTableData(ast, block)
            if (table == null) {
                Text(
                    text = astInlineText(ast, block.children, block.span.start, block.span.end, tokens, urlResolver),
                    style = style,
                    color = primaryText,
                )
            } else {
                BsdcMarkdownTableBlock(
                    headers = table.headers.map { cell ->
                        astTableCellText(ast, block.children, cell, tokens, urlResolver)
                    },
                    alignments = table.alignments,
                    rows = table.rows.map { row ->
                        row.map { cell ->
                            astTableCellText(ast, block.children, cell, tokens, urlResolver)
                        }
                    },
                    headerBg = tokens.surfaceElevated,
                    borderColor = tokens.border,
                    textColor = primaryText,
                )
            }
        }

        MarkdownBlockKind.HORIZONTAL_RULE -> HorizontalDivider(
            modifier = Modifier.padding(vertical = 4.dp),
            color = tokens.border,
        )
    }
}

@Composable
private fun AstListContent(
    ast: MarkdownAst,
    block: MarkdownBlockNode,
    tokens: BsdcExtendedColors,
    primaryText: androidx.compose.ui.graphics.Color,
    style: TextStyle,
    urlResolver: (String) -> String?,
) {
    if (block.items.isEmpty()) {
        Text(
            text = astInlineText(ast, block.children, block.span.start, block.span.end, tokens, urlResolver),
            style = style,
            color = primaryText,
        )
        return
    }
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        block.items.forEach { item ->
            val nodes = block.children.filter { node ->
                node.span.start >= item.contentSpan.start && node.span.end <= item.contentSpan.end
            }
            val inline = astInlineText(
                ast = ast,
                nodes = nodes,
                contentStart = item.contentSpan.start,
                contentEnd = item.contentSpan.end,
                tokens = tokens,
                urlResolver = urlResolver,
            )
            when {
                item.checked != null -> Row(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.Top,
                ) {
                    Text(
                        text = if (item.checked) "☑" else "☐",
                        style = style,
                        color = tokens.brandStrong,
                    )
                    Text(
                        text = inline,
                        style = style,
                        color = if (item.checked) tokens.mutedText else primaryText,
                    )
                }
                else -> Row(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.Top,
                ) {
                    Text(
                        text = if (item.marker.firstOrNull()?.isDigit() == true) item.marker else "•",
                        style = style,
                        color = tokens.brandStrong,
                        fontWeight = FontWeight.Bold,
                    )
                    Text(text = inline, style = style, color = primaryText)
                }
            }
        }
    }
}

@Composable
private fun AstQuoteContent(
    ast: MarkdownAst,
    block: MarkdownBlockNode,
    tokens: BsdcExtendedColors,
    urlResolver: (String) -> String?,
) {
    val lines = astQuoteLines(ast, block)
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(8.dp))
            .background(tokens.surfaceElevated)
            .border(1.dp, tokens.border, RoundedCornerShape(8.dp))
            .padding(start = 12.dp, top = 10.dp, end = 12.dp, bottom = 10.dp),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            lines.forEach { line ->
                Text(
                    text = astInlineText(
                        ast = ast,
                        nodes = block.children.filter {
                            it.span.start >= line.second.first && it.span.end <= line.second.second
                        },
                        contentStart = line.second.first,
                        contentEnd = line.second.second,
                        tokens = tokens,
                        urlResolver = urlResolver,
                    ),
                    style = MaterialTheme.typography.bodyMedium.copy(fontStyle = FontStyle.Italic),
                    color = tokens.mutedText,
                )
            }
        }
    }
}

private fun astInlineText(
    ast: MarkdownAst,
    nodes: List<MarkdownInlineNode>,
    contentStart: Int,
    contentEnd: Int,
    tokens: BsdcExtendedColors,
    urlResolver: (String) -> String?,
): AnnotatedString = renderInlineSpans(
    spans = parseInlineAst(ast.source, nodes, contentStart, contentEnd),
    accentColor = tokens.brandStrong,
    urlResolver = urlResolver,
)

private fun astTableCellText(
    ast: MarkdownAst,
    nodes: List<MarkdownInlineNode>,
    cell: AstTableCell,
    tokens: BsdcExtendedColors,
    urlResolver: (String) -> String?,
): AnnotatedString = renderInlineSpans(
    spans = astTableCellSpans(
        ast = ast,
        nodes = nodes.filter { it.span.end > cell.start && it.span.start < cell.end },
        cell = cell,
    ),
    accentColor = tokens.brandStrong,
    urlResolver = urlResolver,
)

private fun astQuoteLines(
    ast: MarkdownAst,
    block: MarkdownBlockNode,
): List<Pair<String, Pair<Int, Int>>> = astSourceLines(ast.source)
    .filter { it.start >= block.span.start && it.contentEnd <= block.span.end }
    .mapNotNull { line ->
        val prefix = AST_QUOTE_PREFIX.find(line.text) ?: return@mapNotNull null
        val start = line.start + prefix.value.length
        val end = line.contentEnd
        if (start > end) null else ast.source.substring(start, end) to (start to end)
    }

private fun MarkdownAst.slice(span: MarkdownSourceSpan): String {
    val start = span.start.coerceIn(0, source.length)
    val end = span.end.coerceIn(start, source.length)
    return source.substring(start, end)
}

private val AST_HEADING_PREFIX = Regex("^ {0,3}#{1,6}[\\t ]+")
private val AST_QUOTE_PREFIX = Regex("^ {0,3}>[\\t ]?")
