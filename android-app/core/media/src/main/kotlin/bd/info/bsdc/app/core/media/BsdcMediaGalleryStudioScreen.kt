package bd.info.bsdc.app.core.media

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.ContentCopy
import androidx.compose.material.icons.rounded.PhotoLibrary
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import bd.info.bsdc.app.core.designsystem.BsdcBadge
import bd.info.bsdc.app.core.designsystem.BsdcButton
import bd.info.bsdc.app.core.designsystem.BsdcEmptyState
import bd.info.bsdc.app.core.designsystem.BsdcStatusBanner
import bd.info.bsdc.app.core.designsystem.BsdcThemeTokens
import bd.info.bsdc.app.core.designsystem.BsdcTone
import bd.info.bsdc.app.core.model.AppLanguage
import bd.info.bsdc.app.core.model.BsdcGalleryCursor
import bd.info.bsdc.app.core.model.BsdcGalleryImage
import bd.info.bsdc.app.core.model.MediaPurpose
import coil3.ImageLoader
import coil3.compose.AsyncImage
import kotlinx.coroutines.launch

/**
 * Dedicated full-screen Member Media Gallery Studio backed by `my_gallery`
 * keyset pagination (100% parity with Web `/gallery` `GalleryPage.tsx`).
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BsdcMediaGalleryStudioScreen(
    mediaRepository: BsdcMediaRepository,
    imageLoader: ImageLoader,
    language: AppLanguage,
    onBack: () -> Unit,
    onSelectAssetUrl: ((String) -> Unit)? = null,
    modifier: Modifier = Modifier,
) {
    val bn = language == AppLanguage.BN
    val tokens = BsdcThemeTokens.colors
    val scope = rememberCoroutineScope()
    val clipboard = LocalClipboardManager.current

    var purpose by remember { mutableStateOf<MediaPurpose?>(null) }
    var query by remember { mutableStateOf("") }
    var assets by remember { mutableStateOf<List<BsdcGalleryImage>>(emptyList()) }
    var nextCursor by remember { mutableStateOf<BsdcGalleryCursor?>(null) }
    var loading by remember { mutableStateOf(false) }
    var statusMsg by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(purpose, query) {
        loading = true
        runCatching {
            mediaRepository.myGallery(purpose = purpose, query = query.trim())
        }.onSuccess { page ->
            assets = page.items
            nextCursor = page.nextCursor
            statusMsg = null
        }.onFailure { err ->
            statusMsg = err.message
        }
        loading = false
    }

    Scaffold(
        modifier = modifier,
        topBar = {
            TopAppBar(
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Icon(Icons.AutoMirrored.Rounded.ArrowBack, contentDescription = null)
                    }
                },
                title = { Text(if (bn) "মিডিয়া গ্যালারি স্টুডিও" else "Media Gallery Studio") },
            )
        },
    ) { padding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
                .padding(horizontal = 16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            OutlinedTextField(
                value = query,
                onValueChange = { query = it },
                singleLine = true,
                label = { Text(if (bn) "ছবি খুঁজুন" else "Search gallery") },
                modifier = Modifier.fillMaxWidth(),
            )
            LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                item {
                    FilterChip(
                        selected = purpose == null,
                        onClick = { purpose = null },
                        label = { Text(if (bn) "সব" else "All") },
                    )
                }
                items(MediaPurpose.entries) { p ->
                    FilterChip(
                        selected = purpose == p,
                        onClick = { purpose = p },
                        label = { Text(p.wireValue) },
                    )
                }
            }

            statusMsg?.let { msg ->
                BsdcStatusBanner(
                    title = if (bn) "গ্যালারি" else "Gallery",
                    body = msg,
                    tone = BsdcTone.INFO,
                )
            }

            if (!loading && assets.isEmpty()) {
                BsdcEmptyState(
                    icon = Icons.Rounded.PhotoLibrary,
                    title = if (bn) "কোনো ছবি পাওয়া যায়নি" else "No media assets yet",
                    subtitle = if (bn) "আপনি আপলোড করা সব ছবি এখানে জমা থাকে।" else "Every image you upload via BSDC appears here for easy reuse.",
                )
            } else {
                LazyVerticalGrid(
                    columns = GridCells.Adaptive(minSize = 148.dp),
                    contentPadding = PaddingValues(bottom = 24.dp),
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                    modifier = Modifier.weight(1f),
                ) {
                    items(assets, key = { it.id }) { item ->
                        Surface(
                            shape = RoundedCornerShape(14.dp),
                            tonalElevation = 2.dp,
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable {
                                    onSelectAssetUrl?.invoke(item.url)
                                },
                        ) {
                            Column(modifier = Modifier.padding(8.dp)) {
                                AsyncImage(
                                    model = item.thumbUrl.ifBlank { item.url },
                                    contentDescription = item.altText.ifBlank { item.purpose },
                                    imageLoader = imageLoader,
                                    contentScale = ContentScale.Crop,
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .aspectRatio(4f / 3f)
                                        .clip(RoundedCornerShape(10.dp)),
                                )
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .padding(top = 6.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                ) {
                                    BsdcBadge(
                                        label = if (item.inUse) {
                                            "${item.purpose} (${item.uses})"
                                        } else {
                                            item.purpose.ifBlank { "media" }
                                        },
                                        tone = if (item.inUse) BsdcTone.OK else BsdcTone.NEUTRAL,
                                    )
                                    IconButton(
                                        onClick = {
                                            clipboard.setText(AnnotatedString(item.url))
                                            statusMsg = if (bn) "লিঙ্ক কপি হয়েছে" else "Link copied"
                                        },
                                    ) {
                                        Icon(
                                            Icons.Rounded.ContentCopy,
                                            contentDescription = if (bn) "লিঙ্ক কপি" else "Copy link",
                                            tint = tokens.mutedText,
                                        )
                                    }
                                }
                                item.expiresAt?.let { exp ->
                                    Text(
                                        text = if (bn) "মেয়াদ: ${exp.take(10)}" else "Expires: ${exp.take(10)}",
                                        style = MaterialTheme.typography.labelSmall,
                                        color = tokens.mutedText,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                }
                            }
                        }
                    }
                }
                nextCursor?.let { cursor ->
                    BsdcButton(
                        label = if (bn) "আরও লোড করুন" else "Load more",
                        onClick = {
                            scope.launch {
                                loading = true
                                runCatching {
                                    mediaRepository.myGallery(
                                        purpose = purpose,
                                        query = query.trim(),
                                        cursor = cursor,
                                    )
                                }.onSuccess { page ->
                                    assets = assets + page.items
                                    nextCursor = page.nextCursor
                                }
                                loading = false
                            }
                        },
                        secondary = true,
                        enabled = !loading,
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(bottom = 12.dp),
                    )
                }
            }
        }
    }
}
