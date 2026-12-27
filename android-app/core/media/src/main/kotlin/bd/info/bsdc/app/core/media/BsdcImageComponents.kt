package bd.info.bsdc.app.core.media

import android.content.ContentValues
import android.net.Uri
import android.content.Context
import android.media.MediaScannerConnection
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.BrokenImage
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Download
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import bd.info.bsdc.app.core.designsystem.BsdcAvatarCircle
import bd.info.bsdc.app.core.designsystem.BsdcThemeTokens
import bd.info.bsdc.app.core.designsystem.bsdcShimmerPlaceholder
import bd.info.bsdc.app.core.designsystem.pressBounceScale
import bd.info.bsdc.app.core.model.BsdcHosts
import coil3.ImageLoader
import coil3.compose.AsyncImage
import coil3.compose.SubcomposeAsyncImage
import coil3.request.ImageRequest
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.util.concurrent.TimeUnit

private fun imageRequestData(url: String): Any =
    if (BsdcImageUrlResolver.isLocalImageUri(url)) Uri.parse(url) else url

private const val MAX_DOWNLOAD_IMAGE_BYTES: Long = 25L * 1024L * 1024L

private val mediaDownloadClient by lazy {
    OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .followRedirects(true)
        .build()
}

/**
 * Downloads an image (falling back to the CORS-friendly ImgBB edge proxy if needed)
 * and persists it into the device Pictures/BSDC gallery without legacy storage permissions.
 */
suspend fun saveImageToDevice(
    context: Context,
    rawUrl: String,
): Result<String> = withContext(Dispatchers.IO) {
    runCatching {
        val local = BsdcImageUrlResolver.isLocalImageUri(rawUrl.trim())
        val normalized = if (local) {
            rawUrl.trim()
        } else {
            ImgbbUrlAllowlist.normalizeImageUrl(rawUrl).ifEmpty { rawUrl.trim() }
        }
        require(
            if (local) normalized.isNotEmpty() else ImgbbUrlAllowlist.isAllowedImageUrl(normalized),
        ) { "Invalid image URL" }

        val candidates = if (local) emptyList<String>() else buildList {
            add(normalized)
            if (ImgbbUrlAllowlist.isRepairableImageUrl(normalized)) {
                add(ImgbbUrlAllowlist.edgeRepairUrl(BsdcHosts.SITE_ORIGIN, normalized))
            }
        }

        var downloadedBytes: ByteArray? = null
        var contentType = if (local) {
            context.contentResolver.getType(Uri.parse(normalized)).orEmpty()
        } else {
            ""
        }
        if (local) {
            downloadedBytes = context.contentResolver.openInputStream(Uri.parse(normalized))?.use {
                ImageByteStreams.readBounded(it, MAX_DOWNLOAD_IMAGE_BYTES)
            } ?: error("Could not open local image")
        } else {
            for (candidate in candidates) {
                val res = runCatching {
                    val req = Request.Builder().url(candidate).get().build()
                    mediaDownloadClient.newCall(req).execute().use { resp ->
                        if (!resp.isSuccessful) error("HTTP ${resp.code}")
                        val bytes = resp.body?.byteStream()?.let {
                            ImageByteStreams.readBounded(it, MAX_DOWNLOAD_IMAGE_BYTES)
                        } ?: ByteArray(0)
                        contentType = resp.header("Content-Type").orEmpty()
                        bytes
                    }
                }.getOrNull()
                if (res != null) {
                    downloadedBytes = res
                    break
                }
            }
        }

        val bytes = downloadedBytes ?: error("Could not fetch image")
        require(bytes.isNotEmpty()) { "Empty image" }
        val mime = when {
            contentType.contains("png", ignoreCase = true) || normalized.endsWith(".png", ignoreCase = true) -> "image/png"
            contentType.contains("webp", ignoreCase = true) || normalized.endsWith(".webp", ignoreCase = true) -> "image/webp"
            contentType.contains("gif", ignoreCase = true) || normalized.endsWith(".gif", ignoreCase = true) -> "image/gif"
            else -> "image/jpeg"
        }
        val ext = when (mime) {
            "image/png" -> "png"
            "image/webp" -> "webp"
            "image/gif" -> "gif"
            else -> "jpg"
        }
        val fileName = "bsdc-${System.currentTimeMillis()}.$ext"

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val resolver = context.contentResolver
            val values = ContentValues().apply {
                put(MediaStore.Images.Media.DISPLAY_NAME, fileName)
                put(MediaStore.Images.Media.MIME_TYPE, mime)
                put(MediaStore.Images.Media.RELATIVE_PATH, "${Environment.DIRECTORY_PICTURES}/BSDC")
                put(MediaStore.Images.Media.IS_PENDING, 1)
            }
            val uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values)
                ?: error("Failed to create MediaStore entry")
            try {
                resolver.openOutputStream(uri)?.use { out ->
                    out.write(bytes)
                    out.flush()
                } ?: error("Failed to open image stream")
                values.clear()
                values.put(MediaStore.Images.Media.IS_PENDING, 0)
                resolver.update(uri, values, null, null)
            } catch (err: Throwable) {
                runCatching { resolver.delete(uri, null, null) }
                throw err
            }
            fileName
        } else {
            val rootDir = context.getExternalFilesDir(Environment.DIRECTORY_PICTURES) ?: context.cacheDir
            val folder = File(rootDir, "BSDC").apply { mkdirs() }
            val outFile = File(folder, fileName)
            outFile.writeBytes(bytes)
            MediaScannerConnection.scanFile(context, arrayOf(outFile.absolutePath), arrayOf(mime), null)
            fileName
        }
    }
}

/**
 * Circular member or group avatar backed by Coil with multi-host support,
 * ImgBB edge-repair retry, shimmer placeholder, and clean initials fallback.
 */
@Composable
fun BsdcAvatar(
    avatarUrl: String?,
    displayName: String,
    imageLoader: ImageLoader,
    modifier: Modifier = Modifier,
    online: Boolean = false,
    size: Dp = 42.dp,
    borderWidth: Dp = 1.dp,
    borderColor: Color = BsdcThemeTokens.colors.border,
    onClick: (() -> Unit)? = null,
) {
    val context = LocalContext.current
    val ext = BsdcThemeTokens.colors
    val normalizedUrl = remember(avatarUrl) {
        ImgbbUrlAllowlist.normalizeImageUrl(avatarUrl.orEmpty())
    }
    var useProxyRepair by remember(normalizedUrl) { mutableStateOf(false) }
    var exhausted by remember(normalizedUrl) { mutableStateOf(false) }

    val clickMod = if (onClick != null) {
        val interactionSource = remember { MutableInteractionSource() }
        modifier
            .pressBounceScale(interactionSource)
            .clickable(
                interactionSource = interactionSource,
                indication = null,
                onClick = onClick,
            )
    } else {
        modifier
    }

    if (normalizedUrl.isEmpty() || exhausted) {
        BsdcAvatarCircle(
            initials = displayName.ifBlank { "B" },
            online = online,
            size = size,
            modifier = clickMod,
        )
        return
    }

    val activeUrl = remember(normalizedUrl, useProxyRepair) {
        if (useProxyRepair) {
            ImgbbUrlAllowlist.edgeRepairUrl(BsdcHosts.SITE_ORIGIN, normalizedUrl)
        } else {
            normalizedUrl
        }
    }

    val avatarRequest = remember(context, activeUrl) {
        ImageRequest.Builder(context)
            .data(activeUrl)
            .build()
    }

    Box(modifier = clickMod.size(size)) {
        AsyncImage(
            model = avatarRequest,
            contentDescription = displayName,
            imageLoader = imageLoader,
            contentScale = ContentScale.Crop,
            onError = {
                if (!useProxyRepair && ImgbbUrlAllowlist.isRepairableImageUrl(normalizedUrl)) {
                    useProxyRepair = true
                } else {
                    exhausted = true
                }
            },
            modifier = Modifier
                .size(size)
                .clip(CircleShape)
                .background(ext.surfaceElevated)
                .then(
                    if (borderWidth > 0.dp) {
                        Modifier.border(borderWidth, borderColor, CircleShape)
                    } else {
                        Modifier
                    },
                ),
        )
        if (online) {
            Box(
                modifier = Modifier
                    .align(Alignment.BottomEnd)
                    .size((size * 0.28f).coerceAtLeast(10.dp))
                    .clip(CircleShape)
                    .background(MaterialTheme.colorScheme.background)
                    .padding(2.dp)
                    .clip(CircleShape)
                    .background(ext.online),
            )
        }
    }
}

@Composable
fun BsdcImgbbImage(
    fullUrl: String,
    thumbUrl: String = "",
    contentDescription: String?,
    imageLoader: ImageLoader,
    modifier: Modifier = Modifier,
    targetWidthPx: Int = BsdcImageUrlResolver.DEFAULT_TARGET_WIDTH_PX,
    contentScale: ContentScale = ContentScale.Crop,
    cornerRadiusDp: Int = 14,
    onTapOpenLightbox: (() -> Unit)? = null,
    onDoubleTap: (() -> Unit)? = null,
) {
    val context = LocalContext.current
    val colors = BsdcThemeTokens.colors
    // BsdcImageUrlResolver owns this choice so the feed's prefetcher warms exactly the URL
    // this painter is about to request instead of a variant nobody will ask for.
    val preferredUrl = remember(fullUrl, thumbUrl, targetWidthPx) {
        BsdcImageUrlResolver.preferredUrl(fullUrl, thumbUrl, targetWidthPx)
    }
    var useProxyRepair by remember(preferredUrl) { mutableStateOf(false) }
    var loadFailed by remember(preferredUrl, useProxyRepair) { mutableStateOf(false) }
    var isLoading by remember(preferredUrl, useProxyRepair) { mutableStateOf(true) }
    val activeUrl = remember(preferredUrl, useProxyRepair) {
        if (useProxyRepair) {
            ImgbbUrlAllowlist.edgeRepairUrl(BsdcHosts.SITE_ORIGIN, preferredUrl)
        } else {
            preferredUrl
        }
    }
    val request = remember(context, activeUrl, targetWidthPx) {
        ImageRequest.Builder(context)
            .data(imageRequestData(activeUrl))
            // Decode for the composed thumbnail width, not an unbounded full-resolution image.
            // The lightbox has its own full-image surface.
            .size(targetWidthPx)
            .build()
    }
    val shape = remember(cornerRadiusDp) { RoundedCornerShape(cornerRadiusDp.dp) }

    val gestureMod = when {
        onDoubleTap != null -> modifier.pointerInput(onTapOpenLightbox, onDoubleTap) {
            detectTapGestures(
                onTap = { onTapOpenLightbox?.invoke() },
                onDoubleTap = { onDoubleTap() },
            )
        }
        onTapOpenLightbox != null -> modifier.clickable(onClick = onTapOpenLightbox)
        else -> modifier
    }

    Box(
        modifier = gestureMod
            .clip(shape)
            .background(colors.surfaceElevated),
        contentAlignment = Alignment.Center,
    ) {
        AsyncImage(
            model = request,
            contentDescription = contentDescription,
            imageLoader = imageLoader,
            contentScale = contentScale,
            onLoading = {
                isLoading = true
                loadFailed = false
            },
            onSuccess = {
                isLoading = false
                loadFailed = false
            },
            onError = {
                if (!useProxyRepair && ImgbbUrlAllowlist.isRepairableImageUrl(preferredUrl)) {
                    useProxyRepair = true
                } else {
                    isLoading = false
                    loadFailed = true
                }
            },
            modifier = Modifier.fillMaxSize(),
        )
        if (isLoading && !loadFailed) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .bsdcShimmerPlaceholder(),
            )
        }
        if (loadFailed) {
            Icon(
                imageVector = Icons.Rounded.BrokenImage,
                contentDescription = contentDescription,
                tint = colors.mutedText,
            )
        }
    }
}

@Composable
fun BsdcMediaLightboxDialog(
    fullUrl: String,
    caption: String = "",
    imageLoader: ImageLoader,
    onDismiss: () -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var scale by remember { mutableFloatStateOf(1f) }
    var offsetX by remember { mutableFloatStateOf(0f) }
    var offsetY by remember { mutableFloatStateOf(0f) }
    val normalizedFull = remember(fullUrl) {
        ImgbbUrlAllowlist.normalizeImageUrl(fullUrl).ifEmpty { fullUrl.trim() }
    }
    var useProxyRepair by remember(normalizedFull) { mutableStateOf(false) }
    var downloading by remember { mutableStateOf(false) }
    var downloadedOnce by remember { mutableStateOf(false) }

    val activeUrl = if (useProxyRepair) {
        ImgbbUrlAllowlist.edgeRepairUrl(BsdcHosts.SITE_ORIGIN, normalizedFull)
    } else {
        normalizedFull
    }

    Dialog(
        onDismissRequest = {
            if (scale > 1.15f) {
                scale = 1f
                offsetX = 0f
                offsetY = 0f
            } else {
                onDismiss()
            }
        },
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        BackHandler {
            if (scale > 1.15f) {
                scale = 1f
                offsetX = 0f
                offsetY = 0f
            } else {
                onDismiss()
            }
        }
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(Color.Black.copy(alpha = 0.94f)),
        ) {
            SubcomposeAsyncImage(
                model = ImageRequest.Builder(context)
                    .data(imageRequestData(activeUrl))
                    // Bound decoded pixels as well as the disk cache; a full-resolution picker
                    // image must not be decoded at its original size in the lightbox.
                    .size(1024, 1024)
                    .build(),
                imageLoader = imageLoader,
                contentDescription = caption.ifBlank { "BSDC Image" },
                contentScale = ContentScale.Fit,
                onError = {
                    if (!useProxyRepair && ImgbbUrlAllowlist.isRepairableImageUrl(normalizedFull)) {
                        useProxyRepair = true
                    }
                },
                modifier = Modifier
                    .fillMaxSize()
                    .pointerInput(Unit) {
                        detectTapGestures(
                            onDoubleTap = {
                                if (scale > 1.2f) {
                                    scale = 1f
                                    offsetX = 0f
                                    offsetY = 0f
                                } else {
                                    scale = 2.4f
                                }
                            },
                        )
                    }
                    .pointerInput(Unit) {
                        detectTransformGestures { _, pan, zoom, _ ->
                            val nextScale = (scale * zoom).coerceIn(1f, 4f)
                            scale = nextScale
                            if (nextScale > 1f) {
                                offsetX += pan.x
                                offsetY += pan.y
                            } else {
                                offsetX = 0f
                                offsetY = 0f
                                if (pan.y > 42f) onDismiss()
                            }
                        }
                    }
                    .graphicsLayer(
                        scaleX = scale,
                        scaleY = scale,
                        translationX = offsetX,
                        translationY = offsetY,
                    ),
            )

            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .statusBarsPadding()
                    .padding(16.dp)
                    .align(Alignment.TopEnd),
                horizontalArrangement = Arrangement.spacedBy(10.dp, Alignment.End),
            ) {
                Surface(
                    shape = CircleShape,
                    color = Color.Black.copy(alpha = 0.6f),
                ) {
                    IconButton(
                        enabled = !downloading,
                        onClick = {
                            scope.launch {
                                downloading = true
                                saveImageToDevice(context, normalizedFull)
                                    .onSuccess {
                                        downloadedOnce = true
                                        Toast.makeText(context, "Saved image to Pictures/BSDC", Toast.LENGTH_SHORT).show()
                                    }
                                    .onFailure { err ->
                                        Toast.makeText(
                                            context,
                                            err.localizedMessage ?: "Could not download image",
                                            Toast.LENGTH_SHORT,
                                        ).show()
                                    }
                                downloading = false
                            }
                        },
                    ) {
                        when {
                            downloading -> CircularProgressIndicator(
                                modifier = Modifier.size(18.dp),
                                color = Color.White,
                                strokeWidth = 2.dp,
                            )
                            downloadedOnce -> Icon(
                                imageVector = Icons.Rounded.Check,
                                contentDescription = "Downloaded",
                                tint = BsdcThemeTokens.colors.brandStrong,
                            )
                            else -> Icon(
                                imageVector = Icons.Rounded.Download,
                                contentDescription = "Download image",
                                tint = Color.White,
                            )
                        }
                    }
                }
                Surface(
                    shape = CircleShape,
                    color = Color.Black.copy(alpha = 0.6f),
                ) {
                    IconButton(onClick = onDismiss) {
                        Icon(
                            imageVector = Icons.Rounded.Close,
                            contentDescription = "Close lightbox",
                            tint = Color.White,
                        )
                    }
                }
            }

            if (caption.isNotBlank()) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .align(Alignment.BottomCenter)
                        .background(Color.Black.copy(alpha = 0.58f))
                        .navigationBarsPadding()
                        .padding(horizontal = 20.dp, vertical = 14.dp),
                ) {
                    Text(
                        text = caption,
                        style = MaterialTheme.typography.bodyMedium,
                        color = Color.White,
                    )
                }
            }
        }
    }
}
