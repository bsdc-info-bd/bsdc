package bd.info.bsdc.app.core.designsystem

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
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
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconToggleButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import bd.info.bsdc.app.core.model.AppLanguage

@Composable
fun PostMarkdownRenderer(
    markdown: String,
    modifier: Modifier = Modifier,
) {
    val tokens = BsdcThemeTokens.colors
    val primaryText = MaterialTheme.colorScheme.onSurface
    val blocks = remember(markdown) { parseMarkdownBlocks(markdown) }

    Column(
        modifier = modifier,
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        blocks.forEach { block ->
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
                        text = renderInlineMarkdown(block.text, tokens.brandStrong),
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
                            text = renderInlineMarkdown(block.text, tokens.brandStrong),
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
                            style = MaterialTheme.typography.bodyLarge,
                            color = tokens.brandStrong,
                            fontWeight = FontWeight.Bold,
                        )
                        Text(
                            text = renderInlineMarkdown(block.text, tokens.brandStrong),
                            style = MaterialTheme.typography.bodyLarge,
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
                            style = MaterialTheme.typography.bodyLarge,
                            color = tokens.brandStrong,
                            fontWeight = FontWeight.Bold,
                        )
                        Text(
                            text = renderInlineMarkdown(block.text, tokens.brandStrong),
                            style = MaterialTheme.typography.bodyLarge,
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
                            text = renderInlineMarkdown(block.text, tokens.brandStrong),
                            style = MaterialTheme.typography.bodyLarge,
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

                is MarkdownBlock.Paragraph -> {
                    Text(
                        text = renderInlineMarkdown(block.text, tokens.brandStrong),
                        style = MaterialTheme.typography.bodyLarge,
                        color = primaryText,
                    )
                }
            }
        }
    }
}

@Composable
private fun BsdcMarkdownTableBlock(
    table: MarkdownBlock.Table,
    brandAccent: Color,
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
            table.headers.forEachIndexed { idx, header ->
                val align = when (table.alignments.getOrElse(idx) { TableAlignment.LEFT }) {
                    TableAlignment.CENTER -> TextAlign.Center
                    TableAlignment.RIGHT -> TextAlign.End
                    TableAlignment.LEFT -> TextAlign.Start
                }
                Text(
                    text = renderInlineMarkdown(header, brandAccent),
                    style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.Bold),
                    color = textColor,
                    textAlign = align,
                    modifier = Modifier
                        .padding(horizontal = 10.dp),
                )
            }
        }
        table.rows.forEachIndexed { rIdx, row ->
            HorizontalDivider(color = borderColor.copy(alpha = 0.7f))
            Row(
                modifier = Modifier
                    .background(if (rIdx % 2 == 1) headerBg.copy(alpha = 0.45f) else Color.Transparent)
                    .padding(vertical = 7.dp, horizontal = 6.dp),
            ) {
                row.forEachIndexed { idx, cell ->
                    val align = when (table.alignments.getOrElse(idx) { TableAlignment.LEFT }) {
                        TableAlignment.CENTER -> TextAlign.Center
                        TableAlignment.RIGHT -> TextAlign.End
                        TableAlignment.LEFT -> TextAlign.Start
                    }
                    Text(
                        text = renderInlineMarkdown(cell, brandAccent),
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


private fun renderInlineMarkdown(text: String, accentColor: Color): AnnotatedString = buildAnnotatedString {
    var i = 0
    while (i < text.length) {
        if (text.startsWith("**", i)) {
            val end = text.indexOf("**", i + 2)
            if (end > i + 2) {
                withStyle(SpanStyle(fontWeight = FontWeight.Bold)) {
                    append(text.substring(i + 2, end))
                }
                i = end + 2
                continue
            }
        }
        if (text[i] == '`') {
            val end = text.indexOf('`', i + 1)
            if (end > i + 1) {
                withStyle(
                    SpanStyle(
                        fontFamily = FontFamily.Monospace,
                        color = accentColor,
                        fontWeight = FontWeight.Medium,
                    ),
                ) {
                    append(text.substring(i + 1, end))
                }
                i = end + 1
                continue
            }
        }
        append(text[i])
        i += 1
    }
}
