package bd.info.bsdc.app.feature.compose

import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.AddPhotoAlternate
import androidx.compose.material.icons.rounded.Image
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Drafts
import androidx.compose.material.icons.rounded.Publish
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Save
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.font.FontWeight
import bd.info.bsdc.app.core.designsystem.BsdcBackButton
import bd.info.bsdc.app.core.designsystem.BsdcConfirmDialog
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import bd.info.bsdc.app.core.common.BanglaDigitFormatter
import bd.info.bsdc.app.core.designsystem.BsdcAnimatedEntrance
import bd.info.bsdc.app.core.designsystem.BsdcBadge
import bd.info.bsdc.app.core.designsystem.BsdcButton
import bd.info.bsdc.app.core.designsystem.BsdcCard
import bd.info.bsdc.app.core.designsystem.BsdcStatusBanner
import bd.info.bsdc.app.core.designsystem.BsdcSuggestionsEngine
import bd.info.bsdc.app.core.designsystem.BsdcThemeTokens
import bd.info.bsdc.app.core.designsystem.BsdcTone
import bd.info.bsdc.app.core.media.BsdcImgbbImage
import bd.info.bsdc.app.core.media.BsdcGalleryPickerSheet
import bd.info.bsdc.app.core.media.BsdcMediaRepository
import bd.info.bsdc.app.core.media.BsdcGalleryLogic
import bd.info.bsdc.app.core.media.GalleryCopy
import bd.info.bsdc.app.core.media.GalleryFilter
import bd.info.bsdc.app.core.model.AppLanguage
import bd.info.bsdc.app.core.model.BsdcGalleryImage
import bd.info.bsdc.app.core.model.MediaPurpose
import bd.info.bsdc.app.core.model.PostKind
import bd.info.bsdc.app.core.designsystem.BsdcCodeSnippetBlock
import bd.info.bsdc.app.core.designsystem.MarkdownEdit
import bd.info.bsdc.app.core.designsystem.MarkdownInsert
import bd.info.bsdc.app.core.designsystem.PostMarkdownRenderer
import coil3.ImageLoader

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * How many pictures one post carries.
 *
 * Named because the number is the contract in five places — the system picker's own limit, the
 * room left in the strip, the disabled state of both doors, and the room a library pick may use —
 * and the label next to it prints the Bengali digit rather than the number, so nothing here can
 * be found by a search for `6`.
 */
private const val MAX_POST_IMAGES = 6

private val CodeLanguages = listOf(
    "kotlin", "java", "typescript", "javascript", "python", "sql", "bash", "go", "rust", "json",
)

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun PostComposerScreen(
    authorUid: String,
    composeRepository: ComposeRepository,
    mediaRepository: BsdcMediaRepository,
    imageLoader: ImageLoader,
    language: AppLanguage,
    initialDraft: PostComposerDraft = PostComposerDraft(language = language),
    /**
     * Opens a fresh composer addressed to one group channel.
     *
     * Applied after the draft is seeded, not instead of it, because the two are not in conflict: a
     * draft restored for editing may already live in a channel, and a caller's target only speaks for
     * a *new* post. Marking it touched is deliberate — the member came from the channel, so the key
     * belongs in the payload even though they never opened the picker.
     */
    initialChannelId: String? = null,
    initialChannelName: String? = null,
    /** When non-null, loads an existing post via [ComposeRepository.fetchPostDraftForEdit] for `/compose/:postId`. */
    editPostId: String? = null,
    /** When non-null (e.g. standalone `/compose/:postId` edit route), displays a TopAppBar with Back navigation. */
    onBack: (() -> Unit)? = null,
    onPublished: (PublishedResult) -> Unit,
    modifier: Modifier = Modifier,
) {
    val tokens = BsdcThemeTokens.colors
    val context = LocalContext.current
    val uploadStaging = remember(context) { ComposerUploadStaging(context.applicationContext) }
    val scope = rememberCoroutineScope()
    val haptic = LocalHapticFeedback.current
    val bn = language == AppLanguage.BN
    val isEditing = !editPostId.isNullOrBlank()

    var draft by remember { mutableStateOf(initialDraft) }
    var loadedOriginalSignature by remember(editPostId) { mutableStateOf<String?>(null) }
    var showDiscardDialog by remember { mutableStateOf(false) }
    var pollVoteLocked by remember { mutableStateOf(false) }
    var errorMsg by remember { mutableStateOf<String?>(null) }
    var statusMsg by remember { mutableStateOf<String?>(null) }
    // The body field keeps its own selection so the formatting buttons can act on
    // what is selected; the draft keeps the text, which is what gets saved.
    var bodyField by remember { mutableStateOf(TextFieldValue(initialDraft.body)) }

    LaunchedEffect(editPostId) {
        val targetId = editPostId?.trim().orEmpty()
        if (targetId.isEmpty() || draft.remotePostId == targetId) return@LaunchedEffect
        runCatching { composeRepository.fetchPostDraftForEdit(targetId) }
            .onSuccess { (loaded, locked) ->
                draft = loaded
                bodyField = TextFieldValue(loaded.body)
                loadedOriginalSignature = "${loaded.title}\u0000${loaded.body}\u0000${loaded.tags.joinToString(",")}"
                pollVoteLocked = locked
                if (locked) {
                    statusMsg = if (bn) {
                        "এই পোলে ইতোমধ্যে ভোট পড়েছে — বিকল্পসমূহ লক করা আছে।"
                    } else {
                        "Poll options are locked because votes have already been cast."
                    }
                }
            }
            .onFailure { err ->
                errorMsg = err.message ?: if (bn) "পোস্ট লোড করা যায়নি।" else "Could not load post for editing."
            }
    }

    fun applyMarkdown(edit: MarkdownEdit?) {
        if (edit == null) return
        bodyField = TextFieldValue(edit.text, TextRange(edit.start, edit.end))
        draft = draft.copy(body = edit.text)
    }
    var mode by remember { mutableStateOf(MkComposerMode.WRITE) }

    /**
     * The rooms this member may post into.
     *
     * A failure here is not fatal and must not look like one: the feed needs no channel list, so a
     * member who cannot load their channels can still publish — the row simply says the list could
     * not be read, and the pickers stay closed. Nothing about the draft changes on a fetch failure.
     */
    var channels by remember { mutableStateOf<List<PostableChannel>>(emptyList()) }
    var channelsUnavailable by remember { mutableStateOf(false) }
    var showChannelSheet by remember { mutableStateOf(false) }
    var showVisibilitySheet by remember { mutableStateOf(false) }
    var curatedTags by remember { mutableStateOf<List<CuratedTagItem>>(emptyList()) }
    var tagInput by remember { mutableStateOf("") }
    var publishing by remember { mutableStateOf(false) }
    var savingDraft by remember { mutableStateOf(false) }
    var showSavedDraftsSheet by remember { mutableStateOf(false) }
    var showLibrary by remember { mutableStateOf(false) }
    val library = GalleryCopy.forLanguage(bn)

    val savedLocalDrafts by composeRepository.observeLocalDrafts().collectAsState(initial = emptyList())

    LaunchedEffect(Unit) {
        curatedTags = composeRepository.fetchCuratedTags()
        runCatching { composeRepository.fetchPostableChannels() }
            .onSuccess { channels = it }
            .onFailure { channelsUnavailable = true }
    }

    // Room offline draft auto-save every time any meaningful editor value settles for 1.5s.
    LaunchedEffect(draft) {
        val isPristine = draft.title.isBlank() &&
            draft.body.isBlank() &&
            draft.code.isBlank() &&
            draft.tags.isEmpty() &&
            draft.pollOptions.all(String::isBlank) &&
            draft.kind == PostKind.POST &&
            draft.visibility == "public" &&
            draft.channelId == null &&
            !draft.channelTouched &&
            draft.coverUrl.isBlank() &&
            draft.media.isEmpty() &&
            !draft.isSensitive &&
            draft.allowComments &&
            draft.remotePostId == null
        if (isPristine) return@LaunchedEffect
        delay(1_500L)
        try {
            composeRepository.saveLocalDraft(draft)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            errorMsg = if (bn) {
                "অফলাইন খসড়া সংরক্ষণ করা যায়নি; আবার চেষ্টা করুন।"
            } else {
                "Could not save the offline draft. Try again."
            }
        }
    }

    fun uploadAttachment(localKey: String, uri: android.net.Uri) {
        scope.launch {
            runCatching {
                mediaRepository.uploadImageUri(
                    uri = uri,
                    purpose = MediaPurpose.POST_IMAGE,
                    onProgress = { pct ->
                        draft = draft.copy(
                            media = draft.media.map {
                                if (it.localKey == localKey) it.copy(progressPct = pct) else it
                            },
                        )
                    },
                )
            }.onSuccess { result ->
                val completedDraft = draft.copy(
                    media = draft.media.map {
                        if (it.localKey == localKey) {
                            it.copy(
                                mediaId = result.assetId.orEmpty(),
                                url = result.url,
                                thumbUrl = result.thumbUrl,
                                progressPct = 100,
                                stage = AttachmentUploadStage.READY,
                                error = null,
                            )
                        } else {
                            it
                        }
                    },
                )
                draft = completedDraft
                runCatching { composeRepository.saveLocalDraft(completedDraft) }
                    .onSuccess { uploadStaging.deleteAttachment(uri) }
                    .onFailure { err ->
                        if (err is CancellationException) throw err
                        errorMsg = if (bn) {
                            "আপলোড সম্পন্ন হলেও খসড়া সংরক্ষণ করা যায়নি।"
                        } else {
                            "Upload finished, but the local draft could not be saved."
                        }
                    }
            }.onFailure { err ->
                if (err is CancellationException) throw err
                val failedDraft = draft.copy(
                    media = draft.media.map {
                        if (it.localKey == localKey) {
                            it.copy(
                                stage = AttachmentUploadStage.FAILED,
                                error = if (bn) "আপলোড ব্যর্থ হয়েছে। আবার চেষ্টা করুন।" else "Upload failed. Tap retry.",
                            )
                        } else {
                            it
                        }
                    },
                )
                draft = failedDraft
                if (failedDraft.media.any { it.localKey == localKey }) {
                    runCatching { composeRepository.saveLocalDraft(failedDraft) }
                        .onFailure { if (it is CancellationException) throw it }
                } else {
                    uploadStaging.deleteAttachment(uri)
                }
            }
        }
    }

    /**
     * Attach pictures the member already hosted, without uploading them.
     *
     * The row carries everything an attachment needs — the stored address, the thumbnail the host
     * made, the caption written when it was first posted and, above all, the `media_assets` id — so
     * `isReady` is true on arrival and the publish path sees an attachment that finished rather than
     * one to be waited for. A tile whose address is already in the strip is dropped, and a pick that
     * would not fit the six slots is not taken: the last picture that fitted is kept, in the order
     * it was tapped.
     */
    fun attachPickedFromLibrary(picked: List<BsdcGalleryImage>) {
        val next = BsdcGalleryLogic.mergeInto(
            current = draft.media,
            picked = picked,
            room = BsdcGalleryLogic.roomFor(draft.media.size, MAX_POST_IMAGES),
            urlOf = { it.url },
            create = { image ->
                ComposerMediaAttachment(
                    localUri = null,
                    mediaId = image.id,
                    url = image.url,
                    thumbUrl = image.thumbUrl.ifEmpty { image.url },
                    altText = image.altText,
                    progressPct = 100,
                    stage = AttachmentUploadStage.READY,
                )
            },
        )
        if (next.size == draft.media.size) return
        draft = draft.copy(media = next)
    }

    val mediaPicker = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.PickMultipleVisualMedia(MAX_POST_IMAGES),
    ) { uris ->
        if (uris.isEmpty()) return@rememberLauncherForActivityResult
        val ownerDraftId = draft.localDraftId
        scope.launch {
            val selected = uris.take((MAX_POST_IMAGES - draft.media.size).coerceAtLeast(0))
            val staged = mutableListOf<ComposerMediaAttachment>()
            selected.forEach { sourceUri ->
                val pending = ComposerMediaAttachment(stage = AttachmentUploadStage.UPLOADING)
                runCatching {
                    uploadStaging.persist(sourceUri, ownerDraftId, pending.localKey)
                }.onSuccess { durableUri ->
                    staged += pending.copy(localUri = durableUri)
                }.onFailure { err ->
                    if (err is CancellationException) throw err
                    errorMsg = if (bn) {
                        "ছবিটি খসড়ায় সংরক্ষণ করা যায়নি।"
                    } else {
                        "Could not preserve the selected image for retry."
                    }
                }
            }
            if (draft.localDraftId != ownerDraftId) {
                staged.forEach { uploadStaging.deleteAttachment(it.localUri) }
                return@launch
            }
            val attachments = staged.take((MAX_POST_IMAGES - draft.media.size).coerceAtLeast(0))
            staged.drop(attachments.size).forEach { uploadStaging.deleteAttachment(it.localUri) }
            if (attachments.isEmpty()) return@launch

            val preparedDraft = draft.copy(media = draft.media + attachments)
            draft = preparedDraft
            try {
                // Commit the durable file URIs before any network upload starts. If the process dies
                // now or during upload, Room can restore a retryable FAILED attachment.
                composeRepository.saveLocalDraft(preparedDraft)
            } catch (err: Exception) {
                if (err is CancellationException) throw err
                val message = if (bn) {
                    "খসড়া সংরক্ষণ করা যায়নি; আবার চেষ্টা করুন।"
                } else {
                    "Could not save the draft before upload; please retry."
                }
                val failedDraft = preparedDraft.copy(
                    media = preparedDraft.media.map { item ->
                        if (attachments.any { it.localKey == item.localKey }) {
                            item.copy(stage = AttachmentUploadStage.FAILED, error = message)
                        } else {
                            item
                        }
                    },
                )
                draft = failedDraft
                errorMsg = message
                return@launch
            }
            attachments.forEach { item ->
                item.localUri?.let { uri -> uploadAttachment(item.localKey, uri) }
            }
        }
    }

    LaunchedEffect(initialChannelId, initialDraft.remotePostId) {
        if (initialChannelId.isNullOrBlank() || initialDraft.remotePostId != null) return@LaunchedEffect
        draft = draft.copy(
            channelId = initialChannelId,
            channelTouched = true,
            // A channel cannot carry `private`, so the audience moves rather than the destination.
            visibility = ChannelRules.reconcileVisibility(
                ComposerVisibility.fromWire(draft.visibility),
                initialChannelId,
            ).wire,
        )
        if (!initialChannelName.isNullOrBlank()) {
            statusMsg = if (bn) {
                "পোস্টটি #$initialChannelName চ্যানেলে যাবে।"
            } else {
                "This post will go in #$initialChannelName."
            }
        }
    }

    val markdownReport = remember(draft.body) { MarkdownInspector.analyze(draft.body) }

    val detectedHashtags = remember(draft.body, draft.tags) {
        ComposerValidationEngine.extractHashtags(draft.body)
            .filterNot { it in draft.tags }
    }
    val assistantTags = remember(draft.body, draft.tags, detectedHashtags) {
        BsdcSuggestionsEngine.analyzeComposerDraft(draft.body, draft.tags)
            .suggestedTags
            .filterNot { it in draft.tags || it in detectedHashtags }
            .distinct()
    }
    val draftTagSuggestions = remember(detectedHashtags, assistantTags) {
        (detectedHashtags + assistantTags).distinct()
    }

    val tagSuggestions = remember(tagInput, curatedTags, draft.tags) {
        val needle = ComposerValidationEngine.normalizeTag(tagInput)
        if (needle.isEmpty()) {
            curatedTags.filterNot { it.slug in draft.tags }.take(8)
        } else {
            curatedTags.filter {
                it.slug !in draft.tags &&
                    (it.slug.contains(needle) || it.nameEn.lowercase().contains(needle))
            }.take(8)
        }
    }

    val currentSignature = "${draft.title}\u0000${draft.body}\u0000${draft.tags.joinToString(",")}"
    val hasUnsavedChanges = if (isEditing) {
        loadedOriginalSignature != null && loadedOriginalSignature != currentSignature
    } else {
        draft.title.isNotBlank() || draft.body.isNotBlank()
    }

    fun requestNavigateBack() {
        val backCallback = onBack ?: return
        if (hasUnsavedChanges && !publishing) {
            showDiscardDialog = true
        } else {
            backCallback()
        }
    }

    BackHandler(
        enabled = showDiscardDialog ||
            showLibrary ||
            showSavedDraftsSheet ||
            showChannelSheet ||
            showVisibilitySheet ||
            mode != MkComposerMode.WRITE ||
            onBack != null,
    ) {
        when {
            showDiscardDialog -> showDiscardDialog = false
            showLibrary -> showLibrary = false
            showSavedDraftsSheet -> showSavedDraftsSheet = false
            showChannelSheet -> showChannelSheet = false
            showVisibilitySheet -> showVisibilitySheet = false
            mode != MkComposerMode.WRITE -> mode = MkComposerMode.WRITE
            else -> requestNavigateBack()
        }
    }

    val composerListContent: @Composable (Modifier) -> Unit = { listModifier ->
    LazyColumn(
        modifier = listModifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item("top_controls") {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                MkComposerModeSwitch(
                    mode = mode,
                    onModeChange = { next -> mode = next },
                    bn = bn,
                )
                if (savedLocalDrafts.isNotEmpty()) {
                    TextButton(onClick = { showSavedDraftsSheet = true }) {
                        Icon(Icons.Rounded.Drafts, contentDescription = null, modifier = Modifier.size(16.dp))
                        Spacer(Modifier.width(4.dp))
                        Text(
                            if (bn) {
                                "খসড়া (${BanglaDigitFormatter.formatCount(savedLocalDrafts.size.toLong(), language)})"
                            } else {
                                "Drafts (${savedLocalDrafts.size})"
                            },
                        )
                    }
                }
            }
        }

        errorMsg?.let { msg ->
            item("error") {
                BsdcStatusBanner(
                    title = if (bn) "যাচাইকরণ ত্রুটি" else "Please review",
                    body = msg,
                    tone = BsdcTone.BAD,
                )
            }
        }

        statusMsg?.let { msg ->
            item("status") {
                BsdcStatusBanner(
                    title = if (bn) "সংরক্ষিত" else "Saved",
                    body = msg,
                    tone = BsdcTone.OK,
                )
            }
        }

        item("kind_selector") {
            Row(
                modifier = Modifier.horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                PostKind.entries.forEach { kind ->
                    FilterChip(
                        selected = draft.kind == kind,
                        onClick = { draft = draft.copy(kind = kind) },
                        label = {
                            Text(
                                when (kind) {
                                    PostKind.POST -> if (bn) "পোস্ট" else "Post"
                                    PostKind.ARTICLE -> if (bn) "আর্টিকেল" else "Article"
                                    PostKind.QUESTION -> if (bn) "প্রশ্ন" else "Question"
                                    PostKind.POLL -> if (bn) "পোল" else "Poll"
                                    PostKind.SNIPPET -> if (bn) "কোড স্নিপেট" else "Snippet"
                                },
                            )
                        },
                    )
                }
            }
        }

        item("audience") {
            val selectedChannel = channels.firstOrNull { it.id == draft.channelId }
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                MkAudienceRow(
                    channel = selectedChannel,
                    hasChannel = draft.channelId != null,
                    visibility = ComposerVisibility.fromWire(draft.visibility),
                    bn = bn,
                    onPickChannel = { showChannelSheet = true },
                    onPickVisibility = { showVisibilitySheet = true },
                )
                if (channelsUnavailable) {
                    Text(
                        text = if (bn) {
                            "চ্যানেলের তালিকা আনা যায়নি — পোস্টটি ফিডে যাবে।"
                        } else {
                            "Channels could not be loaded — this post will go to the feed."
                        },
                        style = MaterialTheme.typography.labelSmall,
                        color = tokens.danger,
                    )
                } else if (draft.channelId != null && selectedChannel == null && channels.isNotEmpty()) {
                    Text(
                        text = if (bn) {
                            "নির্বাচিত চ্যানেলটি এখন আর পাওয়া যাচ্ছে না — আবার বেছে নিন।"
                        } else {
                            "The chosen channel is no longer listed. Pick again before publishing."
                        },
                        style = MaterialTheme.typography.labelSmall,
                        color = tokens.danger,
                    )
                }
            }
        }

        if (mode != MkComposerMode.PREVIEW) {
            item("title_body") {
                BsdcCard {
                    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    OutlinedTextField(
                        value = draft.title,
                        onValueChange = { draft = draft.copy(title = it.take(140)) },
                        label = {
                            Text(
                                when (draft.kind) {
                                    PostKind.QUESTION -> if (bn) "আপনার প্রশ্ন" else "Your technical question"
                                    PostKind.POLL -> if (bn) "পোল শিরোনাম" else "Poll question"
                                    else -> if (bn) "শিরোনাম" else "Title"
                                },
                            )
                        },
                        textStyle = MaterialTheme.typography.headlineMedium.copy(
                            fontWeight = FontWeight.Bold,
                        ),
                        placeholder = {
                            Text(if (bn) "নতুন পোস্টের শিরোনাম এখানে…" else "New post title here…")
                        },
                        singleLine = false,
                        minLines = 1,
                        shape = RoundedCornerShape(16.dp),
                        modifier = Modifier.fillMaxWidth(),
                    )
                    Row(
                        modifier = Modifier.horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(2.dp),
                    ) {
                        // The same formatting the web editor offers, in the order a
                        // writer reaches for it. Each button is one entry in
                        // MarkdownInsert, which is unit-tested on the JVM.
                        TextButton(onClick = {
                            applyMarkdown(
                                MarkdownInsert.wrap(
                                    bodyField.text,
                                    bodyField.selection.start,
                                    bodyField.selection.end,
                                    "**",
                                    "**",
                                    if (bn) "বোল্ড লেখা" else "bold text",
                                ),
                            )
                        }) { Text("B", fontWeight = androidx.compose.ui.text.font.FontWeight.Bold) }
                        TextButton(onClick = {
                            applyMarkdown(
                                MarkdownInsert.wrap(
                                    bodyField.text,
                                    bodyField.selection.start,
                                    bodyField.selection.end,
                                    "*",
                                    "*",
                                    if (bn) "ইটালিক লেখা" else "italic text",
                                ),
                            )
                        }) { Text("I", fontStyle = androidx.compose.ui.text.font.FontStyle.Italic) }
                        TextButton(onClick = {
                            applyMarkdown(
                                MarkdownInsert.wrap(
                                    bodyField.text,
                                    bodyField.selection.start,
                                    bodyField.selection.end,
                                    "~~",
                                    "~~",
                                    "",
                                ),
                            )
                        }) { Text("S", textDecoration = androidx.compose.ui.text.style.TextDecoration.LineThrough) }
                        TextButton(onClick = {
                            applyMarkdown(
                                MarkdownInsert.wrap(
                                    bodyField.text,
                                    bodyField.selection.start,
                                    bodyField.selection.end,
                                    "`",
                                    "`",
                                    if (bn) "কোড" else "code",
                                ),
                            )
                        }) { Text("`") }
                        TextButton(onClick = {
                            applyMarkdown(
                                MarkdownInsert.linePrefix(
                                    bodyField.text,
                                    bodyField.selection.start,
                                    bodyField.selection.end,
                                    "## ",
                                ),
                            )
                        }) { Text("H2") }
                        TextButton(onClick = {
                            applyMarkdown(
                                MarkdownInsert.linePrefix(
                                    bodyField.text,
                                    bodyField.selection.start,
                                    bodyField.selection.end,
                                    "> ",
                                ),
                            )
                        }) { Text(">") }
                        TextButton(onClick = {
                            applyMarkdown(
                                MarkdownInsert.linePrefix(
                                    bodyField.text,
                                    bodyField.selection.start,
                                    bodyField.selection.end,
                                    "- ",
                                ),
                            )
                        }) { Text("•") }
                        TextButton(onClick = {
                            applyMarkdown(
                                MarkdownInsert.linePrefix(
                                    bodyField.text,
                                    bodyField.selection.start,
                                    bodyField.selection.end,
                                    "1. ",
                                ),
                            )
                        }) { Text("1.") }
                        TextButton(onClick = {
                            applyMarkdown(
                                MarkdownInsert.codeBlock(
                                    bodyField.text,
                                    bodyField.selection.start,
                                    bodyField.selection.end,
                                ),
                            )
                        }) { Text("</>") }
                        TextButton(onClick = {
                            applyMarkdown(
                                MarkdownInsert.link(
                                    bodyField.text,
                                    bodyField.selection.start,
                                    bodyField.selection.end,
                                ),
                            )
                        }) { Text("🔗") }
                        TextButton(onClick = {
                            applyMarkdown(
                                MarkdownInsert.table(
                                    bodyField.text,
                                    bodyField.selection.start,
                                    bodyField.selection.end,
                                ),
                            )
                        }) { Text("▦") }
                    }
                    OutlinedTextField(
                        value = bodyField,
                        onValueChange = { value ->
                            bodyField = value
                            draft = draft.copy(body = value.text)
                        },
                        label = {
                            Text(
                                if (bn) "Markdown-এ বিস্তারিত লিখুন (@উল্লেখ, #ট্যাগ)"
                                else "Body in Markdown (@mention, #tag supported)",
                            )
                        },
                        minLines = 8,
                        maxLines = 20,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    }
                }
            }

            if (draft.kind == PostKind.SNIPPET) {
                item("snippet_editor") {
                    BsdcCard {
                        Text(
                            text = if (bn) "কোড স্নিপেট" else "Code Snippet",
                            style = MaterialTheme.typography.titleMedium,
                        )
                        Row(
                            modifier = Modifier.horizontalScroll(rememberScrollState()),
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            CodeLanguages.forEach { lang ->
                                FilterChip(
                                    selected = draft.codeLanguage == lang,
                                    onClick = { draft = draft.copy(codeLanguage = lang) },
                                    label = { Text(lang) },
                                )
                            }
                        }
                        OutlinedTextField(
                            value = draft.code,
                            onValueChange = { draft = draft.copy(code = it) },
                            label = { Text("Source Code") },
                            minLines = 6,
                            maxLines = 16,
                            modifier = Modifier.fillMaxWidth(),
                        )
                    }
                }
            }

            if (draft.kind == PostKind.POLL) {
                item("poll_editor") {
                    BsdcCard {
                        Text(
                            text = if (bn) "পোলের বিকল্প (২–৬টি)" else "Poll Options (2 to 6)",
                            style = MaterialTheme.typography.titleMedium,
                        )
                        draft.pollOptions.forEachIndexed { idx, option ->
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                OutlinedTextField(
                                    value = option,
                                    onValueChange = { next ->
                                        draft = draft.copy(
                                            pollOptions = draft.pollOptions.mapIndexed { i, v ->
                                                if (i == idx) next.take(80) else v
                                            },
                                        )
                                    },
                                    label = { Text("Option ${idx + 1}") },
                                    singleLine = true,
                                    modifier = Modifier.weight(1f),
                                )
                                if (draft.pollOptions.size > 2) {
                                    IconButton(
                                        onClick = {
                                            draft = draft.copy(
                                                pollOptions = draft.pollOptions.filterIndexed { i, _ -> i != idx },
                                            )
                                        },
                                    ) {
                                        Icon(Icons.Rounded.Close, contentDescription = "Remove option")
                                    }
                                }
                            }
                        }
                        if (draft.pollOptions.size < 6) {
                            TextButton(
                                onClick = {
                                    draft = draft.copy(pollOptions = draft.pollOptions + "")
                                },
                            ) {
                                Icon(Icons.Rounded.Add, contentDescription = null)
                                Spacer(Modifier.width(4.dp))
                                Text(if (bn) "আরও বিকল্প যোগ করুন" else "Add option")
                            }
                        }
                    }
                }
            }
        }

        if (mode != MkComposerMode.PREVIEW) {
            item("editor_inspector") {
                MkComposerInspector(
                    report = markdownReport,
                    bn = bn,
                    onJumpToLine = { line ->
                        val (from, to) = MarkdownInspector.lineRange(draft.body, line)
                        bodyField = TextFieldValue(draft.body, TextRange(from, to))
                    },
                )
            }
        }

        if (mode != MkComposerMode.WRITE) {
            item("markdown_preview") {
                // `key(mode)` re-enters the card on every mode change, so SPLIT ↔ PREVIEW animates as
                // well as the first move into preview. The editor above is deliberately *not* animated
                // the same way: it would replay its entrance while the member is mid-thought, and a
                // text field that fades in under the cursor feels broken rather than designed.
                key(mode) {
                    BsdcAnimatedEntrance {
                        MkComposerPreviewCard(
                            title = draft.title,
                            body = draft.body,
                            code = draft.code,
                            codeLanguage = draft.codeLanguage,
                            showCode = draft.kind == PostKind.SNIPPET && draft.code.isNotBlank(),
                            split = mode == MkComposerMode.SPLIT,
                            bn = bn,
                            imageLoader = imageLoader,
                        )
                    }
                }
            }
        }

        // ImgBB Gallery Attachment Block
        item("media_block") {
            BsdcCard {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        text = if (bn) "ImgBB ছবি সংযুক্তি (${draft.media.size}/৬)" else "ImgBB Images (${draft.media.size}/6)",
                        style = MaterialTheme.typography.titleMedium,
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        BsdcButton(
                            label = if (bn) "ছবি যোগ করুন" else "Add Photos",
                            onClick = {
                                mediaPicker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
                            },
                            enabled = draft.media.size < MAX_POST_IMAGES,
                            secondary = true,
                            leadingIcon = Icons.Rounded.AddPhotoAlternate,
                        )
                        // The other door to the same six slots, and the reason a member
                        // does not save a photo to their own phone to attach it to their
                        // own post: the shelf holds what they already uploaded, with the
                        // caption they gave it.
                        BsdcButton(
                            label = library.open,
                            onClick = { showLibrary = true },
                            enabled = draft.media.size < MAX_POST_IMAGES,
                            secondary = true,
                            leadingIcon = Icons.Rounded.Image,
                        )
                    }
                }

                BsdcGalleryPickerSheet(
                    visible = showLibrary,
                    repository = mediaRepository,
                    imageLoader = imageLoader,
                    bn = bn,
                    max = (MAX_POST_IMAGES - draft.media.size).coerceAtLeast(1),
                    attached = draft.media.map { it.url },
                    initialFilter = GalleryFilter.POST_IMAGE,
                    onDismiss = { showLibrary = false },
                    onPicked = { picked ->
                        attachPickedFromLibrary(picked)
                        showLibrary = false
                    },
                )

                if (draft.media.isNotEmpty()) {
                    LazyRow(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        items(draft.media, key = { it.localKey }) { item ->
                            Column(
                                modifier = Modifier
                                    .width(180.dp)
                                    .clip(RoundedCornerShape(12.dp))
                                    .background(tokens.surfaceElevated)
                                    .border(1.dp, tokens.border, RoundedCornerShape(12.dp))
                                    .padding(8.dp),
                                verticalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                Box(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .height(110.dp),
                                ) {
                                    if (item.url.isNotBlank()) {
                                        BsdcImgbbImage(
                                            fullUrl = item.url,
                                            thumbUrl = item.thumbUrl,
                                            contentDescription = item.altText.ifBlank { "Attachment" },
                                            imageLoader = imageLoader,
                                            modifier = Modifier.fillMaxSize(),
                                        )
                                    } else {
                                        Box(
                                            modifier = Modifier
                                                .fillMaxSize()
                                                .background(tokens.brandSoft),
                                            contentAlignment = Alignment.Center,
                                        ) {
                                            Text(
                                                text = when (item.stage) {
                                                    AttachmentUploadStage.UPLOADING -> "${item.progressPct}%"
                                                    AttachmentUploadStage.FAILED -> if (bn) "ব্যর্থ" else "Failed"
                                                    AttachmentUploadStage.READY -> if (bn) "প্রস্তুত" else "Ready"
                                                },
                                                style = MaterialTheme.typography.labelLarge,
                                            )
                                        }
                                    }
                                    IconButton(
                                        onClick = {
                                            val updatedDraft = draft.copy(
                                                media = draft.media.filterNot { it.localKey == item.localKey },
                                            )
                                            draft = updatedDraft
                                            scope.launch {
                                                runCatching { composeRepository.saveLocalDraft(updatedDraft) }
                                                    .onSuccess { uploadStaging.deleteAttachment(item.localUri) }
                                            }
                                        },
                                        modifier = Modifier.align(Alignment.TopEnd),
                                    ) {
                                        Icon(Icons.Rounded.Close, contentDescription = "Remove")
                                    }
                                }
                                if (item.stage == AttachmentUploadStage.UPLOADING) {
                                    LinearProgressIndicator(
                                        progress = { item.progressPct / 100f },
                                        modifier = Modifier.fillMaxWidth(),
                                    )
                                } else if (item.stage == AttachmentUploadStage.FAILED) {
                                    Row(
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.SpaceBetween,
                                        modifier = Modifier.fillMaxWidth(),
                                    ) {
                                        Text(
                                            text = item.error ?: if (bn) "আপলোড ব্যর্থ হয়েছে।" else "Upload failed.",
                                            style = MaterialTheme.typography.labelSmall,
                                            color = tokens.danger,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                            modifier = Modifier.weight(1f),
                                        )
                                        item.localUri?.let { uri ->
                                            IconButton(
                                                onClick = {
                                                    val retryDraft = draft.copy(
                                                        media = draft.media.map {
                                                            if (it.localKey == item.localKey) {
                                                                it.copy(stage = AttachmentUploadStage.UPLOADING, progressPct = 0, error = null)
                                                            } else {
                                                                it
                                                            }
                                                        },
                                                    )
                                                    draft = retryDraft
                                                    scope.launch {
                                                        runCatching { composeRepository.saveLocalDraft(retryDraft) }
                                                            .onSuccess { uploadAttachment(item.localKey, uri) }
                                                            .onFailure { error ->
                                                                if (error is CancellationException) throw error
                                                                val failedDraft = draft.copy(
                                                                    media = draft.media.map {
                                                                        if (it.localKey == item.localKey) {
                                                                            it.copy(
                                                                                stage = AttachmentUploadStage.FAILED,
                                                                                error = if (bn) {
                                                                                    "আপলোড আবার শুরু করা যায়নি; আবার চেষ্টা করুন।"
                                                                                } else {
                                                                                    "Could not start the retry. Tap retry again."
                                                                                },
                                                                            )
                                                                        } else {
                                                                            it
                                                                        }
                                                                    },
                                                                )
                                                                draft = failedDraft
                                                                errorMsg = if (bn) {
                                                                    "খসড়া সংরক্ষণ করা যায়নি; আবার চেষ্টা করুন।"
                                                                } else {
                                                                    "Could not save the draft before retrying."
                                                                }
                                                            }
                                                    }
                                                },
                                            ) {
                                                Icon(
                                                    Icons.Rounded.Refresh,
                                                    contentDescription = if (bn) "আপলোড আবার চেষ্টা করুন" else "Retry upload",
                                                )
                                            }
                                        }
                                    }
                                } else {
                                    OutlinedTextField(
                                        value = item.altText,
                                        onValueChange = { alt ->
                                            draft = draft.copy(
                                                media = draft.media.map {
                                                    if (it.localKey == item.localKey) it.copy(altText = alt.take(120)) else it
                                                },
                                            )
                                        },
                                        label = { Text("Alt text") },
                                        singleLine = true,
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }

        // Tags & Autocomplete
        item("tags_block") {
            BsdcCard {
                Text(
                    text = if (bn) "বিষয় ও ট্যাগ (সর্বোচ্চ ৫টি)" else "Topics & Curated Tags (max 5)",
                    style = MaterialTheme.typography.titleMedium,
                )
                if (draft.tags.isNotEmpty()) {
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        draft.tags.forEach { slug ->
                            FilterChip(
                                selected = true,
                                onClick = { draft = draft.copy(tags = draft.tags - slug) },
                                label = { Text("#$slug") },
                                trailingIcon = { Icon(Icons.Rounded.Close, contentDescription = null, Modifier.size(14.dp)) },
                            )
                        }
                    }
                }
                OutlinedTextField(
                    value = tagInput,
                    onValueChange = { tagInput = it },
                    label = { Text(if (bn) "ট্যাগ খুঁজুন বা যোগ করুন" else "Search curated tags") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                )
                if (draftTagSuggestions.isNotEmpty() || tagSuggestions.isNotEmpty()) {
                    Row(
                        modifier = Modifier.horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        draftTagSuggestions.take(5).forEach { tag ->
                            BsdcBadge(
                                label = "+ #$tag",
                                tone = BsdcTone.INFO,
                                modifier = Modifier.clickable {
                                    if (draft.tags.size < 5) {
                                        draft = draft.copy(tags = (draft.tags + tag).distinct())
                                    }
                                },
                            )
                        }
                        tagSuggestions.forEach { item ->
                            FilterChip(
                                selected = false,
                                onClick = {
                                    if (draft.tags.size < 5) {
                                        draft = draft.copy(tags = (draft.tags + item.slug).distinct())
                                        tagInput = ""
                                    }
                                },
                                label = { Text("#${item.slug}") },
                            )
                        }
                    }
                }
            }
        }

        // Options & Publish Action Bar
        item("options_and_submit") {
            BsdcCard {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(if (bn) "মন্তব্য অনুমতি দিন" else "Allow comments", style = MaterialTheme.typography.bodyMedium)
                    Switch(
                        checked = draft.allowComments,
                        onCheckedChange = { draft = draft.copy(allowComments = it) },
                    )
                }
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(if (bn) "সংবেদনশীল কন্টেন্ট সতর্কতা" else "Mark as sensitive", style = MaterialTheme.typography.bodyMedium)
                    Switch(
                        checked = draft.isSensitive,
                        onCheckedChange = { draft = draft.copy(isSensitive = it) },
                    )
                }
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    BsdcButton(
                        label = if (bn) "খসড়া" else "Save Draft",
                        onClick = {
                            val issues = ComposerValidationEngine.validatePostDraft(
                                draft.kind.name.lowercase(),
                                draft.title,
                                draft.body,
                                draft.code,
                                draft.pollOptions,
                                draft.media.any { !it.isReady },
                            )
                            if (issues.isNotEmpty()) {
                                errorMsg = issues.first()
                                return@BsdcButton
                            }
                            savingDraft = true
                            errorMsg = null
                            scope.launch {
                                runCatching {
                                    composeRepository.savePost(draft, publish = false)
                                }.onSuccess {
                                    uploadStaging.deleteDraft(draft.localDraftId)
                                    statusMsg = if (bn) "খসড়া সংরক্ষিত হয়েছে।" else "Draft saved to your profile."
                                }.onFailure { err ->
                                    errorMsg = composeErrorMessage(err, bn, "Failed to save draft.")
                                }
                                savingDraft = false
                            }
                        },
                        busy = savingDraft,
                        enabled = !publishing,
                        secondary = true,
                        leadingIcon = Icons.Rounded.Save,
                        modifier = Modifier.weight(1f),
                    )
                    BsdcButton(
                        label = if (bn) "প্রকাশ করুন" else "Publish",
                        onClick = {
                            val issues = ComposerValidationEngine.validatePostDraft(
                                draft.kind.name.lowercase(),
                                draft.title,
                                draft.body,
                                draft.code,
                                draft.pollOptions,
                                draft.media.any { !it.isReady },
                            )
                            if (issues.isNotEmpty()) {
                                errorMsg = issues.first()
                                return@BsdcButton
                            }
                            publishing = true
                            errorMsg = null
                            scope.launch {
                                runCatching {
                                    composeRepository.savePost(draft, publish = true)
                                }.onSuccess { res ->
                                    uploadStaging.deleteDraft(draft.localDraftId)
                                    draft = PostComposerDraft(language = language)
                                    bodyField = TextFieldValue("")
                                    onPublished(res)
                                }.onFailure { err ->
                                    errorMsg = composeErrorMessage(err, bn, "Could not publish post.")
                                }
                                publishing = false
                            }
                        },
                        busy = publishing,
                        enabled = !savingDraft,
                        leadingIcon = Icons.Rounded.Publish,
                        modifier = Modifier.weight(1f),
                    )
                }
            }
        }
    }
    }

    if (onBack != null) {
        Scaffold(
            modifier = modifier.fillMaxSize(),
            topBar = {
                TopAppBar(
                    title = {
                        Text(
                            text = when {
                                isEditing && bn -> "পোস্ট সম্পাদনা"
                                isEditing -> "Edit post"
                                bn -> "নতুন পোস্ট"
                                else -> "New post"
                            },
                            fontWeight = FontWeight.Bold,
                        )
                    },
                    navigationIcon = {
                        BsdcBackButton(onClick = {
                                haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                requestNavigateBack()
                            })
                    },
                )
            },
        ) { innerPadding ->
            composerListContent(Modifier.padding(innerPadding))
        }
    } else {
        composerListContent(modifier)
    }

    BsdcConfirmDialog(
        visible = showDiscardDialog,
        title = if (bn) "পরিবর্তন বাতিল করবেন?" else "Discard unsaved changes?",
        message = if (bn) {
            "ফিরে গেলে আপনার অসংরক্ষিত পরিবর্তনগুলো মুছে যাবে।"
        } else {
            "Your unsaved edits will be lost if you leave now."
        },
        confirmLabel = if (bn) "বাতিল করুন" else "Discard",
        cancelLabel = if (bn) "থাকুন" else "Keep editing",
        destructive = true,
        onDismiss = { showDiscardDialog = false },
        onConfirm = {
            showDiscardDialog = false
            onBack?.invoke()
        },
    )

    MkChannelPickerSheet(
        visible = showChannelSheet,
        channels = channels,
        selectedChannelId = draft.channelId,
        visibility = ComposerVisibility.fromWire(draft.visibility),
        bn = bn,
        onDismiss = { showChannelSheet = false },
        onPick = { pickedChannelId ->
            val current = ComposerVisibility.fromWire(draft.visibility)
            val nextVisibility = ChannelRules.reconcileVisibility(current, pickedChannelId)
            draft = draft.copy(
                channelId = pickedChannelId,
                channelTouched = true,
                visibility = nextVisibility.wire,
            )
            val name = channels.firstOrNull { it.id == pickedChannelId }?.let { channel ->
                "#${channel.slug}"
            } ?: (if (bn) "ফিড" else "the feed")
            statusMsg = if (bn) "পোস্টটি $name-এ যাবে।" else "This post will go to $name."
        },
    )
    MkVisibilityPickerSheet(
        visible = showVisibilitySheet,
        visibility = ComposerVisibility.fromWire(draft.visibility),
        channelId = draft.channelId,
        bn = bn,
        onDismiss = { showVisibilitySheet = false },
        onPick = { picked ->
            draft = draft.copy(visibility = picked.wire)
        },
    )

    if (showSavedDraftsSheet) {
        ModalBottomSheet(onDismissRequest = { showSavedDraftsSheet = false }) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 20.dp, vertical = 8.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Text(
                    text = if (bn) "সংরক্ষিত অফলাইন খসড়া" else "Saved Offline Drafts",
                    style = MaterialTheme.typography.titleLarge,
                )
                savedLocalDrafts.forEach { entity ->
                    BsdcCard(
                        modifier = Modifier.clickable {
                            val restoredDraft = composeRepository.restoreFromEntity(entity)
                            draft = restoredDraft
                            bodyField = TextFieldValue(restoredDraft.body)
                            errorMsg = null
                            statusMsg = null
                            showSavedDraftsSheet = false
                        },
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = entity.title.ifBlank { entity.bodyMarkdown.take(60) }.ifBlank { "Untitled ${entity.kind}" },
                                    style = MaterialTheme.typography.titleMedium,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                                Text(
                                    text = entity.kind,
                                    style = MaterialTheme.typography.labelSmall,
                                    color = tokens.mutedText,
                                )
                            }
                            IconButton(
                                onClick = {
                                    scope.launch {
                                        composeRepository.deleteLocalDraft(entity.localId)
                                        uploadStaging.deleteDraft(entity.localId)
                                    }
                                },
                            ) {
                                Icon(Icons.Rounded.Close, contentDescription = "Delete draft")
                            }
                        }
                    }
                }
                Spacer(Modifier.height(20.dp))
            }
        }
    }
}

/**
 * The rendered post, exactly as a reader will see it.
 *
 * It is the reader's own renderer (`PostMarkdownRenderer`), not a second implementation for the
 * composer: the moment a preview and the real post parse Markdown differently, the preview becomes
 * the thing members blame when the post looks wrong.
 */
@Composable
private fun MkComposerPreviewCard(
    title: String,
    body: String,
    code: String,
    codeLanguage: String,
    showCode: Boolean,
    split: Boolean,
    bn: Boolean,
    imageLoader: ImageLoader,
) {
    val tokens = BsdcThemeTokens.colors
    BsdcCard(
        modifier = Modifier.then(
            if (split) {
                // In split mode the preview is a proof, not the page: it is framed as the card the
                // reader will see, sized down, so the two panes read as one screen rather than two.
                Modifier.padding(top = 2.dp)
            } else {
                Modifier
            },
        ),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            if (title.isNotBlank()) {
                Text(title, style = MaterialTheme.typography.headlineMedium)
            }
            if (body.isNotBlank()) {
                // The picture as the reader will see it — same loader, same crop,
                // no tap: the preview is a proof, not the page.
                PostMarkdownRenderer(
                    markdown = body,
                    imageBlock = { pictureUrl, pictureAlt ->
                        BsdcImgbbImage(
                            fullUrl = pictureUrl,
                            thumbUrl = pictureUrl,
                            contentDescription = pictureAlt.ifBlank {
                                if (bn) "পোস্টের ছবি" else "Picture in this post"
                            },
                            imageLoader = imageLoader,
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(10.dp)),
                        )
                    },
                )
            } else {
                Text(
                    text = if (bn) {
                        "প্রিভিউ দেখতে কিছু লিখুন…"
                    } else {
                        "Write Markdown content to preview here…"
                    },
                    style = MaterialTheme.typography.bodyMedium,
                    color = tokens.mutedText,
                )
            }
            if (showCode) {
                BsdcCodeSnippetBlock(code = code, language = codeLanguage)
            }
        }
    }
}

/**
 * The sentence shown when a save fails.
 *
 * A poll that has votes keeps its options (0121). The repository says so by
 * refusing the save, and the member reads why in their own language rather than
 * the database's key.
 */
private fun composeErrorMessage(err: Throwable, bn: Boolean, fallback: String): String =
    if (err is PollOptionsLockedException) {
        if (bn) {
            "এই জরিপে ইতিমধ্যে ভোট পড়েছে, তাই এর অপশনগুলো অপরিবর্তিত থাকবে।"
        } else {
            "This poll already has votes, so its options stay as they are."
        }
    } else {
        err.message ?: fallback
    }
