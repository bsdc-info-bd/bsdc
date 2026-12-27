package bd.info.bsdc.app.feature.feed

import bd.info.bsdc.app.core.designsystem.SmartInputField
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.BookmarkRemove
import androidx.compose.material.icons.rounded.DeleteForever
import androidx.compose.material.icons.rounded.NotificationsActive
import androidx.compose.material.icons.rounded.NotificationsNone
import androidx.compose.material.icons.rounded.RestoreFromTrash
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material.icons.rounded.Tag
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import bd.info.bsdc.app.core.designsystem.BsdcBackButton
import bd.info.bsdc.app.core.designsystem.BsdcBadge
import bd.info.bsdc.app.core.designsystem.BsdcButton
import bd.info.bsdc.app.core.designsystem.BsdcCard
import bd.info.bsdc.app.core.designsystem.BsdcEmptyState
import bd.info.bsdc.app.core.designsystem.BsdcProgressRing3D
import bd.info.bsdc.app.core.designsystem.BsdcResponsiveContainer
import bd.info.bsdc.app.core.designsystem.BsdcSpatialCard3D
import bd.info.bsdc.app.core.designsystem.BsdcStatusBanner
import bd.info.bsdc.app.core.designsystem.BsdcThemeTokens
import bd.info.bsdc.app.core.designsystem.BsdcTone
import bd.info.bsdc.app.core.designsystem.BsdcVerifiedGlyph
import bd.info.bsdc.app.core.designsystem.bsdcTagTone
import bd.info.bsdc.app.core.model.AppLanguage
import bd.info.bsdc.app.core.model.FeedPost
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.launch
import java.time.Duration
import java.time.Instant

/**
 * Dedicated `/tag/:slug` feed screen matching Web `TagPage.tsx`.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TagFeedScreen(
    tagSlug: String,
    repository: FeedRepository,
    viewerUid: String?,
    language: AppLanguage,
    onBack: () -> Unit,
    onOpenPost: (FeedPost) -> Unit,
    onSignInRequired: () -> Unit,
    onOpenTag: (String) -> Unit = {},
    modifier: Modifier = Modifier,
) {
    val bn = language == AppLanguage.BN
    val cleanTag = tagSlug.trim().removePrefix("#").trim().lowercase()
    val tokens = BsdcThemeTokens.colors
    val tagFollows = remember(repository) { TagFollowRepository(repository.restClient) }
    var posts by remember { mutableStateOf<List<FeedPost>>(emptyList()) }
    var loading by remember { mutableStateOf(true) }
    var errorMsg by remember { mutableStateOf<String?>(null) }
    var followed by remember(cleanTag, viewerUid) { mutableStateOf(false) }
    var followBusy by remember(cleanTag, viewerUid) { mutableStateOf(false) }
    var followErrorMsg by remember(cleanTag, viewerUid) { mutableStateOf<String?>(null) }
    var nonce by remember { mutableIntStateOf(0) }
    // Latest and top are links in spirit: the sort is state here, but the two
    // pills are the whole control, exactly as the web's NavLink pair.
    var sort by remember { mutableStateOf(TagSort.LATEST) }
    // The tag explorer: one request feeds both the search box and the
    // recommended chips, the same rows the web's TagSearch widget ranks.
    var tags by remember { mutableStateOf<List<FeedTagRow>>(emptyList()) }
    var tagQuery by remember { mutableStateOf("") }
    val listState = rememberLazyListState()
    val paging = rememberFeedPagingState()
    val scope = rememberCoroutineScope()

    LaunchedEffect(cleanTag) {
        tags = repository.fetchTagsForExplorer()
    }

    // Never carry one member's follow state into another account or tag. Pull-to-refresh
    // also retries a failed private-state read; the public timeline remains usable alone.
    LaunchedEffect(cleanTag, viewerUid, nonce) {
        followed = false
        followErrorMsg = null
        val uid = viewerUid?.trim().orEmpty()
        if (uid.isEmpty()) return@LaunchedEffect
        runCatching { tagFollows.fetchState(uid, cleanTag) }
            .onSuccess { followed = it }
            .onFailure { followErrorMsg = it.message }
    }

    fun toggleFollow() {
        if (viewerUid.isNullOrBlank()) {
            onSignInRequired()
            return
        }
        if (followBusy) return
        followBusy = true
        followErrorMsg = null
        scope.launch {
            runCatching { tagFollows.toggle(cleanTag) }
                .onSuccess { followed = it }
                .onFailure { followErrorMsg = it.message }
            followBusy = false
        }
    }

    val needle = tagQuery.trim()
    val explorerRows = if (needle.isEmpty()) {
        // Recommendations: the count ranks them, the slug breaks a tie, the
        // page you are already on sits out - mirrors web rankTags with the
        // rail's own (freshness-free) query.
        tags.filter { it.slug != cleanTag }
            .sortedWith(compareByDescending<FeedTagRow> { it.postsCount }.thenBy { it.slug })
            .take(10)
    } else {
        val lower = needle.lowercase()
        tags.filter {
            it.slug.contains(lower) ||
                it.labelEn.lowercase().contains(lower) ||
                it.labelBn.contains(needle)
        }.take(8)
    }

    LaunchedEffect(cleanTag, nonce, sort) {
        loading = true
        paging.reset()
        runCatching { repository.fetchPostsByTag(cleanTag, sort = sort) }
            .onSuccess { page ->
                posts = page.posts
                paging.nextCursor = page.nextCursor
                paging.reachedEnd = page.nextCursor == null && page.posts.isNotEmpty()
                errorMsg = null
                page.posts.take(10).forEach { post ->
                    launch { repository.recordFeedImpression(post.id) }
                }
            }
            .onFailure { err -> errorMsg = err.message }
        loading = false
    }

    /** The next page of the tag timeline, appended below what is on screen. */
    suspend fun loadMore() {
        val cursor = paging.nextCursor ?: return
        if (paging.isLoadingMore || loading) return
        paging.isLoadingMore = true
        try {
            val page = repository.fetchPostsByTag(cleanTag, before = cursor, sort = sort)
            posts = FeedPagination.append(posts, page.posts)
            paging.nextCursor = page.nextCursor
            paging.reachedEnd = page.nextCursor == null && posts.isNotEmpty()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            paging.nextCursor = null
            paging.reachedEnd = posts.isNotEmpty()
            errorMsg = error.message
        } finally {
            paging.isLoadingMore = false
        }
    }

    // Same trigger as the main feed: measured against the list's own item count, so the footer row
    // and the error banner are accounted for instead of shifting the lead by however many there are.
    LaunchedEffect(listState, cleanTag, posts) {
        snapshotFlow {
            FeedPagination.shouldRequestNextPage(
                itemCount = listState.layoutInfo.totalItemsCount,
                lastVisibleIndex = listState.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: -1,
                hasNextPage = paging.nextCursor != null,
                isRequesting = paging.isLoadingMore,
            )
        }
            .distinctUntilChanged()
            .collect { shouldFetch ->
                if (shouldFetch) loadMore()
            }
    }

    Scaffold(
        modifier = modifier,
        topBar = {
            TopAppBar(
                navigationIcon = {
                    BsdcBackButton(onClick = onBack)
                },
                title = {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Icon(Icons.Rounded.Tag, contentDescription = null, tint = tokens.brandStrong)
                        Text("#$cleanTag", maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                },
            )
        },
    ) { padding ->
        // Caps the reading width on a tablet, a foldable's inner screen or a landscape phone.
        // Below 760dp - which is every phone held in portrait - widthIn(max) does nothing at all,
        // so these lists look exactly as they did on the device nearly everyone is holding.
        BsdcResponsiveContainer(
            maxWidth = 760.dp,
            modifier = Modifier
                .fillMaxSize()
                .padding(padding),
        ) {
            PullToRefreshBox(
                isRefreshing = loading,
                onRefresh = { nonce++ },
                // The Scaffold's inner padding is already applied by the responsive container
                // outside; applying it twice would inset the list by the status bar twice.
                modifier = Modifier.fillMaxSize(),
            ) {
                LazyColumn(
                    state = listState,
                    contentPadding = PaddingValues(16.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    // Sort pills and the tag explorer sit above the timeline:
                    // the sort is how the page is read, the explorer is how the
                    // reader leaves it for a neighbouring tag.
                    item(contentType = "tag-controls") {
                        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                TagSortPill(
                                    label = if (bn) "সর্বশেষ" else "Latest",
                                    selected = sort == TagSort.LATEST,
                                    onClick = { sort = TagSort.LATEST },
                                )
                                TagSortPill(
                                    label = if (bn) "জনপ্রিয়" else "Top",
                                    selected = sort == TagSort.TOP,
                                    onClick = { sort = TagSort.TOP },
                                )
                            }
                            BsdcButton(
                                label = when {
                                    viewerUid.isNullOrBlank() -> if (bn) "অনুসরণ করতে সাইন ইন করুন" else "Sign in to follow"
                                    followed -> if (bn) "অনুসরণ করা হচ্ছে" else "Following"
                                    else -> if (bn) "ট্যাগ অনুসরণ করুন" else "Follow tag"
                                },
                                onClick = ::toggleFollow,
                                busy = followBusy,
                                secondary = followed,
                                leadingIcon = if (followed) {
                                    Icons.Rounded.NotificationsActive
                                } else {
                                    Icons.Rounded.NotificationsNone
                                },
                                modifier = Modifier.fillMaxWidth(),
                            )
                            SmartInputField(
                                value = tagQuery,
                                onValueChange = { tagQuery = it },
                                label = { Text(if (bn) "ট্যাগ খুঁজুন" else "Search tags") },
                                leadingIcon = { Icon(Icons.Rounded.Search, contentDescription = null) },
                                singleLine = true,
                                modifier = Modifier.fillMaxWidth(),
                            )
                            if (needle.isNotEmpty() && explorerRows.isEmpty()) {
                                Text(
                                    text = if (bn) "মিলে যাওয়া কোনো ট্যাগ নেই" else "No tags match that.",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = tokens.mutedText,
                                )
                            }
                            if (explorerRows.isNotEmpty()) {
                                if (needle.isEmpty()) {
                                    Text(
                                        text = if (bn) "সুপারিশকৃত ট্যাগ" else "Recommended tags",
                                        style = MaterialTheme.typography.titleSmall
                                            .copy(fontWeight = FontWeight.SemiBold),
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                }
                                Row(
                                    modifier = Modifier.horizontalScroll(rememberScrollState()),
                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                ) {
                                    explorerRows.forEach { row ->
                                        Box(
                                            modifier = Modifier
                                                .clip(RoundedCornerShape(999.dp))
                                                .clickable { onOpenTag(row.slug) },
                                        ) {
                                            BsdcBadge(
                                                label = "#${explorerLabel(row, bn)}",
                                                tone = bsdcTagTone(row.slug),
                                            )
                                        }
                                    }
                                }
                            }
                        }
                    }
                    followErrorMsg?.let { msg ->
                        item {
                            BsdcStatusBanner(
                                title = if (bn) "ট্যাগ অনুসরণ হালনাগাদ ব্যর্থ" else "Could not update tag follow",
                                body = msg,
                                tone = BsdcTone.BAD,
                            )
                        }
                    }
                    errorMsg?.let { msg ->
                        item {
                            BsdcStatusBanner(
                                title = if (bn) "লোড ব্যর্থ" else "Could not load",
                                body = msg,
                                tone = BsdcTone.BAD,
                            )
                        }
                    }
                    if (!loading && posts.isEmpty()) {
                        item {
                            BsdcEmptyState(
                                icon = Icons.Rounded.Tag,
                                title = if (bn) "#$cleanTag ট্যাগে কোনো পোস্ট নেই" else "No posts tagged #$cleanTag",
                                subtitle = if (bn) "প্রথম পোস্টটি আপনিই লিখতে পারেন।" else "Be the first member to publish under this tag.",
                            )
                        }
                    }
                    items(posts, key = { it.id }) { post ->
                        BsdcSpatialCard3D(
                            modifier = Modifier
                                .animateItem()
                                .fillMaxWidth()
                                .clickable { onOpenPost(post) },
                        ) {
                            Column(
                                modifier = Modifier.padding(14.dp),
                                verticalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                Text(
                                    text = post.title.ifBlank { post.body.take(80) },
                                    style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold),
                                    maxLines = 2,
                                    overflow = TextOverflow.Ellipsis,
                                )
                                if (post.body.isNotBlank()) {
                                    Text(
                                        text = post.body,
                                        style = MaterialTheme.typography.bodySmall,
                                        color = tokens.mutedText,
                                        maxLines = 3,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                }
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    Row(
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(4.dp),
                                        modifier = Modifier.weight(1f, fill = false),
                                    ) {
                                        Text(
                                            text = post.author?.displayName.orEmpty().ifBlank { "BSDC" },
                                            style = MaterialTheme.typography.labelSmall,
                                            color = tokens.brandStrong,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                        )
                                        BsdcVerifiedGlyph(verifiedUntil = post.author?.verifiedUntil)
                                    }
                                    BsdcBadge(label = "#$cleanTag", tone = bsdcTagTone(cleanTag))
                                }
                            }
                        }
                    }

                    // Always composed and zero height when idle, exactly as in the main feed.
                    item(contentType = "paging-footer") {
                        FeedLoadMoreFooter(state = paging, language = language)
                    }
                }
            }
            // BsdcResponsiveContainer is a BoxScope, so the affordance floats over the
            // capped list without a wrapper Box around the screen.
            FeedScrollToTopButton(
                listState = listState,
                language = language,
                onScrollToTop = { scope.launch { listState.animateScrollToItem(0) } },
                modifier = Modifier
                    .align(Alignment.BottomEnd)
                    .padding(end = 16.dp, bottom = 18.dp),
            )
        }
    }
}

/**
 * Dedicated `/bookmarks` saved-posts screen matching Web `BookmarksPage.tsx`.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BookmarksScreen(
    viewerUid: String?,
    repository: FeedRepository,
    language: AppLanguage,
    onBack: () -> Unit,
    onOpenPost: (FeedPost) -> Unit,
    onSignInRequired: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val bn = language == AppLanguage.BN
    val tokens = BsdcThemeTokens.colors
    val scope = rememberCoroutineScope()
    var posts by remember { mutableStateOf<List<FeedPost>>(emptyList()) }
    var query by remember { mutableStateOf("") }
    var loading by remember { mutableStateOf(false) }
    var errorMsg by remember { mutableStateOf<String?>(null) }
    var nonce by remember { mutableIntStateOf(0) }

    val listState = rememberLazyListState()
    val paging = rememberFeedPagingState()

    LaunchedEffect(viewerUid, nonce) {
        if (viewerUid.isNullOrBlank()) return@LaunchedEffect
        loading = true
        paging.reset()
        runCatching { repository.fetchMyBookmarks(viewerUid) }
            .onSuccess { page ->
                posts = page.posts
                paging.nextCursor = page.nextCursor
                paging.reachedEnd = page.nextCursor == null && page.posts.isNotEmpty()
                errorMsg = null
            }
            .onFailure { errorMsg = it.message }
        loading = false
    }

    /**
     * The next page of the shelf.
     *
     * A filter narrows what is on screen but not what is saved, so this appends to `posts` and lets
     * the filter re-apply: paging the filtered list would ask the server for bookmarks matching a
     * query it has never seen.
     */
    suspend fun loadMore() {
        val uid = viewerUid
        if (uid.isNullOrBlank()) return
        val cursor = paging.nextCursor ?: return
        if (paging.isLoadingMore || loading) return
        paging.isLoadingMore = true
        try {
            val page = repository.fetchMyBookmarks(uid, before = cursor)
            posts = FeedPagination.append(posts, page.posts)
            paging.nextCursor = page.nextCursor
            paging.reachedEnd = page.nextCursor == null && posts.isNotEmpty()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            paging.nextCursor = null
            paging.reachedEnd = posts.isNotEmpty()
            errorMsg = error.message
        } finally {
            paging.isLoadingMore = false
        }
    }

    LaunchedEffect(listState, viewerUid, posts, query) {
        snapshotFlow {
            FeedPagination.shouldRequestNextPage(
                itemCount = listState.layoutInfo.totalItemsCount,
                lastVisibleIndex = listState.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: -1,
                hasNextPage = paging.nextCursor != null,
                isRequesting = paging.isLoadingMore,
            )
        }
            .distinctUntilChanged()
            .collect { shouldFetch ->
                if (shouldFetch) loadMore()
            }
    }

    val filtered = remember(posts, query) {
        val q = query.trim().lowercase()
        if (q.isEmpty()) posts
        else posts.filter {
            it.title.lowercase().contains(q) || it.body.lowercase().contains(q)
        }
    }

    Scaffold(
        modifier = modifier,
        topBar = {
            TopAppBar(
                navigationIcon = {
                    BsdcBackButton(onClick = onBack)
                },
                title = { Text(if (bn) "সংরক্ষিত পোস্ট" else "Bookmarks") },
            )
        },
    ) { padding ->
        if (viewerUid.isNullOrBlank()) {
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(padding)
                    .padding(24.dp),
                verticalArrangement = Arrangement.Center,
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                BsdcEmptyState(
                    icon = Icons.Rounded.BookmarkRemove,
                    title = if (bn) "সাইন ইন প্রয়োজন" else "Sign in required",
                    subtitle = if (bn) "আপনার সংরক্ষিত পোস্ট দেখতে সাইন ইন করুন।" else "Sign in to view your saved posts across devices.",
                )
                Spacer(Modifier.height(12.dp))
                BsdcButton(
                    label = if (bn) "সাইন ইন" else "Sign in",
                    onClick = onSignInRequired,
                )
            }
            return@Scaffold
        }

        // Caps the reading width on a tablet, a foldable's inner screen or a landscape phone.
        // Below 760dp - which is every phone held in portrait - widthIn(max) does nothing at all,
        // so these lists look exactly as they did on the device nearly everyone is holding.
        BsdcResponsiveContainer(
            maxWidth = 760.dp,
            modifier = Modifier
                .fillMaxSize()
                .padding(padding),
        ) {
            PullToRefreshBox(
                isRefreshing = loading,
                onRefresh = { nonce++ },
                // The Scaffold's inner padding is already applied by the responsive container
                // outside; applying it twice would inset the list by the status bar twice.
                modifier = Modifier.fillMaxSize(),
            ) {
                LazyColumn(
                    state = listState,
                    contentPadding = PaddingValues(16.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    item {
                        SmartInputField(
                            value = query,
                            onValueChange = { query = it },
                            singleLine = true,
                            label = { Text(if (bn) "বুকমার্ক খুঁজুন" else "Filter bookmarks") },
                            modifier = Modifier.fillMaxWidth(),
                        )
                    }
                    errorMsg?.let { msg ->
                        item {
                            BsdcStatusBanner(
                                title = if (bn) "লোড ব্যর্থ" else "Could not load",
                                body = msg,
                                tone = BsdcTone.BAD,
                            )
                        }
                    }
                    if (!loading && filtered.isEmpty()) {
                        item {
                            BsdcEmptyState(
                                icon = Icons.Rounded.BookmarkRemove,
                                title = if (bn) "কোনো সংরক্ষিত পোস্ট নেই" else "No saved posts yet",
                                subtitle = if (bn) "ফিড থেকে পছন্দের পোস্ট বুকমার্ক করে রাখুন।" else "Tap the bookmark icon on any post to save it here.",
                            )
                        }
                    }
                    items(filtered, key = { it.id }) { post ->
                        BsdcCard(
                            // Un-saving here removes the row: animate it so the member sees the
                            // consequence of the tap rather than a list that silently shortens.
                            modifier = Modifier
                                .animateItem()
                                .fillMaxWidth()
                                .clickable { onOpenPost(post) },
                        ) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                verticalAlignment = Alignment.Top,
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(
                                        text = post.title.ifBlank { post.body.take(80) },
                                        style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold),
                                        maxLines = 2,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                    if (post.body.isNotBlank()) {
                                        Text(
                                            text = post.body,
                                            style = MaterialTheme.typography.bodySmall,
                                            color = tokens.mutedText,
                                            maxLines = 2,
                                            overflow = TextOverflow.Ellipsis,
                                        )
                                    }
                                }
                                IconButton(
                                    onClick = {
                                        scope.launch {
                                            runCatching { repository.toggleBookmark(post) }
                                                .onSuccess { saved ->
                                                    if (!saved) posts = posts.filterNot { it.id == post.id }
                                                }
                                        }
                                    },
                                ) {
                                    Icon(
                                        Icons.Rounded.BookmarkRemove,
                                        contentDescription = if (bn) "বুকমার্ক সরান" else "Remove bookmark",
                                    )
                                }
                            }
                        }
                    }

                    // Always composed and zero height when idle, exactly as in the main feed.
                    item(contentType = "paging-footer") {
                        FeedLoadMoreFooter(state = paging, language = language)
                    }
                }
            }
            // BsdcResponsiveContainer is a BoxScope, so the affordance floats over the
            // capped list without a wrapper Box around the screen.
            FeedScrollToTopButton(
                listState = listState,
                language = language,
                onScrollToTop = { scope.launch { listState.animateScrollToItem(0) } },
                modifier = Modifier
                    .align(Alignment.BottomEnd)
                    .padding(end = 16.dp, bottom = 18.dp),
            )
        }
    }
}

/**
 * Dedicated `/trash` screen with 30-day recovery countdown ring (`BsdcProgressRing3D`),
 * 1-tap restore, and permanent-delete confirmation dialog matching Web `TrashPage.tsx`.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TrashScreen(
    viewerUid: String?,
    repository: FeedRepository,
    language: AppLanguage,
    onBack: () -> Unit,
    onSignInRequired: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val bn = language == AppLanguage.BN
    val tokens = BsdcThemeTokens.colors
    val scope = rememberCoroutineScope()
    var items by remember { mutableStateOf<List<FeedTrashItem>>(emptyList()) }
    var loading by remember { mutableStateOf(false) }
    var errorMsg by remember { mutableStateOf<String?>(null) }
    var pendingDelete by remember { mutableStateOf<FeedTrashItem?>(null) }
    var nonce by remember { mutableIntStateOf(0) }

    LaunchedEffect(viewerUid, nonce) {
        if (viewerUid.isNullOrBlank()) return@LaunchedEffect
        loading = true
        runCatching { repository.fetchTrash() }
            .onSuccess {
                items = it
                errorMsg = null
            }
            .onFailure { errorMsg = it.message }
        loading = false
    }

    Scaffold(
        modifier = modifier,
        topBar = {
            TopAppBar(
                navigationIcon = {
                    BsdcBackButton(onClick = onBack)
                },
                title = { Text(if (bn) "ট্র্যাশ (৩০ দিন)" else "Trash (30-day recovery)") },
            )
        },
    ) { padding ->
        if (viewerUid.isNullOrBlank()) {
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(padding)
                    .padding(24.dp),
                verticalArrangement = Arrangement.Center,
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                BsdcEmptyState(
                    icon = Icons.Rounded.DeleteForever,
                    title = if (bn) "সাইন ইন প্রয়োজন" else "Sign in required",
                    subtitle = if (bn) "মুছে ফেলা পোস্ট পুনরুদ্ধার করতে সাইন ইন করুন।" else "Sign in to review and restore deleted items.",
                )
                Spacer(Modifier.height(12.dp))
                BsdcButton(label = if (bn) "সাইন ইন" else "Sign in", onClick = onSignInRequired)
            }
            return@Scaffold
        }

        // Caps the reading width on a tablet, a foldable's inner screen or a landscape phone.
        // Below 760dp - which is every phone held in portrait - widthIn(max) does nothing at all,
        // so these lists look exactly as they did on the device nearly everyone is holding.
        BsdcResponsiveContainer(
            maxWidth = 760.dp,
            modifier = Modifier
                .fillMaxSize()
                .padding(padding),
        ) {
            PullToRefreshBox(
                isRefreshing = loading,
                onRefresh = { nonce++ },
                // The Scaffold's inner padding is already applied by the responsive container
                // outside; applying it twice would inset the list by the status bar twice.
                modifier = Modifier.fillMaxSize(),
            ) {
                LazyColumn(
                    contentPadding = PaddingValues(16.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    errorMsg?.let { msg ->
                        item {
                            BsdcStatusBanner(
                                title = if (bn) "লোড ব্যর্থ" else "Could not load",
                                body = msg,
                                tone = BsdcTone.BAD,
                            )
                        }
                    }
                    if (!loading && items.isEmpty()) {
                        item {
                            BsdcEmptyState(
                                icon = Icons.Rounded.RestoreFromTrash,
                                title = if (bn) "ট্র্যাশ খালি" else "Trash is empty",
                                subtitle = if (bn) "মুছে ফেলা পোস্ট ও মন্তব্য ৩০ দিন এখানে সংরক্ষিত থাকে।" else "Deleted posts and comments stay recoverable here for 30 days.",
                            )
                        }
                    }
                    items(items, key = { "${it.kind}:${it.id}" }) { entry ->
                        val daysLeft = remember(entry.expiresAt) {
                            runCatching {
                                val exp = Instant.parse(entry.expiresAt)
                                Duration.between(Instant.now(), exp).toDays().coerceIn(0L, 30L).toInt()
                            }.getOrDefault(0)
                        }
                        val fraction = (daysLeft / 30f).coerceIn(0f, 1f)

                        BsdcCard(
                            modifier = Modifier
                                .animateItem()
                                .fillMaxWidth(),
                        ) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(12.dp),
                            ) {
                                BsdcProgressRing3D(
                                    progress = fraction,
                                    size = 48.dp,
                                    label = "${daysLeft}d",
                                )
                                Column(
                                    modifier = Modifier.weight(1f),
                                    verticalArrangement = Arrangement.spacedBy(4.dp),
                                ) {
                                    BsdcBadge(
                                        label = if (entry.kind == "comment") {
                                            if (bn) "মন্তব্য" else "Comment"
                                        } else {
                                            if (bn) "পোস্ট" else "Post"
                                        },
                                        tone = if (daysLeft <= 5) BsdcTone.WARN else BsdcTone.INFO,
                                    )
                                    Text(
                                        text = entry.title.ifBlank { entry.preview.ifBlank { entry.id } },
                                        style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.SemiBold),
                                        maxLines = 2,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                    Text(
                                        text = if (bn) "বাকি $daysLeft দিন" else "$daysLeft day(s) left to restore",
                                        style = MaterialTheme.typography.bodySmall,
                                        color = tokens.mutedText,
                                    )
                                }
                                if (entry.restorable) {
                                    IconButton(
                                        onClick = {
                                            scope.launch {
                                                runCatching { repository.restoreTrashItem(entry) }
                                                    .onSuccess { items = items.filterNot { it.id == entry.id } }
                                                    .onFailure { errorMsg = it.message }
                                            }
                                        },
                                    ) {
                                        Icon(
                                            Icons.Rounded.RestoreFromTrash,
                                            contentDescription = if (bn) "পুনরুদ্ধার" else "Restore",
                                            tint = tokens.brandStrong,
                                        )
                                    }
                                }
                                IconButton(onClick = { pendingDelete = entry }) {
                                    Icon(
                                        Icons.Rounded.DeleteForever,
                                        contentDescription = if (bn) "স্থায়ীভাবে মুছুন" else "Delete forever",
                                        tint = MaterialTheme.colorScheme.error,
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    pendingDelete?.let { target ->
        AlertDialog(
            onDismissRequest = { pendingDelete = null },
            title = { Text(if (bn) "স্থায়ীভাবে মুছবেন?" else "Delete permanently?") },
            text = {
                Text(
                    if (bn) "এটি আর পুনরুদ্ধার করা যাবে না।"
                    else "This item will be permanently removed and cannot be recovered.",
                )
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        pendingDelete = null
                        scope.launch {
                            runCatching { repository.deleteTrashItemForever(target) }
                                .onSuccess { items = items.filterNot { it.id == target.id } }
                                .onFailure { errorMsg = it.message }
                        }
                    },
                ) {
                    Text(
                        if (bn) "স্থায়ীভাবে মুছুন" else "Delete forever",
                        color = MaterialTheme.colorScheme.error,
                    )
                }
            },
            dismissButton = {
                TextButton(onClick = { pendingDelete = null }) {
                    Text(if (bn) "বাতিল" else "Cancel")
                }
            },
        )
    }
}

/** The reader's label for a tag row: their language first, then the other, then the slug. */
private fun explorerLabel(row: FeedTagRow, bn: Boolean): String = when {
    bn && row.labelBn.isNotBlank() -> row.labelBn
    row.labelEn.isNotBlank() -> row.labelEn
    row.labelBn.isNotBlank() -> row.labelBn
    else -> row.slug
}

/**
 * One of the two sort pills under a tag's title. A pill rather than a menu:
 * there are exactly two orders, and both are visible at once, which is the
 * same contract the web's NavLink pair keeps.
 */
@Composable
private fun TagSortPill(
    label: String,
    selected: Boolean,
    onClick: () -> Unit,
) {
    val tokens = BsdcThemeTokens.colors
    Surface(
        onClick = onClick,
        shape = RoundedCornerShape(999.dp),
        color = if (selected) tokens.brandSoft else tokens.surfaceElevated,
        border = BorderStroke(1.dp, if (selected) tokens.brandStrong else tokens.border),
    ) {
        Text(
            text = label,
            modifier = Modifier.padding(horizontal = 14.dp, vertical = 7.dp),
            style = MaterialTheme.typography.labelMedium.copy(
                fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium,
            ),
            color = if (selected) tokens.brandStrong else tokens.mutedText,
        )
    }
}
