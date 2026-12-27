package bd.info.bsdc.app.core.designsystem

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.ContentCopy
import androidx.compose.material.icons.rounded.FormatListNumbered
import androidx.compose.material.icons.rounded.Image
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconToggleButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import bd.info.bsdc.app.core.model.AppLanguage
import bd.info.bsdc.app.core.model.BsdcHosts
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * Renders member markdown: block structure from [parseMarkdownBlocks], inline
 * styling from [parseInlineMarkdown].
 *
 * [imageBlock] lets a host draw a standalone picture with its own loader and tap
 * handling (the feed's Coil image and lightbox); without one, a picture renders as
 * a tappable card that opens the address. [style] is the body text style — posts
 * use the default bodyLarge, comments their smaller bodyMedium.
 */
@Composable
fun PostMarkdownRenderer(
    markdown: String,
    modifier: Modifier = Modifier,
    style: TextStyle = MaterialTheme.typography.bodyLarge,
    imageBlock: (@Composable (url: String, alt: String) -> Unit)? = null,
    /** Hosts with a restricted content subset can reject unsafe links and images. */
    urlResolver: (String) -> String? = ::resolveMarkdownUrl,
    /** Uses lazy block composition and background parsing for long documents. */
    lazy: Boolean = false,
    /** When supplied by the editor, block and inline rendering use this parsed AST. */
    ast: MarkdownAst? = null,
) {
    if (ast != null && ast.source == markdown) {
        PostMarkdownAstRenderer(
            ast = ast,
            modifier = modifier,
            style = style,
            imageBlock = imageBlock,
            urlResolver = urlResolver,
            lazy = lazy,
        )
        return
    }

    if (lazy) {
        val blocks by produceState(
            initialValue = emptyList<MarkdownBlock>(),
            key1 = markdown,
        ) {
            value = withContext(Dispatchers.Default) { parseMarkdownBlocks(markdown) }
        }
        PostMarkdownBlockList(
            blocks = blocks,
            lazy = true,
            tokens = BsdcThemeTokens.colors,
            primaryText = MaterialTheme.colorScheme.onSurface,
            style = style,
            imageBlock = imageBlock,
            urlResolver = urlResolver,
            modifier = modifier,
        )
    } else {
        val blocks = remember(markdown) { parseMarkdownBlocks(markdown) }
        PostMarkdownBlockList(
            blocks = blocks,
            lazy = false,
            tokens = BsdcThemeTokens.colors,
            primaryText = MaterialTheme.colorScheme.onSurface,
            style = style,
            imageBlock = imageBlock,
            urlResolver = urlResolver,
            modifier = modifier,
        )
    }
}

@Composable
private fun PostMarkdownBlockList(
    blocks: List<MarkdownBlock>,
    lazy: Boolean,
    tokens: BsdcExtendedColors,
    primaryText: Color,
    style: TextStyle,
    imageBlock: (@Composable (url: String, alt: String) -> Unit)?,
    urlResolver: (String) -> String?,
    modifier: Modifier,
) {
    if (lazy) {
        LazyColumn(
            modifier = modifier,
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            items(items = blocks) { block ->
                PostMarkdownBlockContent(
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
            blocks.forEach { block ->
                PostMarkdownBlockContent(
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
internal fun PostMarkdownBlockContent(
    block: MarkdownBlock,
    tokens: BsdcExtendedColors,
    primaryText: Color,
    style: TextStyle,
    imageBlock: (@Composable (url: String, alt: String) -> Unit)?,
    urlResolver: (String) -> String?,
) {
            when (block) {
                is MarkdownBlock.Heading -> {
                    val style = when (block.level) {
                        1 -> MaterialTheme.typography.headlineMedium.copy(fontWeight = FontWeight.Bold)
                        2 -> MaterialTheme.typography.titleLarge.copy(fontWeight = FontWeight.Bold)
                        3 -> MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.SemiBold)
                        4 -> MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.SemiBold)
                        5 -> MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.SemiBold)
                        else -> MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.SemiBold)
                    }
                    Text(
                        text = renderInlineMarkdown(block.text, tokens.brandStrong, urlResolver),
                        style = style,
                        color = if (block.level >= 6) tokens.mutedText else primaryText,
                    )
                }

                is MarkdownBlock.HorizontalRule -> {
                    HorizontalDivider(
                        modifier = Modifier.padding(vertical = 4.dp),
                        color = tokens.border,
                    )
                }

                is MarkdownBlock.Table -> {
                    BsdcMarkdownTableBlock(
                        table = block,
                        brandAccent = tokens.brandStrong,
                        headerBg = tokens.surfaceElevated,
                        borderColor = tokens.border,
                        textColor = primaryText,
                        urlResolver = urlResolver,
                    )
                }

                is MarkdownBlock.Quote -> {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(8.dp))
                            .background(tokens.surfaceElevated)
                            .border(1.dp, tokens.border, RoundedCornerShape(8.dp))
                            .padding(start = 12.dp, top = 10.dp, end = 12.dp, bottom = 10.dp),
                    ) {
                        Text(
                            text = renderInlineMarkdown(block.text, tokens.brandStrong, urlResolver),
                            style = MaterialTheme.typography.bodyMedium.copy(fontStyle = FontStyle.Italic),
                            color = tokens.mutedText,
                        )
                    }
                }

                is MarkdownBlock.Bullet -> {
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalAlignment = Alignment.Top,
                    ) {
                        Text(
                            text = "•",
                            style = style,
                            color = tokens.brandStrong,
                            fontWeight = FontWeight.Bold,
                        )
                        Text(
                            text = renderInlineMarkdown(block.text, tokens.brandStrong, urlResolver),
                            style = style,
                            color = primaryText,
                        )
                    }
                }

                is MarkdownBlock.Ordered -> {
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalAlignment = Alignment.Top,
                    ) {
                        Text(
                            text = "${block.index}.",
                            style = style,
                            color = tokens.brandStrong,
                            fontWeight = FontWeight.Bold,
                        )
                        Text(
                            text = renderInlineMarkdown(block.text, tokens.brandStrong, urlResolver),
                            style = style,
                            color = primaryText,
                        )
                    }
                }

                is MarkdownBlock.Task -> {
                    // The box is drawn, not spelled: before this the reader printed the literal
                    // "[x]" of `- [x] ship it`, which is what a parser that has no rule for a block
                    // does — it shows the syntax instead of the meaning.
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalAlignment = Alignment.Top,
                    ) {
                        Box(
                            modifier = Modifier
                                .size(18.dp)
                                .clip(RoundedCornerShape(5.dp))
                                .background(if (block.checked) tokens.brandStrong else Color.Transparent)
                                .border(1.dp, tokens.border, RoundedCornerShape(5.dp)),
                            contentAlignment = Alignment.Center,
                        ) {
                            if (block.checked) {
                                Icon(
                                    imageVector = Icons.Rounded.Check,
                                    contentDescription = null,
                                    modifier = Modifier.size(13.dp),
                                    tint = Color(0xFFF2F7F4),
                                )
                            }
                        }
                        Text(
                            text = renderInlineMarkdown(block.text, tokens.brandStrong, urlResolver),
                            style = style,
                            color = if (block.checked) tokens.mutedText else primaryText,
                            textDecoration = if (block.checked) TextDecoration.LineThrough else TextDecoration.None,
                        )
                    }
                }

                is MarkdownBlock.CodeFence -> {
                    BsdcCodeSnippetBlock(
                        code = block.code,
                        language = block.language,
                    )
                }

                is MarkdownBlock.Image -> {
                    val target = urlResolver(block.url)
                    val alt = block.alt.ifBlank {
                        if (BsdcThemeTokens.language == AppLanguage.BN) "ছবি" else "Picture"
                    }
                    if (target == null) {
                        // Never hand an unsafe address to Coil or an external browser. Keep the
                        // author's alt text visible so the document remains understandable.
                        Text(
                            text = if (block.alt.isBlank() && BsdcThemeTokens.language == AppLanguage.BN) {
                                "ছবি পাওয়া যাচ্ছে না"
                            } else if (block.alt.isBlank()) {
                                "Image unavailable"
                            } else {
                                alt
                            },
                            style = MaterialTheme.typography.bodyMedium,
                            color = tokens.mutedText,
                        )
                    } else if (imageBlock != null) {
                        imageBlock(target, block.alt)
                    } else {
                        val uriHandler = LocalUriHandler.current
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(12.dp))
                                .background(tokens.surfaceElevated)
                                .border(1.dp, tokens.border, RoundedCornerShape(12.dp))
                                .clickable { uriHandler.openUri(target) }
                                .padding(14.dp),
                        ) {
                            Row(
                                horizontalArrangement = Arrangement.spacedBy(10.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Icon(
                                    imageVector = Icons.Rounded.Image,
                                    contentDescription = null,
                                    tint = tokens.brandStrong,
                                    modifier = Modifier.size(22.dp),
                                )
                                Column {
                                    Text(
                                        text = alt,
                                        style = MaterialTheme.typography.bodyMedium,
                                        color = primaryText,
                                    )
                                    Text(
                                        text = if (BsdcThemeTokens.language == AppLanguage.BN) {
                                            "ছবি খুলুন"
                                        } else {
                                            "Open picture"
                                        },
                                        style = MaterialTheme.typography.labelSmall,
                                        color = tokens.brandStrong,
                                    )
                                }
                            }
                        }
                    }
                }

                is MarkdownBlock.Paragraph -> {
                    Text(
                        text = renderInlineMarkdown(block.text, tokens.brandStrong, urlResolver),
                        style = style,
                        color = primaryText,
                    )
                }
            }
}

@Composable
internal fun BsdcMarkdownTableBlock(
    table: MarkdownBlock.Table,
    brandAccent: Color,
    headerBg: Color,
    borderColor: Color,
    textColor: Color,
    modifier: Modifier = Modifier,
    urlResolver: (String) -> String? = ::resolveMarkdownUrl,
) {
    BsdcMarkdownTableBlock(
        headers = table.headers.map { renderInlineMarkdown(it, brandAccent, urlResolver) },
        alignments = table.alignments,
        rows = table.rows.map { row -> row.map { renderInlineMarkdown(it, brandAccent, urlResolver) } },
        headerBg = headerBg,
        borderColor = borderColor,
        textColor = textColor,
        modifier = modifier,
    )
}

/** Shared table painting for legacy blocks and source-ranged AST cells. */
@Composable
internal fun BsdcMarkdownTableBlock(
    headers: List<AnnotatedString>,
    alignments: List<TableAlignment>,
    rows: List<List<AnnotatedString>>,
    headerBg: Color,
    borderColor: Color,
    textColor: Color,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier = modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(10.dp))
            .border(1.dp, borderColor, RoundedCornerShape(10.dp))
            .horizontalScroll(rememberScrollState()),
    ) {
        Row(
            modifier = Modifier
                .background(headerBg)
                .padding(vertical = 8.dp, horizontal = 6.dp),
        ) {
            headers.forEachIndexed { idx, header ->
                val align = when (alignments.getOrElse(idx) { TableAlignment.LEFT }) {
                    TableAlignment.CENTER -> TextAlign.Center
                    TableAlignment.RIGHT -> TextAlign.End
                    TableAlignment.LEFT -> TextAlign.Start
                }
                Text(
                    text = header,
                    style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.Bold),
                    color = textColor,
                    textAlign = align,
                    modifier = Modifier.padding(horizontal = 10.dp),
                )
            }
        }
        rows.forEachIndexed { rIdx, row ->
            HorizontalDivider(color = borderColor.copy(alpha = 0.7f))
            Row(
                modifier = Modifier
                    .background(if (rIdx % 2 == 1) headerBg.copy(alpha = 0.45f) else Color.Transparent)
                    .padding(vertical = 7.dp, horizontal = 6.dp),
            ) {
                row.forEachIndexed { idx, cell ->
                    val align = when (alignments.getOrElse(idx) { TableAlignment.LEFT }) {
                        TableAlignment.CENTER -> TextAlign.Center
                        TableAlignment.RIGHT -> TextAlign.End
                        TableAlignment.LEFT -> TextAlign.Start
                    }
                    Text(
                        text = cell,
                        style = MaterialTheme.typography.bodyMedium,
                        color = textColor,
                        textAlign = align,
                        modifier = Modifier.padding(horizontal = 10.dp),
                    )
                }
            }
        }
    }
}

@Composable
fun BsdcCodeSnippetBlock(
    code: String,
    language: String,
    modifier: Modifier = Modifier,
) {
    val clipboard = LocalClipboardManager.current
    val isBangla = BsdcThemeTokens.language == AppLanguage.BN
    var copied by remember { mutableStateOf(false) }
    var showLineNumbers by remember { mutableStateOf(false) }
    val copyActionLabel = if (isBangla) "কোড কপি করুন" else "Copy code"
    val copyStateLabel = when {
        isBangla && copied -> "কপি হয়েছে"
        isBangla -> "কপি"
        copied -> "Copied"
        else -> "Copy"
    }
    val lineNumberDescription = when {
        isBangla && showLineNumbers -> "লাইন নম্বর লুকান"
        isBangla -> "লাইন নম্বর দেখান"
        showLineNumbers -> "Hide line numbers"
        else -> "Show line numbers"
    }
    val highlighted = remember(code, language) {
        PostSyntaxHighlighter.highlight(code, language)
    }
    val lineNumbersText = remember(code) {
        val count = maxOf(1, code.trimEnd('\n').lines().size)
        (1..count).joinToString("\n")
    }

    Column(
        modifier = modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(BsdcPalette.LightGreen900),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .background(Color(0xFF0F291E))
                .padding(horizontal = 12.dp, vertical = 8.dp),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                text = PostSyntaxHighlighter.canonicalLanguage(language)
                    .ifBlank { language.ifBlank { "code" } }
                    .uppercase(),
                style = MaterialTheme.typography.labelSmall,
                color = BsdcPalette.LightGreen300,
                fontWeight = FontWeight.SemiBold,
            )
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                IconToggleButton(
                    checked = showLineNumbers,
                    onCheckedChange = { showLineNumbers = it },
                    modifier = Modifier.size(BsdcMinimumTouchTargetSize),
                ) {
                    Icon(
                        imageVector = Icons.Rounded.FormatListNumbered,
                        contentDescription = lineNumberDescription,
                        tint = if (showLineNumbers) BsdcPalette.LightGreen300 else Color(0xFFCBD5E1),
                    )
                }
                Row(
                    modifier = Modifier
                        .heightIn(min = BsdcMinimumTouchTargetSize)
                        .clip(RoundedCornerShape(8.dp))
                        .clickable(
                            onClickLabel = copyActionLabel,
                            role = androidx.compose.ui.semantics.Role.Button,
                        ) {
                            clipboard.setText(AnnotatedString(code))
                            copied = true
                        }
                        .padding(horizontal = 8.dp, vertical = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    Icon(
                        imageVector = if (copied) Icons.Rounded.Check else Icons.Rounded.ContentCopy,
                        contentDescription = null,
                        tint = if (copied) BsdcPalette.LightGreen300 else Color(0xFFCBD5E1),
                        modifier = Modifier.size(14.dp),
                    )
                    Text(
                        text = copyStateLabel,
                        style = MaterialTheme.typography.labelSmall,
                        color = if (copied) BsdcPalette.LightGreen300 else Color(0xFFCBD5E1),
                    )
                }
            }
        }
        Row(
            modifier = Modifier
                .horizontalScroll(rememberScrollState()),
        ) {
            if (showLineNumbers) {
                Text(
                    text = lineNumbersText,
                    style = BsdcCodeTextStyle,
                    color = Color(0xFF64748B),
                    textAlign = TextAlign.End,
                    modifier = Modifier.padding(start = 10.dp, top = 12.dp, bottom = 12.dp, end = 6.dp),
                )
            }
            Text(
                text = highlighted,
                style = BsdcCodeTextStyle,
                color = Color(0xFFE9F2ED),
                modifier = Modifier.padding(14.dp),
            )
        }
    }
}


/**
 * The absolute address a markdown url opens, or null when it must not open at
 * all. Site-absolute paths (`/@name`, `/tag/x`) are resolved against the site,
 * so a mention behaves on Android exactly where it behaves on the web — and
 * `javascript:` and friends are never given to the browser.
 */
internal fun resolveMarkdownUrl(url: String): String? {
    val safe = MarkdownEditorEngine.sanitizeUrl(url) ?: return null
    return if (safe.startsWith('/')) BsdcHosts.SITE_ORIGIN.trimEnd('/') + safe else safe
}

/**
 * Paints the runs [parseInlineMarkdown] decided: emphasis, strike, underline,
 * code, links and the mention/tag colour — the grammar the web shows, which this
 * function used to reduce to bold and code while printing the rest as source.
 */
private fun renderInlineMarkdown(
    text: String,
    accentColor: Color,
    urlResolver: (String) -> String? = ::resolveMarkdownUrl,
): AnnotatedString = renderInlineSpans(
    spans = parseInlineMarkdown(text),
    accentColor = accentColor,
    urlResolver = urlResolver,
)
