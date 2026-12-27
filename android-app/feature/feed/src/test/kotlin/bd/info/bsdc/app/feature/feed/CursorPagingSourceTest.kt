package bd.info.bsdc.app.feature.feed

import androidx.paging.PagingSource.LoadParams
import androidx.paging.PagingSource.LoadResult
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class CursorPagingSourceTest {
    @Test
    fun `append forwards the cursor and exposes the next cursor`() = runTest {
        var received: String? = null
        val source = CursorPagingSource<String> { cursor ->
            received = cursor
            CursorPage(items = listOf("post"), nextCursor = "next")
        }

        val result = source.load(LoadParams.Append(key = "current", loadSize = 20, placeholdersEnabled = false))

        assertEquals("current", received)
        assertTrue(result is LoadResult.Page)
        assertEquals("next", (result as LoadResult.Page<String, String>).nextKey)
    }

    @Test
    fun `loader failure is an error instead of a terminal empty page`() = runTest {
        val source = CursorPagingSource<String> {
            throw IllegalStateException("offline")
        }

        val result = source.load(LoadParams.Append(key = "current", loadSize = 20, placeholdersEnabled = false))

        assertTrue(result is LoadResult.Error)
    }

    @Test
    fun `prepend is rejected instead of violating timestamp order`() = runTest {
        var called = false
        val source = CursorPagingSource<String> {
            called = true
            CursorPage(listOf("unexpected"))
        }

        val result = source.load(LoadParams.Prepend(key = "current", loadSize = 20, placeholdersEnabled = false))

        assertTrue(result is LoadResult.Error)
        assertTrue(!called)
    }
}
