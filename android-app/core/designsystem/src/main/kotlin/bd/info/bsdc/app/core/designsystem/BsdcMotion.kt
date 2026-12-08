package bd.info.bsdc.app.core.designsystem

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.ContentTransform
import androidx.compose.animation.ExperimentalSharedTransitionApi
import androidx.compose.animation.SharedTransitionLayout
import androidx.compose.animation.SharedTransitionScope
import androidx.compose.animation.SizeTransform
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import bd.info.bsdc.app.core.common.BanglaDigitFormatter
import bd.info.bsdc.app.core.model.AppLanguage

object BsdcMotionSpecs {
    val SmoothDecelerateEasing = CubicBezierEasing(0.20f, 1f, 0.32f, 1f)

    val ReactionPopSpring = spring<Float>(
        dampingRatio = 0.52f,
        stiffness = 520f,
    )

    /**
     * A sliding thumb or pill that follows a segmented control.
     *
     * Segmented controls are *pushed*, not timed: a linear slide reads as a progress bar, while a
     * low-bouncy spring reads as a physical part of the screen.
     */
    val SegmentSlideSpring = spring<androidx.compose.ui.unit.Dp>(
        dampingRatio = 0.76f,
        stiffness = 520f,
    )

    val PressScaleSpring = spring<Float>(
        dampingRatio = 0.72f,
        stiffness = 780f,
    )

    fun screenTransition(reducedMotion: Boolean, forward: Boolean = true): ContentTransform {
        if (reducedMotion) {
            return fadeIn(tween(1)) togetherWith fadeOut(tween(1))
        }
        val dir = if (forward) 1 else -1
        return (
            slideInHorizontally(
                animationSpec = tween(durationMillis = 220, easing = SmoothDecelerateEasing),
                initialOffsetX = { fullWidth -> (fullWidth * 0.10f * dir).toInt() },
            ) + fadeIn(animationSpec = tween(durationMillis = 170))
            ) togetherWith (
            slideOutHorizontally(
                animationSpec = tween(durationMillis = 180, easing = SmoothDecelerateEasing),
                targetOffsetX = { fullWidth -> (-fullWidth * 0.06f * dir).toInt() },
            ) + fadeOut(animationSpec = tween(durationMillis = 130))
            )
    }

    fun tabTransition(reducedMotion: Boolean, direction: Int = 0): ContentTransform {
        if (reducedMotion) {
            return fadeIn(tween(1)) togetherWith fadeOut(tween(1))
        }
        if (direction == 0) {
            return (
                fadeIn(animationSpec = tween(durationMillis = 160, easing = SmoothDecelerateEasing)) +
                    scaleIn(
                        initialScale = 0.99f,
                        animationSpec = tween(durationMillis = 170, easing = SmoothDecelerateEasing),
                    )
                ) togetherWith fadeOut(animationSpec = tween(durationMillis = 100))
        }
        val sign = if (direction > 0) 1 else -1
        return (
            fadeIn(animationSpec = tween(durationMillis = 170, easing = SmoothDecelerateEasing)) +
                slideInHorizontally(
                    animationSpec = tween(durationMillis = 190, easing = SmoothDecelerateEasing),
                    initialOffsetX = { (it * 0.045f * sign).toInt() },
                )
            ) togetherWith (
            fadeOut(animationSpec = tween(durationMillis = 110)) +
                slideOutHorizontally(
                    animationSpec = tween(durationMillis = 140, easing = SmoothDecelerateEasing),
                    targetOffsetX = { (-it * 0.03f * sign).toInt() },
                )
            )
    }
}

/**
 * GPU-only press bounce feedback driven solely on `graphicsLayer` so tapping buttons
 * or cards never triggers layout or measurement passes.
 */
fun Modifier.pressBounceScale(
    interactionSource: MutableInteractionSource,
    pressedScale: Float = 0.962f,
): Modifier = composed {
    val reduced = BsdcThemeTokens.reducedMotion
    if (reduced) return@composed Modifier
    val pressed by interactionSource.collectIsPressedAsState()
    val scale by animateFloatAsState(
        targetValue = if (pressed) pressedScale else 1f,
        animationSpec = BsdcMotionSpecs.PressScaleSpring,
        label = "bsdcPressScale",
    )
    graphicsLayer {
        scaleX = scale
        scaleY = scale
    }
}

/**
 * Animated vertical rolling odometer counter for live reaction, comment, and badge counts.
 * Respects Bangla digit formatting and reduced-motion preferences cleanly.
 */
@Composable
fun BsdcRollingCounter(
    count: Long,
    language: AppLanguage,
    modifier: Modifier = Modifier,
    color: Color = BsdcThemeTokens.colors.mutedText,
    style: TextStyle = MaterialTheme.typography.labelLarge,
    fontWeight: FontWeight? = null,
    suffix: String = "",
) {
    val safeCount = count.coerceAtLeast(0L)
    val formatted = BanglaDigitFormatter.formatCount(safeCount, language) + suffix
    if (BsdcThemeTokens.reducedMotion) {
        Text(
            text = formatted,
            modifier = modifier,
            color = color,
            style = if (fontWeight != null) style.copy(fontWeight = fontWeight) else style,
            maxLines = 1,
        )
        return
    }
    AnimatedContent(
        targetState = safeCount,
        modifier = modifier,
        transitionSpec = {
            val rollingUp = targetState >= initialState
            val enter = slideInVertically(
                animationSpec = spring(
                    dampingRatio = Spring.DampingRatioNoBouncy,
                    stiffness = Spring.StiffnessMediumLow,
                ),
            ) { height -> if (rollingUp) height / 2 else -height / 2 } + fadeIn(tween(140))
            val exit = slideOutVertically(
                animationSpec = tween(120),
            ) { height -> if (rollingUp) -height / 2 else height / 2 } + fadeOut(tween(100))
            (enter togetherWith exit).using(SizeTransform(clip = false))
        },
        label = "bsdcRollingCounter",
    ) { value ->
        Text(
            text = BanglaDigitFormatter.formatCount(value, language) + suffix,
            color = color,
            style = if (fontWeight != null) style.copy(fontWeight = fontWeight) else style,
            maxLines = 1,
        )
    }
}

@Composable
fun BsdcAnimatedEntrance(
    modifier: Modifier = Modifier,
    delayMillis: Int = 0,
    content: @Composable () -> Unit,
) {
    val reduced = BsdcThemeTokens.reducedMotion
    if (reduced) {
        content()
        return
    }
    var visible by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        if (delayMillis > 0) kotlinx.coroutines.delay(delayMillis.toLong())
        visible = true
    }
    AnimatedVisibility(
        visible = visible,
        modifier = modifier,
        enter = fadeIn(
            animationSpec = tween(durationMillis = 220, easing = BsdcMotionSpecs.SmoothDecelerateEasing),
        ) + slideInVertically(
            animationSpec = tween(durationMillis = 250, easing = BsdcMotionSpecs.SmoothDecelerateEasing),
            initialOffsetY = { (it * 0.05f).toInt().coerceAtMost(24) },
        ),
    ) {
        content()
    }
}

@Composable
fun rememberBsdcPulseAlpha(minAlpha: Float = 0.45f, maxAlpha: Float = 1f): Float {
    if (BsdcThemeTokens.reducedMotion) return maxAlpha
    val transition = rememberInfiniteTransition(label = "bsdcPulse")
    val alpha by transition.animateFloat(
        initialValue = minAlpha,
        targetValue = maxAlpha,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 1100, easing = BsdcMotionSpecs.SmoothDecelerateEasing),
            repeatMode = RepeatMode.Reverse,
        ),
        label = "bsdcPulseAlpha",
    )
    return alpha
}

/**
 * Zero-allocation GPU shimmer placeholder.
 * Allocates the `Brush.linearGradient` ONCE per theme change and translates it in
 * `drawBehind` using `withTransform`, avoiding per-frame allocations at 60/120 Hz.
 */
fun Modifier.bsdcShimmerPlaceholder(): Modifier = composed {
    val reduced = BsdcThemeTokens.reducedMotion
    val base = BsdcThemeTokens.colors.surfaceElevated
    val highlight = BsdcThemeTokens.colors.border.copy(alpha = 0.85f)
    if (reduced) {
        return@composed background(base)
    }
    val transition = rememberInfiniteTransition(label = "bsdcShimmer")
    val progress by transition.animateFloat(
        initialValue = 0f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 1150, easing = LinearEasing),
            repeatMode = RepeatMode.Restart,
        ),
        label = "bsdcShimmerProgress",
    )
    val bandWidth = 340f
    val shimmerBrush = remember(base, highlight) {
        Brush.linearGradient(
            colors = listOf(Color.Transparent, highlight, Color.Transparent),
            start = Offset(0f, 0f),
            end = Offset(bandWidth, 160f),
        )
    }
    drawBehind {
        drawRect(color = base)
        val travel = size.width + bandWidth * 2f
        val left = -bandWidth + travel * progress
        withTransform({
            translate(left = left)
        }) {
            drawRect(
                brush = shimmerBrush,
                topLeft = Offset.Zero,
                size = androidx.compose.ui.geometry.Size(bandWidth, size.height),
            )
        }
    }
}

/**
 * Shared-element transition scope available for hero morphs using Compose `SharedTransitionLayout`.
 */
@OptIn(ExperimentalSharedTransitionApi::class)
val LocalBsdcSharedTransitionScope = compositionLocalOf<SharedTransitionScope?> { null }

/**
 * Wraps content in Compose `SharedTransitionLayout` and publishes [LocalBsdcSharedTransitionScope].
 */
@OptIn(ExperimentalSharedTransitionApi::class)
@Composable
fun BsdcSharedTransitionHost(
    modifier: Modifier = Modifier,
    content: @Composable SharedTransitionScope.() -> Unit,
) {
    SharedTransitionLayout(modifier = modifier) {
        CompositionLocalProvider(LocalBsdcSharedTransitionScope provides this) {
            content()
        }
    }
}

/**
 * Staggered entrance delay calculation capped at 260ms so long lists stay crisp.
 */
fun bsdcStaggerDelayMs(index: Int, stepMs: Int = 32, maxMs: Int = 260): Int =
    (index.coerceAtLeast(0) * stepMs).coerceAtMost(maxMs)
