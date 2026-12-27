package bd.info.bsdc.app.feature.feed

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.paging.Pager
import androidx.paging.PagingConfig
import androidx.paging.PagingData
import androidx.paging.PagingSource
import androidx.paging.PagingState
import androidx.paging.compose.LazyPagingItems
import androidx.paging.compose.collectAsLazyPagingItems
import bd.info.bsdc.app.core.model.FeedPost
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.Flow

/** A cursor page independent of Paging's load-parameter types. */
data class CursorPage<T : Any>(val items: List<T>, val nextCursor: String? = null)

/**
 * Paging 3 adapter for cursor APIs. Refresh always asks for page one; append
 * uses the previous page's cursor. Prepend is rejected because the feed's
 * timestamp ordering cannot safely prepend an arbitrary page.
 */
class CursorPagingSource<T : Any>(
    private val loader: suspend (cursor: String?) -> CursorPage<T>,
) : PagingSource<String, T>() {
    /** This cursor feed always refreshes from its first page. */
    override fun getRefreshKey(state: PagingState<String, T>): String? = null

    override suspend fun load(params: LoadParams<String>): LoadResult<String, T> {
        if (params is LoadParams.Prepend) {
            return LoadResult.Error(UnsupportedOperationException("Feed pages are append-only"))
        }
        val cursor = when (params) {
            is LoadParams.Refresh -> null
            is LoadParams.Append -> params.key.takeIf { it.isNotBlank() }
            is LoadParams.Prepend -> null
        }
        return try {
            val page = loader(cursor)
            LoadResult.Page(
                data = page.items,
                prevKey = null,
                nextKey = page.nextCursor,
            )
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Throwable) {
            LoadResult.Error(error)
        }
    }
}

/** Exposes the paging stream without requiring a Compose collector. */
fun createFeedPagerFlow(
    repository: FeedRepository,
    tab: FeedTab,
    viewerUid: String?,
): Flow<PagingData<FeedPost>> = createFeedPager(repository, tab, viewerUid).flow

/**
 * Creates a Paging 3 pager for remote feed pages. Room's bounded offline snapshot belongs to
 * the cache-aware [FeedScreen] path: feeding that snapshot to Paging would append page one again
 * on a continuation or turn an offline load into a false end-of-feed result.
 */
fun createFeedPager(
    repository: FeedRepository,
    tab: FeedTab,
    viewerUid: String?,
): Pager<String, FeedPost> = Pager(
    config = PagingConfig(
        pageSize = FeedPagination.PAGE_SIZE,
        initialLoadSize = FeedPagination.PAGE_SIZE,
        enablePlaceholders = false,
    ),
    pagingSourceFactory = {
        CursorPagingSource<FeedPost> { cursor ->
            val bundle = repository.loadFeed(tab = tab, viewerUid = viewerUid, before = cursor)
            if (bundle.isFromOfflineCache) {
                throw IllegalStateException("Offline cache is not a remote cursor page")
            }
            CursorPage(items = bundle.posts, nextCursor = bundle.nextCursor)
        }
    },
)

/** Compose collector for screens migrating from manual append state to Paging 3. */
@Composable
fun rememberFeedPagingItems(
    repository: FeedRepository,
    tab: FeedTab,
    viewerUid: String?,
): LazyPagingItems<FeedPost> {
    val pager = remember(repository, tab, viewerUid) { createFeedPager(repository, tab, viewerUid) }
    return pager.flow.collectAsLazyPagingItems()
}
