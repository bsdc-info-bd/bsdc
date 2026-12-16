package bd.info.bsdc.app.core.designsystem

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight

/**
 * Lightweight deterministic 15-language syntax highlighter matching Web
 * `MarkdownView.tsx` (`typescript`, `javascript`, `php`, `python`, `dart`,
 * `java`, `kotlin`, `go`, `rust`, `sql`, `bash`, `json`, `xml`, `css`, `yaml`).
 */
internal object PostSyntaxHighlighter {
    val SUPPORTED_LANGUAGES: Set<String> = setOf(
        "typescript",
        "javascript",
        "php",
        "python",
        "dart",
        "java",
        "kotlin",
        "go",
        "rust",
        "sql",
        "bash",
        "json",
        "xml",
        "css",
        "yaml",
    )

    private val COLOR_DEFAULT = Color(0xFFE9F2ED)
    private val COLOR_KEYWORD = Color(0xFF6EE7B7)
    private val COLOR_STRING = Color(0xFFFDE68A)
    private val COLOR_COMMENT = Color(0xFF94A3B8)
    private val COLOR_NUMBER = Color(0xFF93C5FD)
    private val COLOR_TAG = Color(0xFFA7F3D0)

    private val KEYWORDS_BY_LANG: Map<String, Set<String>> = mapOf(
        "typescript" to setOf("const", "let", "var", "function", "return", "if", "else", "for", "while", "async", "await", "import", "export", "from", "type", "interface", "class", "extends", "implements", "new", "try", "catch", "throw", "true", "false", "null", "undefined", "readonly", "as"),
        "javascript" to setOf("const", "let", "var", "function", "return", "if", "else", "for", "while", "async", "await", "import", "export", "from", "class", "extends", "new", "try", "catch", "throw", "true", "false", "null", "undefined"),
        "kotlin" to setOf("val", "var", "fun", "class", "data", "sealed", "object", "interface", "enum", "return", "if", "else", "when", "for", "while", "suspend", "import", "package", "private", "internal", "public", "override", "true", "false", "null", "is", "in", "by"),
        "java" to setOf("public", "private", "protected", "class", "interface", "enum", "record", "static", "final", "void", "return", "if", "else", "for", "while", "switch", "case", "new", "try", "catch", "throw", "import", "package", "true", "false", "null"),
        "python" to setOf("def", "class", "return", "if", "elif", "else", "for", "while", "in", "import", "from", "as", "async", "await", "try", "except", "raise", "with", "pass", "lambda", "True", "False", "None", "and", "or", "not"),
        "php" to setOf("function", "class", "public", "private", "protected", "return", "if", "else", "elseif", "foreach", "for", "while", "echo", "new", "namespace", "use", "try", "catch", "true", "false", "null", "array"),
        "dart" to setOf("final", "const", "var", "void", "class", "extends", "implements", "mixin", "return", "if", "else", "for", "while", "async", "await", "import", "export", "late", "required", "true", "false", "null"),
        "go" to setOf("func", "package", "import", "type", "struct", "interface", "var", "const", "return", "if", "else", "for", "range", "switch", "case", "go", "defer", "chan", "select", "map", "true", "false", "nil"),
        "rust" to setOf("fn", "let", "mut", "pub", "struct", "enum", "impl", "trait", "match", "if", "else", "for", "while", "loop", "return", "use", "mod", "crate", "async", "await", "where", "true", "false", "Some", "None", "Ok", "Err"),
        "sql" to setOf("SELECT", "FROM", "WHERE", "INSERT", "INTO", "VALUES", "UPDATE", "SET", "DELETE", "CREATE", "TABLE", "FUNCTION", "RETURNS", "REPLACE", "ALTER", "DROP", "JOIN", "LEFT", "INNER", "ON", "ORDER", "BY", "GROUP", "LIMIT", "AND", "OR", "NOT", "NULL", "AS", "BEGIN", "END", "SECURITY", "DEFINER", "POLICY"),
        "bash" to setOf("if", "then", "else", "elif", "fi", "for", "do", "done", "while", "case", "esac", "function", "export", "local", "echo", "exit", "set", "return", "true", "false"),
        "json" to setOf("true", "false", "null"),
        "css" to setOf("display", "color", "background", "border", "padding", "margin", "grid", "flex", "var", "important", "media", "supports"),
        "yaml" to setOf("true", "false", "null", "yes", "no"),
        "xml" to emptySet(),
    )

    fun canonicalLanguage(raw: String): String = when (raw.trim().lowercase()) {
        "ts", "tsx", "typescript" -> "typescript"
        "js", "jsx", "mjs", "cjs", "javascript" -> "javascript"
        "kt", "kts", "kotlin" -> "kotlin"
        "java" -> "java"
        "py", "python" -> "python"
        "php" -> "php"
        "dart" -> "dart"
        "go", "golang" -> "go"
        "rs", "rust" -> "rust"
        "sql", "pgsql", "postgres", "postgresql" -> "sql"
        "sh", "zsh", "shell", "bash" -> "bash"
        "json", "jsonc" -> "json"
        "xml", "html", "svg", "xhtml" -> "xml"
        "css", "scss" -> "css"
        "yml", "yaml" -> "yaml"
        else -> ""
    }

    private val TOKEN_REGEX = Regex(
        """(//[^\n]*|#[^\n]*|--[^\n]*|/\*[\s\S]*?\*/|<!--[\s\S]*?-->|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|</?[a-zA-Z][a-zA-Z0-9:-]*|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b)""",
    )

    fun highlight(code: String, rawLanguage: String): AnnotatedString {
        val lang = canonicalLanguage(rawLanguage)
        if (lang.isEmpty() || code.length > 24_000) {
            return AnnotatedString(code, SpanStyle(color = COLOR_DEFAULT))
        }
        val keywords = KEYWORDS_BY_LANG[lang].orEmpty()
        val isSql = lang == "sql"
        val hashComments = lang in setOf("python", "bash", "yaml", "php")
        val dashComments = lang == "sql"

        return buildAnnotatedString {
            var cursor = 0
            for (match in TOKEN_REGEX.findAll(code)) {
                val range = match.range
                if (range.first > cursor) {
                    append(code.substring(cursor, range.first))
                }
                val token = match.value
                val style = when {
                    token.startsWith("//") || token.startsWith("/*") || token.startsWith("<!--") ->
                        SpanStyle(color = COLOR_COMMENT, fontStyle = FontStyle.Italic)
                    token.startsWith("#") && hashComments ->
                        SpanStyle(color = COLOR_COMMENT, fontStyle = FontStyle.Italic)
                    token.startsWith("--") && dashComments ->
                        SpanStyle(color = COLOR_COMMENT, fontStyle = FontStyle.Italic)
                    token.startsWith("\"") || token.startsWith("'") || token.startsWith("`") ->
                        SpanStyle(color = COLOR_STRING)
                    token.startsWith("<") && lang == "xml" ->
                        SpanStyle(color = COLOR_TAG, fontWeight = FontWeight.SemiBold)
                    token.first().isDigit() ->
                        SpanStyle(color = COLOR_NUMBER)
                    (if (isSql) token.uppercase() else token) in keywords ->
                        SpanStyle(color = COLOR_KEYWORD, fontWeight = FontWeight.SemiBold)
                    else -> null
                }
                if (style != null) {
                    pushStyle(style)
                    append(token)
                    pop()
                } else {
                    append(token)
                }
                cursor = range.last + 1
            }
            if (cursor < code.length) {
                append(code.substring(cursor))
            }
        }
    }
}
