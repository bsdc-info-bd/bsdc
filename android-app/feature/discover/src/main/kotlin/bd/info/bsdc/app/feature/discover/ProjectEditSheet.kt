package bd.info.bsdc.app.feature.discover

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.AddPhotoAlternate
import androidx.compose.material.icons.rounded.ArrowDownward
import androidx.compose.material.icons.rounded.ArrowUpward
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import bd.info.bsdc.app.core.common.ListingTags
import bd.info.bsdc.app.core.designsystem.BsdcButton
import bd.info.bsdc.app.core.designsystem.BsdcStatusBanner
import bd.info.bsdc.app.core.designsystem.BsdcThemeTokens
import bd.info.bsdc.app.core.designsystem.BsdcTone
import bd.info.bsdc.app.core.media.BsdcGalleryPickerSheet
import bd.info.bsdc.app.core.media.BsdcMediaRepository
import bd.info.bsdc.app.core.media.GalleryFilter
import coil3.ImageLoader
import coil3.compose.AsyncImage

/**
 * Native Android Open-Source Project editor sheet achieving 100% parity with
 * Web `ProjectEditPage.tsx`:
 *  - Name, tagline, full Markdown description, repository URL, demo URL, license
 *  - Tech stack tags preserving author capitalization (`ListingTags.parse`)
 *  - Interactive cover image uploader & gallery picker (`MkListingCoverField`)
 *  - Multi-screenshot gallery picker + up/down reorder + alt text + remove
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ProjectEditSheet(
    visible: Boolean,
    project: ProjectDto,
    bn: Boolean,
    saving: Boolean,
    errorMessage: String?,
    imageLoader: ImageLoader,
    mediaRepository: BsdcMediaRepository? = null,
    onDismiss: () -> Unit,
    onSave: (ProjectUpdateDraft) -> Unit,
) {
    if (!visible) return
    val tokens = BsdcThemeTokens.colors
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)

    var name by remember(project.id, project.name) { mutableStateOf(project.name) }
    var tagline by remember(project.id, project.tagline) { mutableStateOf(project.tagline) }
    var description by remember(project.id, project.description) { mutableStateOf(project.description) }
    var repoUrl by remember(project.id, project.repoUrl) { mutableStateOf(project.repoUrl) }
    var demoUrl by remember(project.id, project.demoUrl) { mutableStateOf(project.demoUrl) }
    var coverUrl by remember(project.id, project.coverUrl) { mutableStateOf(project.coverUrl) }
    var license by remember(project.id, project.license) { mutableStateOf(project.license.ifBlank { "MIT" }) }
    var techText by remember(project.id, project.tech) {
        mutableStateOf(project.tech.joinToString(", "))
    }
    var lookingForContributors by remember(project.id, project.lookingForContributors) {
        mutableStateOf(project.lookingForContributors)
    }
    var screenshots by remember(project.id, project.projectMedia) {
        mutableStateOf(
            project.projectMedia.orEmpty()
                .sortedBy { it.position }
                .filter { it.mediaId.isNotBlank() }
                .map { join ->
                    ProjectScreenshotDraft(
                        mediaId = join.mediaId,
                        url = join.mediaAssets?.url.orEmpty(),
                        altText = join.altText,
                    )
                },
        )
    }
    var screenshotsTouched by remember(project.id) { mutableStateOf(false) }
    var showGalleryPicker by remember { mutableStateOf(false) }

    val nameValid = name.trim().length in 2..120
    val taglineValid = tagline.trim().length in 4..200
    val repoValid = repoUrl.trim().isEmpty() || repoUrl.trim().startsWith("https://")
    val demoValid = demoUrl.trim().isEmpty() || demoUrl.trim().startsWith("https://")
    val canSave = nameValid && taglineValid && repoValid && demoValid && !saving

    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = sheetState) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .imePadding()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 16.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text(
                text = if (bn) "প্রজেক্ট সম্পাদনা" else "Edit Project",
                style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold),
            )

            errorMessage?.takeIf { it.isNotBlank() }?.let { msg ->
                BsdcStatusBanner(
                    title = if (bn) "সংরক্ষণ ব্যর্থ" else "Could not save",
                    body = msg,
                    tone = BsdcTone.BAD,
                )
            }

            OutlinedTextField(
                value = name,
                onValueChange = { if (it.length <= 120) name = it },
                label = { Text(if (bn) "প্রজেক্টের নাম" else "Project name") },
                singleLine = true,
                isError = !nameValid,
                modifier = Modifier.fillMaxWidth(),
            )
            OutlinedTextField(
                value = tagline,
                onValueChange = { if (it.length <= 200) tagline = it },
                label = { Text(if (bn) "ট্যাগলাইন" else "Tagline") },
                singleLine = true,
                isError = !taglineValid,
                modifier = Modifier.fillMaxWidth(),
            )
            OutlinedTextField(
                value = description,
                onValueChange = { if (it.length <= 12_000) description = it },
                label = { Text(if (bn) "বিস্তারিত বিবরণ (Markdown)" else "Description (Markdown)") },
                minLines = 4,
                maxLines = 10,
                modifier = Modifier.fillMaxWidth(),
            )
            OutlinedTextField(
                value = techText,
                onValueChange = { techText = it },
                label = { Text(if (bn) "টেক স্ট্যাক (কমা দিয়ে)" else "Tech stack (comma-separated)") },
                supportingText = {
                    Text(
                        if (bn) "যেমন: Kotlin, React, PostgreSQL (বড়/ছোট হাতের অক্ষর বজায় থাকে)"
                        else "e.g. Kotlin, React, PostgreSQL (preserves capitalization)",
                    )
                },
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
            )
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(
                    value = license,
                    onValueChange = { if (it.length <= 40) license = it },
                    label = { Text(if (bn) "লাইসেন্স" else "License") },
                    singleLine = true,
                    modifier = Modifier.weight(1f),
                )
            }
            OutlinedTextField(
                value = repoUrl,
                onValueChange = { repoUrl = it },
                label = { Text(if (bn) "রিপোজিটরি URL (https://)" else "Repository URL (https://)") },
                singleLine = true,
                isError = !repoValid,
                modifier = Modifier.fillMaxWidth(),
            )
            OutlinedTextField(
                value = demoUrl,
                onValueChange = { demoUrl = it },
                label = { Text(if (bn) "লাইভ ডেমো URL (https://)" else "Live Demo URL (https://)") },
                singleLine = true,
                isError = !demoValid,
                modifier = Modifier.fillMaxWidth(),
            )

            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Text(
                    text = if (bn) "কন্ট্রিবিউটর খুঁজছি" else "Looking for contributors",
                    style = MaterialTheme.typography.bodyMedium,
                )
                Switch(
                    checked = lookingForContributors,
                    onCheckedChange = { lookingForContributors = it },
                )
            }

            Text(
                text = if (bn) "কভার ছবি" else "Cover image",
                style = MaterialTheme.typography.labelLarge,
                color = tokens.mutedText,
            )
            MkListingCoverField(
                coverUrl = coverUrl,
                onCoverUrl = { coverUrl = it },
                bn = bn,
                allowed = true,
                imageLoader = imageLoader,
                mediaRepository = mediaRepository,
                enabled = !saving,
            )

            // Multi-screenshot gallery editor with reorder (up/down), alt text & remove
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Text(
                    text = if (bn) "স্ক্রিনশট (${screenshots.size}/8)" else "Screenshots (${screenshots.size}/8)",
                    style = MaterialTheme.typography.labelLarge,
                    color = tokens.mutedText,
                )
                if (mediaRepository != null && screenshots.size < 8) {
                    OutlinedButton(onClick = { showGalleryPicker = true }, enabled = !saving) {
                        Icon(Icons.Rounded.AddPhotoAlternate, contentDescription = null, modifier = Modifier.size(16.dp))
                        Spacer(Modifier.padding(horizontal = 3.dp))
                        Text(if (bn) "যুক্ত করুন" else "Add")
                    }
                }
            }

            screenshots.forEachIndexed { idx, shot ->
                Surface(
                    shape = RoundedCornerShape(12.dp),
                    tonalElevation = 1.dp,
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Column(
                        modifier = Modifier.padding(10.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            if (shot.url.isNotBlank()) {
                                AsyncImage(
                                    model = shot.url,
                                    contentDescription = shot.altText,
                                    imageLoader = imageLoader,
                                    contentScale = ContentScale.Crop,
                                    modifier = Modifier
                                        .size(56.dp)
                                        .clip(RoundedCornerShape(8.dp)),
                                )
                            }
                            Text(
                                text = "#${idx + 1}",
                                style = MaterialTheme.typography.labelMedium,
                                color = tokens.mutedText,
                                modifier = Modifier.weight(1f),
                            )
                            IconButton(
                                enabled = idx > 0 && !saving,
                                onClick = {
                                    val mutable = screenshots.toMutableList()
                                    val item = mutable.removeAt(idx)
                                    mutable.add(idx - 1, item)
                                    screenshots = mutable
                                    screenshotsTouched = true
                                },
                            ) {
                                Icon(Icons.Rounded.ArrowUpward, contentDescription = "Move up")
                            }
                            IconButton(
                                enabled = idx < screenshots.lastIndex && !saving,
                                onClick = {
                                    val mutable = screenshots.toMutableList()
                                    val item = mutable.removeAt(idx)
                                    mutable.add(idx + 1, item)
                                    screenshots = mutable
                                    screenshotsTouched = true
                                },
                            ) {
                                Icon(Icons.Rounded.ArrowDownward, contentDescription = "Move down")
                            }
                            IconButton(
                                enabled = !saving,
                                onClick = {
                                    screenshots = screenshots.filterIndexed { i, _ -> i != idx }
                                    screenshotsTouched = true
                                },
                            ) {
                                Icon(
                                    Icons.Rounded.DeleteOutline,
                                    contentDescription = if (bn) "সরান" else "Remove",
                                    tint = MaterialTheme.colorScheme.error,
                                )
                            }
                        }
                        OutlinedTextField(
                            value = shot.altText,
                            onValueChange = { nextAlt ->
                                screenshots = screenshots.mapIndexed { i, s ->
                                    if (i == idx) s.copy(altText = nextAlt.take(280)) else s
                                }
                                screenshotsTouched = true
                            },
                            label = { Text(if (bn) "অল্ট টেক্সট" else "Alt text") },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth(),
                        )
                    }
                }
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                BsdcButton(
                    label = if (bn) "বাতিল" else "Cancel",
                    onClick = onDismiss,
                    secondary = true,
                    enabled = !saving,
                    modifier = Modifier.weight(1f),
                )
                BsdcButton(
                    label = if (saving) (if (bn) "সংরক্ষণ হচ্ছে…" else "Saving…") else (if (bn) "সংরক্ষণ" else "Save"),
                    leadingIcon = Icons.Rounded.Check,
                    enabled = canSave,
                    busy = saving,
                    onClick = {
                        onSave(
                            ProjectUpdateDraft(
                                name = name.trim(),
                                tagline = tagline.trim(),
                                description = description.trim(),
                                repoUrl = repoUrl.trim(),
                                demoUrl = demoUrl.trim(),
                                coverUrl = coverUrl.trim(),
                                tech = ListingTags.parse(techText),
                                license = license.trim().ifBlank { "MIT" },
                                lookingForContributors = lookingForContributors,
                                screenshots = if (screenshotsTouched) screenshots else null,
                            ),
                        )
                    },
                    modifier = Modifier.weight(1f),
                )
            }
            Spacer(Modifier.height(16.dp))
        }
    }

    if (mediaRepository != null) {
        BsdcGalleryPickerSheet(
            visible = showGalleryPicker,
            repository = mediaRepository,
            imageLoader = imageLoader,
            bn = bn,
            max = (8 - screenshots.size).coerceAtLeast(1),
            attached = screenshots.map { it.url }.filter { it.isNotBlank() },
            initialFilter = GalleryFilter.ALL,
            onDismiss = { showGalleryPicker = false },
            onPicked = { picked ->
                val existingIds = screenshots.map { it.mediaId }.toSet()
                val additions = picked
                    .filter { it.id.isNotBlank() && it.id !in existingIds }
                    .take((8 - screenshots.size).coerceAtLeast(0))
                    .map { img ->
                        ProjectScreenshotDraft(
                            mediaId = img.id,
                            url = img.thumbUrl.ifBlank { img.url },
                            altText = img.altText,
                        )
                    }
                if (additions.isNotEmpty()) {
                    screenshots = screenshots + additions
                    screenshotsTouched = true
                }
                showGalleryPicker = false
            },
        )
    }
}
