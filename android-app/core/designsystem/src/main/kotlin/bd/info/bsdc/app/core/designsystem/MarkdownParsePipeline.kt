package bd.info.bsdc.app.core.designsystem

import androidx.compose.runtime.Immutable
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.flow.mapLatest
import kotlinx.coroutines.withContext
import kotlin.coroutines.CoroutineContext

@Immutable
data class MarkdownParseRequest(
    val source: String,
    val revision: Long = 0L,
)

@Immutable
data class MarkdownParseResult(
    val ast: MarkdownAst,
    val metrics: MarkdownDocumentMetrics,
) {
    val revision: Long get() = ast.revision
}

/**
 * Debounced, latest-wins Markdown analysis.
 *
 * Parsing and metrics run on [dispatcher]. [mapLatest] cancels superseded work, so a slow parse
 * for revision N cannot publish over revision N+1. Callers choose the upstream scheduler; this
 * class does not own a global coroutine scope.
 */
class MarkdownParsePipeline(
    private val debounceMs: Long = 250L,
    private val dispatcher: CoroutineContext = kotlinx.coroutines.Dispatchers.Default,
) {
    init {
        require(debounceMs >= 0L) { "Debounce must be non-negative" }
    }

    fun parse(source: String, revision: Long = 0L): MarkdownParseResult {
        val ast = MarkdownEditorAstParser.parse(source, revision)
        return MarkdownParseResult(
            ast = ast,
            metrics = MarkdownEditorEngine.analyze(source),
        )
    }

    @OptIn(FlowPreview::class, ExperimentalCoroutinesApi::class)
    fun observe(updates: Flow<MarkdownParseRequest>): Flow<MarkdownParseResult> = updates
        .debounce(debounceMs)
        .mapLatest { request ->
            withContext(dispatcher) { parse(request.source, request.revision) }
        }
}
