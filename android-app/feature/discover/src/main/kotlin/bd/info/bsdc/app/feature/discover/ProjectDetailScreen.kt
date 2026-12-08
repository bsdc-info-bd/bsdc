package bd.info.bsdc.app.feature.discover

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.Bookmark
import androidx.compose.material.icons.rounded.BookmarkBorder
import androidx.compose.material.icons.rounded.Code
import androidx.compose.material.icons.rounded.ContentCopy
import androidx.compose.material.icons.rounded.Language
import androidx.compose.material.icons.rounded.Share
import androidx.compose.material.icons.rounded.Star
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import bd.info.bsdc.app.core.common.BanglaDigitFormatter
import bd.info.bsdc.app.core.designsystem.BsdcBadge
import bd.info.bsdc.app.core.designsystem.BsdcButton
import bd.info.bsdc.app.core.designsystem.BsdcCard
import bd.info.bsdc.app.core.designsystem.BsdcEmptyState
import bd.info.bsdc.app.core.designsystem.BsdcHeroBanner
import bd.info.bsdc.app.core.designsystem.BsdcInfoPill
import bd.info.bsdc.app.core.designsystem.BsdcResponsiveContainer
import bd.info.bsdc.app.core.designsystem.BsdcSectionHeader
import bd.info.bsdc.app.core.designsystem.BsdcStatusBanner
import bd.info.bsdc.app.core.designsystem.BsdcThemeTokens
import bd.info.bsdc.app.core.designsystem.BsdcTone
import bd.info.bsdc.app.core.media.BsdcImgbbImage
import bd.info.bsdc.app.core.model.AppLanguage
import coil3.ImageLoader
import kotlinx.coroutines.launch

/** One project in full: cover, story, tech, star, share, and its repository and demo links. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ProjectDetailScreen(
    slug: String,
    viewerUid: String?,
    repository: DiscoverRepository,
    imageLoader: ImageLoader,
    language: AppLanguage,
    onBack: () -> Unit,
    onSignInRequired: () -> Unit,
    onOpenExternal: (String) -> Unit,
    mediaRepository: bd.info.bsdc.app.core.media.BsdcMediaRepository? = null,
    openEditorInitially: Boolean = false,
    modifier: Modifier = Modifier,
) {
    val bn = language == AppLanguage.BN
    val context = LocalContext.current
    var showEditSheet by remember(slug, openEditorInitially) { mutableStateOf(openEditorInitially) }
    var editSaving by remember(slug) { mutableStateOf(false) }
    var editError by remember(slug) { mutableStateOf<String?>(null) }
    var showDeleteConfirm by remember(slug) { mutableStateOf(false) }
    var deleteTypedName by remember(slug) { mutableStateOf("") }
    var deleteBusy by remember(slug) { mutableStateOf(false) }
    var savedLocally by remember(slug) { mutableStateOf(false) }
    var saveBusy by remember(slug) { mutableStateOf(false) }
    val scope = rememberCoroutineScope()

    var project by remember(slug) { mutableStateOf<ProjectDto?>(null) }
    var loading by remember(slug) { mutableStateOf(true) }
    var failed by remember(slug) { mutableStateOf(false) }
    var starred by remember(slug) { mutableStateOf(false) }
    var stars by remember(slug) { mutableStateOf(0) }
    var starBusy by remember(slug) { mutableStateOf(false) }
    var actionError by remember(slug) { mutableStateOf<String?>(null) }
    var reloadNonce by remember(slug) { mutableStateOf(0) }
    var saved by remember(slug) { mutableStateOf(false) }

    LaunchedEffect(slug, viewerUid, reloadNonce) {
        loading = true
        failed = false
        repository.fetchProject(slug)
            .onSuccess { loaded ->
                project = loaded
                stars = loaded?.starsCount ?: 0
            }
            .onFailure { failed = true }
        loading = false
        val loaded = project
        val uid = viewerUid
        if (loaded != null && !uid.isNullOrBlank()) {
            repository.fetchViewerStarred(loaded.id, uid)
                .onSuccess { starred = it }
            repository.isOpportunitySaved("project", loaded.id).onSuccess { saved = it }
        }
    }

    fun toggleStar(current: ProjectDto) {
        if (viewerUid.isNullOrBlank()) {
            onSignInRequired()
            return
        }
        if (starBusy) return
        starBusy = true
        actionError = null
        scope.launch {
            repository.toggleProjectStar(current.id)
                .onSuccess { nowStarred ->
                    starred = nowStarred
                    stars = (stars + (if (nowStarred) 1 else -1)).coerceAtLeast(0)
                }
                .onFailure { err ->
                    actionError = err.localizedMessage
                        ?: if (bn) "ব্যর্থ হয়েছে। আবার চেষ্টা করুন।" else "That did not work. Try again."
                }
            starBusy = false
        }
    }

    fun shareProject(current: ProjectDto) {
        val url = ProjectDetailLogic.webUrl(current.slug)
        val intent = Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_SUBJECT, current.name)
            putExtra(Intent.EXTRA_TEXT, ProjectDetailLogic.shareText(current.name, current.tagline, url))
        }
        context.startActivity(Intent.createChooser(intent, if (bn) "প্রজেক্ট শেয়ার করুন" else "Share project"))
    }

    fun copyLink(current: ProjectDto) {
        val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return
        clipboard.setPrimaryClip(ClipData.newPlainText("BSDC project", ProjectDetailLogic.webUrl(current.slug)))
    }

    val current = project

    /**
     * The project's own screenshots, in the order the owner arranged them. Resolved here
     * rather than inside the list builder, because `remember` is not legal in a
     * `LazyListScope` lambda.
     */
    val shots = remember(current?.projectMedia) {
        ProjectDetailLogic.galleryUrls(
            current?.projectMedia?.map { join ->
                ProjectDetailLogic.ProjectGalleryItem(
                    url = join.mediaAssets?.url.orEmpty(),
                    thumbUrl = join.mediaAssets?.thumbUrl.orEmpty(),
                    altText = join.altText,
                    position = join.position,
                )
            }.orEmpty(),
        )
    }

    Column(modifier = modifier.fillMaxSize()) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 8.dp, vertical = 4.dp),
        ) {
            IconButton(onClick = onBack) {
                Icon(
                    imageVector = Icons.AutoMirrored.Rounded.ArrowBack,
                    contentDescription = if (bn) "ফিরে যান" else "Back",
                )
            }
            Text(
                text = current?.name ?: (if (bn) "প্রজেক্ট" else "Project"),
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.SemiBold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f),
            )
            current?.let { loaded ->
                IconButton(onClick = { copyLink(loaded) }) {
                    Icon(Icons.Rounded.ContentCopy, contentDescription = if (bn) "লিংক কপি" else "Copy link")
                }
                IconButton(
                    onClick = {
                        if (viewerUid.isNullOrBlank()) {
                            onSignInRequired()
                        } else {
                            scope.launch {
                                repository.toggleSavedOpportunity(
                                    kind = "project",
                                    remoteId = loaded.id,
                                    slug = loaded.slug,
                                    title = loaded.name,
                                    subtitle = loaded.tagline,
                                    nowMillis = System.currentTimeMillis(),
                                ).onSuccess { saved = it }
                            }
                        }
                    },
                ) {
                    Icon(
                        imageVector = if (saved) Icons.Rounded.Bookmark else Icons.Rounded.BookmarkBorder,
                        contentDescription = if (bn) "সংরক্ষণ" else "Save",
                    )
                }
            }
        }

        Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
            when {
                loading -> Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator()
                }

                failed -> Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    BsdcEmptyState(
                        icon = Icons.Rounded.Code,
                        title = if (bn) "প্রজেক্ট লোড করা যায়নি" else "Project could not be loaded",
                        subtitle = if (bn) "সংযোগ দেখে আবার চেষ্টা করুন।" else "Check your connection and try again.",
                        modifier = Modifier.padding(16.dp),
                        actionLabel = if (bn) "আবার চেষ্টা করুন" else "Try again",
                        onAction = { reloadNonce += 1 },
                    )
                }

                current == null -> Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    BsdcEmptyState(
                        icon = Icons.Rounded.Code,
                        title = if (bn) "প্রজেক্ট পাওয়া যায়নি" else "Project not found",
                        subtitle = if (bn) "এটি সরানো হয়ে থাকতে পারে।" else "It may have been removed.",
                        modifier = Modifier.padding(16.dp),
                        actionLabel = if (bn) "ফিরে যান" else "Go back",
                        onAction = onBack,
                    )
                }

                else -> BsdcResponsiveContainer(modifier = Modifier.fillMaxSize()) {
                    LazyColumn(
                        contentPadding = PaddingValues(16.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp),
                        modifier = Modifier.fillMaxSize(),
                    ) {
                        item {
                            if (current.coverUrl.isNotBlank()) {
                                BsdcImgbbImage(
                                    fullUrl = current.coverUrl,
                                    thumbUrl = current.coverUrl,
                                    contentDescription = current.name,
                                    imageLoader = imageLoader,
                                    modifier = Modifier.fillMaxWidth().height(220.dp),
                                    targetWidthPx = 960,
                                    cornerRadiusDp = 16,
                                )
                            } else {
                                Box(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .height(150.dp)
                                        .background(BsdcThemeTokens.colors.brandSoft),
                                    contentAlignment = Alignment.Center,
                                ) {
                                    Icon(
                                        imageVector = Icons.Rounded.Code,
                                        contentDescription = null,
                                        tint = BsdcThemeTokens.colors.brandStrong,
                                        modifier = Modifier.size(48.dp),
                                    )
                                }
                            }
                        }

                        item {
                            BsdcHeroBanner(
                                title = current.name,
                                subtitle = current.tagline.ifBlank {
                                    if (bn) "কমিউনিটি ওপেন-সোর্স প্রজেক্ট" else "A community open-source project"
                                },
                                eyebrow = if (bn) "ওপেন সোর্স" else "Open source",
                                icon = Icons.Rounded.Code,
                                stats = listOf(
                                    (if (bn) "স্টার" else "Stars") to
                                        BanglaDigitFormatter.formatCount(stars.toLong(), language),
                                    (if (bn) "লাইসেন্স" else "License") to current.license.ifBlank { "MIT" },
                                ),
                            )
                        }

                        item {
                            FlowRow(
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                                verticalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                BsdcInfoPill(
                                    text = if (bn) {
                                        "স্টার ${BanglaDigitFormatter.formatCount(stars.toLong(), language)}"
                                    } else {
                                        "${BanglaDigitFormatter.formatCount(stars.toLong(), language)} stars"
                                    },
                                    tone = BsdcTone.INFO,
                                    icon = Icons.Rounded.Star,
                                )
                                BsdcInfoPill(text = current.license.ifBlank { "MIT" })
                                if (current.lookingForContributors) {
                                    BsdcInfoPill(
                                        text = if (bn) "অবদানকারী প্রয়োজন" else "Looking for contributors",
                                        tone = BsdcTone.OK,
                                    )
                                }
                                if (saved) {
                                    BsdcInfoPill(
                                        text = if (bn) "সংরক্ষিত" else "Saved",
                                        tone = BsdcTone.OK,
                                        icon = Icons.Rounded.Bookmark,
                                    )
                                }
                            }
                        }

                        if (shots.isNotEmpty()) {
                            item {
                                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                    BsdcSectionHeader(
                                        title = if (bn) "স্ক্রিনশট" else "Screenshots",
                                        subtitle = if (bn) {
                                            "${shots.size}টি ছবি"
                                        } else {
                                            "${shots.size} image${if (shots.size == 1) "" else "s"}"
                                        },
                                    )
                                    LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                        items(shots, key = { it.url }) { shot ->
                                            BsdcImgbbImage(
                                                fullUrl = shot.url,
                                                thumbUrl = shot.thumbUrl,
                                                contentDescription = shot.altText.ifBlank { current.name },
                                                imageLoader = imageLoader,
                                                modifier = Modifier
                                                    .width(260.dp)
                                                    .height(160.dp)
                                                    .clickable { onOpenExternal(shot.url) },
                                                targetWidthPx = 720,
                                                cornerRadiusDp = 14,
                                            )
                                        }
                                    }
                                }
                            }
                        }

                        item {
                            FlowRow(
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                verticalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                BsdcButton(
                                    label = when {
                                        starred && bn -> "স্টার সরান"
                                        starred -> "Unstar"
                                        bn -> "স্টার দিন"
                                        else -> "Star"
                                    },
                                    onClick = { toggleStar(current) },
                                    busy = starBusy,
                                    secondary = starred,
                                    leadingIcon = Icons.Rounded.Star,
                                )
                                BsdcButton(
                                    label = if (bn) "শেয়ার" else "Share",
                                    onClick = { shareProject(current) },
                                    secondary = true,
                                    leadingIcon = Icons.Rounded.Share,
                                )
                                BsdcButton(
                                    label = when {
                                        savedLocally && bn -> "সংরক্ষিত"
                                        savedLocally -> "Saved"
                                        bn -> "সংরক্ষণ"
                                        else -> "Save"
                                    },
                                    busy = saveBusy,
                                    secondary = true,
                                    onClick = {
                                        if (viewerUid.isNullOrBlank()) {
                                            onSignInRequired()
                                            return@BsdcButton
                                        }
                                        if (saveBusy) return@BsdcButton
                                        saveBusy = true
                                        scope.launch {
                                            repository.toggleSavedOpportunity("project", current.id)
                                                .onSuccess { savedLocally = it }
                                                .onFailure { err -> actionError = err.message }
                                            saveBusy = false
                                        }
                                    },
                                )
                                val repo = DiscoverSearchEngine.safeHttpUrlOrEmpty(current.repoUrl)
                                if (repo.isNotBlank()) {
                                    BsdcButton(
                                        label = if (bn) "রিপোজিটরি" else "Repository",
                                        onClick = { onOpenExternal(repo) },
                                        secondary = true,
                                        leadingIcon = Icons.Rounded.Code,
                                    )
                                }
                                val demo = DiscoverSearchEngine.safeHttpUrlOrEmpty(current.demoUrl)
                                if (demo.isNotBlank()) {
                                    BsdcButton(
                                        label = if (bn) "লাইভ ডেমো" else "Live demo",
                                        onClick = { onOpenExternal(demo) },
                                        secondary = true,
                                        leadingIcon = Icons.Rounded.Language,
                                    )
                                }
                            }
                        }

                        actionError?.let { message ->
                            item {
                                BsdcStatusBanner(
                                    title = if (bn) "সমস্যা হয়েছে" else "Something went wrong",
                                    body = message,
                                    tone = BsdcTone.BAD,
                                )
                            }
                        }

                        if (current.description.isNotBlank()) {
                            item {
                                BsdcCard {
                                    Text(
                                        text = current.description,
                                        style = MaterialTheme.typography.bodyMedium,
                                    )
                                }
                            }
                        }

                        val tech = ProjectDetailLogic.techChips(current.tech)
                        if (tech.isNotEmpty()) {
                            item {
                                BsdcCard {
                                    BsdcSectionHeader(title = if (bn) "প্রযুক্তি" else "Built with")
                                    FlowRow(
                                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                                        verticalArrangement = Arrangement.spacedBy(6.dp),
                                        modifier = Modifier.padding(top = 8.dp),
                                    ) {
                                        tech.forEach { name ->
                                            BsdcBadge(label = name, tone = BsdcTone.NEUTRAL)
                                        }
                                    }
                                }
                            }
                        }
                        val isOwner = viewerUid != null && viewerUid == current.ownerUid
                        if (isOwner) {
                            item {
                                BsdcCard {
                                    BsdcSectionHeader(
                                        title = if (bn) "মালিকের নিয়ন্ত্রণ" else "Owner Actions",
                                        subtitle = if (bn) "প্রজেক্ট হালনাগাদ বা স্থায়ীভাবে অপসারণ করুন" else "Edit details, reorder screenshots, or delete this project",
                                    )
                                    Row(
                                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                                        modifier = Modifier.padding(top = 10.dp),
                                    ) {
                                        BsdcButton(
                                            label = if (bn) "সম্পাদনা" else "Edit Project",
                                            onClick = {
                                                editError = null
                                                showEditSheet = true
                                            },
                                            modifier = Modifier.weight(1f),
                                        )
                                        BsdcButton(
                                            label = if (bn) "মুছে ফেলুন" else "Delete",
                                            secondary = true,
                                            onClick = {
                                                deleteTypedName = ""
                                                showDeleteConfirm = true
                                            },
                                            modifier = Modifier.weight(1f),
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    val activeProject = project
    if (activeProject != null && viewerUid != null && viewerUid == activeProject.ownerUid) {
        ProjectEditSheet(
            visible = showEditSheet,
            project = activeProject,
            bn = bn,
            saving = editSaving,
            errorMessage = editError,
            imageLoader = imageLoader,
            mediaRepository = mediaRepository,
            onDismiss = { if (!editSaving) showEditSheet = false },
            onSave = { draft ->
                if (editSaving) return@ProjectEditSheet
                editSaving = true
                editError = null
                scope.launch {
                    repository.updateProject(activeProject.id, draft)
                        .onSuccess {
                            showEditSheet = false
                            reloadNonce += 1
                        }
                        .onFailure { err ->
                            editError = err.message ?: if (bn) "সংরক্ষণ ব্যর্থ হয়েছে।" else "Could not update project."
                        }
                    editSaving = false
                }
            },
        )
        if (showDeleteConfirm) {
            val confirmed = deleteTypedName.trim().equals(activeProject.name.trim(), ignoreCase = true)
            androidx.compose.material3.AlertDialog(
                onDismissRequest = { if (!deleteBusy) showDeleteConfirm = false },
                title = { Text(if (bn) "প্রজেক্ট স্থায়ীভাবে মুছবেন?" else "Delete project permanently?") },
                text = {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(
                            if (bn) "নিশ্চিত করতে প্রজেক্টের নাম “${activeProject.name}” লিখুন।"
                            else "Type \"${activeProject.name}\" to permanently delete this project and its stars.",
                        )
                        androidx.compose.material3.OutlinedTextField(
                            value = deleteTypedName,
                            onValueChange = { deleteTypedName = it },
                            singleLine = true,
                            label = { Text(activeProject.name) },
                            modifier = Modifier.fillMaxWidth(),
                        )
                    }
                },
                confirmButton = {
                    androidx.compose.material3.TextButton(
                        enabled = confirmed && !deleteBusy,
                        onClick = {
                            deleteBusy = true
                            scope.launch {
                                repository.deleteProject(activeProject.id)
                                    .onSuccess {
                                        showDeleteConfirm = false
                                        onBack()
                                    }
                                    .onFailure { err ->
                                        actionError = err.message
                                        showDeleteConfirm = false
                                    }
                                deleteBusy = false
                            }
                        },
                    ) {
                        Text(
                            if (bn) "মুছে ফেলুন" else "Delete",
                            color = MaterialTheme.colorScheme.error,
                        )
                    }
                },
                dismissButton = {
                    androidx.compose.material3.TextButton(
                        enabled = !deleteBusy,
                        onClick = { showDeleteConfirm = false },
                    ) {
                        Text(if (bn) "বাতিল" else "Cancel")
                    }
                },
            )
        }
    }
}
