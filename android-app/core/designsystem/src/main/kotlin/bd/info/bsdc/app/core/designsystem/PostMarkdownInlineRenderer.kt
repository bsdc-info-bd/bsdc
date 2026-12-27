package bd.info.bsdc.app.core.designsystem

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withStyle

/** Paints either legacy inline runs or runs projected from the source-ranged AST. */
internal fun renderInlineSpans(
    spans: List<InlineSpan>,
    accentColor: Color,
    urlResolver: (String) -> String? = ::resolveMarkdownUrl,
): AnnotatedString =
    buildAnnotatedString {
        for (span in spans) {
            val target = urlResolver(span.url)
            var spanStyle = SpanStyle()
            if (span.bold) spanStyle = spanStyle.copy(fontWeight = FontWeight.Bold)
            if (span.italic) spanStyle = spanStyle.copy(fontStyle = FontStyle.Italic)
            val decorations = buildList {
                if (span.strike) add(TextDecoration.LineThrough)
                if (span.underline || target != null) add(TextDecoration.Underline)
            }
            if (decorations.isNotEmpty()) {
                spanStyle = spanStyle.copy(textDecoration = TextDecoration.combine(decorations))
            }
            if (span.highlight) {
                spanStyle = spanStyle.copy(background = accentColor.copy(alpha = 0.18f))
            }
            if (span.code) {
                spanStyle = spanStyle.copy(
                    fontFamily = FontFamily.Monospace,
                    fontWeight = FontWeight.Medium,
                    color = accentColor,
                    background = accentColor.copy(alpha = 0.10f),
                )
            } else {
                if (span.mention || span.tag) {
                    spanStyle = spanStyle.copy(color = accentColor, fontWeight = FontWeight.Medium)
                }
                if (target != null) {
                    spanStyle = spanStyle.copy(color = accentColor)
                }
            }
            if (target != null) {
                withStyle(spanStyle) {
                    pushLink(LinkAnnotation.Url(target))
                    append(span.text)
                    pop()
                }
            } else {
                withStyle(spanStyle) { append(span.text) }
            }
        }
    }
