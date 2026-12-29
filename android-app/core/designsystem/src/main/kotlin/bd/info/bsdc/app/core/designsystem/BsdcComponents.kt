package bd.info.bsdc.app.core.designsystem

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.ChevronRight
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

enum class BsdcTone {
    NEUTRAL,
    OK,
    WARN,
    BAD,
    INFO,
    VIOLET,
    TEAL,
}

/**
 * The tone a tag chip wears: a djb2 hash of the lowercased slug, so the same
 * tag keeps the same hue everywhere it appears - mirroring `tagTone()` in
 * `main-site/src/lib/tags/tag-color.ts` (both hash to the same six hues in
 * the same order).
 */
fun bsdcTagTone(slug: String): BsdcTone {
    val value = slug.lowercase()
    var hash = 5381
    for (element in value) {
        hash = ((hash shl 5) + hash + element.code)
    }
    val hues = listOf(BsdcTone.OK, BsdcTone.INFO, BsdcTone.WARN, BsdcTone.BAD, BsdcTone.VIOLET, BsdcTone.TEAL)
    // toUInt() before the mod: the web does `hash >>> 0` first, and Kotlin's
    // remainder of a negative Int would index the list below zero.
    return hues[(hash.toUInt() % hues.size.toUInt()).toInt()]
}

/** Minimum interactive control dimension required for comfortable touch and motor access. */
val BsdcMinimumTouchTargetSize = 48.dp

fun bsdcInitialsOf(displayName: String, fallback: String = "B"): String {
    val parts = displayName.trim().split(Regex("\\s+")).filter { it.isNotEmpty() }.take(2)
    val joined = parts.mapNotNull { it.firstOrNull()?.uppercaseChar() }.joinToString("")
    return joined.ifEmpty { fallback.take(2).uppercase() }
}

@Composable
fun BsdcResponsiveContainer(
    modifier: Modifier = Modifier,
    maxWidth: Dp = 780.dp,
    content: @Composable BoxScope.() -> Unit,
) {
    Box(
        modifier = modifier.fillMaxWidth(),
        contentAlignment = Alignment.TopCenter,
    ) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .widthIn(max = maxWidth),
            content = content,
        )
    }
}

@Composable
fun BsdcButton(
    label: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    busy: Boolean = false,
    secondary: Boolean = false,
    leadingIcon: ImageVector? = null,
) {
    val haptic = LocalHapticFeedback.current
    val interactionSource = remember { MutableInteractionSource() }
    val scaleMod = modifier
.heightIn(min = BsdcMinimumTouchTargetSize)
        .pressBounceScale(interactionSource, pressedScale = 0.958f)

    val handleClick = {
        haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
        onClick()
    }

    if (secondary) {
        OutlinedButton(
            onClick = handleClick,
            modifier = scaleMod,
            enabled = enabled && !busy,
            interactionSource = interactionSource,
            shape = RoundedCornerShape(12.dp),
            border = BorderStroke(1.dp, BsdcThemeTokens.colors.border),
            contentPadding = PaddingValues(horizontal = 18.dp, vertical = 12.dp),
        ) {
            ButtonContent(label = label, busy = busy, leadingIcon = leadingIcon)
        }
    } else {
        Button(
            onClick = handleClick,
            modifier = scaleMod,
            enabled = enabled && !busy,
            interactionSource = interactionSource,
            shape = RoundedCornerShape(12.dp),
            colors = ButtonDefaults.buttonColors(
                containerColor = MaterialTheme.colorScheme.primary,
                contentColor = MaterialTheme.colorScheme.onPrimary,
            ),
            elevation = ButtonDefaults.buttonElevation(
                defaultElevation = 2.dp,
                pressedElevation = 0.dp,
                disabledElevation = 0.dp,
            ),
            contentPadding = PaddingValues(horizontal = 18.dp, vertical = 12.dp),
        ) {
            ButtonContent(label = label, busy = busy, leadingIcon = leadingIcon)
        }
    }
}

@Composable
private fun ButtonContent(
    label: String,
    busy: Boolean,
    leadingIcon: ImageVector?,
) {
    if (busy) {
        CircularProgressIndicator(
            modifier = Modifier.size(18.dp),
            strokeWidth = 2.dp,
        )
        Spacer(Modifier.width(8.dp))
    } else if (leadingIcon != null) {
        Icon(
            imageVector = leadingIcon,
            contentDescription = null,
            modifier = Modifier.size(18.dp),
        )
        Spacer(Modifier.width(8.dp))
    }
    Text(
        text = label,
        style = MaterialTheme.typography.labelLarge,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
    )
}

@Composable
fun BsdcCard(
    modifier: Modifier = Modifier,
    elevated: Boolean = false,
    onClick: (() -> Unit)? = null,
    animateSize: Boolean = false,
    content: @Composable ColumnScope.() -> Unit,
) {
    val colors = BsdcThemeTokens.colors
    val reducedMotion = BsdcThemeTokens.reducedMotion
    val cardShape = remember { RoundedCornerShape(22.dp) }
    // Light Theme: all cards are pure white (#FFFFFF) with 2dp ambient shadow and
    // a 1dp hairline border. Elevated cards get 3dp shadow for hierarchy.
    val cardColor = MaterialTheme.colorScheme.surface
    // Keep `animateContentSize` opt-in so scrolling LazyColumns never run clip + layout animations
    // on every recycled card as images and async summaries bind at 60/120 Hz.
    val animMod = if (animateSize && !reducedMotion) {
        Modifier.animateContentSize(
            animationSpec = tween(durationMillis = 200, easing = BsdcMotionSpecs.SmoothDecelerateEasing),
        )
    } else {
        Modifier
    }
    val borderStroke = remember(colors.border, elevated) {
        BorderStroke(
            width = 1.dp,
            color = colors.border,
        )
    }

    if (onClick != null) {
        val haptic = LocalHapticFeedback.current
        val interactionSource = remember { MutableInteractionSource() }
        Surface(
            onClick = {
                haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                onClick()
            },
            interactionSource = interactionSource,
            modifier = modifier
                .fillMaxWidth()
                .pressBounceScale(interactionSource, pressedScale = 0.978f)
                .then(animMod),
            shape = cardShape,
            color = cardColor,
            tonalElevation = if (elevated) 1.dp else 1.dp,
            shadowElevation = if (elevated) 3.dp else 2.dp,
            border = borderStroke,
        ) {
            Column(
                modifier = Modifier.padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
                content = content,
            )
        }
    } else {
        Surface(
            modifier = modifier
                .fillMaxWidth()
                .then(animMod),
            shape = cardShape,
            color = cardColor,
            tonalElevation = if (elevated) 1.dp else 1.dp,
            shadowElevation = if (elevated) 3.dp else 2.dp,
            border = borderStroke,
        ) {
            Column(
                modifier = Modifier.padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
                content = content,
            )
        }
    }
}

@Composable
fun BsdcSectionHeader(
    title: String,
    modifier: Modifier = Modifier,
    subtitle: String? = null,
    actionLabel: String? = null,
    onAction: (() -> Unit)? = null,
) {
    Row(
        modifier = modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                text = title,
                style = MaterialTheme.typography.titleLarge,
                fontWeight = FontWeight.Bold,
            )
            if (!subtitle.isNullOrBlank()) {
                Text(
                    text = subtitle,
                    style = MaterialTheme.typography.bodySmall,
                    color = BsdcThemeTokens.colors.mutedText,
                )
            }
        }
        if (!actionLabel.isNullOrBlank() && onAction != null) {
            TextButton(onClick = onAction) {
                Text(actionLabel)
            }
        }
    }
}

@Composable
fun BsdcMetricTile(
    label: String,
    value: String,
    icon: ImageVector,
    modifier: Modifier = Modifier,
    tone: BsdcTone = BsdcTone.NEUTRAL,
) {
    val ext = BsdcThemeTokens.colors
    val tint = when (tone) {
        BsdcTone.OK -> ext.brandStrong
        BsdcTone.INFO -> ext.accentBlue
        BsdcTone.WARN -> ext.warn
        BsdcTone.BAD -> ext.danger
        BsdcTone.VIOLET -> ext.tagViolet
        BsdcTone.TEAL -> ext.tagTeal
        BsdcTone.NEUTRAL -> MaterialTheme.colorScheme.primary
    }
    Surface(
        modifier = modifier,
        shape = RoundedCornerShape(16.dp),
        color = MaterialTheme.colorScheme.surfaceVariant,
        border = BorderStroke(1.dp, ext.border),
    ) {
        Column(
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Icon(
                    imageVector = icon,
                    contentDescription = null,
                    tint = tint,
                    modifier = Modifier.size(16.dp),
                )
                Text(
                    text = label,
                    style = MaterialTheme.typography.labelSmall,
                    color = ext.mutedText,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            Text(
                text = value,
                style = MaterialTheme.typography.titleLarge,
                fontWeight = FontWeight.ExtraBold,
                color = MaterialTheme.colorScheme.onSurface,
                maxLines = 1,
            )
        }
    }
}

@Composable
fun BsdcBadge(
    label: String,
    tone: BsdcTone = BsdcTone.NEUTRAL,
    modifier: Modifier = Modifier,
) {
    val ext = BsdcThemeTokens.colors
    val (bg, fg) = when (tone) {
        BsdcTone.OK -> ext.brandSoft to ext.brandStrong
        BsdcTone.WARN -> ext.warnSoft to ext.warn
        BsdcTone.BAD -> ext.dangerSoft to ext.danger
        BsdcTone.INFO -> ext.accentBlueSoft to ext.accentBlue
        BsdcTone.VIOLET -> ext.tagVioletSoft to ext.tagViolet
        BsdcTone.TEAL -> ext.tagTealSoft to ext.tagTeal
        BsdcTone.NEUTRAL -> MaterialTheme.colorScheme.surfaceVariant to ext.mutedText
    }
    Surface(
        modifier = modifier,
        shape = RoundedCornerShape(999.dp),
        color = bg,
    ) {
        Text(
            text = label,
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
            style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.SemiBold),
            color = fg,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

@Composable
fun BsdcStatusBanner(
    title: String,
    body: String,
    tone: BsdcTone,
    modifier: Modifier = Modifier,
    actionLabel: String? = null,
    onAction: (() -> Unit)? = null,
) {
    val ext = BsdcThemeTokens.colors
    val (bg, border, fg) = when (tone) {
        BsdcTone.OK -> Triple(ext.brandSoft, ext.brandStrong.copy(alpha = 0.35f), ext.brandStrong)
        BsdcTone.WARN -> Triple(ext.warnSoft, ext.warn.copy(alpha = 0.45f), ext.warn)
        BsdcTone.BAD -> Triple(ext.dangerSoft, ext.danger.copy(alpha = 0.45f), ext.danger)
        BsdcTone.INFO -> Triple(ext.accentBlueSoft, ext.accentBlue.copy(alpha = 0.35f), ext.accentBlue)
        BsdcTone.VIOLET -> Triple(ext.tagVioletSoft, ext.tagViolet.copy(alpha = 0.35f), ext.tagViolet)
        BsdcTone.TEAL -> Triple(ext.tagTealSoft, ext.tagTeal.copy(alpha = 0.35f), ext.tagTeal)
        BsdcTone.NEUTRAL -> Triple(MaterialTheme.colorScheme.surfaceVariant, ext.border, MaterialTheme.colorScheme.onSurface)
    }
    Surface(
        modifier = modifier.fillMaxWidth(),
        shape = RoundedCornerShape(16.dp),
        color = bg,
        border = BorderStroke(1.dp, border),
    ) {
        Row(
            modifier = Modifier.padding(14.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Column(
                modifier = Modifier.weight(1f),
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Text(
                    text = title,
                    style = MaterialTheme.typography.titleMedium,
                    color = fg,
                )
                if (body.isNotBlank()) {
                    Text(
                        text = body,
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurface,
                    )
                }
            }
            if (actionLabel != null && onAction != null) {
                BsdcButton(label = actionLabel, onClick = onAction, secondary = true)
            }
        }
    }
}

@Composable
fun BsdcAvatarCircle(
    initials: String,
    online: Boolean = false,
    size: Dp = 42.dp,
    modifier: Modifier = Modifier,
) {
    val ext = BsdcThemeTokens.colors
    val displayInitials = remember(initials) { bsdcInitialsOf(initials) }
    val textStyle = when {
        size <= 30.dp -> MaterialTheme.typography.labelSmall
        size <= 50.dp -> MaterialTheme.typography.titleMedium
        else -> MaterialTheme.typography.headlineSmall
    }
    val gradient = Brush.linearGradient(
        colors = listOf(
            ext.brandSoft,
            MaterialTheme.colorScheme.primary.copy(alpha = 0.16f),
        ),
    )
    Box(modifier = modifier.size(size)) {
        Box(
            modifier = Modifier
                .size(size)
                .clip(CircleShape)
                .background(gradient)
                .border(1.dp, ext.border, CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                text = displayInitials,
                style = textStyle.copy(fontWeight = FontWeight.Bold),
                color = ext.brandStrong,
                maxLines = 1,
            )
        }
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
fun BsdcFeedSkeletonCard(modifier: Modifier = Modifier) {
    BsdcCard(modifier = modifier) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Box(
                modifier = Modifier
                    .size(40.dp)
                    .clip(CircleShape)
                    .bsdcShimmerPlaceholder(),
            )
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Box(
                    modifier = Modifier
                        .width(140.dp)
                        .height(14.dp)
                        .clip(RoundedCornerShape(6.dp))
                        .bsdcShimmerPlaceholder(),
                )
                Box(
                    modifier = Modifier
                        .width(96.dp)
                        .height(10.dp)
                        .clip(RoundedCornerShape(6.dp))
                        .bsdcShimmerPlaceholder(),
                )
            }
        }
        Box(
            modifier = Modifier
                .fillMaxWidth(0.85f)
                .height(18.dp)
                .clip(RoundedCornerShape(6.dp))
                .bsdcShimmerPlaceholder(),
        )
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(14.dp)
                .clip(RoundedCornerShape(6.dp))
                .bsdcShimmerPlaceholder(),
        )
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(140.dp)
                .clip(RoundedCornerShape(14.dp))
                .bsdcShimmerPlaceholder(),
        )
    }
}

@Composable
fun BsdcEmptyState(
    icon: ImageVector,
    title: String,
    subtitle: String,
    modifier: Modifier = Modifier,
    actionLabel: String? = null,
    onAction: (() -> Unit)? = null,
) {
    BsdcCard(modifier = modifier) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(vertical = 16.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Box(
                modifier = Modifier
                    .size(60.dp)
                    .clip(CircleShape)
                    .background(BsdcThemeTokens.colors.brandSoft),
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    imageVector = icon,
                    contentDescription = null,
                    tint = BsdcThemeTokens.colors.brandStrong,
                    modifier = Modifier.size(30.dp),
                )
            }
            Text(text = title, style = MaterialTheme.typography.titleLarge)
            Text(
                text = subtitle,
                style = MaterialTheme.typography.bodyMedium,
                color = BsdcThemeTokens.colors.mutedText,
            )
            if (actionLabel != null && onAction != null) {
                BsdcButton(label = actionLabel, onClick = onAction)
            }
        }
    }
}

/**
 * Gradient hero banner with optional icon, eyebrow badge, title, subtitle, live KPI pills,
 * and primary/secondary actions — giving every directory & hub screen an editorial, modern anchor.
 */
@Composable
fun BsdcHeroBanner(
    title: String,
    subtitle: String,
    modifier: Modifier = Modifier,
    eyebrow: String? = null,
    icon: ImageVector? = null,
    stats: List<Pair<String, String>> = emptyList(),
    primaryActionLabel: String? = null,
    onPrimaryAction: (() -> Unit)? = null,
    secondaryActionLabel: String? = null,
    onSecondaryAction: (() -> Unit)? = null,
) {
    val ext = BsdcThemeTokens.colors
    val gradient = Brush.linearGradient(
        colors = listOf(
            ext.brandSoft,
            MaterialTheme.colorScheme.surfaceVariant,
            ext.accentBlueSoft.copy(alpha = 0.55f),
        ),
    )
    Surface(
        modifier = modifier.fillMaxWidth(),
        shape = RoundedCornerShape(24.dp),
        color = Color.Transparent,
        border = BorderStroke(1.dp, ext.border),
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .background(gradient)
                .padding(18.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                if (icon != null) {
                    Box(
                        modifier = Modifier
                            .size(46.dp)
                            .clip(RoundedCornerShape(14.dp))
                            .background(MaterialTheme.colorScheme.primary.copy(alpha = 0.14f))
                            .border(
                                1.dp,
                                MaterialTheme.colorScheme.primary.copy(alpha = 0.25f),
                                RoundedCornerShape(14.dp),
                            ),
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(
                            imageVector = icon,
                            contentDescription = null,
                            tint = ext.brandStrong,
                            modifier = Modifier.size(24.dp),
                        )
                    }
                }
                Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    if (!eyebrow.isNullOrBlank()) {
                        BsdcBadge(label = eyebrow, tone = BsdcTone.OK)
                    }
                    Text(
                        text = title,
                        style = MaterialTheme.typography.titleLarge,
                        fontWeight = FontWeight.ExtraBold,
                        color = MaterialTheme.colorScheme.onSurface,
                    )
                    if (subtitle.isNotBlank()) {
                        Text(
                            text = subtitle,
                            style = MaterialTheme.typography.bodyMedium,
                            color = ext.mutedText,
                        )
                    }
                }
            }

            if (stats.isNotEmpty()) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    stats.take(4).forEach { (k, v) ->
                        Surface(
                            modifier = Modifier.weight(1f),
                            shape = RoundedCornerShape(14.dp),
                            color = MaterialTheme.colorScheme.surface.copy(alpha = 0.78f),
                            border = BorderStroke(1.dp, ext.border),
                        ) {
                            Column(
                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp),
                                verticalArrangement = Arrangement.spacedBy(2.dp),
                            ) {
                                Text(
                                    text = v,
                                    style = MaterialTheme.typography.titleMedium,
                                    fontWeight = FontWeight.ExtraBold,
                                    color = ext.brandStrong,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                                Text(
                                    text = k,
                                    style = MaterialTheme.typography.labelSmall,
                                    color = ext.mutedText,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                            }
                        }
                    }
                }
            }

            if ((primaryActionLabel != null && onPrimaryAction != null) ||
                (secondaryActionLabel != null && onSecondaryAction != null)
            ) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (primaryActionLabel != null && onPrimaryAction != null) {
                        BsdcButton(
                            label = primaryActionLabel,
                            onClick = onPrimaryAction,
                        )
                    }
                    if (secondaryActionLabel != null && onSecondaryAction != null) {
                        BsdcButton(
                            label = secondaryActionLabel,
                            onClick = onSecondaryAction,
                            secondary = true,
                        )
                    }
                }
            }
        }
    }
}

/**
 * Interactive pill chip with optional icon and count badge.
 */
@Composable
fun BsdcFilterPill(
    label: String,
    selected: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    leadingIcon: ImageVector? = null,
    countLabel: String? = null,
) {
    val ext = BsdcThemeTokens.colors
    val interactionSource = remember { MutableInteractionSource() }
    val bg = if (selected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surface
    val fg = if (selected) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurface
    val border = if (selected) MaterialTheme.colorScheme.primary else ext.border

    Surface(
        onClick = onClick,
        interactionSource = interactionSource,
        modifier = modifier.pressBounceScale(interactionSource),
        shape = RoundedCornerShape(999.dp),
        color = bg,
        border = BorderStroke(1.dp, border),
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 13.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            if (leadingIcon != null) {
                Icon(
                    imageVector = leadingIcon,
                    contentDescription = null,
                    tint = fg,
                    modifier = Modifier.size(16.dp),
                )
            }
            Text(
                text = label,
                style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.SemiBold),
                color = fg,
                maxLines = 1,
            )
            if (!countLabel.isNullOrBlank()) {
                Surface(
                    shape = RoundedCornerShape(999.dp),
                    color = if (selected) fg.copy(alpha = 0.2f) else MaterialTheme.colorScheme.surfaceVariant,
                ) {
                    Text(
                        text = countLabel,
                        modifier = Modifier.padding(horizontal = 6.dp, vertical = 1.dp),
                        style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
                        color = if (selected) fg else ext.mutedText,
                    )
                }
            }
        }
    }
}

/**
 * Compact icon-and-label metadata pill for cards (budget, location, timeline, license, etc.).
 */
@Composable
fun BsdcInfoPill(
    text: String,
    modifier: Modifier = Modifier,
    icon: ImageVector? = null,
    tone: BsdcTone = BsdcTone.NEUTRAL,
) {
    val ext = BsdcThemeTokens.colors
    val (bg, fg) = when (tone) {
        BsdcTone.OK -> ext.brandSoft to ext.brandStrong
        BsdcTone.INFO -> ext.accentBlueSoft to ext.accentBlue
        BsdcTone.WARN -> ext.warnSoft to ext.warn
        BsdcTone.BAD -> ext.dangerSoft to ext.danger
        BsdcTone.VIOLET -> ext.tagVioletSoft to ext.tagViolet
        BsdcTone.TEAL -> ext.tagTealSoft to ext.tagTeal
        BsdcTone.NEUTRAL -> MaterialTheme.colorScheme.surfaceVariant to MaterialTheme.colorScheme.onSurface
    }
    Surface(
        modifier = modifier,
        shape = RoundedCornerShape(10.dp),
        color = bg,
        border = BorderStroke(1.dp, ext.border.copy(alpha = 0.6f)),
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 9.dp, vertical = 5.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(5.dp),
        ) {
            if (icon != null) {
                Icon(
                    imageVector = icon,
                    contentDescription = null,
                    tint = fg,
                    modifier = Modifier.size(14.dp),
                )
            }
            Text(
                text = text,
                style = MaterialTheme.typography.labelMedium,
                color = fg,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

/**
 * Tappable launcher tile used in the More Hub, Quick Actions, and Ecosystem grids.
 */
@Composable
fun BsdcActionTile(
    title: String,
    subtitle: String,
    icon: ImageVector,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    tone: BsdcTone = BsdcTone.OK,
    badge: String? = null,
) {
    val ext = BsdcThemeTokens.colors
    val interactionSource = remember { MutableInteractionSource() }
    val (iconBg, iconFg) = when (tone) {
        BsdcTone.OK -> ext.brandSoft to ext.brandStrong
        BsdcTone.INFO -> ext.accentBlueSoft to ext.accentBlue
        BsdcTone.WARN -> ext.warnSoft to ext.warn
        BsdcTone.BAD -> ext.dangerSoft to ext.danger
        BsdcTone.VIOLET -> ext.tagVioletSoft to ext.tagViolet
        BsdcTone.TEAL -> ext.tagTealSoft to ext.tagTeal
        BsdcTone.NEUTRAL -> MaterialTheme.colorScheme.surfaceVariant to MaterialTheme.colorScheme.primary
    }
    Surface(
        onClick = onClick,
        interactionSource = interactionSource,
        modifier = modifier
            .fillMaxWidth()
            .pressBounceScale(interactionSource),
        shape = RoundedCornerShape(18.dp),
        color = MaterialTheme.colorScheme.surfaceVariant,
        border = BorderStroke(1.dp, ext.border),
    ) {
        Column(
            modifier = Modifier.padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(
                    modifier = Modifier
                        .size(40.dp)
                        .clip(RoundedCornerShape(12.dp))
                        .background(iconBg),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(
                        imageVector = icon,
                        contentDescription = null,
                        tint = iconFg,
                        modifier = Modifier.size(21.dp),
                    )
                }
                if (!badge.isNullOrBlank()) {
                    BsdcBadge(label = badge, tone = tone)
                }
            }
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(
                    text = title,
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.Bold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                if (subtitle.isNotBlank()) {
                    Text(
                        text = subtitle,
                        style = MaterialTheme.typography.bodySmall,
                        color = ext.mutedText,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
        }
    }
}

/**
 * Compact directory loading skeleton card for Jobs, Gigs, Projects, Groups, and Shops.
 */
@Composable
fun BsdcDirectorySkeletonCard(modifier: Modifier = Modifier) {
    BsdcCard(modifier = modifier) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Row(
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(
                    modifier = Modifier
                        .size(44.dp)
                        .clip(RoundedCornerShape(12.dp))
                        .bsdcShimmerPlaceholder(),
                )
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Box(
                        modifier = Modifier
                            .width(160.dp)
                            .height(15.dp)
                            .clip(RoundedCornerShape(6.dp))
                            .bsdcShimmerPlaceholder(),
                    )
                    Box(
                        modifier = Modifier
                            .width(105.dp)
                            .height(11.dp)
                            .clip(RoundedCornerShape(6.dp))
                            .bsdcShimmerPlaceholder(),
                    )
                }
            }
            Box(
                modifier = Modifier
                    .width(64.dp)
                    .height(24.dp)
                    .clip(RoundedCornerShape(999.dp))
                    .bsdcShimmerPlaceholder(),
            )
        }
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(13.dp)
                .clip(RoundedCornerShape(6.dp))
                .bsdcShimmerPlaceholder(),
        )
        Box(
            modifier = Modifier
                .fillMaxWidth(0.7f)
                .height(13.dp)
                .clip(RoundedCornerShape(6.dp))
                .bsdcShimmerPlaceholder(),
        )
    }
}

/**
 * A confirmation before something that cannot be undone.
 *
 * Every owner action on the web goes through one `Modal` with a typed
 * consequence and a busy state; this is that dialog for the app, so the two
 * platforms ask the same question the same way. The message is supplied by the
 * caller (`OwnerActionsLogic` has the sentences) because only the screen knows
 * how many proposals, applications or RSVPs a delete would take with it.
 */
@Composable
fun BsdcConfirmDialog(
    visible: Boolean,
    title: String,
    message: String,
    confirmLabel: String,
    cancelLabel: String,
    onConfirm: () -> Unit,
    onDismiss: () -> Unit,
    busy: Boolean = false,
    destructive: Boolean = false,
) {
    if (!visible) return
    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        title = { Text(title, style = MaterialTheme.typography.titleMedium) },
        text = { Text(message, style = MaterialTheme.typography.bodyMedium) },
        confirmButton = {
            // A destructive confirm is drawn in the danger colour rather than the brand
            // green, so "delete" never looks like the same weight of decision as "save".
            val danger = BsdcThemeTokens.colors.danger
            if (destructive) {
                Button(
                    onClick = onConfirm,
                    enabled = !busy,
                    colors = ButtonDefaults.buttonColors(containerColor = danger),
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier.heightIn(min = BsdcMinimumTouchTargetSize),
                ) {
                    if (busy) {
                        CircularProgressIndicator(
                            modifier = Modifier.size(18.dp),
                            strokeWidth = 2.dp,
                            color = MaterialTheme.colorScheme.onPrimary,
                        )
                    } else {
                        Text(confirmLabel)
                    }
                }
            } else {
                BsdcButton(
                    label = confirmLabel,
                    onClick = onConfirm,
                    enabled = !busy,
                    busy = busy,
                )
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss, enabled = !busy) { Text(cancelLabel) }
        },
        containerColor = MaterialTheme.colorScheme.surface,
    )
}

/**
 * Modern tactile action row for Material 3 `ModalBottomSheet` menus (Edit post,
 * Save/Bookmark, Copy link, Share, Follow, Move to Trash, Report).
 */
@Composable
fun BsdcActionSheetItem(
    label: String,
    icon: ImageVector,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    subtitle: String? = null,
    tone: BsdcTone = BsdcTone.NEUTRAL,
    showChevron: Boolean = false,
) {
    val ext = BsdcThemeTokens.colors
    val haptic = LocalHapticFeedback.current
    val interactionSource = remember { MutableInteractionSource() }
    val (badgeBg, iconTint, labelColor) = when (tone) {
        BsdcTone.OK -> Triple(ext.brandSoft, ext.brandStrong, MaterialTheme.colorScheme.onSurface)
        BsdcTone.INFO -> Triple(ext.accentBlueSoft, ext.accentBlue, MaterialTheme.colorScheme.onSurface)
        BsdcTone.WARN -> Triple(ext.warnSoft, ext.warn, MaterialTheme.colorScheme.onSurface)
        BsdcTone.BAD -> Triple(ext.dangerSoft, ext.danger, ext.danger)
        BsdcTone.VIOLET -> Triple(ext.tagVioletSoft, ext.tagViolet, ext.tagViolet)
        BsdcTone.TEAL -> Triple(ext.tagTealSoft, ext.tagTeal, ext.tagTeal)
        BsdcTone.NEUTRAL -> Triple(MaterialTheme.colorScheme.surfaceVariant, MaterialTheme.colorScheme.onSurface, MaterialTheme.colorScheme.onSurface)
    }

    Row(
        modifier = modifier
            .fillMaxWidth()
            .pressBounceScale(interactionSource, pressedScale = 0.975f)
            .clip(RoundedCornerShape(16.dp))
            .clickable(
                interactionSource = interactionSource,
                indication = androidx.compose.material3.ripple(),
                onClick = {
                    haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                    onClick()
                },
            )
            .padding(horizontal = 12.dp, vertical = 11.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Box(
            modifier = Modifier
                .size(40.dp)
                .clip(CircleShape)
                .background(badgeBg),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                imageVector = icon,
                contentDescription = null,
                tint = iconTint,
                modifier = Modifier.size(20.dp),
            )
        }
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
            Text(
                text = label,
                style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.SemiBold),
                color = labelColor,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            if (!subtitle.isNullOrBlank()) {
                Text(
                    text = subtitle,
                    style = MaterialTheme.typography.bodySmall,
                    color = ext.mutedText,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        if (showChevron) {
            Icon(
                imageVector = Icons.Rounded.ChevronRight,
                contentDescription = null,
                tint = ext.mutedText,
                modifier = Modifier.size(18.dp),
            )
        }
    }
}

/**
 * Compact pill icon button with animated active tint, spring icon pop, and haptic tick.
 */
@Composable
fun BsdcIconPillButton(
    icon: ImageVector,
    contentDescription: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    active: Boolean = false,
    activeTint: Color = BsdcThemeTokens.colors.brandStrong,
    activeBg: Color = BsdcThemeTokens.colors.brandSoft,
    label: String? = null,
) {
    val ext = BsdcThemeTokens.colors
    val reduced = BsdcThemeTokens.reducedMotion
    val haptic = LocalHapticFeedback.current
    val interactionSource = remember { MutableInteractionSource() }
    val tint by animateColorAsState(
        targetValue = if (active) activeTint else ext.mutedText,
        animationSpec = tween(if (reduced) 0 else 160),
        label = "iconPillTint",
    )
    val bg by animateColorAsState(
        targetValue = if (active) activeBg else Color.Transparent,
        animationSpec = tween(if (reduced) 0 else 160),
        label = "iconPillBg",
    )
    val iconScale by animateFloatAsState(
        targetValue = if (active && !reduced) 1.14f else 1f,
        animationSpec = BsdcMotionSpecs.ReactionPopSpring,
        label = "iconPillScale",
    )

    Row(
        modifier = modifier
            .sizeIn(minWidth = BsdcMinimumTouchTargetSize, minHeight = BsdcMinimumTouchTargetSize)
            .pressBounceScale(interactionSource, pressedScale = 0.90f)
            .clip(RoundedCornerShape(999.dp))
            .background(bg)
            .clickable(
                interactionSource = interactionSource,
                indication = androidx.compose.material3.ripple(bounded = true),
                onClick = {
                    haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                    onClick()
                },
            )
            .padding(horizontal = if (label != null) 12.dp else 10.dp, vertical = 7.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        Icon(
            imageVector = icon,
            contentDescription = contentDescription,
            tint = tint,
            modifier = Modifier
                .size(19.dp)
                .graphicsLayer {
                    scaleX = iconScale
                    scaleY = iconScale
                },
        )
        if (!label.isNullOrBlank()) {
            Text(
                text = label,
                style = MaterialTheme.typography.labelLarge.copy(
                    fontWeight = if (active) FontWeight.SemiBold else FontWeight.Medium,
                ),
                color = tint,
                maxLines = 1,
            )
        }
    }
}
