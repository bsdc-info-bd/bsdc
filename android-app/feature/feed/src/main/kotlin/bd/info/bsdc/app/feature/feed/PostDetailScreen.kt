package bd.info.bsdc.app.feature.feed

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Bookmark
import androidx.compose.material.icons.rounded.BookmarkBorder
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.ContentCopy
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.Edit
import androidx.compose.material.icons.rounded.Favorite
import androidx.compose.material.icons.rounded.FavoriteBorder
import androidx.compose.material.icons.rounded.Flag
import androidx.compose.material.icons.rounded.Image
import androidx.compose.material.icons.rounded.MoreHoriz
import androidx.compose.material.icons.rounded.PersonAdd
import androidx.compose.material.icons.rounded.Reply
import androidx.compose.material.icons.rounded.Send
import androidx.compose.material.icons.rounded.Share
import androidx.compose.material.icons.rounded.Visibility
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import bd.info.bsdc.app.core.common.BanglaDigitFormatter
import bd.info.bsdc.app.core.designsystem.VERIFIED_GLYPH_HEADING_SIZE
import bd.info.bsdc.app.core.designsystem.BsdcActionSheetItem
import bd.info.bsdc.app.core.designsystem.BsdcBackButton
import bd.info.bsdc.app.core.designsystem.BsdcBadge
import bd.info.bsdc.app.core.designsystem.BsdcCard
import bd.info.bsdc.app.core.designsystem.BsdcConfirmDialog
import bd.info.bsdc.app.core.designsystem.BsdcIconPillButton
import bd.info.bsdc.app.core.designsystem.BsdcMotionSpecs
import bd.info.bsdc.app.core.designsystem.BsdcResponsiveContainer
import bd.info.bsdc.app.core.designsystem.BsdcRollingCounter
import bd.info.bsdc.app.core.designsystem.BsdcStatusBanner
import bd.info.bsdc.app.core.designsystem.BsdcThemeTokens
import bd.info.bsdc.app.core.designsystem.BsdcTone
import bd.info.bsdc.app.core.designsystem.BsdcVerifiedGlyph
import bd.info.bsdc.app.core.designsystem.BsdcCodeSnippetBlock
import bd.info.bsdc.app.core.designsystem.MarkdownEdit
import bd.info.bsdc.app.core.designsystem.MarkdownInsert
import bd.info.bsdc.app.core.designsystem.PostMarkdownRenderer
import bd.info.bsdc.app.core.media.BsdcAdSlot
import bd.info.bsdc.app.core.media.BsdcAvatar
import bd.info.bsdc.app.core.media.BsdcImgbbImage
import bd.info.bsdc.app.core.media.BsdcMediaLightboxDialog
import bd.info.bsdc.app.core.media.BsdcMediaRepository
import bd.info.bsdc.app.core.model.AdPlacement
import bd.info.bsdc.app.core.model.AppLanguage
import bd.info.bsdc.app.core.model.FeedPost
import bd.info.bsdc.app.core.model.MediaPurpose
import bd.info.bsdc.app.core.model.PostKind
import bd.info.bsdc.app.core.model.PostMediaModel
import bd.info.bsdc.app.core.model.ReactionKind
import coil3.ImageLoader
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PostDetailScreen(
    postSlugOrId: String,
    initialPost: FeedPost?,
    repository: FeedRepository,
    imageLoader: ImageLoader,
    viewerUid: String?,
    mediaRepository: BsdcMediaRepository? = null,
    language: AppLanguage,
    onBack: () -> Unit,
    onOpenProfile: (String) -> Unit = {},
    onOpenExternal: (String) -> Unit = {},
    onEditPost: ((String) -> Unit)? = null,
    focusCommentId: String? = null,
    modifier: Modifier = Modifier,
) {
    val tokens = BsdcThemeTokens.colors
    val context = LocalContext.current
    var editingComment by remember { mutableStateOf<FeedComment?>(null) }
    var editingCommentText by remember { mutableStateOf(TextFieldValue("")) }
    var editingCommentPreview by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val detailListState = rememberLazyListState()

    var post by remember { mutableStateOf(initialPost) }
    var loadingPost by remember { mutableStateOf(initialPost == null) }
    var interaction by remember { mutableStateOf(PostInteractionState()) }
    var selectedPollOptionId by remember { mutableStateOf<String?>(null) }
    var comments by remember { mutableStateOf<List<FeedComment>>(emptyList()) }
    var loadingComments by remember { mutableStateOf(true) }
    var replyTarget by remember { mutableStateOf<FeedComment?>(null) }
    var commentDraft by remember { mutableStateOf(TextFieldValue("")) }
    var commentPreview by remember { mutableStateOf(false) }
    var commentImage by remember { mutableStateOf<CommentImage?>(null) }
    var uploadingImage by remember { mutableStateOf(false) }
    var uploadProgress by remember { mutableStateOf(0) }
    var submittingComment by remember { mutableStateOf(false) }
    var bannerMessage by remember { mutableStateOf<String?>(null) }
    var lightboxData by remember { mutableStateOf<Pair<String, String>?>(null) }
    var showReportDialog by remember { mutableStateOf(false) }
    var showMoreSheet by remember { mutableStateOf(false) }
    var showTrashConfirm by remember { mutableStateOf(false) }
    var doubleTapBurstNonce by remember { mutableIntStateOf(0) }
    var doubleTapBurstKind by remember { mutableStateOf(ReactionKind.SUPPORT) }
    val haptic = LocalHapticFeedback.current
    val bn = language == AppLanguage.BN

    /**
     * A picture standing alone in the body: drawn by the reader's own image
     * component and opening in the lightbox, the same as a picture in the gallery.
     * The markdown renderer supplies the address; this supplies the bytes and
     * the tap, so both stay where they already are.
     */
    val bodyImage: @Composable (url: String, alt: String) -> Unit = { pictureUrl, pictureAlt ->
        BsdcImgbbImage(
            fullUrl = pictureUrl,
            thumbUrl = pictureUrl,
            contentDescription = pictureAlt.ifBlank {
                if (bn) "পোস্টের ছবি" else "Picture in this post"
            },
            imageLoader = imageLoader,
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(12.dp))
                .pointerInput(pictureUrl) {
                    detectTapGestures(
                        onTap = {
                            lightboxData = pictureUrl to pictureAlt.ifBlank { post?.title.orEmpty() }
                        },
                    )
                },
        )
    }

    /**
     * Puts a MarkdownInsert result back into the comment draft, caret included —
     * the same hand-off the post composer makes, so both fields behave alike.
     */
    fun applyCommentDraft(edit: MarkdownEdit?) {
        if (edit == null) return
        commentDraft = TextFieldValue(edit.text, TextRange(edit.start, edit.end))
    }

    /** The same hand-off for the edit dialog's box. */
    fun applyEditingCommentText(edit: MarkdownEdit?) {
        if (edit == null) return
        editingCommentText = TextFieldValue(edit.text, TextRange(edit.start, edit.end))
    }

    LaunchedEffect(bannerMessage) {
        if (bannerMessage != null) {
            delay(3_200L)
            bannerMessage = null
        }
    }

    // Layered Back gesture: unwind open overlays / reply bar cleanly before popping route.
    BackHandler {
        when {
            lightboxData != null -> lightboxData = null
            showTrashConfirm -> showTrashConfirm = false
            showMoreSheet -> showMoreSheet = false
            showReportDialog -> showReportDialog = false
            editingComment != null -> editingComment = null
            replyTarget != null -> replyTarget = null
            else -> onBack()
        }
    }

    fun applyOptimisticPostReaction(targetPost: FeedPost, kind: ReactionKind) {
        if (viewerUid == null) {
            bannerMessage = if (bn) "রিঅ্যাক্ট করতে সাইন ইন করুন।" else "Sign in to react."
            return
        }
        val prevInteraction = interaction
        val prevLikes = targetPost.likes
        val removing = prevInteraction.reaction == kind
        val nextReaction = if (removing) null else kind
        val delta = when {
            prevInteraction.reaction == null && nextReaction != null -> 1
            prevInteraction.reaction != null && nextReaction == null -> -1
            else -> 0
        }
        interaction = prevInteraction.copy(reaction = nextReaction)
        if (delta != 0) {
            post = targetPost.copy(likes = (targetPost.likes + delta).coerceAtLeast(0))
        }
        scope.launch {
            runCatching { repository.toggleReaction(targetPost.id, kind) }
                .onSuccess { (reacted, resolved, total) ->
                    interaction = interaction.copy(reaction = if (reacted) resolved else null)
                    post = (post ?: targetPost).copy(likes = total)
                }
                .onFailure { err ->
                    interaction = prevInteraction
                    post = (post ?: targetPost).copy(likes = prevLikes)
                    bannerMessage = err.message ?: if (bn) {
                        "রিঅ্যাকশন আপডেট করা যায়নি।"
                    } else {
                        "Could not update reaction."
                    }
                }
        }
    }

    fun applyOptimisticPostBookmark(targetPost: FeedPost) {
        if (viewerUid == null) {
            bannerMessage = if (bn) "বুকমার্ক করতে সাইন ইন করুন।" else "Sign in to bookmark posts."
            return
        }
        val prev = interaction
        val nextSaved = !prev.bookmarked
        interaction = prev.copy(bookmarked = nextSaved)
        bannerMessage = if (nextSaved) {
            if (bn) "বুকমার্কে সংরক্ষিত হয়েছে।" else "Saved to bookmarks."
        } else {
            if (bn) "বুকমার্ক থেকে সরানো হয়েছে।" else "Removed from bookmarks."
        }
        scope.launch {
            runCatching { repository.toggleBookmark(targetPost) }
                .onSuccess { saved ->
                    interaction = interaction.copy(bookmarked = saved)
                }
                .onFailure { err ->
                    interaction = prev
                    bannerMessage = err.message ?: "Could not update bookmark."
                }
        }
    }

    fun triggerPostDoubleTapBurst(targetPost: FeedPost) {
        haptic.performHapticFeedback(HapticFeedbackType.LongPress)
        doubleTapBurstKind = interaction.reaction ?: ReactionKind.SUPPORT
        doubleTapBurstNonce += 1
        if (interaction.reaction == null) {
            applyOptimisticPostReaction(targetPost, ReactionKind.SUPPORT)
        }
    }

    fun shareCurrentPost(targetPost: FeedPost) {
        val shareUrl = "https://bsdc.info.bd/p/${targetPost.slug.ifBlank { targetPost.id }}"
        val shareIntent = Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_SUBJECT, targetPost.title)
            putExtra(Intent.EXTRA_TEXT, "${targetPost.title}\n\n$shareUrl")
        }
        context.startActivity(Intent.createChooser(shareIntent, if (bn) "পোস্ট শেয়ার করুন" else "Share BSDC post"))
        scope.launch { repository.recordShare(targetPost.id, "native") }
    }

    fun copyCurrentPostLink(targetPost: FeedPost) {
        val shareUrl = "https://bsdc.info.bd/p/${targetPost.slug.ifBlank { targetPost.id }}"
        val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
        cm?.setPrimaryClip(ClipData.newPlainText("BSDC post link", shareUrl))
        bannerMessage = if (bn) "পোস্টের লিংক কপি হয়েছে।" else "Post link copied to clipboard."
    }

    /** A comment has its own public address; sharing the parent post would lose the reply. */
    fun shareComment(targetPost: FeedPost, targetComment: FeedComment) {
        val postAddress = targetPost.slug.ifBlank { targetPost.id }
        val shareUrl = "https://bsdc.info.bd/p/$postAddress/comments/${targetComment.id}"
        val shareIntent = Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_SUBJECT, targetPost.title)
            putExtra(Intent.EXTRA_TEXT, shareUrl)
        }
        context.startActivity(Intent.createChooser(shareIntent, if (bn) "মন্তব্য শেয়ার করুন" else "Share BSDC comment"))
    }

    // A nested link opens the post first; once its comments have loaded, bring
    // the requested row into view instead of leaving the reader at the top.
    LaunchedEffect(focusCommentId, loadingComments, post, comments.map { it.id }, bannerMessage != null) {
        val targetPost = post ?: return@LaunchedEffect
        val targetIndex = commentPermalinkListIndex(
            post = targetPost,
            comments = comments,
            loadingComments = loadingComments,
            hasBanner = bannerMessage != null,
            focusCommentId = focusCommentId,
        ) ?: return@LaunchedEffect
        detailListState.animateScrollToItem(targetIndex)
    }

    // The picture picker. One picture per comment (0120), uploaded through the
    // same edge the composer uses, with the comment purpose so the lifetime and
    // the compression are the ones the server decided for comments.
    val commentImagePicker = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.PickVisualMedia(),
    ) { uri ->
        if (uri == null || mediaRepository == null) return@rememberLauncherForActivityResult
        uploadingImage = true
        uploadProgress = 0
        scope.launch {
            runCatching {
                mediaRepository.uploadImageUri(
                    uri = uri,
                    purpose = MediaPurpose.COMMENT_IMAGE,
                    onProgress = { pct -> uploadProgress = pct },
                )
            }.onSuccess { uploaded ->
                commentImage = CommentImage(
                    url = uploaded.url,
                    thumbUrl = uploaded.thumbUrl.ifBlank { uploaded.url },
                    alt = "",
                    width = uploaded.width,
                    height = uploaded.height,
                )
            }.onFailure { err ->
                bannerMessage = err.message ?: "That picture could not be uploaded."
            }
            uploadingImage = false
        }
    }

    LaunchedEffect(postSlugOrId, viewerUid) {
        if (post == null) loadingPost = true
        val fetched = repository.fetchPostBySlugOrId(postSlugOrId)
        if (fetched != null) {
            post = fetched
            if (viewerUid != null) {
                interaction = repository.fetchInteractionState(listOf(fetched.id))[fetched.id]
                    ?: PostInteractionState()
            }
            loadingComments = true
            comments = runCatching { repository.fetchComments(fetched.id, viewerUid) }
                .getOrDefault(emptyList())
            loadingComments = false
        }
        loadingPost = false
    }

    Scaffold(
        modifier = modifier,
        topBar = {
            TopAppBar(
                title = {
                    Text(
                        text = post?.title?.ifBlank { if (bn) "পোস্ট" else "Post" } ?: if (bn) "পোস্ট" else "Post",
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        fontWeight = FontWeight.SemiBold,
                    )
                },
                navigationIcon = {
                    BsdcBackButton(onClick = {
                            haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                            onBack()
                        })
                },
                actions = {
                    val activePost = post
                    if (activePost != null) {
                        if (onEditPost != null && viewerUid != null && viewerUid == activePost.author?.uid) {
                            BsdcIconPillButton(
                                icon = Icons.Rounded.Edit,
                                contentDescription = if (bn) "পোস্ট সম্পাদনা" else "Edit post",
                                label = if (bn) "সম্পাদনা" else "Edit",
                                active = true,
                                onClick = { onEditPost(activePost.id) },
                            )
                        }
                        BsdcIconPillButton(
                            icon = if (interaction.bookmarked) {
                                Icons.Rounded.Bookmark
                            } else {
                                Icons.Rounded.BookmarkBorder
                            },
                            contentDescription = if (bn) "বুকমার্ক" else "Bookmark",
                            active = interaction.bookmarked,
                            onClick = { applyOptimisticPostBookmark(activePost) },
                        )
                        IconButton(
                            onClick = {
                                haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                showMoreSheet = true
                            },
                        ) {
                            Icon(
                                imageVector = Icons.Rounded.MoreHoriz,
                                contentDescription = if (bn) "আরও অপশন" else "More actions",
                            )
                        }
                    }
                },
            )
        },
        bottomBar = {
            val activePost = post
            if (activePost != null && activePost.allowComments) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(MaterialTheme.colorScheme.surface)
                        .border(1.dp, tokens.border)
                        .navigationBarsPadding()
                        .imePadding()
                        .padding(horizontal = 12.dp, vertical = 8.dp),
                ) {
                    replyTarget?.let { parent ->
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(bottom = 6.dp),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text(
                                text = "Replying to ${parent.author?.displayName ?: "comment"}",
                                style = MaterialTheme.typography.labelMedium,
                                color = tokens.brandStrong,
                            )
                            TextButton(onClick = { replyTarget = null }) {
                                Text("Cancel")
                            }
                        }
                    }
                    commentImage?.let { attached ->
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(bottom = 6.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                        ) {
                            BsdcImgbbImage(
                                fullUrl = attached.url,
                                thumbUrl = attached.thumbUrl,
                                contentDescription = null,
                                imageLoader = imageLoader,
                                modifier = Modifier
                                    .size(64.dp)
                                    .clip(RoundedCornerShape(10.dp)),
                                targetWidthPx = 200,
                                contentScale = ContentScale.Crop,
                            )
                            Text(
                                text = if (language == AppLanguage.BN) {
                                    "ছবি সংযুক্ত হয়েছে"
                                } else {
                                    "Picture attached"
                                },
                                style = MaterialTheme.typography.labelMedium,
                                color = tokens.mutedText,
                                modifier = Modifier.weight(1f),
                            )
                            TextButton(onClick = { commentImage = null }) {
                                Text(if (language == AppLanguage.BN) "সরান" else "Remove")
                            }
                        }
                    }
                    if (uploadingImage) {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(bottom = 6.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            CircularProgressIndicator(
                                progress = { uploadProgress / 100f },
                                modifier = Modifier.size(16.dp),
                                strokeWidth = 2.dp,
                            )
                            Text(
                                text = if (language == AppLanguage.BN) {
                                    "ছবি আপলোড হচ্ছে… $uploadProgress%"
                                } else {
                                    "Uploading the picture… $uploadProgress%"
                                },
                                style = MaterialTheme.typography.labelSmall,
                                color = tokens.mutedText,
                            )
                        }
                    }
                    // The formatting a comment deserves, with the exact ops the post
                    // composer uses (MarkdownInsert is pure and JVM-tested), plus a
                    // preview so a member sees what the thread will render.
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .horizontalScroll(rememberScrollState()),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        val draftEnabled = viewerUid != null && !submittingComment
                        TextButton(
                            enabled = draftEnabled,
                            onClick = {
                                commentPreview = false
                                applyCommentDraft(
                                    MarkdownInsert.wrap(
                                        commentDraft.text,
                                        commentDraft.selection.start,
                                        commentDraft.selection.end,
                                        "**",
                                        "**",
                                        if (language == AppLanguage.BN) "বোল্ড" else "bold",
                                    ),
                                )
                            },
                        ) { Text("B", fontWeight = FontWeight.Bold) }
                        TextButton(
                            enabled = draftEnabled,
                            onClick = {
                                commentPreview = false
                                applyCommentDraft(
                                    MarkdownInsert.wrap(
                                        commentDraft.text,
                                        commentDraft.selection.start,
                                        commentDraft.selection.end,
                                        "*",
                                        "*",
                                        if (language == AppLanguage.BN) "ইটালিক" else "italic",
                                    ),
                                )
                            },
                        ) { Text("I", fontStyle = FontStyle.Italic) }
                        TextButton(
                            enabled = draftEnabled,
                            onClick = {
                                commentPreview = false
                                applyCommentDraft(
                                    MarkdownInsert.wrap(
                                        commentDraft.text,
                                        commentDraft.selection.start,
                                        commentDraft.selection.end,
                                        "~~",
                                        "~~",
                                        "",
                                    ),
                                )
                            },
                        ) { Text("S", textDecoration = TextDecoration.LineThrough) }
                        TextButton(
                            enabled = draftEnabled,
                            onClick = {
                                commentPreview = false
                                applyCommentDraft(
                                    MarkdownInsert.wrap(
                                        commentDraft.text,
                                        commentDraft.selection.start,
                                        commentDraft.selection.end,
                                        "`",
                                        "`",
                                        if (language == AppLanguage.BN) "কোড" else "code",
                                    ),
                                )
                            },
                        ) { Text("</>") }
                        TextButton(
                            enabled = draftEnabled,
                            onClick = {
                                commentPreview = false
                                applyCommentDraft(
                                    MarkdownInsert.link(
                                        commentDraft.text,
                                        commentDraft.selection.start,
                                        commentDraft.selection.end,
                                    ),
                                )
                            },
                        ) { Text("🔗") }
                        TextButton(
                            enabled = draftEnabled,
                            onClick = {
                                commentPreview = false
                                applyCommentDraft(
                                    MarkdownInsert.linePrefix(
                                        commentDraft.text,
                                        commentDraft.selection.start,
                                        commentDraft.selection.end,
                                        "> ",
                                    ),
                                )
                            },
                        ) { Text(">") }
                        TextButton(
                            enabled = draftEnabled,
                            onClick = {
                                commentPreview = false
                                applyCommentDraft(
                                    MarkdownInsert.linePrefix(
                                        commentDraft.text,
                                        commentDraft.selection.start,
                                        commentDraft.selection.end,
                                        "- ",
                                    ),
                                )
                            },
                        ) { Text("•") }
                        TextButton(
                            enabled = draftEnabled,
                            onClick = {
                                commentPreview = false
                                applyCommentDraft(
                                    MarkdownInsert.linePrefix(
                                        commentDraft.text,
                                        commentDraft.selection.start,
                                        commentDraft.selection.end,
                                        "1. ",
                                    ),
                                )
                            },
                        ) { Text("1.") }
                        TextButton(onClick = { commentPreview = !commentPreview }) {
                            Icon(
                                imageVector = if (commentPreview) {
                                    Icons.Rounded.Edit
                                } else {
                                    Icons.Rounded.Visibility
                                },
                                contentDescription = if (language == AppLanguage.BN) {
                                    if (commentPreview) "লিখতে ফিরুন" else "প্রিভিউ"
                                } else {
                                    if (commentPreview) "Back to writing" else "Preview"
                                },
                                modifier = Modifier.size(18.dp),
                                tint = tokens.mutedText,
                            )
                        }
                    }
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        if (commentPreview) {
                            Box(
                                modifier = Modifier
                                    .weight(1f)
                                    .heightIn(min = 56.dp)
                                    .clip(RoundedCornerShape(24.dp))
                                    .border(1.dp, tokens.border, RoundedCornerShape(24.dp))
                                    .padding(horizontal = 14.dp, vertical = 12.dp),
                            ) {
                                if (commentDraft.text.isBlank()) {
                                    Text(
                                        text = if (language == AppLanguage.BN) {
                                            "প্রিভিউ দেখানোর মতো কিছু নেই…"
                                        } else {
                                            "Nothing to preview yet."
                                        },
                                        style = MaterialTheme.typography.bodyMedium,
                                        color = tokens.mutedText,
                                    )
                                } else {
                                    PostMarkdownRenderer(
                                        markdown = commentDraft.text,
                                        style = MaterialTheme.typography.bodyMedium,
                                    )
                                }
                            }
                        } else {
                        OutlinedTextField(
                            value = commentDraft,
                            onValueChange = { commentDraft = it },
                            placeholder = {
                                Text(
                                    if (viewerUid == null) {
                                        "Sign in to comment..."
                                    } else if (language == AppLanguage.BN) {
                                        "মন্তব্য লিখুন..."
                                    } else {
                                        "Add a thoughtful comment..."
                                    },
                                )
                            },
                            enabled = viewerUid != null && !submittingComment,
                            shape = RoundedCornerShape(24.dp),
                            modifier = Modifier.weight(1f),
                            maxLines = 4,
                        )
                        }
                        if (mediaRepository != null) {
                            IconButton(
                                enabled = viewerUid != null && !uploadingImage &&
                                    !submittingComment && commentImage == null,
                                onClick = {
                                    commentImagePicker.launch(
                                        PickVisualMediaRequest(
                                            ActivityResultContracts.PickVisualMedia.ImageOnly,
                                        ),
                                    )
                                },
                            ) {
                                Icon(
                                    imageVector = Icons.Rounded.Image,
                                    contentDescription = if (language == AppLanguage.BN) {
                                        "ছবি যোগ করুন"
                                    } else {
                                        "Add a picture"
                                    },
                                    tint = tokens.mutedText,
                                )
                            }
                        }
                        IconButton(
                            enabled = viewerUid != null && !uploadingImage && !submittingComment &&
                                (commentDraft.text.trim().isNotEmpty() || commentImage != null),
                            onClick = {
                                val uid = viewerUid ?: return@IconButton
                                submittingComment = true
                                scope.launch {
                                    runCatching {
                                        repository.createComment(
                                            postId = activePost.id,
                                            authorUid = uid,
                                            body = commentDraft.text,
                                            parentId = replyTarget?.id,
                                            image = commentImage,
                                        )
                                    }.onSuccess { created ->
                                        comments = comments + created
                                        commentDraft = TextFieldValue("")
                                        commentPreview = false
                                        commentImage = null
                                        replyTarget = null
                                        post = activePost.copy(comments = activePost.comments + 1)
                                    }.onFailure {
                                        bannerMessage = it.message ?: "Failed to post comment."
                                    }
                                    submittingComment = false
                                }
                            },
                        ) {
                            Icon(Icons.Rounded.Send, contentDescription = "Send comment", tint = tokens.brandStrong)
                        }
                    }
                }
            }
        },
    ) { innerPadding ->
        val activePost = post
        if (loadingPost && activePost == null) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(innerPadding),
                contentAlignment = Alignment.Center,
            ) {
                CircularProgressIndicator()
            }
        } else if (activePost == null) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(innerPadding)
                    .padding(24.dp),
                contentAlignment = Alignment.Center,
            ) {
                BsdcStatusBanner(
                    title = "Post unavailable",
                    body = "This post could not be loaded or may have been moved to Trash.",
                    tone = BsdcTone.WARN,
                )
            }
        } else {
            val isPostOwner = viewerUid != null && viewerUid == activePost.author?.uid
            val orderedThread = remember(comments) { flattenCommentTree(comments) }
            val authorTarget = activePost.author?.username?.takeIf { it.isNotBlank() }
                ?: activePost.author?.uid.orEmpty()

            BsdcResponsiveContainer(
                maxWidth = 760.dp,
                modifier = Modifier
                    .fillMaxSize()
                    .padding(innerPadding),
            ) {
            Box(modifier = Modifier.fillMaxSize()) {
            LazyColumn(
                state = detailListState,
                modifier = Modifier
                    .fillMaxSize()
                    .pointerInput(activePost.id, interaction.reaction) {
                        detectTapGestures(
                            onDoubleTap = { triggerPostDoubleTapBurst(activePost) },
                        )
                    },
                contentPadding = PaddingValues(16.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                bannerMessage?.let { msg ->
                    item("banner") {
                        BsdcStatusBanner(title = "Update", body = msg, tone = BsdcTone.INFO)
                    }
                }

                item("header") {
                    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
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
                                    .clip(RoundedCornerShape(10.dp))
                                    .clickable(enabled = authorTarget.isNotBlank()) {
                                        onOpenProfile(authorTarget)
                                    },
                            ) {
                                BsdcAvatar(
                                    avatarUrl = activePost.author?.avatarUrl.orEmpty(),
                                    displayName = activePost.author?.displayName ?: "BSDC Member",
                                    imageLoader = imageLoader,
                                    size = 44.dp,
                                )
                                Column {
                                    Row(
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(4.dp),
                                    ) {
                                        Text(
                                            text = activePost.author?.displayName ?: "BSDC Member",
                                            style = MaterialTheme.typography.titleMedium,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                            modifier = Modifier.weight(1f, fill = false),
                                        )
                                        BsdcVerifiedGlyph(
                                            verifiedUntil = activePost.author?.verifiedUntil,
                                            size = VERIFIED_GLYPH_HEADING_SIZE,
                                        )
                                    }
                                    val viewsFmt = BanglaDigitFormatter.formatCount(activePost.views.toLong(), language)
                                    Text(
                                        text = "@${activePost.author?.username.orEmpty().ifBlank { "member" }} · ${activePost.readingTime} min read · $viewsFmt views",
                                        style = MaterialTheme.typography.bodyMedium,
                                        color = tokens.mutedText,
                                    )
                                }
                            }
                            if (viewerUid != null && !isPostOwner && !activePost.author?.uid.isNullOrBlank()) {
                                Row {
                                    IconButton(
                                        onClick = {
                                            scope.launch {
                                                runCatching {
                                                    repository.followUser(viewerUid, activePost.author!!.uid)
                                                }.onSuccess {
                                                    bannerMessage = "Following ${activePost.author?.displayName}."
                                                }.onFailure { err ->
                                                    bannerMessage = err.message ?: "Could not follow member."
                                                }
                                            }
                                        },
                                    ) {
                                        Icon(Icons.Rounded.PersonAdd, contentDescription = "Follow")
                                    }
                                    IconButton(onClick = { showReportDialog = true }) {
                                        Icon(Icons.Rounded.Flag, contentDescription = "Report")
                                    }
                                }
                            }
                        }

                        if (activePost.title.isNotBlank()) {
                            Text(
                                text = activePost.title,
                                style = MaterialTheme.typography.headlineMedium,
                            )
                        }

                        if (activePost.tags.isNotEmpty()) {
                            LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                items(activePost.tags) { tag ->
                                    BsdcBadge(label = "#$tag", tone = BsdcTone.NEUTRAL)
                                }
                            }
                        }
                    }
                }

                val images = activePost.media.ifEmpty {
                    if (activePost.coverUrl.isNotBlank()) {
                        listOf(
                            PostMediaModel(
                                mediaId = "cover",
                                url = activePost.coverUrl,
                                thumbUrl = activePost.coverUrl,
                                altText = activePost.title,
                            ),
                        )
                    } else {
                        emptyList()
                    }
                }

                if (images.isNotEmpty()) {
                    item("media") {
                        LazyRow(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            items(images, key = { it.mediaId + it.url }) { media ->
                                BsdcImgbbImage(
                                    fullUrl = media.url,
                                    thumbUrl = media.thumbUrl,
                                    contentDescription = media.altText.ifBlank { activePost.title },
                                    imageLoader = imageLoader,
                                    modifier = Modifier
                                        .width(if (images.size > 1) 280.dp else 360.dp)
                                        .height(228.dp),
                                    cornerRadiusDp = 18,
                                    onTapOpenLightbox = { lightboxData = media.url to media.altText.ifBlank { activePost.title } },
                                    onDoubleTap = { triggerPostDoubleTapBurst(activePost) },
                                )
                            }
                        }
                    }
                }

                val articleTopics = buildList {
                    addAll(activePost.tags)
                    add(activePost.kind.name.lowercase())
                    if (activePost.codeLanguage.isNotBlank()) add(activePost.codeLanguage)
                }
                val inlineSplitIndex = findArticleInlineAdSplit(activePost.body, activePost.kind)
                if (activePost.body.isNotBlank()) {
                    if (inlineSplitIndex > 0) {
                        item("body_part_1") {
                            PostMarkdownRenderer(
                                markdown = activePost.body.substring(0, inlineSplitIndex),
                                imageBlock = bodyImage,
                            )
                        }
                        item("article_inline_ad") {
                            BsdcAdSlot(
                                placement = AdPlacement.ARTICLE,
                                supabase = repository.restClient,
                                imageLoader = imageLoader,
                                language = language,
                                contentLanguage = activePost.language,
                                topic = activePost.tags.firstOrNull(),
                                topics = articleTopics,
                                slotIndex = 0,
                                slotContext = "android_article_inline",
                                onOpenExternal = onOpenExternal,
                            )
                        }
                        item("body_part_2") {
                            PostMarkdownRenderer(
                                markdown = activePost.body.substring(inlineSplitIndex),
                                imageBlock = bodyImage,
                            )
                        }
                    } else {
                        item("body") {
                            PostMarkdownRenderer(markdown = activePost.body, imageBlock = bodyImage)
                        }
                    }
                }

                if (activePost.kind == PostKind.SNIPPET && activePost.code.isNotBlank()) {
                    item("code") {
                        BsdcCodeSnippetBlock(
                            code = activePost.code,
                            language = activePost.codeLanguage,
                        )
                    }
                }

                if (activePost.kind == PostKind.POLL && activePost.poll.isNotEmpty()) {
                    item("poll") {
                        FeedPollWidget(
                            options = activePost.poll,
                            selectedOptionId = selectedPollOptionId,
                            language = language,
                            onVote = { optionId ->
                                if (viewerUid == null) {
                                    bannerMessage = "Sign in to cast a poll vote."
                                    return@FeedPollWidget
                                }
                                selectedPollOptionId = optionId
                                scope.launch {
                                    runCatching { repository.castPollVote(activePost.id, optionId) }
                                        .onSuccess {
                                            repository.fetchPostBySlugOrId(activePost.id)?.let { post = it }
                                        }
                                        .onFailure { err ->
                                            bannerMessage = err.message ?: "Could not record vote."
                                        }
                                }
                            },
                        )
                    }
                }

                item("reactions_bar", contentType = "reactions") {
                    BsdcCard(modifier = Modifier.fillMaxWidth()) {
                        ReactionSummaryStrip(
                            totalLikes = activePost.likes,
                            totalComments = activePost.comments,
                            activeReaction = interaction.reaction,
                            language = language,
                        )
                        if (activePost.likes > 0 || activePost.comments > 0 || interaction.reaction != null) {
                            HorizontalDivider(color = tokens.border.copy(alpha = 0.7f))
                        }
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            ReactionButtonWithDock(
                                activeReaction = interaction.reaction,
                                totalLikes = activePost.likes,
                                language = language,
                                showCount = false,
                                onSelectReaction = { kind -> applyOptimisticPostReaction(activePost, kind) },
                            )
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(4.dp),
                            ) {
                                BsdcIconPillButton(
                                    icon = if (interaction.bookmarked) {
                                        Icons.Rounded.Bookmark
                                    } else {
                                        Icons.Rounded.BookmarkBorder
                                    },
                                    contentDescription = if (bn) "বুকমার্ক" else "Bookmark",
                                    label = if (bn) "সংরক্ষণ" else "Save",
                                    active = interaction.bookmarked,
                                    onClick = { applyOptimisticPostBookmark(activePost) },
                                )
                                BsdcIconPillButton(
                                    icon = Icons.Rounded.Share,
                                    contentDescription = if (bn) "শেয়ার" else "Share",
                                    label = if (bn) "শেয়ার" else "Share",
                                    onClick = { shareCurrentPost(activePost) },
                                )
                            }
                        }
                    }
                }

                item("sponsored_ad") {
                    BsdcAdSlot(
                        placement = AdPlacement.ARTICLE,
                        supabase = repository.restClient,
                        imageLoader = imageLoader,
                        language = language,
                        contentLanguage = activePost.language,
                        topic = activePost.tags.firstOrNull(),
                        topics = articleTopics,
                        slotIndex = if (inlineSplitIndex > 0) 1 else 0,
                        slotContext = "android_article_footer",
                        onOpenExternal = onOpenExternal,
                    )
                }

                item("comments_heading") {
                    HorizontalDivider(color = tokens.border)
                    Spacer(Modifier.height(4.dp))
                    Text(
                        text = if (language == AppLanguage.BN) "আলোচনা ও মন্তব্য" else "Discussion",
                        style = MaterialTheme.typography.titleLarge,
                    )
                }

                if (loadingComments) {
                    item("comments_loading") {
                        CircularProgressIndicator(modifier = Modifier.size(28.dp))
                    }
                } else if (orderedThread.isEmpty()) {
                    item("comments_empty") {
                        Text(
                            text = if (language == AppLanguage.BN) {
                                "এখনো কোনো মন্তব্য নেই। প্রথম মন্তব্যটি করুন!"
                            } else {
                                "No comments yet. Start the discussion below."
                            },
                            style = MaterialTheme.typography.bodyMedium,
                            color = tokens.mutedText,
                        )
                    }
                } else {
                    items(orderedThread, key = { it.id }, contentType = { "comment" }) { comment ->
                        CommentRow(
                            comment = comment,
                            imageLoader = imageLoader,
                            canMarkAnswer = isPostOwner && activePost.kind == PostKind.QUESTION,
                            isCommentOwner = viewerUid != null && viewerUid == comment.author?.uid,
                            canInteract = viewerUid != null,
                            focused = comment.id == focusCommentId,
                            language = language,
                            onOpenProfile = onOpenProfile,
                            onShare = { shareComment(activePost, comment) },
                            onLike = {
                                if (viewerUid == null) return@CommentRow
                                val prevLiked = comment.liked
                                val prevLikes = comment.likes
                                val nextLiked = !prevLiked
                                val nextLikes = (prevLikes + if (nextLiked) 1 else -1).coerceAtLeast(0)
                                comments = comments.map {
                                    if (it.id == comment.id) it.copy(liked = nextLiked, likes = nextLikes) else it
                                }
                                scope.launch {
                                    runCatching { repository.toggleCommentLike(comment.id) }
                                        .onSuccess { (liked, total) ->
                                            comments = comments.map {
                                                if (it.id == comment.id) {
                                                    it.copy(liked = liked, likes = total)
                                                } else {
                                                    it
                                                }
                                            }
                                        }
                                        .onFailure { err ->
                                            comments = comments.map {
                                                if (it.id == comment.id) {
                                                    it.copy(liked = prevLiked, likes = prevLikes)
                                                } else {
                                                    it
                                                }
                                            }
                                            bannerMessage = err.message ?: "Could not update comment like."
                                        }
                                }
                            },
                            onReply = { replyTarget = comment },
                            onToggleAnswer = {
                                scope.launch {
                                    runCatching { repository.markAcceptedAnswer(comment.id) }
                                        .onSuccess { accepted ->
                                            comments = comments.map {
                                                when {
                                                    it.id == comment.id -> it.copy(isAnswer = accepted)
                                                    accepted -> it.copy(isAnswer = false)
                                                    else -> it
                                                }
                                            }
                                        }
                                        .onFailure { err ->
                                            bannerMessage = err.message ?: "Could not mark answer."
                                        }
                                }
                            },
                            onEdit = {
                                editingComment = comment
                                editingCommentText = TextFieldValue(comment.body)
                                editingCommentPreview = false
                            },
                            onDelete = {
                                scope.launch {
                                    runCatching { repository.moveCommentToTrash(comment.id) }
                                        .onSuccess {
                                            comments = comments.filterNot { it.id == comment.id }
                                        }
                                        .onFailure { err ->
                                            bannerMessage = err.message ?: "Could not delete comment."
                                        }
                                }
                            },
                            onOpenImage = { url, caption -> lightboxData = url to caption },
                        )
                    }
                }
            }
            DoubleTapReactionBurstOverlay(
                burstNonce = doubleTapBurstNonce,
                kind = doubleTapBurstKind,
                modifier = Modifier.matchParentSize(),
            )
            }
            }
        }
    }

    if (showMoreSheet) {
        val target = post
        if (target != null) {
            val isOwner = viewerUid != null && viewerUid == target.author?.uid
            ModalBottomSheet(
                onDismissRequest = { showMoreSheet = false },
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
                                showMoreSheet = false
                                onEditPost(target.id)
                            },
                        )
                    }
                    BsdcActionSheetItem(
                        label = if (interaction.bookmarked) {
                            if (bn) "বুকমার্ক থেকে সরান" else "Remove bookmark"
                        } else {
                            if (bn) "বুকমার্ক করুন" else "Save post"
                        },
                        icon = if (interaction.bookmarked) Icons.Rounded.Bookmark else Icons.Rounded.BookmarkBorder,
                        tone = if (interaction.bookmarked) BsdcTone.OK else BsdcTone.NEUTRAL,
                        onClick = {
                            showMoreSheet = false
                            applyOptimisticPostBookmark(target)
                        },
                    )
                    BsdcActionSheetItem(
                        label = if (bn) "লিংক কপি করুন" else "Copy link",
                        subtitle = "bsdc.info.bd/p/${target.slug.ifBlank { target.id }}",
                        icon = Icons.Rounded.ContentCopy,
                        tone = BsdcTone.INFO,
                        onClick = {
                            showMoreSheet = false
                            copyCurrentPostLink(target)
                        },
                    )
                    BsdcActionSheetItem(
                        label = if (bn) "শেয়ার করুন" else "Share post",
                        icon = Icons.Rounded.Share,
                        onClick = {
                            showMoreSheet = false
                            shareCurrentPost(target)
                        },
                    )
                    if (viewerUid != null && !isOwner && !target.author?.uid.isNullOrBlank()) {
                        BsdcActionSheetItem(
                            label = if (bn) "${target.author?.displayName ?: "লেখক"}-কে অনুসরণ করুন" else "Follow ${target.author?.displayName ?: "author"}",
                            icon = Icons.Rounded.PersonAdd,
                            tone = BsdcTone.OK,
                            onClick = {
                                showMoreSheet = false
                                val targetUid = target.author?.uid.orEmpty()
                                scope.launch {
                                    runCatching { repository.followUser(viewerUid, targetUid) }
                                        .onSuccess {
                                            bannerMessage = if (bn) {
                                                "${target.author?.displayName}-কে অনুসরণ করছেন।"
                                            } else {
                                                "Following ${target.author?.displayName}."
                                            }
                                        }
                                        .onFailure { err ->
                                            bannerMessage = err.message ?: "Could not follow member."
                                        }
                                }
                            },
                        )
                    }
                    if (isOwner || viewerUid != null) {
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
                                showMoreSheet = false
                                showTrashConfirm = true
                            },
                        )
                    }
                    if (viewerUid != null && !isOwner) {
                        BsdcActionSheetItem(
                            label = if (bn) "পোস্ট রিপোর্ট করুন" else "Report post",
                            icon = Icons.Rounded.Flag,
                            tone = BsdcTone.BAD,
                            onClick = {
                                showMoreSheet = false
                                showReportDialog = true
                            },
                        )
                    }
                }
            }
        } else {
            showMoreSheet = false
        }
    }

    if (showTrashConfirm) {
        val target = post
        if (target != null) {
            BsdcConfirmDialog(
                visible = true,
                title = if (bn) "পোস্ট ট্র্যাশে সরাবেন?" else "Move post to Trash?",
                message = if (bn) {
                    "পোস্টটি ফিড থেকে সরে যাবে এবং ৩০ দিনের মধ্যে ট্র্যাশ বিন থেকে পুনরুদ্ধার করা যাবে।"
                } else {
                    "This post will be moved to Trash and can be restored within 30 days."
                },
                confirmLabel = if (bn) "ট্র্যাশে সরান" else "Move to Trash",
                cancelLabel = if (bn) "বাতিল" else "Cancel",
                destructive = true,
                onDismiss = { showTrashConfirm = false },
                onConfirm = {
                    showTrashConfirm = false
                    scope.launch {
                        runCatching { repository.movePostToTrash(target.id) }
                            .onSuccess { onBack() }
                            .onFailure { err ->
                                bannerMessage = err.message ?: "Could not delete post."
                            }
                    }
                },
            )
        } else {
            showTrashConfirm = false
        }
    }

    editingComment?.let { target ->
        val bn = language == AppLanguage.BN
        androidx.compose.material3.AlertDialog(
            onDismissRequest = { editingComment = null },
            title = { Text(if (bn) "মন্তব্য সম্পাদনা" else "Edit comment") },
            text = {
                Column(
                    modifier = Modifier.fillMaxWidth(),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    // The same formatting tools as the thread composer: an edit is
                    // written with the same markdown a new comment is.
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .horizontalScroll(rememberScrollState()),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        TextButton(onClick = {
                            editingCommentPreview = false
                            applyEditingCommentText(
                                MarkdownInsert.wrap(
                                    editingCommentText.text,
                                    editingCommentText.selection.start,
                                    editingCommentText.selection.end,
                                    "**",
                                    "**",
                                    if (bn) "বোল্ড" else "bold",
                                ),
                            )
                        }) { Text("B", fontWeight = FontWeight.Bold) }
                        TextButton(onClick = {
                            editingCommentPreview = false
                            applyEditingCommentText(
                                MarkdownInsert.wrap(
                                    editingCommentText.text,
                                    editingCommentText.selection.start,
                                    editingCommentText.selection.end,
                                    "*",
                                    "*",
                                    if (bn) "ইটালিক" else "italic",
                                ),
                            )
                        }) { Text("I", fontStyle = FontStyle.Italic) }
                        TextButton(onClick = {
                            editingCommentPreview = false
                            applyEditingCommentText(
                                MarkdownInsert.wrap(
                                    editingCommentText.text,
                                    editingCommentText.selection.start,
                                    editingCommentText.selection.end,
                                    "`",
                                    "`",
                                    if (bn) "কোড" else "code",
                                ),
                            )
                        }) { Text("</>") }
                        TextButton(onClick = {
                            editingCommentPreview = false
                            applyEditingCommentText(
                                MarkdownInsert.link(
                                    editingCommentText.text,
                                    editingCommentText.selection.start,
                                    editingCommentText.selection.end,
                                ),
                            )
                        }) { Text("🔗") }
                        TextButton(onClick = { editingCommentPreview = !editingCommentPreview }) {
                            Icon(
                                imageVector = if (editingCommentPreview) {
                                    Icons.Rounded.Edit
                                } else {
                                    Icons.Rounded.Visibility
                                },
                                contentDescription = if (bn) "প্রিভিউ" else "Preview",
                                modifier = Modifier.size(18.dp),
                                tint = tokens.mutedText,
                            )
                        }
                    }
                    if (editingCommentPreview) {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .heightIn(min = 72.dp)
                                .clip(RoundedCornerShape(10.dp))
                                .border(1.dp, tokens.border, RoundedCornerShape(10.dp))
                                .padding(12.dp),
                        ) {
                            if (editingCommentText.text.isBlank()) {
                                Text(
                                    text = if (bn) "প্রিভিউ দেখানোর মতো কিছু নেই…" else "Nothing to preview yet.",
                                    style = MaterialTheme.typography.bodyMedium,
                                    color = tokens.mutedText,
                                )
                            } else {
                                PostMarkdownRenderer(
                                    markdown = editingCommentText.text,
                                    style = MaterialTheme.typography.bodyMedium,
                                )
                            }
                        }
                    } else {
                        androidx.compose.material3.OutlinedTextField(
                            value = editingCommentText,
                            onValueChange = { editingCommentText = it },
                            minLines = 3,
                            maxLines = 8,
                            modifier = Modifier.fillMaxWidth(),
                            label = { Text(if (bn) "আপনার মন্তব্য" else "Your comment") },
                        )
                    }
                }
            },
            confirmButton = {
                TextButton(
                    enabled = editingCommentText.text.trim().isNotEmpty(),
                    onClick = {
                        val updated = editingCommentText.text.trim()
                        editingComment = null
                        scope.launch {
                            runCatching { repository.updateComment(target.id, updated) }
                                .onSuccess {
                                    val nowIso = java.time.Instant.now().toString()
                                    comments = comments.map { c ->
                                        if (c.id == target.id) c.copy(body = updated, editedAt = nowIso) else c
                                    }
                                }
                                .onFailure { err ->
                                    bannerMessage = err.message ?: "Could not update comment."
                                }
                        }
                    },
                ) {
                    Text(if (bn) "সংরক্ষণ" else "Save")
                }
            },
            dismissButton = {
                TextButton(onClick = { editingComment = null }) {
                    Text(if (bn) "বাতিল" else "Cancel")
                }
            },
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

    if (showReportDialog && post != null && viewerUid != null) {
        ReportAbuseDialog(
            language = language,
            onDismiss = { showReportDialog = false },
            onSubmit = { reason, details ->
                scope.launch {
                    runCatching {
                        repository.submitReport(
                            reporterUid = viewerUid,
                            subjectType = "post",
                            subjectId = post!!.id,
                            reason = reason,
                            details = details,
                        )
                    }.onSuccess {
                        showReportDialog = false
                        bannerMessage = "Report submitted to BSDC moderators."
                    }.onFailure { err ->
                        showReportDialog = false
                        bannerMessage = err.message ?: "Could not submit report."
                    }
                }
            },
        )
    }
}

@Composable
private fun CommentRow(
    comment: FeedComment,
    imageLoader: ImageLoader,
    canMarkAnswer: Boolean,
    isCommentOwner: Boolean,
    canInteract: Boolean,
    focused: Boolean = false,
    language: AppLanguage,
    onOpenProfile: (String) -> Unit,
    onShare: () -> Unit,
    onLike: () -> Unit,
    onReply: () -> Unit,
    onToggleAnswer: () -> Unit,
    onEdit: () -> Unit = {},
    onDelete: () -> Unit,
    onOpenImage: (String, String) -> Unit,
    modifier: Modifier = Modifier,
) {
    val tokens = BsdcThemeTokens.colors
    val indentDp = (comment.depth.coerceIn(0, 3) * 18).dp
    val commentAuthorTarget = comment.author?.username?.takeIf { it.isNotBlank() }
        ?: comment.author?.uid.orEmpty()

    Row(
        modifier = modifier
            .fillMaxWidth()
            .padding(start = indentDp),
    ) {
        if (comment.depth > 0) {
            Box(
                modifier = Modifier
                    .padding(end = 10.dp)
                    .width(2.dp)
                    .height(72.dp)
                    .background(tokens.border),
            )
        }
        val doubleTapHaptic = LocalHapticFeedback.current
        BsdcCard(
            modifier = Modifier
                .fillMaxWidth()
                .then(
                    if (canInteract) {
                        Modifier.pointerInput(comment.id, comment.liked) {
                            detectTapGestures(
                                onDoubleTap = {
                                    doubleTapHaptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                    if (!comment.liked) onLike()
                                },
                            )
                        }
                    } else {
                        Modifier
                    },
                )
                .then(
                    if (focused) {
                        Modifier.border(2.dp, tokens.brandStrong, RoundedCornerShape(22.dp))
                    } else if (comment.isAnswer) {
                        Modifier.border(1.5.dp, tokens.brandStrong, RoundedCornerShape(22.dp))
                    } else {
                        Modifier
                    },
                ),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier
                        .clip(RoundedCornerShape(8.dp))
                        .clickable(enabled = commentAuthorTarget.isNotBlank()) {
                            onOpenProfile(commentAuthorTarget)
                        },
                ) {
                    BsdcAvatar(
                        avatarUrl = comment.author?.avatarUrl.orEmpty(),
                        displayName = comment.author?.displayName ?: "Member",
                        imageLoader = imageLoader,
                        size = 30.dp,
                    )
                    Text(
                        text = comment.author?.displayName ?: "Member",
                        style = MaterialTheme.typography.titleMedium,
                    )
                    BsdcVerifiedGlyph(verifiedUntil = comment.author?.verifiedUntil)
                    if (!comment.editedAt.isNullOrBlank()) {
                        Text(
                            text = if (language == AppLanguage.BN) "(সম্পাদিত)" else "(edited)",
                            style = MaterialTheme.typography.labelSmall,
                            color = tokens.mutedText,
                        )
                    }
                }
                if (comment.isAnswer) {
                    BsdcBadge(
                        label = if (language == AppLanguage.BN) "গৃহীত উত্তর" else "Accepted Answer",
                        tone = BsdcTone.OK,
                    )
                }
            }

            if (comment.body.isNotBlank()) {
                // Comments are member markdown like any other: the reader's own
                // renderer, at comment size, with pictures opening in the lightbox.
                PostMarkdownRenderer(
                    markdown = comment.body,
                    style = MaterialTheme.typography.bodyMedium,
                    imageBlock = { pictureUrl, pictureAlt ->
                        val description = pictureAlt.ifBlank {
                            if (language == AppLanguage.BN) {
                                "মন্তব্যের ছবি"
                            } else {
                                "Picture in this comment"
                            }
                        }
                        BsdcImgbbImage(
                            fullUrl = pictureUrl,
                            thumbUrl = pictureUrl,
                            contentDescription = description,
                            imageLoader = imageLoader,
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(10.dp))
                                .pointerInput(pictureUrl) {
                                    detectTapGestures(
                                        onTap = { onOpenImage(pictureUrl, description) },
                                    )
                                },
                        )
                    },
                )
            }

            comment.image?.let { picture ->
                val description = picture.alt.ifBlank {
                    if (language == AppLanguage.BN) {
                        "মন্তব্যের সঙ্গে সংযুক্ত ছবি"
                    } else {
                        "Picture attached to the comment"
                    }
                }
                // The ratio is reserved before the bytes arrive, which is what
                // stops every comment below from jumping down once it loads.
                val ratio = picture.ratio
                BsdcImgbbImage(
                    fullUrl = picture.url,
                    thumbUrl = picture.thumbUrl,
                    contentDescription = description,
                    imageLoader = imageLoader,
                    modifier = Modifier
                        .fillMaxWidth()
                        .then(
                            if (ratio != null) {
                                Modifier.aspectRatio(ratio)
                            } else {
                                Modifier.heightIn(max = 260.dp)
                            },
                        ),
                    targetWidthPx = 640,
                    contentScale = ContentScale.Crop,
                    onTapOpenLightbox = { onOpenImage(picture.url, description) },
                )
            }

            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Icon(
                    imageVector = Icons.Rounded.Share,
                    contentDescription = if (language == AppLanguage.BN) "মন্তব্য শেয়ার" else "Share comment",
                    tint = tokens.mutedText,
                    modifier = Modifier
                        .size(18.dp)
                        .clickable(onClick = onShare),
                )
                val commentHaptic = LocalHapticFeedback.current
                val heartColor by animateColorAsState(
                    targetValue = if (comment.liked) Color(0xFFF43F6E) else tokens.mutedText,
                    animationSpec = tween(if (BsdcThemeTokens.reducedMotion) 0 else 160),
                    label = "commentHeartColor",
                )
                val heartScale by animateFloatAsState(
                    targetValue = if (comment.liked && !BsdcThemeTokens.reducedMotion) 1.2f else 1f,
                    animationSpec = BsdcMotionSpecs.ReactionPopSpring,
                    label = "commentHeartScale",
                )
                Row(
                    modifier = Modifier
                        .clip(RoundedCornerShape(999.dp))
                        .background(
                            if (comment.liked) Color(0x1FF43F6E) else Color.Transparent,
                        )
                        .clickable(enabled = canInteract) {
                            commentHaptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                            onLike()
                        }
                        .padding(horizontal = 8.dp, vertical = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    Icon(
                        imageVector = if (comment.liked) Icons.Rounded.Favorite else Icons.Rounded.FavoriteBorder,
                        contentDescription = if (language == AppLanguage.BN) "মন্তব্য পছন্দ" else "Like comment",
                        tint = heartColor,
                        modifier = Modifier
                            .size(16.dp)
                            .graphicsLayer {
                                scaleX = heartScale
                                scaleY = heartScale
                            },
                    )
                    BsdcRollingCounter(
                        count = comment.likes.toLong(),
                        language = language,
                        style = MaterialTheme.typography.labelMedium,
                        color = heartColor,
                        fontWeight = if (comment.liked) FontWeight.Bold else FontWeight.Medium,
                    )
                }

                if (comment.depth < 3) {
                    Row(
                        modifier = Modifier
                            .clip(RoundedCornerShape(8.dp))
                            .clickable(enabled = canInteract, onClick = onReply)
                            .padding(horizontal = 6.dp, vertical = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.Reply,
                            contentDescription = "Reply",
                            tint = tokens.mutedText,
                            modifier = Modifier.size(15.dp),
                        )
                        Text(
                            text = if (language == AppLanguage.BN) "উত্তর" else "Reply",
                            style = MaterialTheme.typography.labelMedium,
                            color = tokens.mutedText,
                        )
                    }
                }

                if (canMarkAnswer) {
                    Row(
                        modifier = Modifier
                            .clip(RoundedCornerShape(8.dp))
                            .clickable(onClick = onToggleAnswer)
                            .padding(horizontal = 6.dp, vertical = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.CheckCircle,
                            contentDescription = "Mark answer",
                            tint = if (comment.isAnswer) tokens.brandStrong else tokens.mutedText,
                            modifier = Modifier.size(15.dp),
                        )
                        Text(
                            text = if (comment.isAnswer) "Unmark" else "Mark answer",
                            style = MaterialTheme.typography.labelMedium,
                            color = if (comment.isAnswer) tokens.brandStrong else tokens.mutedText,
                        )
                    }
                }

                if (isCommentOwner) {
                    Icon(
                        imageVector = Icons.Rounded.Edit,
                        contentDescription = if (language == AppLanguage.BN) "মন্তব্য সম্পাদনা" else "Edit comment",
                        tint = tokens.mutedText,
                        modifier = Modifier
                            .size(17.dp)
                            .clickable(onClick = onEdit),
                    )
                    Icon(
                        imageVector = Icons.Rounded.DeleteOutline,
                        contentDescription = "Delete comment",
                        tint = tokens.mutedText,
                        modifier = Modifier
                            .size(18.dp)
                            .clickable(onClick = onDelete),
                    )
                }
            }
        }
    }
}

/**
 * The zero-based LazyColumn position of a requested comment.
 *
 * Keep this in step with the item sequence in PostDetailScreen: the header and
 * the three footer/discussion items are always present, while banners, media,
 * body/ad splits, code and polls add items before the comments. Returning null
 * while loading or when the row is absent prevents an invalid scroll target.
 */
internal fun commentPermalinkListIndex(
    post: FeedPost,
    comments: List<FeedComment>,
    loadingComments: Boolean,
    hasBanner: Boolean,
    focusCommentId: String?,
): Int? {
    if (loadingComments || focusCommentId.isNullOrBlank()) return null
    val commentIndex = flattenCommentTree(comments).indexOfFirst { it.id == focusCommentId }
    if (commentIndex < 0) return null

    var precedingItems = 1 // header
    if (hasBanner) precedingItems += 1
    if (post.media.isNotEmpty() || post.coverUrl.isNotBlank()) precedingItems += 1
    if (post.body.isNotBlank()) {
        precedingItems += if (findArticleInlineAdSplit(post.body, post.kind) > 0) 3 else 1
    }
    if (post.kind == PostKind.SNIPPET && post.code.isNotBlank()) precedingItems += 1
    if (post.kind == PostKind.POLL && post.poll.isNotEmpty()) precedingItems += 1
    precedingItems += 3 // reactions, sponsored ad, comments heading
    return precedingItems + commentIndex
}

private fun flattenCommentTree(comments: List<FeedComment>): List<FeedComment> {
    if (comments.isEmpty()) return emptyList()
    val byParent = comments.groupBy { it.parentId }
    val result = mutableListOf<FeedComment>()

    fun walk(parentId: String?, depth: Int) {
        val children = byParent[parentId].orEmpty().sortedWith(
            compareByDescending<FeedComment> { it.isAnswer }.thenBy { it.createdAt },
        )
        for (c in children) {
            result += c.copy(depth = depth.coerceAtMost(3))
            walk(c.id, depth + 1)
        }
    }

    walk(null, 0)
    val seen = result.mapTo(HashSet()) { it.id }
    for (c in comments) {
        if (!seen.contains(c.id)) result += c
    }
    return result
}

/**
 * Finds a blank-line paragraph boundary roughly 42% through an article body
 * without ever splitting inside a fenced code block (``` or ~~~).
 */
private fun findArticleInlineAdSplit(body: String, kind: PostKind): Int {
    if (body.length < 480) return -1
    if (body.length < 900 && kind != PostKind.ARTICLE) return -1
    val target = (body.length * 0.42f).toInt()
    var inFence = false
    var cursor = 0
    var best = -1
    val lines = body.split('\n')
    for (line in lines) {
        val trimmed = line.trimStart()
        if (trimmed.startsWith("```") || trimmed.startsWith("~~~")) {
            inFence = !inFence
        }
        cursor += line.length + 1
        if (!inFence && line.isBlank() && cursor in 240..(body.length - 200)) {
            if (best == -1 || kotlin.math.abs(cursor - target) < kotlin.math.abs(best - target)) {
                best = cursor
            }
        }
    }
    return if (best in 1 until body.length) best else -1
}

