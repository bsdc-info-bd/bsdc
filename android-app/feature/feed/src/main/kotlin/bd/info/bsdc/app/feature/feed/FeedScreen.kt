package bd.info.bsdc.app.feature.feed

import bd.info.bsdc.app.core.designsystem.SmartInputField
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Block
import androidx.compose.material.icons.rounded.Bookmark
import androidx.compose.material.icons.rounded.BookmarkBorder
import androidx.compose.material.icons.rounded.PushPin
import androidx.compose.material.icons.rounded.ChatBubbleOutline
import androidx.compose.material.icons.rounded.CloudOff
import androidx.compose.material.icons.rounded.ContentCopy
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.Edit
import androidx.compose.material.icons.rounded.Flag
import androidx.compose.material.icons.rounded.MoreHoriz
import androidx.compose.material.icons.rounded.PersonAdd
import androidx.compose.material.icons.rounded.RestoreFromTrash
import androidx.compose.material.icons.rounded.Share
import androidx.compose.material.icons.rounded.VisibilityOff
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import bd.info.bsdc.app.core.common.BanglaDigitFormatter
import bd.info.bsdc.app.core.designsystem.BsdcActionSheetItem
import bd.info.bsdc.app.core.designsystem.BsdcBadge
import bd.info.bsdc.app.core.designsystem.BsdcButton
import bd.info.bsdc.app.core.designsystem.BsdcCard
import bd.info.bsdc.app.core.designsystem.BsdcConfirmDialog
import bd.info.bsdc.app.core.designsystem.BsdcEmptyState
import bd.info.bsdc.app.core.designsystem.BsdcIconPillButton
import bd.info.bsdc.app.core.designsystem.BsdcMotionSpecs
import bd.info.bsdc.app.core.designsystem.BsdcResponsiveContainer
import bd.info.bsdc.app.core.designsystem.BsdcThemeTokens
import bd.info.bsdc.app.core.designsystem.BsdcTone
import bd.info.bsdc.app.core.designsystem.BsdcVerifiedGlyph
import bd.info.bsdc.app.core.designsystem.BsdcCodeSnippetBlock
import bd.info.bsdc.app.core.designsystem.bsdcShimmerPlaceholder
import bd.info.bsdc.app.core.designsystem.bsdcTagTone
import bd.info.bsdc.app.core.designsystem.markdownExcerpt
import bd.info.bsdc.app.core.media.BsdcAdSlot
import bd.info.bsdc.app.core.media.BsdcBillboardSlot
import bd.info.bsdc.app.core.media.rememberBsdcBillboardPageKey
import bd.info.bsdc.app.core.media.BsdcAvatar
import bd.info.bsdc.app.core.media.BsdcImgbbImage
import bd.info.bsdc.app.core.media.BsdcMediaLightboxDialog
import bd.info.bsdc.app.core.media.BsdcMobileBillboardBanners
import bd.info.bsdc.app.core.media.feedBillboardPlacements
import bd.info.bsdc.app.core.model.AdPlacement
import bd.info.bsdc.app.core.model.BillboardPlacement
import bd.info.bsdc.app.core.model.AppLanguage
import bd.info.bsdc.app.core.model.FeedPost
import bd.info.bsdc.app.core.model.PollOptionModel
import bd.info.bsdc.app.core.model.PostKind
import bd.info.bsdc.app.core.model.ReactionKind
import coil3.ImageLoader
import coil3.request.ImageRequest
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.launch

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun FeedScreen(
    repository: FeedRepository,
    imageLoader: ImageLoader,
    viewerUid: String?,
    /** Server-verified admin/owner, from the app shell's role resolution. */
    viewerIsAdmin: Boolean = false,
    language: AppLanguage,
    onOpenPost: (FeedPost) -> Unit,
    onOpenTrashChanged: ((Boolean) -> Unit)? = null,
    onOpenProfile: (String) -> Unit = {},
    onOpenExternal: (String) -> Unit = {},
    onEditPost: ((String) -> Unit)? = null,
    onOpenTag: ((String) -> Unit)? = null,
    suggestionRails: List<FeedSuggestionRailData> = emptyList(),
    onOpenSuggestion: (String) -> Unit = {},
    modifier: Modifier = Modifier,
) {
    val tokens = BsdcThemeTokens.colors
    val context = LocalContext.current
    val isCompact = LocalConfiguration.current.screenWidthDp < 600
    val billboardPlacements = feedBillboardPlacements(isCompact)
    val haptic = LocalHapticFeedback.current
    val scope = rememberCoroutineScope()
    val bn = language == AppLanguage.BN
    val listState = rememberLazyListState()

    var selectedTab by remember { mutableStateOf(FeedTab.FOR_YOU) }
    val billboardPageKey = rememberBsdcBillboardPageKey(selectedTab.name)
    var isLoading by remember { mutableStateOf(true) }
    var isRefreshing by remember { mutableStateOf(false) }
    var posts by remember { mutableStateOf<List<FeedPost>>(emptyList()) }
    var reasonsByPostId by remember { mutableStateOf<Map<String, List<String>>>(emptyMap()) }
    val interactionViewModel: FeedInteractionViewModel = viewModel(
        key = "feed-interactions:${viewerUid.orEmpty()}",
    )
    val interactionOverrides by interactionViewModel.uiState.collectAsStateWithLifecycle(
        initialValue = emptyMap(),
    )
    val interactionLikeCounts by interactionViewModel.likeCounts.collectAsStateWithLifecycle(
        initialValue = emptyMap(),
    )
    val pollVoteLocalChoice = remember { mutableStateMapOf<String, String>() }
    val hiddenPostIds = remember { mutableStateMapOf<String, Boolean>() }
    val revealedSensitiveIds = remember { mutableStateMapOf<String, Boolean>() }
    // Offline-cache notice, feedback toast and the "N new posts" pill. Seventeen interactions
    // write this and one small strip reads it: keeping the state in a holder means a bookmark
    // tap recomposes FeedStatusStrip, not the whole body and every visible post card.
    val status = rememberFeedStatusState()
    // Cursor, in-flight flag and end-of-feed for the next page. Same shape as the status strip:
    // the body writes these, only the footer row reads them.
    val paging = rememberFeedPagingState()
    // The comment each card quotes, fetched once for the whole page of posts -
    // mirrors web's useTopComments: one request, not one per card.
    var topComments by remember { mutableStateOf<Map<String, FeedTopComment>>(emptyMap()) }

    var lightboxData by remember { mutableStateOf<Pair<String, String>?>(null) }
    var actionSheetPost by remember { mutableStateOf<FeedPost?>(null) }
    var pinSheetPost by remember { mutableStateOf<FeedPost?>(null) }
    var pinBusy by remember { mutableStateOf(false) }
    var trashConfirmPost by remember { mutableStateOf<FeedPost?>(null) }
    var reportTargetPost by remember { mutableStateOf<FeedPost?>(null) }
    var trashSheetOpen by remember { mutableStateOf(false) }
    var trashItems by remember { mutableStateOf<List<FeedTrashItem>>(emptyList()) }
    var trashLoading by remember { mutableStateOf(false) }

    // Reliable layered Back button behavior across Feed sheets, dialogs, and sub-tabs.
    BackHandler(
        enabled = lightboxData != null ||
            trashConfirmPost != null ||
            actionSheetPost != null ||
            reportTargetPost != null ||
            trashSheetOpen ||
            selectedTab != FeedTab.FOR_YOU,
    ) {
        when {
            lightboxData != null -> lightboxData = null
            trashConfirmPost != null -> trashConfirmPost = null
            actionSheetPost != null -> actionSheetPost = null
            reportTargetPost != null -> reportTargetPost = null
            trashSheetOpen -> {
                trashSheetOpen = false
                onOpenTrashChanged?.invoke(false)
            }
            selectedTab != FeedTab.FOR_YOU -> selectedTab = FeedTab.FOR_YOU
        }
    }

    /** Mirrors the ViewModel's displayed counts into the existing feed/ranking model. */
    fun reconcileDisplayedLikes() {
        val counts = interactionViewModel.likeCounts.value
        if (counts.isEmpty()) return
        val updated = posts.map { post ->
            counts[post.id]?.let { likes ->
                if (likes == post.likes) post else post.copy(likes = likes)
            } ?: post
        }
        if (updated != posts) posts = updated
    }

    fun applyOptimisticReaction(post: FeedPost, kind: ReactionKind) {
        if (viewerUid == null) {
            status.message = if (bn) {
                "রিঅ্যাক্ট করতে সাইন ইন করুন।"
            } else {
                "Sign in to react to community posts."
            }
            return
        }
        val prevState = interactionViewModel.displayedInteraction(post.id) ?: PostInteractionState()
        val prevLikes = interactionViewModel.displayedLikes(post.id)
            ?: posts.firstOrNull { it.id == post.id }?.likes
            ?: post.likes
        val token = interactionViewModel.beginReaction(
            postId = post.id,
            confirmed = prevState,
            confirmedLikes = prevLikes,
            kind = kind,
        )
        reconcileDisplayedLikes()
        scope.launch {
            runCatching { repository.setPostReaction(post.id, kind) }
                .onSuccess { result ->
                    val summary = runCatching {
                        repository.fetchPostReactionSummary(post.id)
                    }.getOrNull()
                    interactionViewModel.completeReactionSet(
                        postId = post.id,
                        token = token,
                        serverReactions = summary?.viewerReactions ?: result.viewerReactions,
                        serverLikes = summary?.total ?: result.total,
                        serverCounts = summary?.counts,
                    )
                }
                .onFailure {
                    // A stale failure must not roll back a newer tap or replace its error state.
                    val rolledBack = interactionViewModel.rollbackReaction(post.id, token)
                    if (rolledBack) {
                        status.message = it.message ?: if (bn) {
                            "রিঅ্যাকশন আপডেট করা যায়নি।"
                        } else {
                            "Could not update reaction."
                        }
                    }
                }
        }
    }

    fun applyOptimisticBookmark(post: FeedPost) {
        if (viewerUid == null) {
            status.message = if (bn) {
                "বুকমার্ক করতে সাইন ইন করুন।"
            } else {
                "Sign in to bookmark posts offline."
            }
            return
        }
        val prev = interactionViewModel.displayedInteraction(post.id) ?: PostInteractionState()
        val confirmedLikes = interactionViewModel.displayedLikes(post.id)
            ?: posts.firstOrNull { it.id == post.id }?.likes
            ?: post.likes
        val optimisticSaved = !prev.bookmarked
        val token = interactionViewModel.beginBookmark(
            postId = post.id,
            confirmed = prev,
            confirmedLikes = confirmedLikes,
        )
        reconcileDisplayedLikes()
        status.message = if (optimisticSaved) {
            if (bn) "অফলাইন বুকমার্কে সংরক্ষিত হয়েছে।" else "Saved to bookmarks."
        } else {
            if (bn) "বুকমার্ক থেকে সরানো হয়েছে।" else "Removed from bookmarks."
        }
        scope.launch {
            runCatching { repository.toggleBookmark(post) }
                .onSuccess { saved ->
                    interactionViewModel.completeBookmark(post.id, token, saved)
                }
                .onFailure {
                    val rolledBack = interactionViewModel.rollbackBookmark(post.id, token)
                    if (rolledBack) {
                        status.message = it.message ?: if (bn) {
                            "বুকমার্ক আপডেট ব্যর্থ হয়েছে।"
                        } else {
                            "Bookmark update failed."
                        }
                    }
                }
        }
    }

    fun sharePost(post: FeedPost) {
        val shareUrl = "https://bsdc.info.bd/p/${post.slug.ifBlank { post.id }}"
        val shareIntent = Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_SUBJECT, post.title)
            putExtra(Intent.EXTRA_TEXT, "${post.title}\n\n$shareUrl")
        }
        context.startActivity(Intent.createChooser(shareIntent, if (bn) "পোস্ট শেয়ার করুন" else "Share BSDC post"))
        scope.launch { repository.recordShare(post.id, "native") }
    }

    fun copyPostLink(post: FeedPost) {
        val shareUrl = "https://bsdc.info.bd/p/${post.slug.ifBlank { post.id }}"
        val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
        cm?.setPrimaryClip(ClipData.newPlainText("BSDC post link", shareUrl))
        status.message = if (bn) "পোস্টের লিংক কপি হয়েছে।" else "Post link copied to clipboard."
    }

    suspend fun load(tab: FeedTab, refreshMode: Boolean) {
        if (refreshMode) isRefreshing = true else isLoading = true
        // Clear the previous page one's cursor before awaiting, so the trigger cannot start a
        // continuation for the tab being replaced while this load is still in flight.
        paging.reset()
        val bundle = repository.loadFeed(tab = tab, viewerUid = viewerUid)
        posts = bundle.posts
        reasonsByPostId = bundle.reasonsByPostId
        // A page-one snapshot is authoritative. Invalidate older requests before merging it;
        // resetAll retains token counters so their late responses cannot reuse a new token.
        interactionViewModel.resetAll()
        bundle.posts.forEach { post ->
            interactionViewModel.syncInteraction(
                postId = post.id,
                confirmed = bundle.interactions[post.id] ?: PostInteractionState(),
                confirmedLikes = post.likes,
            )
        }
        reconcileDisplayedLikes()
        status.fromCache = bundle.isFromOfflineCache
        paging.nextCursor = bundle.nextCursor
        // An offline page is the cache, not the end of the feed: saying "you are all caught up"
        // over 45 cached rows would be a lie the member cannot check.
        paging.reachedEnd = !bundle.isFromOfflineCache &&
            bundle.nextCursor == null &&
            bundle.posts.isNotEmpty()
        paging.isLoadingMore = false
        isLoading = false
        isRefreshing = false
    }

    /**
     * The next page, appended below what is already on screen.
     *
     * A repeated id is not a cosmetic fault here: `items(key = { it.id })` throws on a duplicate,
     * so the merge goes through [FeedPagination.append]. The flag is cleared in a `finally`
     * because the trigger effect restarts when the tab changes and cancels whatever is in flight -
     * a flag left set by a cancelled page would end pagination for the session.
     */
    suspend fun loadMore(tab: FeedTab) {
        val cursor = paging.nextCursor ?: return
        if (paging.isLoadingMore) return
        // Page one is being fetched or replaced: appending to a list that is about to be swapped
        // would leave a stale page under a fresh one.
        if (isLoading || isRefreshing) return
        paging.isLoadingMore = true
        try {
            val bundle = repository.loadFeed(tab = tab, viewerUid = viewerUid, before = cursor)
            status.fromCache = bundle.isFromOfflineCache
            if (bundle.isFromOfflineCache) {
                // Room has no remote continuation cursor. Keep the posts already on screen and
                // require a refresh for another network attempt instead of appending page one again.
                status.message = if (bn) {
                    "অফলাইনে আরও পোস্ট লোড করা যায়নি। রিফ্রেশ করে আবার চেষ্টা করুন।"
                } else {
                    "More posts are unavailable offline. Pull to refresh to retry."
                }
                paging.nextCursor = null
                paging.reachedEnd = false
                return
            }
            val previousPostIds = posts.mapTo(mutableSetOf<String>()) { it.id }
            posts = FeedPagination.append(posts, bundle.posts)
            reasonsByPostId = reasonsByPostId + bundle.reasonsByPostId
            bundle.posts.forEach { post ->
                // Append pages normally contain new rows. Also merge an explicit interaction
                // update for an existing row, but never replace its pending optimistic value.
                if (post.id !in previousPostIds || bundle.interactions.containsKey(post.id)) {
                    interactionViewModel.syncInteraction(
                        postId = post.id,
                        confirmed = bundle.interactions[post.id]
                            ?: interactionViewModel.displayedInteraction(post.id)
                            ?: PostInteractionState(),
                        confirmedLikes = post.likes,
                    )
                }
            }
            reconcileDisplayedLikes()
            paging.nextCursor = bundle.nextCursor
            paging.reachedEnd = !bundle.isFromOfflineCache &&
                bundle.nextCursor == null &&
                posts.isNotEmpty()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            // A failed request is not proof that the feed ended. Keep the posts already on screen
            // and require a refresh before trying another continuation.
            paging.nextCursor = null
            paging.reachedEnd = false
            status.message = error.message ?: if (bn) {
                "আরও পোস্ট লোড করা যায়নি।"
            } else {
                "Could not load more posts."
            }
        } finally {
            paging.isLoadingMore = false
        }
    }

    LaunchedEffect(posts) {
        val ids = posts.take(40).map { it.id }
        topComments = if (ids.isEmpty()) emptyMap() else repository.fetchTopComments(ids)
    }

    // Only the currently keyed ViewModel may mirror counts into posts. An old account's
    // in-flight callback can settle its own ViewModel without touching the new feed.
    LaunchedEffect(interactionViewModel, interactionLikeCounts) {
        reconcileDisplayedLikes()
    }

    LaunchedEffect(selectedTab, viewerUid) {
        // Do not show one viewer's or tab's interaction state while the next snapshot loads.
        interactionViewModel.resetAll()
        load(selectedTab, refreshMode = false)
    }

    BsdcResponsiveContainer(
        maxWidth = 760.dp,
        modifier = modifier.fillMaxSize(),
    ) {
        Column(modifier = Modifier.fillMaxSize()) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .horizontalScroll(rememberScrollState())
                .padding(horizontal = 14.dp, vertical = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            FeedTab.entries.forEach { tab ->
                val isSelected = selectedTab == tab
                FilterChip(
                    selected = isSelected,
                    onClick = {
                        haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                        if (isSelected) {
                            scope.launch { listState.animateScrollToItem(0) }
                        } else {
                            selectedTab = tab
                            scope.launch { listState.scrollToItem(0) }
                        }
                    },
                    shape = RoundedCornerShape(999.dp),
                    colors = FilterChipDefaults.filterChipColors(
                        selectedContainerColor = MaterialTheme.colorScheme.primary,
                        selectedLabelColor = MaterialTheme.colorScheme.onPrimary,
                        containerColor = MaterialTheme.colorScheme.surfaceVariant,
                    ),
                    border = FilterChipDefaults.filterChipBorder(
                        enabled = true,
                        selected = isSelected,
                        borderColor = tokens.border,
                        selectedBorderColor = MaterialTheme.colorScheme.primary,
                    ),
                    label = {
                        Text(
                            text = if (language == AppLanguage.BN) tab.labelBn else tab.labelEn,
                            fontWeight = if (isSelected) FontWeight.Bold else FontWeight.Medium,
                        )
                    },
                )
            }
            if (viewerUid != null) {
                FilterChip(
                    selected = trashSheetOpen,
                    onClick = {
                        haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                        trashSheetOpen = true
                        onOpenTrashChanged?.invoke(true)
                        scope.launch {
                            trashLoading = true
                            trashItems = runCatching { repository.fetchTrash() }.getOrDefault(emptyList())
                            trashLoading = false
                        }
                    },
                    shape = RoundedCornerShape(999.dp),
                    leadingIcon = {
                        Icon(
                            imageVector = Icons.Rounded.DeleteOutline,
                            contentDescription = null,
                            modifier = Modifier.size(16.dp),
                        )
                    },
                    label = { Text(if (language == AppLanguage.BN) "ট্র্যাশ" else "Trash") },
                )
            }
        }

        FeedStatusStrip(
            state = status,
            language = language,
        )

        BsdcMobileBillboardBanners(
            supabase = repository.restClient,
            imageLoader = imageLoader,
            language = language,
            onOpenExternal = onOpenExternal,
            path = "/",
            pageKey = billboardPageKey,
            tags = posts.firstOrNull()?.tags.orEmpty(),
            includePull = BillboardPlacement.MOBILE_PULL in billboardPlacements,
            includePopup = BillboardPlacement.MOBILE_POPUP in billboardPlacements,
            includeSlide = BillboardPlacement.MOBILE_SLIDE in billboardPlacements,
        )

        PullToRefreshBox(
            isRefreshing = isRefreshing,
            onRefresh = { scope.launch { load(selectedTab, refreshMode = true) } },
            modifier = Modifier.fillMaxSize(),
        ) {
            val hiddenCount = hiddenPostIds.size
            val visiblePosts = remember(posts, hiddenCount) {
                // Admin pins lead the feed in strict rank order (1 -> 2 -> 3),
                // ahead of every ranked position; the rest keep the cover-led
                // order. Mirrors the web feed's orderFeedWithPinned.
                orderPinnedFirst(
                    FeedCoverRanking.coverLed(posts.filter { hiddenPostIds[it.id] != true }),
                )
            }

            // Which post index a suggestion rail renders *after*. Empty when the shell hands in no
            // rails (the default) or the page is too short, so the feed is byte-for-byte unchanged
            // until suggestions are wired. Rails ride inside the post item rather than becoming their
            // own list item, so a rail never shifts a post's index and the impression, prefetch and
            // pagination maths over `visiblePosts` stays exact.
            val railAfterPost = remember(visiblePosts.size, suggestionRails.size) {
                FeedSuggestionsPolicy.railIndexByPostIndex(visiblePosts.size, suggestionRails.size)
            }

            // Which posts this viewer has already been recorded as seeing, and which have been seen
            // but not written yet because the list is still moving. Both live beside the collectors
            // that read them rather than inside the loaded branch: the collectors watch the list
            // whatever is on screen, and a remember inside the branch would be forgotten every time
            // the feed went back to loading - re-sending impressions for posts already counted.
            val sentImpressions = remember { mutableSetOf<String>() }
            val pendingImpressions = remember { mutableStateListOf<String>() }

            // Warm the image cache with the pictures just below the viewport, so a fling paints a
            // decoded image instead of an empty 216dp frame. The scroll position is read inside
            // snapshotFlow and never during composition: reading it in the body would recompose
            // the feed on every scroll event, which is the opposite of the point.
            LaunchedEffect(listState, visiblePosts) {
                val warmed = HashSet<String>()
                snapshotFlow {
                    FeedImagePrefetchPolicy.urlsToWarm(
                        posts = visiblePosts,
                        firstVisibleIndex = listState.firstVisibleItemIndex,
                        visibleCount = listState.layoutInfo.visibleItemsInfo.size,
                    )
                }
                    .distinctUntilChanged()
                    .collect { urls ->
                        urls.forEach { url ->
                            if (warmed.add(url)) {
                                imageLoader.enqueue(ImageRequest.Builder(context).data(url).build())
                            }
                        }
                    }
            }

            // Record what the member actually looked at, once the list has stopped moving.
            //
            // This used to be a LaunchedEffect inside the item, so every card entering composition
            // fired its own RPC: a fling sent a dozen writes a second, each one taking time from
            // the frames being drawn, and each one marking as "seen" a post that had crossed the
            // edge of the screen for a few pixels. Both the dropped frames and the polluted
            // feed_seen came from the same line. The decision is now in FeedImpressionPolicy and
            // the scroll state is read inside snapshotFlow, never during composition.
            LaunchedEffect(listState, visiblePosts) {
                snapshotFlow {
                    val info = listState.layoutInfo
                    val top = info.viewportStartOffset + info.beforeContentPadding
                    val bottom = info.viewportEndOffset - info.afterContentPadding
                    info.visibleItemsInfo.mapNotNull { item ->
                        if (item.index < 0 || item.index >= visiblePosts.size) return@mapNotNull null
                        if (!FeedImpressionPolicy.isSubstantiallyVisible(
                                itemStart = item.offset,
                                itemSize = item.size,
                                viewportStart = top,
                                viewportEnd = bottom,
                            )
                        ) {
                            return@mapNotNull null
                        }
                        visiblePosts[item.index].id
                    }
                }
                    .distinctUntilChanged()
                    .collect { seen ->
                        val fresh = seen.filter { sentImpressions.add(it) }
                        if (fresh.isEmpty()) return@collect
                        if (FeedImpressionPolicy.shouldSendImmediately(listState.isScrollInProgress)) {
                            fresh.forEach { repository.recordFeedImpression(it) }
                        } else {
                            pendingImpressions.addAll(fresh)
                        }
                    }
            }

            // Write the queue once the list settles, in bounded batches, so a long fling produces a
            // handful of writes after it stops instead of one per card while it runs.
            LaunchedEffect(listState) {
                snapshotFlow {
                    FeedImpressionPolicy.shouldFlush(listState.isScrollInProgress, pendingImpressions.size)
                }
                    .distinctUntilChanged()
                    .collect { ready ->
                        if (!ready) return@collect
                        delay(FeedImpressionPolicy.SETTLE_DELAY)
                        // The member may have started scrolling again during the pause.
                        if (listState.isScrollInProgress || pendingImpressions.isEmpty()) return@collect
                        val batch = FeedImpressionPolicy.nextBatch(pendingImpressions.toList())
                        repeat(batch.size) {
                            if (pendingImpressions.isNotEmpty()) pendingImpressions.removeAt(0)
                        }
                        batch.forEach { repository.recordFeedImpression(it) }
                    }
            }

            // Start the next page before the member reaches the end, so the spinner is never what
            // they scroll into. Keyed on the visible list as well as the scroll state: without it
            // the flow would keep the pre-append item count and page straight through the feed.
            // Both numbers come from layoutInfo, read inside snapshotFlow and never in composition.
            LaunchedEffect(listState, selectedTab, visiblePosts) {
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
                        if (shouldFetch) loadMore(selectedTab)
                    }
            }

            when {
                isLoading && visiblePosts.isEmpty() -> {
                    LazyColumn(
                        contentPadding = PaddingValues(16.dp),
                        verticalArrangement = Arrangement.spacedBy(14.dp),
                    ) {
                        items(4, contentType = { "skeleton" }) {
                            FeedPostSkeletonCard()
                        }
                    }
                }

                visiblePosts.isEmpty() -> {
                    Box(
                        modifier = Modifier
                            .fillMaxSize()
                            .padding(24.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        BsdcEmptyState(
                            icon = Icons.Rounded.CloudOff,
                            title = if (language == AppLanguage.BN) {
                                "এই মুহূর্তে কোনো পোস্ট নেই"
                            } else {
                                "No posts match this stream yet"
                            },
                            subtitle = if (language == AppLanguage.BN) {
                                "অন্য ট্যাব দেখুন অথবা নিচে টেনে রিফ্রেশ করুন।"
                            } else {
                                "Switch tabs above or pull down to sync the latest community posts."
                            },
                            actionLabel = if (language == AppLanguage.BN) "রিফ্রেশ করুন" else "Refresh feed",
                            onAction = { scope.launch { load(selectedTab, refreshMode = true) } },
                        )
                    }
                }

                else -> {
                    LazyColumn(
                        state = listState,
                        contentPadding = PaddingValues(start = 14.dp, end = 14.dp, top = 8.dp, bottom = 20.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        itemsIndexed(
                            items = visiblePosts,
                            key = { _, item -> item.id },
                            contentType = { _, item -> item.kind },
                        ) { index, post ->
                            val state = interactionOverrides[post.id] ?: PostInteractionState()
                            val chosenPollOption = pollVoteLocalChoice[post.id]
                            val isFirstFeedAd =
                                index == 3 || (visiblePosts.size in 1..3 && index == visiblePosts.lastIndex)
                            val isRecurringFeedAd = index > 3 && (index - 3) % 8 == 0
                            val showFeedAdAfter = isFirstFeedAd || isRecurringFeedAd
                            val feedAdSlotIndex = if (isFirstFeedAd) 0 else (index - 3) / 8
                            if (index == 0 && BillboardPlacement.FEED_FIRST in billboardPlacements) {
                                BsdcBillboardSlot(
                                    placement = BillboardPlacement.FEED_FIRST,
                                    supabase = repository.restClient,
                                    imageLoader = imageLoader,
                                    language = language,
                                    path = "/",
                                    pageKey = billboardPageKey,
                                    tags = post.tags,
                                    onOpenExternal = onOpenExternal,
                                )
                                Spacer(Modifier.height(12.dp))
                            }
                            // Right-rail inventory is consumed only in the wide
                            // allocation; compact phones use mobile_pull instead.
                            if (index == 0 && BillboardPlacement.SIDEBAR_RIGHT_1 in billboardPlacements) {
                                BsdcBillboardSlot(
                                    placement = BillboardPlacement.SIDEBAR_RIGHT_1,
                                    supabase = repository.restClient,
                                    imageLoader = imageLoader,
                                    language = language,
                                    path = "/",
                                    pageKey = billboardPageKey,
                                    tags = post.tags,
                                    onOpenExternal = onOpenExternal,
                                )
                                Spacer(Modifier.height(12.dp))
                            }
                            if (index == 0 && BillboardPlacement.SIDEBAR_RIGHT_2 in billboardPlacements) {
                                BsdcBillboardSlot(
                                    placement = BillboardPlacement.SIDEBAR_RIGHT_2,
                                    supabase = repository.restClient,
                                    imageLoader = imageLoader,
                                    language = language,
                                    path = "/",
                                    pageKey = billboardPageKey,
                                    tags = post.tags,
                                    onOpenExternal = onOpenExternal,
                                )
                                Spacer(Modifier.height(12.dp))
                            }
                            FeedPostCard(
                                // Hiding a post, tapping "new posts", or a re-rank all move rows.
                                // Placement animation shows that as movement instead of a repaint,
                                // matching the discover and notifications lists.
                                modifier = Modifier.animateItem(),
                                post = post,
                                featured = index == 0,
                                interaction = state,
                                rankingReasons = reasonsByPostId[post.id].orEmpty(),
                                topComment = topComments[post.id],
                                selectedPollOptionId = chosenPollOption,
                                sensitiveRevealed = revealedSensitiveIds[post.id] == true,
                                isOwner = viewerUid != null && viewerUid == post.author?.uid,
                                imageLoader = imageLoader,
                                language = language,
                                onRevealSensitive = { revealedSensitiveIds[post.id] = true },
                                onOpenPost = { onOpenPost(post) },
                                onOpenImageLightbox = { url -> lightboxData = url to post.title },
                                onToggleReaction = { kind -> applyOptimisticReaction(post, kind) },
                                onDoubleTapReact = {
                                    if (state.reactionKinds.isEmpty()) {
                                        applyOptimisticReaction(post, ReactionKind.SUPPORT)
                                    }
                                },
                                onToggleBookmark = { applyOptimisticBookmark(post) },
                                onVotePoll = { optionId ->
                                    if (viewerUid == null) {
                                        status.message = if (bn) {
                                            "ভোট দিতে সাইন ইন করুন।"
                                        } else {
                                            "Sign in to cast your poll vote."
                                        }
                                        return@FeedPostCard
                                    }
                                    val prevChoice = pollVoteLocalChoice[post.id]
                                    if (prevChoice == optionId) return@FeedPostCard
                                    pollVoteLocalChoice[post.id] = optionId
                                    posts = posts.map { item ->
                                        if (item.id != post.id) {
                                            item
                                        } else {
                                            item.copy(
                                                poll = item.poll.map { opt ->
                                                    when (opt.id) {
                                                        optionId -> opt.copy(votes = opt.votes + 1)
                                                        prevChoice -> opt.copy(votes = (opt.votes - 1).coerceAtLeast(0))
                                                        else -> opt
                                                    }
                                                },
                                            )
                                        }
                                    }
                                    scope.launch {
                                        runCatching { repository.castPollVote(post.id, optionId) }
                                            .onSuccess {
                                                val fresh = repository.fetchPostBySlugOrId(post.id)
                                                if (fresh != null) {
                                                    posts = posts.map { if (it.id == post.id) fresh else it }
                                                }
                                            }
                                            .onFailure {
                                                if (prevChoice != null) {
                                                    pollVoteLocalChoice[post.id] = prevChoice
                                                } else {
                                                    pollVoteLocalChoice.remove(post.id)
                                                }
                                                status.message = it.message ?: "Poll vote could not be recorded."
                                            }
                                    }
                                },
                                onShare = { sharePost(post) },
                                onOpenMoreSheet = { actionSheetPost = post },
                                onEditPost = if (viewerUid != null && viewerUid == post.author?.uid && onEditPost != null) {
                                    { onEditPost(post.id) }
                                } else {
                                    null
                                },
                                onOpenTag = onOpenTag,
                                onOpenAuthorProfile = {
                                    val target = post.author?.username?.takeIf { it.isNotBlank() }
                                        ?: post.author?.uid.orEmpty()
                                    if (target.isNotBlank()) onOpenProfile(target)
                                },
                            )
                            if (index == 1 && BillboardPlacement.FEED_SECOND in billboardPlacements) {
                                Spacer(Modifier.height(12.dp))
                                BsdcBillboardSlot(
                                    placement = BillboardPlacement.FEED_SECOND,
                                    supabase = repository.restClient,
                                    imageLoader = imageLoader,
                                    language = language,
                                    path = "/",
                                    pageKey = billboardPageKey,
                                    tags = post.tags,
                                    onOpenExternal = onOpenExternal,
                                )
                            }
                            if (showFeedAdAfter && feedAdSlotIndex < 3) {
                                Spacer(Modifier.height(12.dp))
                                BsdcAdSlot(
                                    placement = AdPlacement.FEED,
                                    supabase = repository.restClient,
                                    imageLoader = imageLoader,
                                    language = language,
                                    contentLanguage = post.language,
                                    topic = post.tags.firstOrNull(),
                                    topics = post.tags,
                                    slotIndex = feedAdSlotIndex,
                                    slotContext = "android_feed",
                                    pageKey = "feed",
                                    onOpenExternal = onOpenExternal,
                                )
                            }
                            // A suggestion rail rides after this post when the policy placed one here.
                            // Inside the same item, so the post's index - and every collector keyed on
                            // it - is untouched.
                            val railHere = railAfterPost[index]
                            if (railHere != null && railHere < suggestionRails.size) {
                                Spacer(Modifier.height(12.dp))
                                FeedSuggestionRail(
                                    rail = suggestionRails[railHere],
                                    language = language,
                                    imageLoader = imageLoader,
                                    onOpenSuggestion = onOpenSuggestion,
                                )
                            }
                        }

                        // Always composed and zero height when idle, so paging never changes the
                        // list's item structure and the body never reads the paging state to decide
                        // whether to emit it.
                        item(contentType = "paging-footer") {
                            FeedLoadMoreFooter(state = paging, language = language)
                        }
                    }
                }
            }
        }
        }

        // Rides the responsive container's BoxScope, so it floats over the list without a wrapper
        // Box around 250 lines of feed. Tapping the selected tab already jumps to the top; this is
        // the affordance a member can actually see.
        FeedScrollToTopButton(
            listState = listState,
            language = language,
            onScrollToTop = { scope.launch { listState.animateScrollToItem(0) } },
            modifier = Modifier
                .align(Alignment.BottomEnd)
                .padding(end = 16.dp, bottom = 18.dp),
        )
    }

    lightboxData?.let { (url, caption) ->
        BsdcMediaLightboxDialog(
            fullUrl = url,
            caption = caption,
            imageLoader = imageLoader,
            onDismiss = { lightboxData = null },
        )
    }

    // Modern Material 3 Post Actions bottom sheet (Edit post, Save, Copy link, Share, Follow, Trash, Report).
    actionSheetPost?.let { target ->
        val isOwner = viewerUid != null && viewerUid == target.author?.uid
        val isSaved = interactionViewModel.displayedInteraction(target.id)?.bookmarked == true
        ModalBottomSheet(
            onDismissRequest = { actionSheetPost = null },
            containerColor = MaterialTheme.colorScheme.surface,
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .navigationBarsPadding()
                    .padding(horizontal = 16.dp)
                    .padding(bottom = 18.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Text(
                    text = target.title.ifBlank { if (bn) "পোস্ট অপশন" else "Post actions" },
                    style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold),
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
                )
                if (isOwner && onEditPost != null) {
                    BsdcActionSheetItem(
                        label = if (bn) "পোস্ট সম্পাদনা করুন" else "Edit post",
                        subtitle = if (bn) "শিরোনাম, লেখা, ট্যাগ বা ছবি পরিবর্তন করুন" else "Update title, body, tags, or photos",
                        icon = Icons.Rounded.Edit,
                        tone = BsdcTone.OK,
                        showChevron = true,
                        onClick = {
                            actionSheetPost = null
                            onEditPost(target.id)
                        },
                    )
                }
                // Admin-only pin management. The admin_pin_post RPC enforces
                // the role server-side; this gate is the UI half of the check.
                if (viewerIsAdmin) {
                    BsdcActionSheetItem(
                        label = if (bn) {
                            if (target.pinRank != null) "পিন ম্যানেজ করুন" else "পিন করুন"
                        } else {
                            if (target.pinRank != null) "Manage pin" else "Pin post"
                        },
                        subtitle = if (bn) {
                            "ফিডের একদম উপরে প্রায়োরিটি র‍্যাঙ্ক ১-৩"
                        } else {
                            "Lead the feed with priority rank 1-3"
                        },
                        icon = Icons.Rounded.PushPin,
                        tone = BsdcTone.INFO,
                        onClick = {
                            actionSheetPost = null
                            pinSheetPost = target
                        },
                    )
                }
                BsdcActionSheetItem(
                    label = if (isSaved) {
                        if (bn) "বুকমার্ক থেকে সরান" else "Remove bookmark"
                    } else {
                        if (bn) "বুকমার্ক করুন" else "Save post"
                    },
                    subtitle = if (bn) "অফলাইনে পড়ার জন্য সংরক্ষণ" else "Quick access anytime, even offline",
                    icon = if (isSaved) Icons.Rounded.Bookmark else Icons.Rounded.BookmarkBorder,
                    tone = if (isSaved) BsdcTone.OK else BsdcTone.NEUTRAL,
                    onClick = {
                        actionSheetPost = null
                        applyOptimisticBookmark(target)
                    },
                )
                BsdcActionSheetItem(
                    label = if (bn) "লিংক কপি করুন" else "Copy link",
                    subtitle = "bsdc.info.bd/p/${target.slug.ifBlank { target.id }}",
                    icon = Icons.Rounded.ContentCopy,
                    tone = BsdcTone.INFO,
                    onClick = {
                        actionSheetPost = null
                        copyPostLink(target)
                    },
                )
                BsdcActionSheetItem(
                    label = if (bn) "শেয়ার করুন" else "Share post",
                    icon = Icons.Rounded.Share,
                    tone = BsdcTone.NEUTRAL,
                    onClick = {
                        actionSheetPost = null
                        sharePost(target)
                    },
                )
                if (viewerUid != null && !isOwner && !target.author?.uid.isNullOrBlank()) {
                    BsdcActionSheetItem(
                        label = if (bn) "${target.author?.displayName ?: "লেখক"}-কে অনুসরণ করুন" else "Follow ${target.author?.displayName ?: "author"}",
                        icon = Icons.Rounded.PersonAdd,
                        tone = BsdcTone.OK,
                        onClick = {
                            actionSheetPost = null
                            val targetUid = target.author?.uid.orEmpty()
                            scope.launch {
                                runCatching { repository.followUser(viewerUid, targetUid) }
                                    .onSuccess {
                                        status.message = if (bn) {
                                            "${target.author?.displayName}-কে অনুসরণ করছেন।"
                                        } else {
                                            "Now following ${target.author?.displayName}."
                                        }
                                    }
                                    .onFailure { status.message = it.message ?: "Could not follow author." }
                            }
                        },
                    )
                }
                if (isOwner || (viewerUid != null && !target.author?.uid.isNullOrBlank())) {
                    HorizontalDivider(
                        color = tokens.border,
                        modifier = Modifier.padding(vertical = 6.dp, horizontal = 8.dp),
                    )
                }
                if (isOwner) {
                    BsdcActionSheetItem(
                        label = if (bn) "ট্র্যাশে সরান" else "Move to Trash",
                        subtitle = if (bn) "৩০ দিনের মধ্যে পুনরুদ্ধারযোগ্য" else "Recoverable for 30 days",
                        icon = Icons.Rounded.DeleteOutline,
                        tone = BsdcTone.BAD,
                        onClick = {
                            actionSheetPost = null
                            trashConfirmPost = target
                        },
                    )
                }
                if (viewerUid != null && !isOwner && !target.author?.uid.isNullOrBlank()) {
                    BsdcActionSheetItem(
                        label = if (bn) "লেখককে ব্লক করুন" else "Block author",
                        icon = Icons.Rounded.Block,
                        tone = BsdcTone.BAD,
                        onClick = {
                            actionSheetPost = null
                            val targetUid = target.author?.uid.orEmpty()
                            scope.launch {
                                runCatching { repository.blockUser(viewerUid, targetUid) }
                                    .onSuccess {
                                        posts.filter { it.author?.uid == targetUid }.forEach {
                                            hiddenPostIds[it.id] = true
                                        }
                                        status.message = if (bn) {
                                            "লেখক ব্লক করা হয়েছে এবং পোস্ট লুকানো হয়েছে।"
                                        } else {
                                            "Blocked author and hid their posts."
                                        }
                                    }
                                    .onFailure { status.message = it.message ?: "Could not block user." }
                            }
                        },
                    )
                    BsdcActionSheetItem(
                        label = if (bn) "পোস্ট রিপোর্ট করুন" else "Report post",
                        icon = Icons.Rounded.Flag,
                        tone = BsdcTone.BAD,
                        onClick = {
                            actionSheetPost = null
                            reportTargetPost = target
                        },
                    )
                }
            }
        }
    }

    // Admin pin dialog: assign rank 1-3 or unpin. The server enforces the
    // admin role, keeps one pin per rank and shifts colliding pins down; a
    // pin pushed past rank 3 is released. This sheet only presents the choice.
    pinSheetPost?.let { target ->
        ModalBottomSheet(
            onDismissRequest = { pinSheetPost = null },
            containerColor = MaterialTheme.colorScheme.surface,
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .navigationBarsPadding()
                    .padding(horizontal = 16.dp)
                    .padding(bottom = 18.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Text(
                    text = if (bn) "পিন র‍্যাঙ্ক বেছে নিন" else "Choose a pin rank",
                    style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold),
                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
                )
                for (rank in 1..3) {
                    val isCurrent = target.pinRank == rank
                    BsdcActionSheetItem(
                        label = if (bn) "র‍্যাঙ্ক $rank" else "Rank $rank",
                        subtitle = when {
                            isCurrent && bn -> "এই পোস্ট এখন এই র‍্যাঙ্কে আছে"
                            isCurrent -> "This post holds this rank"
                            else -> null
                        },
                        icon = Icons.Rounded.PushPin,
                        tone = if (isCurrent) BsdcTone.OK else BsdcTone.NEUTRAL,
                        onClick = {
                            if (pinBusy) return@BsdcActionSheetItem
                            pinBusy = true
                            scope.launch {
                                val ok = repository.setPostPin(target.id, rank)
                                pinBusy = false
                                pinSheetPost = null
                                status.message = if (ok) {
                                    if (bn) "র‍্যাঙ্ক $rank পিন হয়েছে।" else "Pinned at rank $rank."
                                } else {
                                    if (bn) "পিন আপডেট করা যায়নি।" else "Could not update the pin."
                                }
                                if (ok) load(selectedTab, refreshMode = true)
                            }
                        },
                    )
                }
                if (target.pinRank != null) {
                    BsdcActionSheetItem(
                        label = if (bn) "আনপিন করুন" else "Unpin",
                        icon = Icons.Rounded.PushPin,
                        tone = BsdcTone.BAD,
                        onClick = {
                            if (pinBusy) return@BsdcActionSheetItem
                            pinBusy = true
                            scope.launch {
                                val ok = repository.setPostPin(target.id, null)
                                pinBusy = false
                                pinSheetPost = null
                                status.message = if (ok) {
                                    if (bn) "পিন তুলে নেওয়া হয়েছে।" else "Unpinned."
                                } else {
                                    if (bn) "পিন আপডেট করা যায়নি।" else "Could not update the pin."
                                }
                                if (ok) load(selectedTab, refreshMode = true)
                            }
                        },
                    )
                }
            }
        }
    }

    trashConfirmPost?.let { target ->
        BsdcConfirmDialog(
            visible = true,
            title = if (bn) "পোস্ট ট্র্যাশে সরাবেন?" else "Move post to Trash?",
            message = if (bn) {
                "পোস্টটি ফিড থেকে সরে যাবে এবং ৩০ দিনের মধ্যে ট্র্যাশ বিন থেকে পুনরুদ্ধার করা যাবে।"
            } else {
                "This post will be hidden from the feed. You can restore it from Trash within 30 days."
            },
            confirmLabel = if (bn) "ট্র্যাশে সরান" else "Move to Trash",
            cancelLabel = if (bn) "বাতিল" else "Cancel",
            destructive = true,
            onDismiss = { trashConfirmPost = null },
            onConfirm = {
                trashConfirmPost = null
                hiddenPostIds[target.id] = true
                scope.launch {
                    runCatching { repository.movePostToTrash(target.id) }
                        .onSuccess {
                            status.message = if (bn) {
                                "পোস্ট ট্র্যাশে সরানো হয়েছে (৩০ দিনের মধ্যে পুনরুদ্ধারযোগ্য)।"
                            } else {
                                "Moved post to Trash (30-day recovery window)."
                            }
                        }
                        .onFailure {
                            hiddenPostIds.remove(target.id)
                            status.message = it.message ?: "Could not delete post."
                        }
                }
            },
        )
    }

    reportTargetPost?.let { target ->
        if (viewerUid != null) {
            ReportAbuseDialog(
                language = language,
                onDismiss = { reportTargetPost = null },
                onSubmit = { reason, details ->
                    scope.launch {
                        runCatching {
                            repository.submitReport(
                                reporterUid = viewerUid,
                                subjectType = "post",
                                subjectId = target.id,
                                reason = reason,
                                details = details,
                            )
                        }.onSuccess {
                            hiddenPostIds[target.id] = true
                            reportTargetPost = null
                            status.message = "Report submitted to BSDC moderators."
                        }.onFailure {
                            status.message = it.message ?: "Could not submit report."
                            reportTargetPost = null
                        }
                    }
                },
            )
        } else {
            reportTargetPost = null
            status.message = "Sign in to submit moderation reports."
        }
    }

    if (trashSheetOpen) {
        ModalBottomSheet(
            onDismissRequest = {
                trashSheetOpen = false
                onOpenTrashChanged?.invoke(false)
            },
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 20.dp, vertical = 8.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Text(
                    text = if (language == AppLanguage.BN) {
                        "ট্র্যাশ বিন (৩০ দিনের মধ্যে পুনরুদ্ধারযোগ্য)"
                    } else {
                        "Trash Bin (30-day recovery)"
                    },
                    style = MaterialTheme.typography.titleMedium,
                )
                if (trashLoading) {
                    LinearProgressIndicator(modifier = Modifier.fillMaxWidth())
                } else if (trashItems.isEmpty()) {
                    Text(
                        text = if (language == AppLanguage.BN) "ট্র্যাশ খালি।" else "Your Trash Bin is empty.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = tokens.mutedText,
                        modifier = Modifier.padding(bottom = 24.dp),
                    )
                } else {
                    trashItems.forEach { item ->
                        BsdcCard(modifier = Modifier.fillMaxWidth()) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                BsdcBadge(
                                    label = item.kind.uppercase(),
                                    tone = if (item.moderated) BsdcTone.BAD else BsdcTone.NEUTRAL,
                                )
                                if (item.restorable) {
                                    TextButton(
                                        onClick = {
                                            scope.launch {
                                                runCatching { repository.restoreTrashItem(item) }
                                                    .onSuccess {
                                                        trashItems = trashItems.filterNot { it.id == item.id }
                                                        load(selectedTab, refreshMode = true)
                                                    }
                                            }
                                        },
                                    ) {
                                        Icon(Icons.Rounded.RestoreFromTrash, contentDescription = null, modifier = Modifier.size(16.dp))
                                        Spacer(Modifier.width(4.dp))
                                        Text(if (language == AppLanguage.BN) "পুনরুদ্ধার" else "Restore")
                                    }
                                }
                            }
                            Text(
                                text = item.title.ifBlank { item.preview },
                                style = MaterialTheme.typography.titleMedium,
                                maxLines = 2,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                    Spacer(Modifier.height(20.dp))
                }
            }
        }
    }
}

@Composable
private fun FeedPostCard(
    modifier: Modifier = Modifier,
    post: FeedPost,
    featured: Boolean = false,
    interaction: PostInteractionState,
    rankingReasons: List<String>,
    /** The thread's opening comment, quoted under the tags when the feed has one. */
    topComment: FeedTopComment? = null,
    selectedPollOptionId: String?,
    sensitiveRevealed: Boolean,
    isOwner: Boolean,
    imageLoader: ImageLoader,
    language: AppLanguage,
    onRevealSensitive: () -> Unit,
    onOpenPost: () -> Unit,
    onOpenImageLightbox: (String) -> Unit,
    onToggleReaction: (ReactionKind) -> Unit,
    onDoubleTapReact: () -> Unit,
    onToggleBookmark: () -> Unit,
    onVotePoll: (String) -> Unit,
    onShare: () -> Unit,
    onOpenMoreSheet: () -> Unit,
    onEditPost: (() -> Unit)? = null,
    onOpenTag: ((String) -> Unit)? = null,
    onOpenAuthorProfile: () -> Unit,
) {
    val tokens = BsdcThemeTokens.colors
    val haptic = LocalHapticFeedback.current
    val bn = language == AppLanguage.BN
    var doubleTapBurstNonce by remember { mutableIntStateOf(0) }
    var doubleTapBurstKind by remember { mutableStateOf(ReactionKind.SUPPORT) }

    fun triggerDoubleTapBurst() {
        haptic.performHapticFeedback(HapticFeedbackType.LongPress)
        doubleTapBurstKind = interaction.reaction ?: ReactionKind.SUPPORT
        doubleTapBurstNonce += 1
        onDoubleTapReact()
    }

    Box(modifier = modifier.fillMaxWidth()) {
        BsdcCard(
            modifier = Modifier
                .fillMaxWidth()
                .pointerInput(post.id, interaction.reactionKinds) {
                    detectTapGestures(
                        onTap = { onOpenPost() },
                        onDoubleTap = { triggerDoubleTapBurst() },
                    )
                },
        ) {
            if (featured) {
                val leadImage = post.media.firstOrNull()?.url?.takeIf { it.isNotBlank() }
                    ?: post.coverUrl.takeIf { it.isNotBlank() }
                if (leadImage != null) {
                    BsdcImgbbImage(
                        fullUrl = leadImage,
                        thumbUrl = post.media.firstOrNull()?.thumbUrl?.takeIf { it.isNotBlank() } ?: leadImage,
                        contentDescription = post.media.firstOrNull()?.altText ?: post.title,
                        imageLoader = imageLoader,
                        modifier = Modifier.fillMaxWidth().aspectRatio(1000f / 420f),
                        cornerRadiusDp = 8,
                        onTapOpenLightbox = { onOpenImageLightbox(leadImage) },
                        onDoubleTap = { triggerDoubleTapBurst() },
                    )
                }
            }
            if (post.pinRank != null) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(top = 12.dp, start = 12.dp, end = 12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    Icon(
                        imageVector = Icons.Rounded.PushPin,
                        contentDescription = null,
                        tint = MaterialTheme.colorScheme.primary,
                        modifier = Modifier.size(14.dp),
                    )
                    Text(
                        text = if (bn) "পিন করা হয়েছে" else "Pinned",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.primary,
                    )
                }
            }
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                    modifier = Modifier
                        .weight(1f)
                        .clip(RoundedCornerShape(12.dp))
                        .clickable(enabled = post.author != null, onClick = onOpenAuthorProfile),
                ) {
                    BsdcAvatar(
                        avatarUrl = post.author?.avatarUrl.orEmpty(),
                        displayName = post.author?.displayName ?: "BSDC Member",
                        imageLoader = imageLoader,
                        size = if (featured) 32.dp else 42.dp,
                    )
                    Column {
                        // The check beside the name: a reader mid-scroll asks
                        // whether the author carries the mark, and the glyph
                        // answers from the expiry the approval wrote.
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(4.dp),
                        ) {
                            Text(
                                text = post.author?.displayName ?: "BSDC Member",
                                style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold),
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.weight(1f, fill = false),
                            )
                            BsdcVerifiedGlyph(verifiedUntil = post.author?.verifiedUntil)
                        }
                        val meta = buildString {
                            if (!post.author?.username.isNullOrBlank()) {
                                append("@${post.author?.username} · ")
                            }
                            if (featured && post.publishedAt.isNotBlank()) {
                                append("${post.publishedAt.take(10)} · ")
                            }
                            append(
                                if (bn) {
                                    "${BanglaDigitFormatter.formatCount(post.readingTime.toLong(), language)} মি. পাঠ"
                                } else {
                                    "${post.readingTime} min read"
                                },
                            )
                        }
                        Text(
                            text = meta,
                            style = MaterialTheme.typography.bodySmall,
                            color = tokens.mutedText,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        post.attribution()?.let { attribution ->
                            Text(
                                text = attribution.format(),
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.primary,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                }

                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(2.dp),
                ) {
                    if (post.kind != PostKind.POST) {
                        BsdcBadge(
                            label = post.kind.name,
                            tone = when (post.kind) {
                                PostKind.QUESTION -> BsdcTone.INFO
                                PostKind.POLL -> BsdcTone.WARN
                                PostKind.SNIPPET -> BsdcTone.OK
                                else -> BsdcTone.NEUTRAL
                            },
                        )
                    }
                    if (isOwner && onEditPost != null) {
                        BsdcIconPillButton(
                            icon = Icons.Rounded.Edit,
                            contentDescription = if (bn) "পোস্ট সম্পাদনা" else "Edit post",
                            onClick = onEditPost,
                            active = true,
                        )
                    }
                    IconButton(
                        onClick = {
                            haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                            onOpenMoreSheet()
                        },
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.MoreHoriz,
                            contentDescription = if (bn) "আরও অপশন" else "More actions",
                            tint = tokens.mutedText,
                        )
                    }
                }
            }

            if (post.isSensitive && !sensitiveRevealed) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(14.dp))
                        .background(tokens.surfaceElevated)
                        .border(1.dp, tokens.border, RoundedCornerShape(14.dp))
                        .padding(16.dp),
                ) {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            Icon(Icons.Rounded.VisibilityOff, contentDescription = null, tint = tokens.warn)
                            Text(
                                text = if (bn) {
                                    "সংবেদনশীল কন্টেন্ট সতর্কতা"
                                } else {
                                    "Sensitive content hidden by preference"
                                },
                                style = MaterialTheme.typography.titleMedium,
                            )
                        }
                        BsdcButton(
                            label = if (bn) "তবুও দেখুন" else "Reveal post",
                            onClick = onRevealSensitive,
                            secondary = true,
                        )
                    }
                }
            } else {
                if (post.title.isNotBlank()) {
                    Text(
                        text = post.title,
                        style = MaterialTheme.typography.titleLarge.copy(fontWeight = FontWeight.Bold),
                        maxLines = 3,
                        overflow = TextOverflow.Ellipsis,
                    )
                }

                // The fallback reads the body as prose: markers, fences and link
                // syntax are for the editor, not for a card in the feed.
                val previewText = post.excerpt.ifBlank { markdownExcerpt(post.body) }
                if (previewText.isNotBlank()) {
                    Text(
                        text = previewText,
                        style = MaterialTheme.typography.bodyMedium,
                        color = tokens.mutedText,
                        maxLines = 4,
                        overflow = TextOverflow.Ellipsis,
                    )
                }

                if (post.kind == PostKind.SNIPPET && post.code.isNotBlank()) {
                    BsdcCodeSnippetBlock(
                        code = post.code.lines().take(10).joinToString("\n"),
                        language = post.codeLanguage,
                    )
                }

                if (post.kind == PostKind.POLL && post.poll.isNotEmpty()) {
                    FeedPollWidget(
                        options = post.poll,
                        selectedOptionId = selectedPollOptionId,
                        language = language,
                        onVote = onVotePoll,
                    )
                }

                val primaryImage = post.media.firstOrNull()?.url?.takeIf { it.isNotBlank() }
                    ?: post.coverUrl.takeIf { it.isNotBlank() }
                if (primaryImage != null && !featured) {
                    val thumb = post.media.firstOrNull()?.thumbUrl?.takeIf { it.isNotBlank() } ?: primaryImage
                    BsdcImgbbImage(
                        fullUrl = primaryImage,
                        thumbUrl = thumb,
                        contentDescription = post.media.firstOrNull()?.altText ?: post.title,
                        imageLoader = imageLoader,
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(216.dp),
                        cornerRadiusDp = 16,
                        onTapOpenLightbox = { onOpenImageLightbox(primaryImage) },
                        onDoubleTap = { triggerDoubleTapBurst() },
                    )
                }
            }

            if (post.tags.isNotEmpty() || rankingReasons.isNotEmpty()) {
                Row(
                    modifier = Modifier.horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    rankingReasons.take(2).forEach { reason ->
                        BsdcBadge(label = reason, tone = BsdcTone.OK)
                    }
                    post.tags.take(4).forEach { tag ->
                        Box(
                            modifier = if (onOpenTag != null) {
                                Modifier
                                    .clip(RoundedCornerShape(999.dp))
                                    .clickable {
                                        haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                        onOpenTag(tag)
                                    }
                            } else {
                                Modifier
                            },
                        ) {
                            BsdcBadge(label = "#$tag", tone = bsdcTagTone(tag))
                        }
                    }
                }
            }

            // The thread's opening comment, quoted: the card shows there is a
            // conversation without becoming one. Present only when the page's
            // one request supplied it.
            topComment?.let { quoted ->
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(12.dp))
                        .background(tokens.surfaceElevated)
                        .padding(horizontal = 10.dp, vertical = 8.dp),
                ) {
                    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text(
                            text = if (bn) "শীর্ষ মন্তব্য" else "Top comment",
                            style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.SemiBold),
                            color = tokens.mutedText,
                        )
                        Row(
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            BsdcAvatar(
                                avatarUrl = quoted.authorAvatarUrl,
                                displayName = quoted.authorName,
                                imageLoader = imageLoader,
                                size = 20.dp,
                            )
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = quoted.authorName,
                                    style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.SemiBold),
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                                Text(
                                    text = quoted.body,
                                    style = MaterialTheme.typography.bodySmall,
                                    color = tokens.mutedText,
                                    maxLines = 2,
                                    overflow = TextOverflow.Ellipsis,
                                )
                            }
                            Text(
                                text = if (bn) "আলোচনা দেখুন" else "View thread",
                                style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.SemiBold),
                                color = tokens.brandStrong,
                                modifier = Modifier
                                    .clip(RoundedCornerShape(8.dp))
                                    .clickable { onOpenPost() }
                                    .padding(start = 6.dp, top = 4.dp, bottom = 4.dp),
                            )
                        }
                    }
                }
            }

            // Facebook-style overlapping mini glossy reaction orbs + live rolling counter.
            ReactionSummaryStrip(
                totalLikes = post.likes,
                totalComments = post.comments,
                activeReaction = interaction.reaction,
                activeReactions = interaction.reactionKinds,
                reactionCounts = interaction.reactionCounts,
                language = language,
                onOpenComments = onOpenPost,
            )

            HorizontalDivider(color = tokens.border.copy(alpha = 0.7f))

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                ReactionButtonWithDock(
                    activeReaction = interaction.reaction,
                    activeReactions = interaction.reactionKinds,
                    totalLikes = post.likes,
                    language = language,
                    showCount = false,
                    onSelectReaction = onToggleReaction,
                )

                BsdcIconPillButton(
                    icon = Icons.Rounded.ChatBubbleOutline,
                    contentDescription = if (bn) "মন্তব্য" else "Comments",
                    label = if (bn) "মন্তব্য" else "Comment",
                    onClick = onOpenPost,
                )

                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(2.dp),
                ) {
                    BsdcIconPillButton(
                        icon = if (interaction.bookmarked) {
                            Icons.Rounded.Bookmark
                        } else {
                            Icons.Rounded.BookmarkBorder
                        },
                        contentDescription = if (bn) "বুকমার্ক" else "Bookmark",
                        active = interaction.bookmarked,
                        onClick = onToggleBookmark,
                    )
                    BsdcIconPillButton(
                        icon = Icons.Rounded.Share,
                        contentDescription = if (bn) "শেয়ার" else "Share",
                        onClick = onShare,
                    )
                }
            }
        }

        // Joyful double-tap glossy heart / emoji burst floating cleanly over the card!
        DoubleTapReactionBurstOverlay(
            burstNonce = doubleTapBurstNonce,
            kind = doubleTapBurstKind,
            modifier = Modifier.matchParentSize(),
        )
    }
}

@Composable
fun FeedPollWidget(
    options: List<PollOptionModel>,
    selectedOptionId: String?,
    language: AppLanguage,
    onVote: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    val tokens = BsdcThemeTokens.colors
    val totalVotes = options.sumOf { it.votes }.coerceAtLeast(0)

    Column(
        modifier = modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(tokens.surfaceElevated)
            .border(1.dp, tokens.border, RoundedCornerShape(14.dp))
            .padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        options.forEach { option ->
            val pct = if (totalVotes > 0) (option.votes * 100) / totalVotes else 0
            val chosen = option.id == selectedOptionId
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(10.dp))
                    .background(if (chosen) tokens.brandSoft else MaterialTheme.colorScheme.surface)
                    .border(
                        width = if (chosen) 1.5.dp else 1.dp,
                        color = if (chosen) tokens.brandStrong else tokens.border,
                        shape = RoundedCornerShape(10.dp),
                    )
                    .clickable { onVote(option.id) }
                    .padding(horizontal = 12.dp, vertical = 10.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        text = option.label,
                        style = MaterialTheme.typography.bodyMedium,
                        fontWeight = if (chosen) FontWeight.SemiBold else FontWeight.Normal,
                        modifier = Modifier.weight(1f),
                    )
                    Text(
                        text = "${BanglaDigitFormatter.formatCount(pct.toLong(), language)}%",
                        style = MaterialTheme.typography.labelLarge,
                        color = if (chosen) tokens.brandStrong else tokens.mutedText,
                    )
                }
                val targetFraction = if (totalVotes > 0) option.votes.toFloat() / totalVotes.toFloat() else 0f
                val animatedFraction by animateFloatAsState(
                    targetValue = targetFraction.coerceIn(0f, 1f),
                    animationSpec = if (BsdcThemeTokens.reducedMotion) {
                        tween(0)
                    } else {
                        tween(durationMillis = 360, easing = BsdcMotionSpecs.SmoothDecelerateEasing)
                    },
                    label = "pollBar_${option.id}",
                )
                LinearProgressIndicator(
                    progress = { animatedFraction },
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(7.dp)
                        .clip(RoundedCornerShape(999.dp)),
                    color = if (chosen) tokens.brandStrong else tokens.mutedText.copy(alpha = 0.55f),
                    trackColor = tokens.border,
                )
            }
        }
        val totalFormatted = BanglaDigitFormatter.formatCount(totalVotes.toLong(), language)
        Text(
            text = if (language == AppLanguage.BN) "${totalFormatted}টি ভোট" else "$totalFormatted total votes",
            style = MaterialTheme.typography.labelSmall,
            color = tokens.mutedText,
        )
    }
}

@Composable
private fun FeedPostSkeletonCard() {
    BsdcCard(modifier = Modifier.fillMaxWidth()) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Box(
                modifier = Modifier
                    .size(40.dp)
                    .clip(RoundedCornerShape(999.dp))
                    .bsdcShimmerPlaceholder(),
            )
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Box(
                    modifier = Modifier
                        .width(140.dp)
                        .height(14.dp)
                        .clip(RoundedCornerShape(4.dp))
                        .bsdcShimmerPlaceholder(),
                )
                Box(
                    modifier = Modifier
                        .width(96.dp)
                        .height(10.dp)
                        .clip(RoundedCornerShape(4.dp))
                        .bsdcShimmerPlaceholder(),
                )
            }
        }
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(20.dp)
                .clip(RoundedCornerShape(6.dp))
                .bsdcShimmerPlaceholder(),
        )
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(140.dp)
                .clip(RoundedCornerShape(12.dp))
                .bsdcShimmerPlaceholder(),
        )
    }
}

@Composable
fun ReportAbuseDialog(
    language: AppLanguage,
    onDismiss: () -> Unit,
    onSubmit: (ReportReason, String) -> Unit,
) {
    var selected by remember { mutableStateOf(ReportReason.SPAM) }
    var details by remember { mutableStateOf("") }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = {
            Text(if (language == AppLanguage.BN) "কন্টেন্ট রিপোর্ট করুন" else "Report post to BSDC moderators")
        },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                ReportReason.entries.forEach { reason ->
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(8.dp))
                            .clickable { selected = reason }
                            .padding(vertical = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        RadioButton(selected = selected == reason, onClick = { selected = reason })
                        Spacer(Modifier.width(4.dp))
                        Text(reason.label(language), style = MaterialTheme.typography.bodyMedium)
                    }
                }
                SmartInputField(
                    value = details,
                    onValueChange = { details = it },
                    label = { Text(if (language == AppLanguage.BN) "অতিরিক্ত তথ্য (ঐচ্ছিক)" else "Additional context (optional)") },
                    modifier = Modifier.fillMaxWidth(),
                    maxLines = 3,
                )
            }
        },
        confirmButton = {
            TextButton(onClick = { onSubmit(selected, details) }) {
                Text(if (language == AppLanguage.BN) "রিপোর্ট পাঠান" else "Submit report")
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) {
                Text(if (language == AppLanguage.BN) "বাতিল" else "Cancel")
            }
        },
    )
}
