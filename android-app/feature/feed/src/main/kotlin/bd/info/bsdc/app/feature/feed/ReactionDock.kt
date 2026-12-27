package bd.info.bsdc.app.feature.feed

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.waitForUpOrCancellation
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.ThumbUp
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Popup
import androidx.compose.ui.window.PopupProperties
import bd.info.bsdc.app.core.common.BanglaDigitFormatter
import bd.info.bsdc.app.core.designsystem.BsdcMotionSpecs
import bd.info.bsdc.app.core.designsystem.BsdcRollingCounter
import bd.info.bsdc.app.core.designsystem.BsdcThemeTokens
import bd.info.bsdc.app.core.model.AppLanguage
import bd.info.bsdc.app.core.model.ReactionKind
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin

/**
 * Visual metadata for each PostgreSQL `bsdc_reaction` enum value.
 * The wire vocabulary is shared with Web and the Forem contract. The dock uses
 * `BSDC_LEGACY_REACTION_VISUALS` for its original five-value picker; the complete
 * list also lets newer server values render without a schema drift.
 */
@Immutable
data class ReactionVisualMeta(
    val kind: ReactionKind,
    val labelEn: String,
    val labelBn: String,
    val highlightColor: Color,
    val baseColor: Color,
    val deepColor: Color,
    val tintColor: Color,
    val softBgLight: Color,
) {
    fun label(language: AppLanguage): String = if (language == AppLanguage.BN) labelBn else labelEn
}

/**
 * Expressive ordering across all nine canonical `bsdc_reaction` values.
 */
val BSDC_REACTION_VISUALS: List<ReactionVisualMeta> = listOf(
    ReactionVisualMeta(
        kind = ReactionKind.LIKE,
        labelEn = "Like",
        labelBn = "পছন্দ",
        highlightColor = Color(0xFF7CE8B5),
        baseColor = Color(0xFF22A06B),
        deepColor = Color(0xFF0E5E3C),
        tintColor = Color(0xFF1F9D68),
        softBgLight = Color(0xFFE5F7EE),
    ),
    ReactionVisualMeta(
        kind = ReactionKind.SUPPORT,
        labelEn = "Love",
        labelBn = "ভালোবাসা",
        highlightColor = Color(0xFFFF8DA8),
        baseColor = Color(0xFFF43F6E),
        deepColor = Color(0xFFB31441),
        tintColor = Color(0xFFF43F6E),
        softBgLight = Color(0xFFFEE8EE),
    ),
    ReactionVisualMeta(
        kind = ReactionKind.CELEBRATE,
        labelEn = "Celebrate",
        labelBn = "উল্লাস",
        highlightColor = Color(0xFF7CD3FF),
        baseColor = Color(0xFF1D8FF2),
        deepColor = Color(0xFF0D4EA6),
        tintColor = Color(0xFF1D8FF2),
        softBgLight = Color(0xFFE5F2FE),
    ),
    ReactionVisualMeta(
        kind = ReactionKind.INSIGHTFUL,
        labelEn = "Wow",
        labelBn = "দারুণ",
        highlightColor = Color(0xFFFFEA7A),
        baseColor = Color(0xFFF59E0B),
        deepColor = Color(0xFFC25E00),
        tintColor = Color(0xFFD97706),
        softBgLight = Color(0xFFFEF4DF),
    ),
    ReactionVisualMeta(
        kind = ReactionKind.CURIOUS,
        labelEn = "Curious",
        labelBn = "কৌতূহল",
        highlightColor = Color(0xFFC9A6FF),
        baseColor = Color(0xFF8B5CF6),
        deepColor = Color(0xFF5327BA),
        tintColor = Color(0xFF7C4DFF),
        softBgLight = Color(0xFFF0EAFF),
    ),
    ReactionVisualMeta(
        kind = ReactionKind.UNICORN,
        labelEn = "Unicorn",
        labelBn = "ইউনিকর্ন",
        highlightColor = Color(0xFFFFC7F2),
        baseColor = Color(0xFFD65DB1),
        deepColor = Color(0xFF7A2568),
        tintColor = Color(0xFFC44A9D),
        softBgLight = Color(0xFFFCE8F6),
    ),
    ReactionVisualMeta(
        kind = ReactionKind.EXPLODING_HEAD,
        labelEn = "Exploding head",
        labelBn = "চমকে যাওয়া মাথা",
        highlightColor = Color(0xFFFFD39A),
        baseColor = Color(0xFFF57C32),
        deepColor = Color(0xFF9A3412),
        tintColor = Color(0xFFEA580C),
        softBgLight = Color(0xFFFFF0E2),
    ),
    ReactionVisualMeta(
        kind = ReactionKind.RAISED_HANDS,
        labelEn = "Raised hands",
        labelBn = "উত্থিত হাত",
        highlightColor = Color(0xFF9AF2D0),
        baseColor = Color(0xFF16A085),
        deepColor = Color(0xFF0B5D50),
        tintColor = Color(0xFF0F9D82),
        softBgLight = Color(0xFFE4F8F1),
    ),
    ReactionVisualMeta(
        kind = ReactionKind.FIRE,
        labelEn = "Fire",
        labelBn = "আগুন",
        highlightColor = Color(0xFFFFC46B),
        baseColor = Color(0xFFEF4444),
        deepColor = Color(0xFF991B1B),
        tintColor = Color(0xFFDC2626),
        softBgLight = Color(0xFFFFEDE7),
    ),
)

/** The original five-value picker remains the interaction surface on older clients. */
val BSDC_LEGACY_REACTION_VISUALS: List<ReactionVisualMeta> =
    BSDC_REACTION_VISUALS.take(5)

fun reactionMetaOf(kind: ReactionKind): ReactionVisualMeta =
    BSDC_REACTION_VISUALS.firstOrNull { it.kind == kind } ?: BSDC_REACTION_VISUALS.first()

/**
 * Custom glossy 3D vector emoji orb rendered purely on Canvas for crisp, identical,
 * 60/120 FPS artwork on every Android version without inconsistent OEM emoji fonts.
 *
 * Only runs an infinite idle bob when [animated] is true (i.e. while hovered in the dock),
 * so static badges inside scrolling `LazyColumn`s have zero background frame wake-ups.
 */
@Composable
fun ReactionEmojiOrb(
    kind: ReactionKind,
    modifier: Modifier = Modifier,
    size: Dp = 28.dp,
    animated: Boolean = false,
    showGlow: Boolean = false,
) {
    val meta = remember(kind) { reactionMetaOf(kind) }
    val reduced = BsdcThemeTokens.reducedMotion

    val bobPhase = if (animated && !reduced) {
        val transition = rememberInfiniteTransition(label = "emojiBob_${kind.wireName}")
        val value by transition.animateFloat(
            initialValue = 0f,
            targetValue = (2.0 * PI).toFloat(),
            animationSpec = infiniteRepeatable(
                animation = tween(durationMillis = 900, easing = LinearEasing),
                repeatMode = RepeatMode.Restart,
            ),
            label = "emojiBobPhase",
        )
        value
    } else {
        0f
    }

    val liveTilt = if (animated && !reduced) {
        when (kind) {
            ReactionKind.LIKE -> -8f + 6f * sin(bobPhase)
            ReactionKind.SUPPORT -> 4f * sin(bobPhase)
            ReactionKind.CELEBRATE -> 7f * sin(bobPhase * 1.5f)
            ReactionKind.INSIGHTFUL -> 3f * cos(bobPhase)
            ReactionKind.CURIOUS -> -6f + 4f * sin(bobPhase)
            ReactionKind.UNICORN -> 5f * sin(bobPhase * 1.25f)
            ReactionKind.EXPLODING_HEAD -> -7f + 5f * cos(bobPhase)
            ReactionKind.RAISED_HANDS -> 6f * sin(bobPhase * 1.5f)
            ReactionKind.FIRE -> -4f + 5f * sin(bobPhase * 1.75f)
        }
    } else {
        0f
    }
    val livePulse = if (animated && !reduced && kind == ReactionKind.SUPPORT) {
        1f + 0.07f * sin(bobPhase * 2f)
    } else {
        1f
    }

    Canvas(
        modifier = modifier
            .size(size)
            .graphicsLayer {
                rotationZ = liveTilt
                scaleX = livePulse
                scaleY = livePulse
            },
    ) {
        val r = this.size.minDimension * 0.5f
        val cx = this.size.width * 0.5f
        val cy = this.size.height * 0.5f
        val center = Offset(cx, cy)

        // Soft colored halo glow behind hovered or burst orbs.
        if (showGlow) {
            drawCircle(
                brush = Brush.radialGradient(
                    colors = listOf(
                        meta.baseColor.copy(alpha = 0.42f),
                        Color.Transparent,
                    ),
                    center = center,
                    radius = r * 1.38f,
                ),
                radius = r * 1.38f,
                center = center,
            )
        }

        // Plump glossy 3D candy sphere.
        drawCircle(
            brush = Brush.radialGradient(
                colorStops = arrayOf(
                    0.0f to meta.highlightColor,
                    0.52f to meta.baseColor,
                    1.0f to meta.deepColor,
                ),
                center = Offset(cx - r * 0.28f, cy - r * 0.30f),
                radius = r * 1.32f,
            ),
            radius = r,
            center = center,
        )

        // Subtle rim specular reflection along bottom edge.
        drawCircle(
            brush = Brush.verticalGradient(
                colors = listOf(
                    Color.White.copy(alpha = 0.45f),
                    Color.Transparent,
                    Color.White.copy(alpha = 0.16f),
                ),
            ),
            radius = r * 0.96f,
            center = center,
            style = Stroke(width = (r * 0.08f).coerceAtLeast(0.8f)),
        )

        // Cute glossy pill shine in upper-left quadrant.
        drawOval(
            color = Color.White.copy(alpha = 0.34f),
            topLeft = Offset(cx - r * 0.62f, cy - r * 0.72f),
            size = Size(r * 0.66f, r * 0.34f),
        )
        drawCircle(
            color = Color.White.copy(alpha = 0.55f),
            radius = r * 0.08f,
            center = Offset(cx - r * 0.52f, cy - r * 0.36f),
        )

        // Custom expressive symbol / cute character face inside the orb.
        when (kind) {
            ReactionKind.LIKE -> drawCuteThumbsUp(cx, cy, r)
            ReactionKind.SUPPORT -> drawCuteGlossyHeart(cx, cy, r)
            ReactionKind.CELEBRATE -> drawCuteCelebrateFace(cx, cy, r)
            ReactionKind.INSIGHTFUL -> drawCuteWowFace(cx, cy, r)
            ReactionKind.CURIOUS -> drawCuteCuriousFace(cx, cy, r)
            ReactionKind.UNICORN -> {
                drawSparkleStar(Offset(cx, cy), r * 0.42f, Color.White)
                drawSparkleStar(Offset(cx - r * 0.38f, cy + r * 0.26f), r * 0.16f, Color(0xFFFFE7A8))
                drawSparkleStar(Offset(cx + r * 0.38f, cy - r * 0.26f), r * 0.13f, Color(0xFFFFD1F2))
            }
            ReactionKind.EXPLODING_HEAD -> drawCuteWowFace(cx, cy, r)
            ReactionKind.RAISED_HANDS -> {
                drawCuteThumbsUp(cx - r * 0.20f, cy, r * 0.68f)
                drawCuteThumbsUp(cx + r * 0.30f, cy + r * 0.10f, r * 0.52f)
            }
            ReactionKind.FIRE -> drawCuteFire(cx, cy, r)
        }
    }
}

private fun DrawScope.drawCuteThumbsUp(cx: Float, cy: Float, r: Float) {
    // Soft shadow under thumb.
    val cuffLeft = cx - r * 0.47f
    val cuffTop = cy - r * 0.04f
    drawRoundRect(
        color = Color(0xFF0A472D).copy(alpha = 0.24f),
        topLeft = Offset(cuffLeft, cuffTop + r * 0.06f),
        size = Size(r * 0.23f, r * 0.48f),
        cornerRadius = CornerRadius(r * 0.09f, r * 0.09f),
    )
    // Crisp white sleeve cuff.
    drawRoundRect(
        color = Color(0xFFE7FFF3),
        topLeft = Offset(cuffLeft, cuffTop),
        size = Size(r * 0.22f, r * 0.46f),
        cornerRadius = CornerRadius(r * 0.09f, r * 0.09f),
    )
    // Plump rounded thumbs-up hand silhouette.
    val hand = Path().apply {
        moveTo(cx - r * 0.17f, cy - r * 0.02f)
        cubicTo(
            cx - r * 0.08f, cy - r * 0.16f,
            cx - r * 0.05f, cy - r * 0.46f,
            cx + r * 0.06f, cy - r * 0.48f,
        )
        cubicTo(
            cx + r * 0.20f, cy - r * 0.50f,
            cx + r * 0.23f, cy - r * 0.30f,
            cx + r * 0.17f, cy - r * 0.13f,
        )
        lineTo(cx + r * 0.39f, cy - r * 0.13f)
        cubicTo(
            cx + r * 0.52f, cy - r * 0.13f,
            cx + r * 0.55f, cy + r * 0.04f,
            cx + r * 0.49f, cy + r * 0.19f,
        )
        cubicTo(
            cx + r * 0.45f, cy + r * 0.36f,
            cx + r * 0.37f, cy + r * 0.43f,
            cx + r * 0.22f, cy + r * 0.43f,
        )
        lineTo(cx - r * 0.12f, cy + r * 0.43f)
        cubicTo(
            cx - r * 0.18f, cy + r * 0.43f,
            cx - r * 0.19f, cy + r * 0.36f,
            cx - r * 0.19f, cy + r * 0.28f,
        )
        close()
    }
    drawPath(hand, color = Color.White)
    // Tiny emerald twinkle spark top-right.
    drawSparkleStar(Offset(cx + r * 0.44f, cy - r * 0.40f), r * 0.13f, Color(0xFFFFFFCC))
}

private fun DrawScope.drawCuteGlossyHeart(cx: Float, cy: Float, r: Float) {
    val heart = Path().apply {
        val topY = cy - r * 0.12f
        val bottomY = cy + r * 0.48f
        moveTo(cx, bottomY)
        cubicTo(
            cx - r * 0.62f, cy + r * 0.16f,
            cx - r * 0.64f, cy - r * 0.46f,
            cx - r * 0.24f, cy - r * 0.44f,
        )
        cubicTo(
            cx - r * 0.08f, cy - r * 0.43f,
            cx - r * 0.02f, cy - r * 0.28f,
            cx, topY,
        )
        cubicTo(
            cx + r * 0.02f, cy - r * 0.28f,
            cx + r * 0.08f, cy - r * 0.43f,
            cx + r * 0.24f, cy - r * 0.44f,
        )
        cubicTo(
            cx + r * 0.64f, cy - r * 0.46f,
            cx + r * 0.62f, cy + r * 0.16f,
            cx, bottomY,
        )
        close()
    }
    drawPath(heart, color = Color(0xFF7A0A28).copy(alpha = 0.22f))
    drawPath(
        path = heart,
        brush = Brush.verticalGradient(
            colors = listOf(Color.White, Color(0xFFFFDFE8)),
            startY = cy - r * 0.45f,
            endY = cy + r * 0.50f,
        ),
    )
    // Mini floating shine stars.
    drawCircle(Color(0xFFFFD1DF), radius = r * 0.07f, center = Offset(cx - r * 0.24f, cy - r * 0.22f))
    drawSparkleStar(Offset(cx + r * 0.46f, cy - r * 0.42f), r * 0.11f, Color(0xFFFFF3B0))
}

private fun DrawScope.drawCuteCelebrateFace(cx: Float, cy: Float, r: Float) {
    val ink = Color(0xFF0A2A5E)
    val eyeStroke = Stroke(width = (r * 0.13f).coerceAtLeast(1.4f), cap = StrokeCap.Round)
    // Joyful laughing crescent eyes ^_^
    val leftEye = Path().apply {
        moveTo(cx - r * 0.44f, cy - r * 0.04f)
        quadraticTo(cx - r * 0.27f, cy - r * 0.28f, cx - r * 0.12f, cy - r * 0.04f)
    }
    val rightEye = Path().apply {
        moveTo(cx + r * 0.12f, cy - r * 0.04f)
        quadraticTo(cx + r * 0.27f, cy - r * 0.28f, cx + r * 0.44f, cy - r * 0.04f)
    }
    drawPath(leftEye, color = ink, style = eyeStroke)
    drawPath(rightEye, color = ink, style = eyeStroke)

    // Rosy cute cheeks.
    drawOval(
        color = Color(0xFFFF85A2).copy(alpha = 0.55f),
        topLeft = Offset(cx - r * 0.58f, cy + r * 0.02f),
        size = Size(r * 0.26f, r * 0.15f),
    )
    drawOval(
        color = Color(0xFFFF85A2).copy(alpha = 0.55f),
        topLeft = Offset(cx + r * 0.32f, cy + r * 0.02f),
        size = Size(r * 0.26f, r * 0.15f),
    )

    // Wide cheerful open smile with cute pink tongue.
    val mouth = Path().apply {
        moveTo(cx - r * 0.36f, cy + r * 0.12f)
        lineTo(cx + r * 0.36f, cy + r * 0.12f)
        cubicTo(
            cx + r * 0.34f, cy + r * 0.56f,
            cx - r * 0.34f, cy + r * 0.56f,
            cx - r * 0.36f, cy + r * 0.12f,
        )
        close()
    }
    drawPath(mouth, color = ink)
    drawOval(
        color = Color(0xFFFF6E91),
        topLeft = Offset(cx - r * 0.16f, cy + r * 0.30f),
        size = Size(r * 0.32f, r * 0.16f),
    )
    // Bright white upper tooth gleam.
    drawRoundRect(
        color = Color.White,
        topLeft = Offset(cx - r * 0.28f, cy + r * 0.12f),
        size = Size(r * 0.56f, r * 0.09f),
        cornerRadius = CornerRadius(r * 0.04f, r * 0.04f),
    )

    // Festive confetti sparkles at top.
    drawSparkleStar(Offset(cx - r * 0.44f, cy - r * 0.44f), r * 0.14f, Color(0xFFFFE566))
    drawSparkleStar(Offset(cx + r * 0.42f, cy - r * 0.46f), r * 0.12f, Color(0xFF7CF7C4))
    drawCircle(Color(0xFFFF7AA2), radius = r * 0.075f, center = Offset(cx + r * 0.04f, cy - r * 0.56f))
}

private fun DrawScope.drawCuteWowFace(cx: Float, cy: Float, r: Float) {
    val ink = Color(0xFF4A2500)
    val browStroke = Stroke(width = (r * 0.09f).coerceAtLeast(1.1f), cap = StrokeCap.Round)
    // Raised excited brows.
    val leftBrow = Path().apply {
        moveTo(cx - r * 0.42f, cy - r * 0.34f)
        quadraticTo(cx - r * 0.27f, cy - r * 0.48f, cx - r * 0.12f, cy - r * 0.34f)
    }
    val rightBrow = Path().apply {
        moveTo(cx + r * 0.12f, cy - r * 0.34f)
        quadraticTo(cx + r * 0.27f, cy - r * 0.48f, cx + r * 0.42f, cy - r * 0.34f)
    }
    drawPath(leftBrow, color = ink, style = browStroke)
    drawPath(rightBrow, color = ink, style = browStroke)

    // Big glossy starry cute eyes with double white catchlights!
    val eyeR = r * 0.165f
    val leftC = Offset(cx - r * 0.27f, cy - r * 0.06f)
    val rightC = Offset(cx + r * 0.27f, cy - r * 0.06f)
    drawCircle(ink, radius = eyeR, center = leftC)
    drawCircle(ink, radius = eyeR, center = rightC)
    drawCircle(Color.White, radius = eyeR * 0.44f, center = leftC + Offset(-eyeR * 0.25f, -eyeR * 0.28f))
    drawCircle(Color.White, radius = eyeR * 0.44f, center = rightC + Offset(-eyeR * 0.25f, -eyeR * 0.28f))
    drawCircle(Color(0xFFFFF5B8), radius = eyeR * 0.22f, center = leftC + Offset(eyeR * 0.28f, eyeR * 0.25f))
    drawCircle(Color(0xFFFFF5B8), radius = eyeR * 0.22f, center = rightC + Offset(eyeR * 0.28f, eyeR * 0.25f))

    // Warm rosy blush cheeks.
    drawOval(
        color = Color(0xFFFF6B6B).copy(alpha = 0.45f),
        topLeft = Offset(cx - r * 0.58f, cy + r * 0.06f),
        size = Size(r * 0.25f, r * 0.14f),
    )
    drawOval(
        color = Color(0xFFFF6B6B).copy(alpha = 0.45f),
        topLeft = Offset(cx + r * 0.33f, cy + r * 0.06f),
        size = Size(r * 0.25f, r * 0.14f),
    )

    // Cute surprised oval "o" mouth.
    drawOval(
        color = ink,
        topLeft = Offset(cx - r * 0.16f, cy + r * 0.14f),
        size = Size(r * 0.32f, r * 0.38f),
    )
    drawOval(
        color = Color(0xFFFF7A7A).copy(alpha = 0.72f),
        topLeft = Offset(cx - r * 0.09f, cy + r * 0.35f),
        size = Size(r * 0.18f, r * 0.12f),
    )
    // Bright gold insight sparkle.
    drawSparkleStar(Offset(cx, cy - r * 0.56f), r * 0.14f, Color.White)
}

private fun DrawScope.drawCuteCuriousFace(cx: Float, cy: Float, r: Float) {
    val ink = Color(0xFF281259)
    val browStroke = Stroke(width = (r * 0.10f).coerceAtLeast(1.2f), cap = StrokeCap.Round, join = StrokeJoin.Round)
    // One flat brow + one playfully arched inquisitive brow!
    drawLine(
        color = ink,
        start = Offset(cx - r * 0.44f, cy - r * 0.28f),
        end = Offset(cx - r * 0.12f, cy - r * 0.24f),
        strokeWidth = browStroke.width,
        cap = StrokeCap.Round,
    )
    val highBrow = Path().apply {
        moveTo(cx + r * 0.11f, cy - r * 0.32f)
        quadraticTo(cx + r * 0.28f, cy - r * 0.50f, cx + r * 0.44f, cy - r * 0.34f)
    }
    drawPath(highBrow, color = ink, style = browStroke)

    // Cute glossy eyes glancing playfully up-right.
    val eyeWhiteR = r * 0.165f
    val leftEye = Offset(cx - r * 0.26f, cy - r * 0.02f)
    val rightEye = Offset(cx + r * 0.26f, cy - r * 0.02f)
    drawCircle(Color.White, radius = eyeWhiteR, center = leftEye)
    drawCircle(Color.White, radius = eyeWhiteR, center = rightEye)
    drawCircle(ink, radius = eyeWhiteR * 0.66f, center = leftEye + Offset(r * 0.04f, -r * 0.03f))
    drawCircle(ink, radius = eyeWhiteR * 0.66f, center = rightEye + Offset(r * 0.04f, -r * 0.03f))
    drawCircle(Color.White, radius = eyeWhiteR * 0.26f, center = leftEye + Offset(r * 0.08f, -r * 0.07f))
    drawCircle(Color.White, radius = eyeWhiteR * 0.26f, center = rightEye + Offset(r * 0.08f, -r * 0.07f))

    // Soft lavender-pink blush.
    drawOval(
        color = Color(0xFFFF8EC6).copy(alpha = 0.48f),
        topLeft = Offset(cx - r * 0.56f, cy + r * 0.11f),
        size = Size(r * 0.24f, r * 0.13f),
    )
    drawOval(
        color = Color(0xFFFF8EC6).copy(alpha = 0.48f),
        topLeft = Offset(cx + r * 0.32f, cy + r * 0.11f),
        size = Size(r * 0.24f, r * 0.13f),
    )

    // Cute curious tilted smirk wave.
    val mouth = Path().apply {
        moveTo(cx - r * 0.20f, cy + r * 0.32f)
        quadraticTo(cx + r * 0.02f, cy + r * 0.22f, cx + r * 0.23f, cy + r * 0.30f)
    }
    drawPath(mouth, color = ink, style = browStroke)

    // Floating bright sparkle dot.
    drawSparkleStar(Offset(cx + r * 0.48f, cy - r * 0.46f), r * 0.13f, Color(0xFFFFF1A8))
}

private fun DrawScope.drawCuteFire(cx: Float, cy: Float, r: Float) {
    val flame = Path().apply {
        moveTo(cx, cy - r * 0.52f)
        cubicTo(
            cx + r * 0.12f, cy - r * 0.20f,
            cx + r * 0.42f, cy - r * 0.08f,
            cx + r * 0.38f, cy + r * 0.18f,
        )
        cubicTo(
            cx + r * 0.34f, cy + r * 0.48f,
            cx - r * 0.34f, cy + r * 0.50f,
            cx - r * 0.38f, cy + r * 0.18f,
        )
        cubicTo(
            cx - r * 0.42f, cy - r * 0.05f,
            cx - r * 0.12f, cy - r * 0.12f,
            cx, cy - r * 0.52f,
        )
        close()
    }
    drawPath(flame, color = Color(0xFF7A1F12))
    drawPath(
        path = flame,
        brush = Brush.verticalGradient(
            colors = listOf(Color(0xFFFFE08A), Color(0xFFFFF7E0)),
            startY = cy - r * 0.52f,
            endY = cy + r * 0.50f,
        ),
    )
    drawOval(
        color = Color(0xFFFFB13B),
        topLeft = Offset(cx - r * 0.16f, cy + r * 0.10f),
        size = Size(r * 0.32f, r * 0.30f),
    )
    drawSparkleStar(Offset(cx + r * 0.38f, cy - r * 0.38f), r * 0.12f, Color.White)
}

private fun DrawScope.drawSparkleStar(center: Offset, radius: Float, color: Color) {
    val p = Path().apply {
        moveTo(center.x, center.y - radius)
        quadraticTo(center.x, center.y, center.x + radius, center.y)
        quadraticTo(center.x, center.y, center.x, center.y + radius)
        quadraticTo(center.x, center.y, center.x - radius, center.y)
        quadraticTo(center.x, center.y, center.x, center.y - radius)
        close()
    }
    drawPath(p, color = color)
}

/**
 * Facebook-style interactive Reaction button + floating wave-animated custom emoji dock.
 *
 * - **Quick tap**: Toggles `LIKE` (or clears the active reaction) with a spring pop, haptic tick,
 *   and radial colorful micro-particle burst.
 * - **Press-hold & drag**: Opens the frosted glass floating dock above your finger. Dragging
 *   across the five custom cute 3D emoji orbs magnifies the hovered orb to `1.68x`, lifts it upward,
 *   shows a curved BN/EN floating label pill, and ticks a haptic pulse on every crossing. Lift
 *   your finger to commit immediately!
 * - **Press-hold & lift**: Pins the dock open so you can comfortably tap any emoji, tap outside,
 *   or press system Back to close.
 */
@Composable
fun ReactionButtonWithDock(
    activeReaction: ReactionKind?,
    totalLikes: Int,
    language: AppLanguage,
    onSelectReaction: (ReactionKind) -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    showCount: Boolean = true,
    /** Complete viewer set; null preserves the legacy single-value API. */
    activeReactions: Set<ReactionKind>? = null,
) {
    val selectedReactions = activeReactions ?: activeReaction?.let { setOf(it) }.orEmpty()
    val primaryActiveReaction = primaryReactionOf(selectedReactions)
    val tokens = BsdcThemeTokens.colors
    val reduced = BsdcThemeTokens.reducedMotion
    val haptic = LocalHapticFeedback.current
    val density = LocalDensity.current

    var showDock by remember { mutableStateOf(false) }
    var dockPinnedOpen by remember { mutableStateOf(false) }
    var hoveredIndex by remember { mutableIntStateOf(-1) }
    var burstTrigger by remember { mutableIntStateOf(0) }
    var burstColor by remember { mutableStateOf(reactionMetaOf(ReactionKind.LIKE).baseColor) }

    val activeMeta = remember(primaryActiveReaction) {
        primaryActiveReaction?.let { reactionMetaOf(it) }
    }

    // Pop bounce whenever viewer picks or changes a reaction.
    val iconScale = remember { Animatable(1f) }
    var prevReaction by remember { mutableStateOf(primaryActiveReaction) }
    LaunchedEffect(primaryActiveReaction) {
        if (primaryActiveReaction != prevReaction && primaryActiveReaction != null && !reduced) {
            burstColor = reactionMetaOf(primaryActiveReaction).baseColor
            burstTrigger += 1
            iconScale.snapTo(0.72f)
            iconScale.animateTo(
                targetValue = 1.36f,
                animationSpec = spring(dampingRatio = 0.42f, stiffness = 700f),
            )
            iconScale.animateTo(
                targetValue = 1f,
                animationSpec = BsdcMotionSpecs.ReactionPopSpring,
            )
        }
        prevReaction = primaryActiveReaction
    }

    // Haptic tick whenever finger slides onto a different emoji inside the dock.
    LaunchedEffect(hoveredIndex) {
        if (showDock && hoveredIndex in BSDC_LEGACY_REACTION_VISUALS.indices) {
            haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
        }
    }

    val pillBg by animateColorAsState(
        targetValue = when {
            activeMeta != null -> activeMeta.softBgLight
            showDock -> tokens.brandSoft
            else -> Color.Transparent
        },
        animationSpec = tween(durationMillis = if (reduced) 0 else 160),
        label = "reactPillBg",
    )
    val labelTint by animateColorAsState(
        targetValue = activeMeta?.tintColor ?: tokens.mutedText,
        animationSpec = tween(durationMillis = if (reduced) 0 else 160),
        label = "reactLabelTint",
    )

    // Precompute slot spacing in pixels so finger scrubbing lines up 1:1 with the floating dock.
    val slotStepPx = with(density) { 52.dp.toPx() }
    val dockStartOffsetPx = with(density) { 8.dp.toPx() }
    val dockPopupOffsetY = with(density) { (-102).dp.roundToPx() }
    val dockPopupOffsetX = with(density) { (-6).dp.roundToPx() }

    val semanticText = if (activeMeta != null) {
        "${activeMeta.label(language)} (${BanglaDigitFormatter.formatCount(totalLikes.toLong(), language)})"
    } else if (language == AppLanguage.BN) {
        "পছন্দ — ধরে রাখুন আরও রিঅ্যাকশনের জন্য"
    } else {
        "Like — hold for more reactions"
    }

    Box(modifier = modifier, contentAlignment = Alignment.CenterStart) {
        // Quick tap + long-press drag-to-scrub gesture surface.
        Surface(
            shape = RoundedCornerShape(999.dp),
            color = pillBg,
            border = if (activeMeta != null) {
                BorderStroke(1.dp, activeMeta.baseColor.copy(alpha = 0.28f))
            } else {
                null
            },
            modifier = Modifier
                .semantics {
                    role = Role.Button
                    contentDescription = semanticText
                }
                .pointerInput(enabled, primaryActiveReaction, selectedReactions, slotStepPx) {
                    if (!enabled) return@pointerInput
                    awaitEachGesture {
                        val down = awaitFirstDown(requireUnconsumed = false)
                        val longPressMs = viewConfiguration.longPressTimeoutMillis.coerceIn(260L, 420L)
                        var openedDock = false
                        var draggedAcrossDock = false

                        val upBeforeLongPress = withTimeoutOrNull(longPressMs) {
                            waitForUpOrCancellation()
                        }
                        if (upBeforeLongPress != null) {
                            // Crisp single tap → toggle Like (or undo current reaction).
                            haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                            val target = primaryActiveReaction ?: ReactionKind.LIKE
                            if (primaryActiveReaction == null && !reduced) {
                                burstColor = reactionMetaOf(target).baseColor
                                burstTrigger += 1
                            }
                            onSelectReaction(target)
                            return@awaitEachGesture
                        }

                        // Still down (or cancelled by scroll): verify pointer is still pressed.
                        val stillDown = currentEvent.changes.any { it.id == down.id && it.pressed }
                        if (!stillDown) return@awaitEachGesture

                        // Open the floating Facebook-style dock while keeping the touch stream alive!
                        openedDock = true
                        dockPinnedOpen = false
                        showDock = true
                        hoveredIndex = 0
                        haptic.performHapticFeedback(HapticFeedbackType.LongPress)

                        while (true) {
                            val event = awaitPointerEvent(PointerEventPass.Main)
                            val change = event.changes.firstOrNull { it.id == down.id }
                            if (change == null || !change.pressed) {
                                break
                            }
                            val dxFromDown = change.position.x - down.position.x
                            val dyFromDown = change.position.y - down.position.y
                            if (kotlin.math.abs(dxFromDown) > viewConfiguration.touchSlop || dyFromDown < -24f) {
                                draggedAcrossDock = true
                            }
                            change.consume()

                            val relativeX = change.position.x - dockStartOffsetPx
                            val outsideVertical = change.position.y < -slotStepPx * 3.1f ||
                                change.position.y > size.height + slotStepPx * 1.4f
                            hoveredIndex = if (outsideVertical || relativeX < -slotStepPx * 0.45f) {
                                -1
                            } else {
                                val idx = (relativeX / slotStepPx).toInt()
                                if (idx in BSDC_LEGACY_REACTION_VISUALS.indices) idx else -1
                            }
                        }

                        if (openedDock) {
                            if (draggedAcrossDock) {
                                val picked = BSDC_LEGACY_REACTION_VISUALS.getOrNull(hoveredIndex)?.kind
                                showDock = false
                                dockPinnedOpen = false
                                hoveredIndex = -1
                                if (picked != null) {
                                    haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                    burstColor = reactionMetaOf(picked).baseColor
                                    burstTrigger += 1
                                    onSelectReaction(picked)
                                }
                            } else {
                                // User long-pressed and lifted without sliding: keep dock pinned for tapping!
                                hoveredIndex = -1
                                dockPinnedOpen = true
                            }
                        }
                    }
                },
        ) {
            Row(
                modifier = Modifier.padding(horizontal = 11.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Box(
                    modifier = Modifier.graphicsLayer {
                        scaleX = iconScale.value
                        scaleY = iconScale.value
                    },
                    contentAlignment = Alignment.Center,
                ) {
                    if (activeMeta != null) {
                        ReactionEmojiOrb(
                            kind = activeMeta.kind,
                            size = 22.dp,
                            showGlow = false,
                        )
                    } else {
                        Icon(
                            imageVector = Icons.Outlined.ThumbUp,
                            contentDescription = null,
                            tint = labelTint,
                            modifier = Modifier.size(19.dp),
                        )
                    }
                }
                Text(
                    text = activeMeta?.label(language)
                        ?: if (language == AppLanguage.BN) "পছন্দ" else "Like",
                    style = MaterialTheme.typography.labelLarge.copy(
                        fontWeight = if (activeMeta != null) FontWeight.Bold else FontWeight.Medium,
                    ),
                    color = labelTint,
                    maxLines = 1,
                )
                if (showCount && totalLikes > 0) {
                    BsdcRollingCounter(
                        count = totalLikes.toLong(),
                        language = language,
                        color = labelTint,
                        style = MaterialTheme.typography.labelLarge,
                        fontWeight = if (activeMeta != null) FontWeight.Bold else FontWeight.Medium,
                    )
                }
            }
        }

        // Joyful mini radial sparkle burst when a reaction is selected.
        if (burstTrigger > 0 && !reduced) {
            MiniReactionBurst(
                trigger = burstTrigger,
                color = burstColor,
                modifier = Modifier
                    .align(Alignment.CenterStart)
                    .offset(x = 18.dp, y = (-4).dp),
            )
        }

        // Floating frosted-glass wave-animated emoji dock.
        if (showDock) {
            Popup(
                alignment = Alignment.TopStart,
                offset = IntOffset(x = dockPopupOffsetX, y = dockPopupOffsetY),
                onDismissRequest = {
                    showDock = false
                    dockPinnedOpen = false
                    hoveredIndex = -1
                },
                // Non-focusable while finger is dragging so Android never cancels our touch stream;
                // flips to focusable once pinned open so Back button & outside taps dismiss cleanly!
                properties = PopupProperties(
                    focusable = dockPinnedOpen,
                    dismissOnBackPress = true,
                    dismissOnClickOutside = true,
                    clippingEnabled = false,
                ),
            ) {
                FloatingReactionGlassDock(
                    activeReaction = primaryActiveReaction,
                    activeReactions = selectedReactions,
                    hoveredIndex = hoveredIndex,
                    language = language,
                    onPick = { kind ->
                        haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                        showDock = false
                        dockPinnedOpen = false
                        hoveredIndex = -1
                        burstColor = reactionMetaOf(kind).baseColor
                        burstTrigger += 1
                        onSelectReaction(kind)
                    },
                )
            }
        }
    }
}

@Composable
private fun FloatingReactionGlassDock(
    activeReaction: ReactionKind?,
    hoveredIndex: Int,
    language: AppLanguage,
    onPick: (ReactionKind) -> Unit,
    activeReactions: Set<ReactionKind> = activeReaction?.let { setOf(it) }.orEmpty(),
) {
    val tokens = BsdcThemeTokens.colors
    val reduced = BsdcThemeTokens.reducedMotion
    var trayVisible by remember { mutableStateOf(reduced) }
    LaunchedEffect(Unit) {
        trayVisible = true
    }

    val trayScale by animateFloatAsState(
        targetValue = if (trayVisible) 1f else 0.78f,
        animationSpec = if (reduced) tween(0) else spring(dampingRatio = 0.62f, stiffness = 560f),
        label = "dockTrayScale",
    )
    val trayAlpha by animateFloatAsState(
        targetValue = if (trayVisible) 1f else 0f,
        animationSpec = tween(if (reduced) 0 else 130),
        label = "dockTrayAlpha",
    )
    val hasHover = hoveredIndex in BSDC_LEGACY_REACTION_VISUALS.indices
    val dockShape = remember { RoundedCornerShape(999.dp) }

    Box(
        modifier = Modifier
            .padding(top = 34.dp, start = 4.dp, end = 4.dp, bottom = 6.dp)
            .graphicsLayer {
                scaleX = trayScale
                scaleY = trayScale
                alpha = trayAlpha
                transformOrigin = androidx.compose.ui.graphics.TransformOrigin(0.18f, 1f)
            },
        contentAlignment = Alignment.BottomStart,
    ) {
        // Frosted floating pill background.
        Surface(
            shape = dockShape,
            color = MaterialTheme.colorScheme.surface.copy(alpha = 0.98f),
            tonalElevation = 8.dp,
            shadowElevation = 14.dp,
            border = BorderStroke(
                width = 1.dp,
                color = tokens.glassBorder,
            ),
        ) {
            Spacer(
                modifier = Modifier
                    .width((BSDC_LEGACY_REACTION_VISUALS.size * 52 + 16).dp)
                    .height(if (hasHover) 46.dp else 54.dp),
            )
        }

        // Staggered bouncing emoji row overflowing cleanly above the glass tray.
        Row(
            modifier = Modifier.padding(horizontal = 8.dp, vertical = 6.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.Bottom,
        ) {
            BSDC_LEGACY_REACTION_VISUALS.forEachIndexed { index, meta ->
                val isHovered = hoveredIndex == index
                val isActive = meta.kind in activeReactions

                // Staggered Facebook-style wave entrance animation!
                val waveScale = remember { Animatable(if (reduced) 1f else 0.15f) }
                val waveOffsetY = remember { Animatable(if (reduced) 0f else 26f) }
                LaunchedEffect(Unit) {
                    if (!reduced) {
                        delay(index * 28L)
                        launch {
                            waveScale.animateTo(
                                targetValue = 1f,
                                animationSpec = spring(dampingRatio = 0.48f, stiffness = 480f),
                            )
                        }
                        launch {
                            waveOffsetY.animateTo(
                                targetValue = 0f,
                                animationSpec = spring(dampingRatio = 0.56f, stiffness = 460f),
                            )
                        }
                    }
                }

                val hoverScale by animateFloatAsState(
                    targetValue = when {
                        isHovered -> 1.66f
                        hasHover -> 0.88f
                        isActive -> 1.08f
                        else -> 1f
                    },
                    animationSpec = if (reduced) tween(0) else spring(dampingRatio = 0.55f, stiffness = 540f),
                    label = "orbHoverScale_$index",
                )
                val liftDp by animateDpAsState(
                    targetValue = if (isHovered) (-18).dp else 0.dp,
                    animationSpec = if (reduced) tween(0) else spring(dampingRatio = 0.58f, stiffness = 540f),
                    label = "orbLift_$index",
                )
                val interactionSource = remember { MutableInteractionSource() }

                Box(
                    modifier = Modifier
                        .size(width = 44.dp, height = 42.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    // Floating curved BN/EN tooltip directly above hovered emoji!
                    androidx.compose.animation.AnimatedVisibility(
                        visible = isHovered,
                        enter = fadeIn(tween(100)) + scaleIn(initialScale = 0.78f, animationSpec = tween(120)),
                        exit = fadeOut(tween(80)) + scaleOut(targetScale = 0.85f, animationSpec = tween(80)),
                        modifier = Modifier
                            .align(Alignment.TopCenter)
                            .offset(y = (-50).dp),
                    ) {
                        Surface(
                            shape = RoundedCornerShape(999.dp),
                            color = Color(0xE8101C16),
                            shadowElevation = 4.dp,
                        ) {
                            Text(
                                text = meta.label(language),
                                color = Color.White,
                                fontSize = 11.sp,
                                fontWeight = FontWeight.Bold,
                                maxLines = 1,
                                softWrap = false,
                                modifier = Modifier.padding(horizontal = 9.dp, vertical = 3.dp),
                            )
                        }
                    }

                    Column(
                        horizontalAlignment = Alignment.CenterHorizontally,
                        modifier = Modifier
                            .offset(y = liftDp)
                            .graphicsLayer {
                                val combined = waveScale.value * hoverScale
                                scaleX = combined
                                scaleY = combined
                                translationY = waveOffsetY.value
                            }
                            .clickable(
                                interactionSource = interactionSource,
                                indication = null,
                                role = Role.Button,
                                onClick = { onPick(meta.kind) },
                            ),
                    ) {
                        ReactionEmojiOrb(
                            kind = meta.kind,
                            size = 38.dp,
                            animated = isHovered,
                            showGlow = isHovered || isActive,
                        )
                    }

                    // Active dot indicator underneath the member's currently selected reaction.
                    if (isActive && !isHovered) {
                        Box(
                            modifier = Modifier
                                .align(Alignment.BottomCenter)
                                .offset(y = 3.dp)
                                .size(5.dp)
                                .clip(CircleShape)
                                .background(meta.baseColor),
                        )
                    }
                }
            }
        }
    }
}

/**
 * Compact radial sparkle particle burst fired right above the React button on selection.
 */
@Composable
private fun MiniReactionBurst(
    trigger: Int,
    color: Color,
    modifier: Modifier = Modifier,
) {
    val progress = remember { Animatable(1f) }
    LaunchedEffect(trigger) {
        progress.snapTo(0f)
        progress.animateTo(
            targetValue = 1f,
            animationSpec = tween(durationMillis = 480, easing = FastOutSlowInEasing),
        )
    }
    if (progress.value >= 0.99f) return

    val p = progress.value
    Canvas(modifier = modifier.size(64.dp)) {
        val cx = size.width * 0.5f
        val cy = size.height * 0.5f
        val maxR = size.minDimension * 0.48f
        val alpha = (1f - p).coerceIn(0f, 1f)

        // Subtle expanding ring.
        drawCircle(
            color = color.copy(alpha = alpha * 0.45f),
            radius = maxR * (0.25f + 0.65f * p),
            center = Offset(cx, cy),
            style = Stroke(width = (3.5f * (1f - p)).coerceAtLeast(0.5f)),
        )

        // 8 outward shooting colorful sparkle dots.
        val palette = listOf(color, Color(0xFFFFD54F), Color(0xFF7CE8B5), Color(0xFFFF7AA2))
        for (i in 0 until 8) {
            val angle = (i * 45.0 + 18.0) * PI / 180.0
            val dist = maxR * (0.28f + 0.72f * p)
            val px = cx + (cos(angle) * dist).toFloat()
            val py = cy + (sin(angle) * dist).toFloat()
            val dotR = (4.2f * (1f - p * 0.7f)).coerceAtLeast(1f)
            drawCircle(
                color = palette[i % palette.size].copy(alpha = alpha),
                radius = dotR,
                center = Offset(px, py),
            )
        }
    }
}

/**
 * Facebook-style compact summary strip displaying stacked mini glossy reaction orbs
 * with crisp card-surface cutout rings, a live vertical rolling count, and comment count.
 */
@Composable
fun ReactionSummaryStrip(
    totalLikes: Int,
    totalComments: Int,
    activeReaction: ReactionKind?,
    language: AppLanguage,
    modifier: Modifier = Modifier,
    ringColor: Color = MaterialTheme.colorScheme.surfaceVariant,
    onOpenComments: (() -> Unit)? = null,
    activeReactions: Set<ReactionKind>? = null,
    reactionCounts: Map<ReactionKind, Int> = emptyMap(),
) {
    val selectedReactions = activeReactions ?: activeReaction?.let { setOf(it) }.orEmpty()
    val primaryActiveReaction = primaryReactionOf(selectedReactions)
    if (totalLikes <= 0 && totalComments <= 0 && selectedReactions.isEmpty()) return
    val tokens = BsdcThemeTokens.colors
    val bn = language == AppLanguage.BN

    // Viewer choices come first; the server's per-kind counts then supply the
    // most representative companion orbs instead of inferring kinds from a total.
    val visibleOrbs = remember(selectedReactions, totalLikes, reactionCounts) {
        buildList {
            selectedReactions.sortedBy { ReactionKind.entries.indexOf(it) }.forEach { kind ->
                if (kind !in this) add(kind)
            }
            reactionCounts.filterValues { it > 0 }.toList()
                .sortedByDescending { it.second }
                .forEach { (kind, _) -> if (kind !in this) add(kind) }
            if (ReactionKind.LIKE !in this && (totalLikes > 0 || isEmpty())) add(ReactionKind.LIKE)
            if (totalLikes >= 2 && ReactionKind.SUPPORT !in this) add(ReactionKind.SUPPORT)
            if (totalLikes >= 5 && ReactionKind.CELEBRATE !in this) add(ReactionKind.CELEBRATE)
        }.take(3)
    }

    Row(
        modifier = modifier
            .fillMaxWidth()
            .padding(top = 2.dp, bottom = 2.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (totalLikes > 0 || primaryActiveReaction != null) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                // Overlapping stacked mini glossy emoji orbs.
                val stackWidth = (20 + (visibleOrbs.size - 1).coerceAtLeast(0) * 14).dp
                Box(
                    modifier = Modifier
                        .width(stackWidth)
                        .height(21.dp),
                    contentAlignment = Alignment.CenterStart,
                ) {
                    visibleOrbs.forEachIndexed { idx, kind ->
                        Box(
                            modifier = Modifier
                                .offset(x = (idx * 14).dp)
                                .size(20.dp)
                                .clip(CircleShape)
                                .background(ringColor)
                                .padding(1.5.dp),
                            contentAlignment = Alignment.Center,
                        ) {
                            ReactionEmojiOrb(kind = kind, size = 17.dp)
                        }
                    }
                }
                val displayCount = totalLikes.coerceAtLeast(if (primaryActiveReaction != null) 1 else 0)
                if (primaryActiveReaction != null && displayCount == 1) {
                    Text(
                        text = if (bn) "আপনি" else "You",
                        style = MaterialTheme.typography.labelMedium,
                        color = tokens.mutedText,
                    )
                } else {
                    BsdcRollingCounter(
                        count = displayCount.toLong(),
                        language = language,
                        color = tokens.mutedText,
                        style = MaterialTheme.typography.labelMedium,
                    )
                }
            }
        } else {
            Spacer(Modifier.width(1.dp))
        }

        if (totalComments > 0) {
            val suffix = if (bn) "টি মন্তব্য" else if (totalComments == 1) " comment" else " comments"
            Box(
                modifier = Modifier
                    .clip(RoundedCornerShape(8.dp))
                    .then(
                        if (onOpenComments != null) {
                            Modifier.clickable(onClick = onOpenComments)
                        } else {
                            Modifier
                        },
                    )
                    .padding(horizontal = 4.dp, vertical = 2.dp),
            ) {
                BsdcRollingCounter(
                    count = totalComments.toLong(),
                    language = language,
                    color = tokens.mutedText,
                    style = MaterialTheme.typography.labelMedium,
                    suffix = suffix,
                )
            }
        }
    }
}

/**
 * Full-overlay Instagram/Facebook-style double-tap heart & sparkle burst animation.
 * Renders completely zero-cost (no composable content) when idle (`burstNonce == 0` or finished).
 */
@Composable
fun DoubleTapReactionBurstOverlay(
    burstNonce: Int,
    kind: ReactionKind = ReactionKind.SUPPORT,
    modifier: Modifier = Modifier,
) {
    if (burstNonce <= 0) return
    val reduced = BsdcThemeTokens.reducedMotion
    val meta = remember(kind) { reactionMetaOf(kind) }

    val scale = remember { Animatable(0f) }
    val alpha = remember { Animatable(0f) }
    val rise = remember { Animatable(0f) }
    val particles = remember { Animatable(0f) }
    var active by remember { mutableStateOf(false) }

    LaunchedEffect(burstNonce) {
        active = true
        if (reduced) {
            scale.snapTo(1f)
            alpha.snapTo(0.95f)
            rise.snapTo(0f)
            particles.snapTo(1f)
            delay(280L)
            alpha.animateTo(0f, tween(120))
            active = false
            return@LaunchedEffect
        }
        scale.snapTo(0.18f)
        alpha.snapTo(1f)
        rise.snapTo(10f)
        particles.snapTo(0f)

        launch {
            particles.animateTo(1f, tween(durationMillis = 620, easing = FastOutSlowInEasing))
        }
        launch {
            scale.animateTo(
                targetValue = 1.26f,
                animationSpec = spring(dampingRatio = 0.44f, stiffness = 560f),
            )
            scale.animateTo(
                targetValue = 0.98f,
                animationSpec = spring(dampingRatio = 0.65f, stiffness = 420f),
            )
        }
        launch {
            delay(260L)
            rise.animateTo(-42f, tween(durationMillis = 420, easing = FastOutSlowInEasing))
        }
        delay(340L)
        alpha.animateTo(0f, tween(durationMillis = 320, easing = FastOutSlowInEasing))
        active = false
    }

    if (!active) return

    Box(
        modifier = modifier.fillMaxSize(),
        contentAlignment = Alignment.Center,
    ) {
        if (!reduced) {
            val p = particles.value
            val pAlpha = (1f - p).coerceIn(0f, 1f)
            Canvas(modifier = Modifier.size(164.dp)) {
                val cx = size.width * 0.5f
                val cy = size.height * 0.5f
                val maxR = size.minDimension * 0.48f

                // Soft glowing shockwave ring.
                drawCircle(
                    color = meta.baseColor.copy(alpha = pAlpha * 0.5f),
                    radius = maxR * (0.28f + 0.72f * p),
                    center = Offset(cx, cy),
                    style = Stroke(width = (7f * (1f - p)).coerceAtLeast(1f)),
                )

                // 12 radial sparkling dots & mini stars!
                val palette = listOf(
                    meta.baseColor,
                    meta.highlightColor,
                    Color(0xFFFFE566),
                    Color(0xFFFFFFFF),
                )
                for (i in 0 until 12) {
                    val angle = (i * 30.0 - 15.0) * PI / 180.0
                    val speed = if (i % 2 == 0) 1f else 0.78f
                    val dist = maxR * (0.34f + 0.66f * p * speed)
                    val pos = Offset(
                        x = cx + (cos(angle) * dist).toFloat(),
                        y = cy + (sin(angle) * dist).toFloat(),
                    )
                    val dotColor = palette[i % palette.size].copy(alpha = pAlpha)
                    if (i % 3 == 0) {
                        drawSparkleStar(pos, (10f * (1f - p * 0.55f)).coerceAtLeast(2f), dotColor)
                    } else {
                        drawCircle(dotColor, radius = (5.5f * (1f - p * 0.65f)).coerceAtLeast(1.2f), center = pos)
                    }
                }
            }
        }

        Box(
            modifier = Modifier.graphicsLayer {
                scaleX = scale.value
                scaleY = scale.value
                this.alpha = alpha.value
                translationY = rise.value
                rotationZ = -6f * (1f - particles.value)
            },
        ) {
            ReactionEmojiOrb(
                kind = kind,
                size = 86.dp,
                showGlow = true,
            )
        }
    }
}
