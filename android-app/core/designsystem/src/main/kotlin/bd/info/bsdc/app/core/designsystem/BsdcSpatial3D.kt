package bd.info.bsdc.app.core.designsystem

import android.graphics.RuntimeShader
import android.os.Build
import androidx.annotation.RequiresApi
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.VerifiedUser
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.Button
import androidx.compose.material3.DatePicker
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TimePicker
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.material3.rememberTimePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ShaderBrush
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import bd.info.bsdc.app.core.common.BanglaDigitFormatter
import bd.info.bsdc.app.core.model.AppLanguage
import bd.info.bsdc.app.core.model.MotionPreference
import java.time.Instant
import java.time.ZoneId
import java.time.ZonedDateTime
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin

/**
 * Spatial Emerald 2.0 spring specifications synced with Web `BSDC_SPRINGS`.
 */
object BsdcSpatialSprings {
    val Tilt = spring<Float>(dampingRatio = 0.72f, stiffness = Spring.StiffnessMediumLow)
    val CardLift = spring<Float>(dampingRatio = 0.78f, stiffness = Spring.StiffnessMedium)
    val PillMorph = spring<Float>(dampingRatio = 0.68f, stiffness = 420f)
    val IslandExpand = spring<Float>(dampingRatio = 0.74f, stiffness = 340f)
    val Progress = spring<Float>(dampingRatio = 0.85f, stiffness = 200f)
}

/**
 * Tactile 3D tilt card with hardware-accelerated `graphicsLayer` perspective,
 * specular emerald rim lighting, and multi-tier elevation. Automatically
 * flattens cleanly under `MotionPreference.REDUCED` or High-Contrast mode.
 */
@Composable
fun BsdcSpatialCard3D(
    modifier: Modifier = Modifier,
    onClick: (() -> Unit)? = null,
    cornerRadius: Dp = 20.dp,
    maxTiltDegrees: Float = 5.5f,
    elevated: Boolean = false,
    contentPadding: Dp = 16.dp,
    content: @Composable ColumnScope.() -> Unit,
) {
    val colors = BsdcThemeTokens.colors
    val motion = BsdcThemeTokens.motionPreference
    val haptic = LocalHapticFeedback.current
    val density = LocalDensity.current.density
    val isInteractive = onClick != null
    val shape = remember(cornerRadius) { RoundedCornerShape(cornerRadius) }

    val borderBrush = remember(colors.glassBorder, colors.specular, colors.isHighContrast) {
        if (colors.isHighContrast) {
            Brush.linearGradient(listOf(colors.border, colors.border))
        } else {
            Brush.linearGradient(
                listOf(
                    colors.specular.copy(alpha = 0.45f),
                    colors.glassBorder,
                    colors.border,
                ),
            )
        }
    }

    val elevationDp = when {
        colors.isHighContrast -> 0.dp
        elevated -> 6.dp
        else -> 2.dp
    }

    // Fast path for non-clickable display cards inside LazyColumn: zero pointerInput,
    // zero animateFloatAsState nodes, and zero graphicsLayer camera matrices during scroll.
    if (!isInteractive) {
        Surface(
            modifier = modifier
                .border(
                    width = if (colors.isHighContrast) 1.5.dp else 1.dp,
                    brush = borderBrush,
                    shape = shape,
                )
                .clip(shape),
            shape = shape,
            color = MaterialTheme.colorScheme.surfaceVariant,
            tonalElevation = if (elevated) 2.dp else 0.dp,
            shadowElevation = elevationDp,
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(contentPadding),
                content = content,
            )
        }
        return
    }

    var size by remember { mutableStateOf(IntSize.Zero) }
    var targetRx by remember { mutableFloatStateOf(0f) }
    var targetRy by remember { mutableFloatStateOf(0f) }
    var pressed by remember { mutableStateOf(false) }

    val rx by animateFloatAsState(
        targetValue = if (motion == MotionPreference.FULL_3D) targetRx else 0f,
        animationSpec = BsdcSpatialSprings.Tilt,
        label = "spatialCardRx",
    )
    val ry by animateFloatAsState(
        targetValue = if (motion == MotionPreference.FULL_3D) targetRy else 0f,
        animationSpec = BsdcSpatialSprings.Tilt,
        label = "spatialCardRy",
    )
    val scale by animateFloatAsState(
        targetValue = when {
            motion == MotionPreference.REDUCED -> 1f
            pressed -> 0.980f
            else -> 1f
        },
        animationSpec = BsdcSpatialSprings.CardLift,
        label = "spatialCardScale",
    )

    val gestureModifier = Modifier.pointerInput(onClick, motion, maxTiltDegrees) {
        detectTapGestures(
            onPress = { offset ->
                pressed = true
                if (motion == MotionPreference.FULL_3D && size.width > 0 && size.height > 0) {
                    val nx = (offset.x / size.width.toFloat()).coerceIn(0f, 1f) - 0.5f
                    val ny = (offset.y / size.height.toFloat()).coerceIn(0f, 1f) - 0.5f
                    targetRy = nx * 2f * maxTiltDegrees
                    targetRx = -ny * 2f * maxTiltDegrees
                }
                tryAwaitRelease()
                pressed = false
                targetRx = 0f
                targetRy = 0f
            },
            onTap = {
                haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                onClick()
            },
        )
    }

    Surface(
        modifier = modifier
            .onSizeChanged { size = it }
            .graphicsLayer {
                cameraDistance = 12f * density
                rotationX = rx
                rotationY = ry
                scaleX = scale
                scaleY = scale
            }
            .shadow(elevation = elevationDp, shape = shape, clip = false)
            .border(
                width = if (colors.isHighContrast) 1.5.dp else 1.dp,
                brush = borderBrush,
                shape = shape,
            )
            .clip(shape)
            .then(gestureModifier),
        shape = shape,
        color = MaterialTheme.colorScheme.surfaceVariant,
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(contentPadding),
            content = content,
        )
    }
}

/**
 * Animated metallic holographic prism badge for verified developers, official
 * BSDC certificates, staff IDs, and verified marketplace vendors.
 */
@Composable
fun BsdcHolographicShield3D(
    label: String,
    modifier: Modifier = Modifier,
    subtitle: String? = null,
    icon: ImageVector = Icons.Rounded.VerifiedUser,
) {
    val colors = BsdcThemeTokens.colors
    val reduced = BsdcThemeTokens.reducedMotion || colors.isHighContrast
    val sweep = if (reduced) {
        0.5f
    } else {
        val transition = rememberInfiniteTransition(label = "holoFoil")
        val value by transition.animateFloat(
            initialValue = -0.35f,
            targetValue = 1.35f,
            animationSpec = infiniteRepeatable(
                animation = tween(durationMillis = 3600, easing = LinearEasing),
                repeatMode = RepeatMode.Restart,
            ),
            label = "holoSweep",
        )
        value
    }

    val shape = remember { RoundedCornerShape(14.dp) }
    val bgBrush = remember(colors.foil1, colors.foil2, colors.foil3, colors.isHighContrast) {
        Brush.linearGradient(
            colors = listOf(
                colors.foil1.copy(alpha = if (colors.isHighContrast) 0.14f else 0.18f),
                colors.foil2.copy(alpha = if (colors.isHighContrast) 0.22f else 0.30f),
                colors.foil3.copy(alpha = if (colors.isHighContrast) 0.14f else 0.18f),
            ),
            start = Offset(0f, 0f),
            end = Offset(260f, 140f),
        )
    }
    val surfaceBg = MaterialTheme.colorScheme.surfaceVariant

    Row(
        modifier = modifier
            .clip(shape)
            .drawBehind {
                drawRect(color = surfaceBg)
                val shift = (sweep - 0.5f) * size.width.coerceAtLeast(180f)
                drawRect(
                    brush = bgBrush,
                    topLeft = Offset(shift, 0f),
                    size = size,
                )
            }
            .border(
                width = 1.dp,
                color = colors.foil2.copy(alpha = if (colors.isHighContrast) 1f else 0.55f),
                shape = shape,
            )
            .padding(horizontal = 12.dp, vertical = 7.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Icon(
            imageVector = icon,
            contentDescription = null,
            tint = colors.brandStrong,
            modifier = Modifier.size(18.dp),
        )
        Column {
            Text(
                text = label,
                style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.Bold),
                color = MaterialTheme.colorScheme.onSurface,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            if (!subtitle.isNullOrBlank()) {
                Text(
                    text = subtitle,
                    style = MaterialTheme.typography.labelSmall,
                    color = colors.mutedText,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

private const val BSDC_AURORA_AGSL = """
uniform float2 uResolution;
uniform float uTime;
uniform half4 uColorA;
uniform half4 uColorB;
uniform half4 uColorC;

half4 main(float2 fragCoord) {
    float2 uv = fragCoord / max(uResolution, float2(1.0));
    float2 p1 = float2(0.18 + 0.12 * sin(uTime * 0.55), 0.22 + 0.10 * cos(uTime * 0.42));
    float2 p2 = float2(0.84 + 0.10 * cos(uTime * 0.48), 0.28 + 0.12 * sin(uTime * 0.60));
    float2 p3 = float2(0.52 + 0.14 * sin(uTime * 0.36 + 1.4), 0.88 + 0.08 * cos(uTime * 0.50));
    float g1 = exp(-dot(uv - p1, uv - p1) * 4.5);
    float g2 = exp(-dot(uv - p2, uv - p2) * 5.0);
    float g3 = exp(-dot(uv - p3, uv - p3) * 4.2);
    half4 col = uColorA * g1 + uColorB * g2 + uColorC * g3;
    return half4(col.rgb, clamp(col.a, 0.0, 0.55));
}
"""

@RequiresApi(Build.VERSION_CODES.TIRAMISU)
@Composable
private fun rememberAuroraShader(): RuntimeShader? = remember {
    runCatching { RuntimeShader(BSDC_AURORA_AGSL) }.getOrNull()
}

/**
 * Spatial Emerald 2.0 ambient aurora mesh container.
 * Uses a real AGSL `RuntimeShader` on Android 13+ (API 33+) and automatically
 * falls back to layered GPU radial gradients on Android 8–12 (API 26–32).
 * Completely static / zero-cost under `MotionPreference.REDUCED` or High-Contrast.
 */
@Composable
fun BsdcAuroraSurface(
    modifier: Modifier = Modifier,
    cornerRadius: Dp = 24.dp,
    containerColor: Color = MaterialTheme.colorScheme.surfaceVariant,
    showBorder: Boolean = true,
    content: @Composable BoxScope.() -> Unit,
) {
    val colors = BsdcThemeTokens.colors
    val motion = BsdcThemeTokens.motionPreference
    val shape = RoundedCornerShape(cornerRadius)
    val animate = motion != MotionPreference.REDUCED && !colors.isHighContrast

    val phase = if (animate) {
        val transition = rememberInfiniteTransition(label = "bsdcAurora")
        val value by transition.animateFloat(
            initialValue = 0f,
            targetValue = (2.0 * PI).toFloat(),
            animationSpec = infiniteRepeatable(
                animation = tween(
                    durationMillis = if (motion == MotionPreference.FULL_3D) 14000 else 22000,
                    easing = LinearEasing,
                ),
                repeatMode = RepeatMode.Restart,
            ),
            label = "auroraPhase",
        )
        value
    } else {
        0.4f
    }

    val shader = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && !colors.isHighContrast) {
        rememberAuroraShader()
    } else {
        null
    }
    val cachedShaderBrush = remember(shader) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && shader != null) {
            ShaderBrush(shader)
        } else {
            null
        }
    }

    Box(
        modifier = modifier
            .clip(shape)
            .background(containerColor)
            .drawBehind {
                if (colors.isHighContrast || size.width <= 0f || size.height <= 0f) return@drawBehind
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && shader != null && cachedShaderBrush != null) {
                    shader.setFloatUniform("uResolution", size.width, size.height)
                    shader.setFloatUniform("uTime", phase)
                    shader.setFloatUniform(
                        "uColorA",
                        colors.aurora1.red,
                        colors.aurora1.green,
                        colors.aurora1.blue,
                        colors.aurora1.alpha,
                    )
                    shader.setFloatUniform(
                        "uColorB",
                        colors.aurora2.red,
                        colors.aurora2.green,
                        colors.aurora2.blue,
                        colors.aurora2.alpha,
                    )
                    shader.setFloatUniform(
                        "uColorC",
                        colors.aurora3.red,
                        colors.aurora3.green,
                        colors.aurora3.blue,
                        colors.aurora3.alpha,
                    )
                    drawRect(brush = cachedShaderBrush)
                } else {
                    val ox1 = size.width * (0.18f + 0.08f * sin(phase))
                    val oy1 = size.height * (0.22f + 0.06f * cos(phase))
                    drawRect(
                        brush = Brush.radialGradient(
                            colors = listOf(colors.aurora1, Color.Transparent),
                            center = Offset(ox1, oy1),
                            radius = size.maxDimension * 0.72f,
                        ),
                    )
                    val ox2 = size.width * (0.84f + 0.06f * cos(phase))
                    val oy2 = size.height * (0.28f + 0.08f * sin(phase))
                    drawRect(
                        brush = Brush.radialGradient(
                            colors = listOf(colors.aurora2, Color.Transparent),
                            center = Offset(ox2, oy2),
                            radius = size.maxDimension * 0.65f,
                        ),
                    )
                }
            }
            .then(
                if (showBorder) {
                    Modifier.border(
                        width = if (colors.isHighContrast) 1.5.dp else 1.dp,
                        color = colors.glassBorder,
                        shape = shape,
                    )
                } else {
                    Modifier
                },
            ),
        content = content,
    )
}

/**
 * Descriptor for an item inside [BsdcFloatingNavCapsule].
 */
data class BsdcNavCapsuleItem<T>(
    val id: T,
    val label: String,
    val icon: ImageVector,
    val badgeCount: Int = 0,
)

/**
 * Spatial Emerald 2.0 floating glass bottom navigation capsule with spring active
 * pill, haptic feedback, and live localized unread count badges.
 */
@Composable
fun <T> BsdcFloatingNavCapsule(
    items: List<BsdcNavCapsuleItem<T>>,
    selectedId: T,
    language: AppLanguage,
    onSelect: (T) -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = BsdcThemeTokens.colors
    val reduced = BsdcThemeTokens.reducedMotion
    val haptic = LocalHapticFeedback.current
    val capsuleShape = remember { RoundedCornerShape(30.dp) }
    val selectedIndex = items.indexOfFirst { it.id == selectedId }.coerceAtLeast(0)
    val rimBrush = remember(colors.specular, colors.glassBorder, colors.isHighContrast) {
        if (colors.isHighContrast) {
            Brush.verticalGradient(listOf(colors.border, colors.border))
        } else {
            Brush.verticalGradient(
                listOf(
                    colors.specular.copy(alpha = 0.65f),
                    colors.glassBorder,
                ),
            )
        }
    }

    Box(
        modifier = modifier
            .fillMaxWidth()
            .navigationBarsPadding()
            .padding(horizontal = 12.dp, vertical = 8.dp),
    ) {
        Surface(
            modifier = Modifier
                .fillMaxWidth()
                .border(
                    width = if (colors.isHighContrast) 1.5.dp else 1.dp,
                    brush = rimBrush,
                    shape = capsuleShape,
                ),
            shape = capsuleShape,
            color = colors.glassBg,
            shadowElevation = if (colors.isHighContrast) 0.dp else 8.dp,
            tonalElevation = if (colors.isHighContrast) 0.dp else 2.dp,
        ) {
            BoxWithConstraints(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 6.dp, vertical = 6.dp),
            ) {
                val itemCount = items.size.coerceAtLeast(1)
                val slotWidth = maxWidth / itemCount
                val indicatorOffset by animateDpAsState(
                    targetValue = slotWidth * selectedIndex,
                    animationSpec = if (reduced) tween(0) else BsdcMotionSpecs.SegmentSlideSpring,
                    label = "navSlidingPillOffset",
                )

                // Spring-sliding active emerald pill gliding smoothly beneath the tabs.
                Box(
                    modifier = Modifier
                        .offset(x = indicatorOffset)
                        .width(slotWidth)
                        .height(48.dp)
                        .clip(RoundedCornerShape(22.dp))
                        .background(MaterialTheme.colorScheme.primary),
                )

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceEvenly,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    items.forEach { item ->
                        val selected = item.id == selectedId
                        val iconScale by animateFloatAsState(
                            targetValue = if (selected && !reduced) 1.12f else 1f,
                            animationSpec = BsdcSpatialSprings.PillMorph,
                            label = "navIconScale",
                        )
                        val tint by animateColorAsState(
                            targetValue = if (selected) {
                                MaterialTheme.colorScheme.onPrimary
                            } else {
                                colors.mutedText
                            },
                            animationSpec = tween(durationMillis = if (reduced) 0 else 160),
                            label = "navPillTint",
                        )

                        Column(
                            modifier = Modifier
                                .weight(1f)
                                .height(48.dp)
                                .clip(RoundedCornerShape(22.dp))
                                .clickable(role = Role.Tab) {
                                    haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                    onSelect(item.id)
                                },
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.Center,
                        ) {
                            BadgedBox(
                                badge = {
                                    if (item.badgeCount > 0) {
                                        Badge(
                                            containerColor = if (selected) {
                                                MaterialTheme.colorScheme.tertiary
                                            } else {
                                                MaterialTheme.colorScheme.error
                                            },
                                            contentColor = if (selected) {
                                                MaterialTheme.colorScheme.onTertiary
                                            } else {
                                                MaterialTheme.colorScheme.onError
                                            },
                                        ) {
                                            val formatted = BanglaDigitFormatter.formatCount(
                                                item.badgeCount.coerceAtMost(99).toLong(),
                                                language,
                                            )
                                            Text(
                                                text = if (item.badgeCount > 99) "$formatted+" else formatted,
                                                maxLines = 1,
                                            )
                                        }
                                    }
                                },
                            ) {
                                Icon(
                                    imageVector = item.icon,
                                    contentDescription = item.label,
                                    tint = tint,
                                    modifier = Modifier
                                        .size(20.dp)
                                        .graphicsLayer {
                                            scaleX = iconScale
                                            scaleY = iconScale
                                        },
                                )
                            }
                            Text(
                                text = item.label,
                                style = MaterialTheme.typography.labelSmall.copy(
                                    fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium,
                                ),
                                color = tint,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                }
            }
        }
    }
}

/**
 * Spring-animated emerald gradient progress ring for academy courses, skill
 * scores, and member quotas (mirrors Web `ProgressRing3D`).
 */
@Composable
fun BsdcProgressRing3D(
    progress: Float,
    modifier: Modifier = Modifier,
    size: Dp = 64.dp,
    strokeWidth: Dp = 6.dp,
    label: String? = null,
    accessibilityLabel: String? = null,
) {
    val colors = BsdcThemeTokens.colors
    val reduced = BsdcThemeTokens.reducedMotion
    val clamped = progress.coerceIn(0f, 1f)
    val animated by animateFloatAsState(
        targetValue = clamped,
        animationSpec = if (reduced) tween(0) else BsdcSpatialSprings.Progress,
        label = "progressRingSweep",
    )
    val trackColor = colors.surfaceElevated
    val startColor = MaterialTheme.colorScheme.primary
    val endColor = colors.accentBlue

    Box(
        modifier = modifier
            .size(size)
            .then(
                if (accessibilityLabel != null) {
                    Modifier.semantics { contentDescription = accessibilityLabel }
                } else {
                    Modifier
                },
            ),
        contentAlignment = Alignment.Center,
    ) {
        Canvas(modifier = Modifier.fillMaxSize()) {
            val strokePx = strokeWidth.toPx()
            val inset = strokePx / 2f
            val arcSize = Size(this.size.width - strokePx, this.size.height - strokePx)
            drawArc(
                color = trackColor,
                startAngle = -90f,
                sweepAngle = 360f,
                useCenter = false,
                topLeft = Offset(inset, inset),
                size = arcSize,
                style = Stroke(width = strokePx, cap = StrokeCap.Round),
            )
            if (animated > 0.001f) {
                drawArc(
                    brush = Brush.sweepGradient(listOf(startColor, endColor, startColor)),
                    startAngle = -90f,
                    sweepAngle = animated * 360f,
                    useCenter = false,
                    topLeft = Offset(inset, inset),
                    size = arcSize,
                    style = Stroke(width = strokePx, cap = StrokeCap.Round),
                )
            }
        }
        if (label != null) {
            Text(
                text = label,
                style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold),
                color = MaterialTheme.colorScheme.onSurface,
                maxLines = 1,
            )
        }
    }
}

/**
 * Native Material 3 two-step Date + Time picker modal sheet (replaces raw ISO-8601
 * text input fields for events, jobs, and scheduled posts).
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BsdcDateTimePickerSheet(
    title: String,
    language: AppLanguage,
    initialEpochMillis: Long? = null,
    onDismiss: () -> Unit,
    onConfirmIsoUtc: (String) -> Unit,
) {
    val bn = language == AppLanguage.BN
    val zone = remember { ZoneId.systemDefault() }
    val initialZdt = remember(initialEpochMillis) {
        Instant.ofEpochMilli(initialEpochMillis ?: System.currentTimeMillis()).atZone(zone)
    }
    var step by remember { mutableIntStateOf(0) } // 0 = date, 1 = time
    val datePickerState = rememberDatePickerState(
        initialSelectedDateMillis = initialEpochMillis ?: System.currentTimeMillis(),
    )
    val timePickerState = rememberTimePickerState(
        initialHour = initialZdt.hour,
        initialMinute = initialZdt.minute,
        is24Hour = false,
    )

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = MaterialTheme.colorScheme.surface,
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp)
                .padding(bottom = 24.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Text(
                text = title,
                style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold),
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(bottom = 12.dp),
            )

            if (step == 0) {
                DatePicker(state = datePickerState)
                Spacer(Modifier.height(12.dp))
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.End,
                ) {
                    TextButton(onClick = onDismiss) {
                        Text(if (bn) "বাতিল" else "Cancel")
                    }
                    Spacer(Modifier.width(8.dp))
                    Button(
                        onClick = { step = 1 },
                        enabled = datePickerState.selectedDateMillis != null,
                    ) {
                        Text(if (bn) "সময় নির্বাচন করুন" else "Next: Time")
                    }
                }
            } else {
                Spacer(Modifier.height(8.dp))
                TimePicker(state = timePickerState)
                Spacer(Modifier.height(16.dp))
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    TextButton(onClick = { step = 0 }) {
                        Text(if (bn) "পেছনে" else "Back")
                    }
                    Row {
                        TextButton(onClick = onDismiss) {
                            Text(if (bn) "বাতিল" else "Cancel")
                        }
                        Spacer(Modifier.width(8.dp))
                        Button(
                            onClick = {
                                val dateMillis = datePickerState.selectedDateMillis
                                    ?: System.currentTimeMillis()
                                val localDate = Instant.ofEpochMilli(dateMillis)
                                    .atZone(ZoneId.of("UTC"))
                                    .toLocalDate()
                                val combined = ZonedDateTime.of(
                                    localDate.year,
                                    localDate.monthValue,
                                    localDate.dayOfMonth,
                                    timePickerState.hour,
                                    timePickerState.minute,
                                    0,
                                    0,
                                    zone,
                                )
                                onConfirmIsoUtc(combined.toInstant().toString())
                            },
                        ) {
                            Text(if (bn) "নিশ্চিত করুন" else "Confirm")
                        }
                    }
                }
            }
        }
    }
}
