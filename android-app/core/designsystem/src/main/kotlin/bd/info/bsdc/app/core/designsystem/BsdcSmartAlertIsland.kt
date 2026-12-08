package bd.info.bsdc.app.core.designsystem

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay

/**
 * 3D floating animated Dynamic Alert Island (Compose counterpart to Web
 * `<SmartAlertIsland>`). Renders at the top of `BsdcAppShell` with spring
 * motion, horizontal swipe-to-dismiss, animated countdown progress arc,
 * severity edge stripe, and TalkBack live-region semantics.
 */
@Composable
fun BsdcSmartAlertIsland(
    isBangla: Boolean = false,
    onNavigateRoute: (String) -> Unit = {},
    modifier: Modifier = Modifier,
) {
    val queue by BsdcSmartAlertsEngine.queue.collectAsState()
    val active = queue.firstOrNull()

    Box(
        modifier = modifier
            .fillMaxWidth()
            .statusBarsPadding()
            .padding(horizontal = 12.dp, vertical = 8.dp),
        contentAlignment = Alignment.TopCenter,
    ) {
        AnimatedContent(
            targetState = active,
            transitionSpec = {
                (fadeIn() + slideInVertically { -it / 2 } + scaleIn(initialScale = 0.92f)) togetherWith
                    (fadeOut() + slideOutVertically { -it / 2 } + scaleOut(targetScale = 0.94f))
            },
            label = "bsdc_smart_alert_island",
        ) { item ->
            if (item != null) {
                var dragOffsetX by remember(item.id) { mutableFloatStateOf(0f) }
                var remainingFraction by remember(item.id) { mutableFloatStateOf(1f) }

                LaunchedEffect(item.id, item.durationMs, item.persistent) {
                    if (item.durationMs > 0L && !item.persistent) {
                        val steps = 40
                        val slice = (item.durationMs / steps).coerceAtLeast(50L)
                        while (true) {
                            val elapsed = System.currentTimeMillis() - item.createdAtMs
                            val frac = (1f - elapsed.toFloat() / item.durationMs.toFloat()).coerceIn(0f, 1f)
                            remainingFraction = frac
                            if (frac <= 0f) {
                                BsdcSmartAlertsEngine.dismiss(item.id)
                                break
                            }
                            delay(slice)
                        }
                    }
                }

                val urgent = item.severity == BsdcAlertSeverity.ORDER_ALARM ||
                    item.severity == BsdcAlertSeverity.CRITICAL ||
                    item.severity == BsdcAlertSeverity.SECURITY

                val accentColor: Color = when (item.severity) {
                    BsdcAlertSeverity.ORDER_ALARM, BsdcAlertSeverity.CRITICAL -> MaterialTheme.colorScheme.error
                    BsdcAlertSeverity.SECURITY, BsdcAlertSeverity.WARNING -> MaterialTheme.colorScheme.tertiary
                    BsdcAlertSeverity.SUCCESS, BsdcAlertSeverity.REALTIME -> MaterialTheme.colorScheme.primary
                    BsdcAlertSeverity.INFO -> MaterialTheme.colorScheme.secondary
                }

                Surface(
                    modifier = Modifier
                        .widthIn(max = 460.dp)
                        .fillMaxWidth()
                        .semantics {
                            liveRegion = if (urgent) LiveRegionMode.Assertive else LiveRegionMode.Polite
                        }
                        .graphicsLayer {
                            translationX = dragOffsetX
                            rotationZ = (dragOffsetX / 45f).coerceIn(-6f, 6f)
                            shadowElevation = 18.dp.toPx()
                            cameraDistance = 14f * density
                        }
                        .pointerInput(item.id) {
                            detectHorizontalDragGestures(
                                onDragEnd = {
                                    if (kotlin.math.abs(dragOffsetX) > 120f) {
                                        BsdcSmartAlertsEngine.dismiss(item.id)
                                    } else {
                                        dragOffsetX = 0f
                                    }
                                },
                                onDragCancel = { dragOffsetX = 0f },
                                onHorizontalDrag = { _, delta -> dragOffsetX += delta },
                            )
                        },
                    shape = RoundedCornerShape(20.dp),
                    color = MaterialTheme.colorScheme.surfaceContainerHigh.copy(alpha = 0.96f),
                    border = BorderStroke(1.dp, accentColor.copy(alpha = 0.35f)),
                    tonalElevation = 8.dp,
                ) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(IntrinsicSize.Min),
                    ) {
                        Box(
                            modifier = Modifier
                                .width(5.dp)
                                .fillMaxHeight()
                                .background(accentColor),
                        )
                        Column(
                            modifier = Modifier
                                .weight(1f)
                                .padding(horizontal = 14.dp, vertical = 12.dp),
                        ) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween,
                            ) {
                                Text(
                                    text = if (isBangla) item.titleBn else item.titleEn,
                                    style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold),
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                    modifier = Modifier.weight(1f),
                                )
                                if (queue.size > 1) {
                                    Text(
                                        text = "+${queue.size - 1}",
                                        style = MaterialTheme.typography.labelSmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                        modifier = Modifier
                                            .padding(start = 6.dp)
                                            .clip(RoundedCornerShape(999.dp))
                                            .background(MaterialTheme.colorScheme.surfaceVariant)
                                            .padding(horizontal = 6.dp, vertical = 2.dp),
                                    )
                                }
                                if (item.durationMs > 0L && !item.persistent) {
                                    Spacer(Modifier.width(8.dp))
                                    Canvas(modifier = Modifier.size(18.dp)) {
                                        drawCircle(
                                            color = accentColor.copy(alpha = 0.2f),
                                            style = Stroke(width = 2.5.dp.toPx()),
                                        )
                                        drawArc(
                                            color = accentColor,
                                            startAngle = -90f,
                                            sweepAngle = 360f * remainingFraction,
                                            useCenter = false,
                                            style = Stroke(width = 2.5.dp.toPx(), cap = StrokeCap.Round),
                                        )
                                    }
                                }
                            }
                            Spacer(Modifier.height(2.dp))
                            Text(
                                text = if (isBangla) item.bodyBn else item.bodyEn,
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                maxLines = 2,
                                overflow = TextOverflow.Ellipsis,
                            )
                            Spacer(Modifier.height(8.dp))
                            Row(
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                item.primaryAction?.let { action ->
                                    FilledTonalButton(
                                        onClick = {
                                            BsdcSmartAlertsEngine.dismiss(item.id)
                                            action.onInvoke?.invoke()
                                            action.route?.let(onNavigateRoute)
                                        },
                                        colors = ButtonDefaults.filledTonalButtonColors(
                                            containerColor = accentColor,
                                            contentColor = MaterialTheme.colorScheme.onPrimary,
                                        ),
                                        modifier = Modifier.height(30.dp),
                                    ) {
                                        Text(
                                            text = if (isBangla) action.labelBn else action.labelEn,
                                            style = MaterialTheme.typography.labelSmall,
                                        )
                                    }
                                }
                                if (item.severity != BsdcAlertSeverity.ORDER_ALARM) {
                                    TextButton(
                                        onClick = { BsdcSmartAlertsEngine.snooze(item.id) },
                                        modifier = Modifier.height(30.dp),
                                    ) {
                                        Text(
                                            text = if (isBangla) "স্থগিত" else "Snooze",
                                            style = MaterialTheme.typography.labelSmall,
                                        )
                                    }
                                }
                                TextButton(
                                    onClick = { BsdcSmartAlertsEngine.dismiss(item.id) },
                                    modifier = Modifier.height(30.dp),
                                ) {
                                    Text(
                                        text = if (isBangla) "বন্ধ" else "Dismiss",
                                        style = MaterialTheme.typography.labelSmall,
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
