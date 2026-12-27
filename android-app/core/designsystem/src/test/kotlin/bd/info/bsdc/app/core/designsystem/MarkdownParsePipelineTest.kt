package bd.info.bsdc.app.core.designsystem

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.take
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class MarkdownParsePipelineTest {
    @Test
    fun `debounce publishes only the latest source revision`() = runTest {
        val scheduler = testScheduler
        val pipeline = MarkdownParsePipeline(
            debounceMs = 100,
            dispatcher = StandardTestDispatcher(scheduler),
        )
        val results = mutableListOf<MarkdownParseResult>()
        val job = launch {
            pipeline.observe(
                flow {
                    emit(MarkdownParseRequest("first", revision = 1))
                    delay(50)
                    emit(MarkdownParseRequest("second", revision = 2))
                },
            ).take(1).collect { results += it }
        }

        advanceUntilIdle()
        job.join()

        assertEquals(1, results.size)
        assertEquals(2L, results.single().revision)
        assertEquals("second", results.single().ast.source)
    }

    @Test
    fun `metrics are calculated from the same source as the AST`() {
        val pipeline = MarkdownParsePipeline()
        val source = "one two\nthree"
        val result = pipeline.parse(source, revision = 9)

        assertEquals(9L, result.revision)
        assertEquals(source, result.ast.source)
        assertEquals(result.metrics.words, MarkdownEditorEngine.analyze(source).words)
    }
}
