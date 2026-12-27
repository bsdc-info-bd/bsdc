package bd.info.bsdc.app.core.designsystem

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp

/**
 * A compact, horizontally scrollable formatting toolbar.
 *
 * Every action has a 48dp target and an explicit TalkBack label. The toolbar
 * does not animate itself, so reduced-motion remains effective without a
 * separate animation branch.
 */
@Composable
fun FluidFormatToolbar(
    onFormat: (MarkdownFormat) -> Unit,
    modifier: Modifier = Modifier,
    formats: List<MarkdownFormat> = MarkdownFormat.entries,
    onUndo: (() -> Unit)? = null,
    onRedo: (() -> Unit)? = null,
    canUndo: Boolean = false,
    canRedo: Boolean = false,
    bn: Boolean = false,
    enabled: Boolean = true,
) {
    Row(
        modifier = modifier.horizontalScroll(rememberScrollState()),
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        formats.forEach { format ->
            val label = formatLabel(format, bn)
            TextButton(
                onClick = { onFormat(format) },
                enabled = enabled,
                modifier = Modifier
                    .widthIn(min = BsdcMinimumTouchTargetSize)
                    .heightIn(min = BsdcMinimumTouchTargetSize)
                    .semantics { contentDescription = label },
            ) {
                Text(
                    text = formatShortLabel(format),
                    style = MaterialTheme.typography.labelLarge,
                )
            }
        }
        if (onUndo != null) {
            HistoryButton(
                label = if (bn) "পূর্ববর্তী" else "Undo",
                shortLabel = "↶",
                enabled = enabled && canUndo,
                onClick = onUndo,
            )
        }
        if (onRedo != null) {
            HistoryButton(
                label = if (bn) "পরবর্তী" else "Redo",
                shortLabel = "↷",
                enabled = enabled && canRedo,
                onClick = onRedo,
            )
        }
    }
}

@Composable
private fun HistoryButton(
    label: String,
    shortLabel: String,
    enabled: Boolean,
    onClick: () -> Unit,
) {
    TextButton(
        onClick = onClick,
        enabled = enabled,
        modifier = Modifier
            .widthIn(min = BsdcMinimumTouchTargetSize)
            .heightIn(min = BsdcMinimumTouchTargetSize)
            .semantics { contentDescription = label },
    ) {
        Text(text = shortLabel, style = MaterialTheme.typography.titleMedium)
    }
}

private fun formatShortLabel(format: MarkdownFormat): String = when (format) {
    MarkdownFormat.BOLD -> "B"
    MarkdownFormat.ITALIC -> "I"
    MarkdownFormat.STRIKETHROUGH -> "S"
    MarkdownFormat.INLINE_CODE -> "</>"
    MarkdownFormat.HEADING -> "H2"
    MarkdownFormat.QUOTE -> ">"
    MarkdownFormat.BULLET_LIST -> "•"
    MarkdownFormat.ORDERED_LIST -> "1."
    MarkdownFormat.LINK -> "Link"
    MarkdownFormat.IMAGE -> "Image"
    MarkdownFormat.CODE_BLOCK -> "Code"
    MarkdownFormat.TABLE -> "Table"
}

private fun formatLabel(format: MarkdownFormat, bn: Boolean): String = when (format) {
    MarkdownFormat.BOLD -> if (bn) "বোল্ড" else "Bold"
    MarkdownFormat.ITALIC -> if (bn) "ইটালিক" else "Italic"
    MarkdownFormat.STRIKETHROUGH -> if (bn) "কেটে দেওয়া" else "Strikethrough"
    MarkdownFormat.INLINE_CODE -> if (bn) "ইনলাইন কোড" else "Inline code"
    MarkdownFormat.HEADING -> if (bn) "শিরোনাম" else "Heading"
    MarkdownFormat.QUOTE -> if (bn) "উদ্ধৃতি" else "Quote"
    MarkdownFormat.BULLET_LIST -> if (bn) "বুলেট তালিকা" else "Bulleted list"
    MarkdownFormat.ORDERED_LIST -> if (bn) "ক্রমিক তালিকা" else "Numbered list"
    MarkdownFormat.LINK -> if (bn) "লিংক" else "Link"
    MarkdownFormat.IMAGE -> if (bn) "ছবি" else "Image"
    MarkdownFormat.CODE_BLOCK -> if (bn) "কোড ব্লক" else "Code block"
    MarkdownFormat.TABLE -> if (bn) "সারণি" else "Table"
}
