package bd.info.bsdc.app.core.media

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.ColorMatrix
import android.graphics.ColorMatrixColorFilter
import android.graphics.Matrix
import android.graphics.Paint
import android.os.Build
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Flip
import androidx.compose.material.icons.rounded.RestartAlt
import androidx.compose.material.icons.rounded.Rotate90DegreesCw
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Slider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import bd.info.bsdc.app.core.designsystem.BsdcButton
import bd.info.bsdc.app.core.designsystem.BsdcThemeTokens
import bd.info.bsdc.app.core.model.AppLanguage
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import kotlin.math.roundToInt

/** Supported crop aspect presets matching Web `ImageEditorDialog.tsx`. */
enum class BsdcCropAspect(val labelEn: String, val labelBn: String, val ratio: Float?) {
    FREE("Free", "মুক্ত", null),
    SQUARE("1:1", "১:১", 1f),
    LANDSCAPE_16_9("16:9", "১৬:৯", 16f / 9f),
    PORTRAIT_4_5("4:5", "৪:৫", 4f / 5f),
    CLASSIC_3_2("3:2", "৩:২", 3f / 2f),
}

/** Pure immutable edit instructions for a Bitmap before WebP upload. */
data class BsdcImageEditSpec(
    val aspect: BsdcCropAspect = BsdcCropAspect.FREE,
    val rotationDegrees: Int = 0,
    val flipHorizontal: Boolean = false,
    val flipVertical: Boolean = false,
    val brightness: Float = 0f,
    val contrast: Float = 1f,
    val webpQuality: Int = 86,
)

/** Result emitted when the member confirms edits in [BsdcImageEditorSheet]. */
data class BsdcEditedImageResult(
    val webpBytes: ByteArray,
    val width: Int,
    val height: Int,
    val mimeType: String = "image/webp",
)

/** Applies rotation, flip, center aspect crop, and brightness/contrast using Android Graphics APIs. */
object BsdcImageTransformEngine {
    fun apply(source: Bitmap, spec: BsdcImageEditSpec): Bitmap {
        val matrix = Matrix().apply {
            val sx = if (spec.flipHorizontal) -1f else 1f
            val sy = if (spec.flipVertical) -1f else 1f
            postScale(sx, sy)
            val normRot = ((spec.rotationDegrees % 360) + 360) % 360
            if (normRot != 0) postRotate(normRot.toFloat())
        }
        val oriented = Bitmap.createBitmap(source, 0, 0, source.width, source.height, matrix, true)

        val cropped = spec.aspect.ratio?.let { targetRatio ->
            val srcW = oriented.width
            val srcH = oriented.height
            val curRatio = srcW.toFloat() / srcH.toFloat()
            val (cropW, cropH) = if (curRatio > targetRatio) {
                (srcH * targetRatio).roundToInt().coerceIn(1, srcW) to srcH
            } else {
                srcW to (srcW / targetRatio).roundToInt().coerceIn(1, srcH)
            }
            val left = ((srcW - cropW) / 2).coerceAtLeast(0)
            val top = ((srcH - cropH) / 2).coerceAtLeast(0)
            Bitmap.createBitmap(oriented, left, top, cropW, cropH)
        } ?: oriented

        if (cropped !== oriented && oriented !== source) {
            oriented.recycle()
        }

        val c = spec.contrast.coerceIn(0.5f, 1.6f)
        val b = (spec.brightness.coerceIn(-0.4f, 0.4f) * 255f)
        if (c == 1f && b == 0f) return cropped

        val translate = (-0.5f * c + 0.5f) * 255f + b
        val colorMatrix = ColorMatrix(
            floatArrayOf(
                c, 0f, 0f, 0f, translate,
                0f, c, 0f, 0f, translate,
                0f, 0f, c, 0f, translate,
                0f, 0f, 0f, 1f, 0f,
            ),
        )
        val out = Bitmap.createBitmap(cropped.width, cropped.height, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(out)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            colorFilter = ColorMatrixColorFilter(colorMatrix)
        }
        canvas.drawBitmap(cropped, 0f, 0f, paint)
        if (cropped !== source) cropped.recycle()
        return out
    }

    @Suppress("DEPRECATION")
    fun encodeWebp(bitmap: Bitmap, quality: Int = 86): ByteArray {
        val q = quality.coerceIn(40, 100)
        val format = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            Bitmap.CompressFormat.WEBP_LOSSY
        } else {
            Bitmap.CompressFormat.WEBP
        }
        return ByteArrayOutputStream().use { baos ->
            bitmap.compress(format, q, baos)
            baos.toByteArray()
        }
    }
}

/**
 * Interactive Compose in-app Image Editor sheet (Crop Free / 1:1 / 16:9 / 4:5 / 3:2,
 * Rotate 90°, Flip H/V, Brightness/Contrast, Live WebP size preview) achieving 100%
 * parity with Web `ImageEditorDialog.tsx` prior to `/api/media/upload`.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BsdcImageEditorSheet(
    sourceBitmap: Bitmap,
    language: AppLanguage,
    onDismiss: () -> Unit,
    onApply: (BsdcEditedImageResult) -> Unit,
) {
    val bn = language == AppLanguage.BN
    val scope = rememberCoroutineScope()
    val tokens = BsdcThemeTokens.colors

    var aspect by remember { mutableStateOf(BsdcCropAspect.FREE) }
    var rotation by remember { mutableIntStateOf(0) }
    var flipH by remember { mutableStateOf(false) }
    var flipV by remember { mutableStateOf(false) }
    var brightness by remember { mutableFloatStateOf(0f) }
    var contrast by remember { mutableFloatStateOf(1f) }
    var previewBitmap by remember { mutableStateOf<Bitmap?>(null) }
    var estimatedKb by remember { mutableIntStateOf(0) }
    var exporting by remember { mutableStateOf(false) }

    val spec = BsdcImageEditSpec(
        aspect = aspect,
        rotationDegrees = rotation,
        flipHorizontal = flipH,
        flipVertical = flipV,
        brightness = brightness,
        contrast = contrast,
    )

    LaunchedEffect(spec, sourceBitmap) {
        val (bmp, kb) = withContext(Dispatchers.Default) {
            val rendered = BsdcImageTransformEngine.apply(sourceBitmap, spec)
            val bytes = BsdcImageTransformEngine.encodeWebp(rendered, spec.webpQuality)
            rendered to maxOf(1, (bytes.size + 512) / 1024)
        }
        previewBitmap = bmp
        estimatedKb = kb
    }

    ModalBottomSheet(onDismissRequest = onDismiss) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Text(
                    text = if (bn) "ছবি সম্পাদনা" else "Edit Image",
                    style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold),
                )
                Row(verticalAlignment = Alignment.CenterVertically) {
                    if (estimatedKb > 0) {
                        Text(
                            text = "WebP ~${estimatedKb} KB",
                            style = MaterialTheme.typography.labelSmall,
                            color = tokens.mutedText,
                            modifier = Modifier.padding(end = 6.dp),
                        )
                    }
                    IconButton(onClick = {
                        aspect = BsdcCropAspect.FREE
                        rotation = 0
                        flipH = false
                        flipV = false
                        brightness = 0f
                        contrast = 1f
                    }) {
                        Icon(
                            Icons.Rounded.RestartAlt,
                            contentDescription = if (bn) "রিসেট" else "Reset",
                        )
                    }
                    IconButton(onClick = onDismiss) {
                        Icon(Icons.Rounded.Close, contentDescription = if (bn) "বন্ধ" else "Close")
                    }
                }
            }

            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(min = 180.dp, max = 260.dp)
                    .clip(RoundedCornerShape(16.dp))
                    .background(tokens.surfaceElevated),
                contentAlignment = Alignment.Center,
            ) {
                val bmp = previewBitmap ?: sourceBitmap
                Image(
                    bitmap = bmp.asImageBitmap(),
                    contentDescription = if (bn) "সম্পাদিত প্রিভিউ" else "Edited image preview",
                    contentScale = ContentScale.Fit,
                    modifier = Modifier.fillMaxWidth(),
                )
            }

            LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                items(BsdcCropAspect.entries) { preset ->
                    FilterChip(
                        selected = aspect == preset,
                        onClick = { aspect = preset },
                        label = { Text(if (bn) preset.labelBn else preset.labelEn) },
                    )
                }
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                BsdcButton(
                    label = if (bn) "৯০° ঘোরান" else "Rotate 90°",
                    onClick = { rotation = (rotation + 90) % 360 },
                    secondary = true,
                    leadingIcon = Icons.Rounded.Rotate90DegreesCw,
                    modifier = Modifier.weight(1f),
                )
                BsdcButton(
                    label = if (bn) "ফ্লিপ H" else "Flip H",
                    onClick = { flipH = !flipH },
                    secondary = true,
                    leadingIcon = Icons.Rounded.Flip,
                    modifier = Modifier.weight(1f),
                )
                BsdcButton(
                    label = if (bn) "ফ্লিপ V" else "Flip V",
                    onClick = { flipV = !flipV },
                    secondary = true,
                    modifier = Modifier.weight(1f),
                )
            }

            Column {
                Text(
                    text = if (bn) "উজ্জ্বলতা (${(brightness * 100).roundToInt()}%)" else "Brightness (${(brightness * 100).roundToInt()}%)",
                    style = MaterialTheme.typography.labelMedium,
                    color = tokens.mutedText,
                )
                Slider(
                    value = brightness,
                    onValueChange = { brightness = it },
                    valueRange = -0.35f..0.35f,
                )
                Text(
                    text = if (bn) "কনট্রাস্ট (${(contrast * 100).roundToInt()}%)" else "Contrast (${(contrast * 100).roundToInt()}%)",
                    style = MaterialTheme.typography.labelMedium,
                    color = tokens.mutedText,
                )
                Slider(
                    value = contrast,
                    onValueChange = { contrast = it },
                    valueRange = 0.6f..1.5f,
                )
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                BsdcButton(
                    label = if (bn) "বাতিল" else "Cancel",
                    onClick = onDismiss,
                    secondary = true,
                    modifier = Modifier.weight(1f),
                )
                BsdcButton(
                    label = if (exporting) {
                        if (bn) "প্রস্তুত হচ্ছে…" else "Exporting…"
                    } else {
                        if (bn) "প্রয়োগ করুন" else "Apply"
                    },
                    onClick = {
                        if (exporting) return@BsdcButton
                        exporting = true
                        scope.launch {
                            val result = withContext(Dispatchers.Default) {
                                val finalBmp = BsdcImageTransformEngine.apply(sourceBitmap, spec)
                                val bytes = BsdcImageTransformEngine.encodeWebp(finalBmp, spec.webpQuality)
                                BsdcEditedImageResult(
                                    webpBytes = bytes,
                                    width = finalBmp.width,
                                    height = finalBmp.height,
                                )
                            }
                            exporting = false
                            onApply(result)
                        }
                    },
                    leadingIcon = Icons.Rounded.Check,
                    enabled = !exporting,
                    modifier = Modifier.weight(1f),
                )
            }
            Spacer(Modifier.height(16.dp))
        }
    }
}
