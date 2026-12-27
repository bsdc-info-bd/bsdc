package bd.info.bsdc.app.core.media

import java.net.URI

/** Shared safe-subset policy for native billboard content. No WebView is used. */
object BillboardContentSafety {
    private val dangerousBlocks = Regex(
        "(?is)<\\s*(script|style|iframe|object|embed|form|input|link|meta)\\b[^>]*>.*?</\\s*\\1\\s*>",
    )
    private val dangerousSelfClosing = Regex(
        "(?is)<\\s*(script|style|iframe|object|embed|form|input|link|meta)\\b[^>]*>",
    )
    private val eventAttributes = Regex(
        "(?is)\\s+on[a-z]+\\s*=\\s*(?:\"[^\"]*\"|'[^']*'|[^\\s>]+)",
    )
    private val imageTag = Regex("(?is)<img\\b([^>]*)>")
    private val anchorTag = Regex("(?is)<a\\b([^>]*)>(.*?)</\\s*a\\s*>")

    fun safeUrl(raw: String, image: Boolean = false): String? {
        val value = raw.trim()
        if (value.isEmpty() || value.contains('\\') || value.any { it.code < 32 || it.code == 127 }) return null
        if (!image && value.startsWith("/") && !value.startsWith("//")) return value
        return runCatching {
            val uri = URI(value)
            if (uri.scheme.equals("https", ignoreCase = true) && !uri.host.isNullOrBlank()) value else null
        }.getOrNull()
    }

    fun safeAccent(raw: String): String? =
        raw.trim().takeIf { Regex("^#[0-9a-fA-F]{6}$").matches(it) }

    private fun attribute(attributes: String, name: String): String {
        val match = Regex("(?is)(?:^|\\s)$name\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)'|([^\\s>]+))")
            .find(attributes)
        return match?.groups?.drop(1)?.firstOrNull { it?.value != null }?.value.orEmpty()
    }

    /**
     * Sanitizes either authoring field before native Markdown composition.
     * Raw Markdown may contain the same HTML subset as body_html, so it must
     * pass through this filter too; link destinations are checked again by the
     * renderer's URL policy.
     */
    fun markdownToSafeMarkdown(raw: String): String = htmlToMarkdown(raw)

    /**
     * Converts only the safe formatting subset to Markdown. Unknown tags are
     * removed, unsafe destinations lose their link/image, and CSS is ignored;
     * native templates own layout instead of accepting arbitrary CSS.
     */
    fun htmlToMarkdown(raw: String): String {
        var value = dangerousBlocks.replace(raw, "")
        value = dangerousSelfClosing.replace(value, "")
        value = eventAttributes.replace(value, "")
        value = imageTag.replace(value) { match ->
            val attrs = match.groupValues[1]
            val src = safeUrl(attribute(attrs, "src"), image = true)
            if (src == null) "" else "![${attribute(attrs, "alt")}]($src)"
        }
        value = anchorTag.replace(value) { match ->
            val attrs = match.groupValues[1]
            val label = match.groupValues[2]
            val href = safeUrl(attribute(attrs, "href"))
            if (href == null) label else "[$label]($href)"
        }
        val replacements = listOf(
            Regex("(?is)</?\\s*(strong|b)\\s*>") to "**",
            Regex("(?is)</?\\s*(em|i)\\s*>") to "*",
            Regex("(?is)<\\s*(h2|h3|h4)\\s*>") to "\n## ",
            Regex("(?is)</\\s*(h2|h3|h4)\\s*>") to "\n",
            Regex("(?is)<\\s*li\\s*>") to "\n- ",
            Regex("(?is)<\\s*br\\s*/?\\s*>") to "\n",
            Regex("(?is)</?\\s*(p|div|blockquote|ul|ol|pre|code|span|hr)\\b[^>]*>") to "\n",
        )
        replacements.forEach { (regex, replacement) -> value = regex.replace(value, replacement) }
        value = Regex("(?s)<[^>]*>").replace(value, "")
        return value
            .replace("&amp;", "&")
            .replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace("&quot;", "\"")
            .replace("&#39;", "'")
            .lines()
            .joinToString("\n") { it.trim() }
            .replace(Regex("\\n{3,}"), "\n\n")
            .trim()
    }
}
