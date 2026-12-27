package bd.info.bsdc.app.core.designsystem

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import bd.info.bsdc.app.core.model.PostAuthorSummary

/** Shared author identity row; hosts can supply an image loader through [avatar]. */
@Composable
fun BsdcAuthorRow(
    author: PostAuthorSummary?,
    modifier: Modifier = Modifier,
    online: Boolean = false,
    onClick: (() -> Unit)? = null,
    avatar: (@Composable () -> Unit)? = null,
    trailing: (@Composable () -> Unit)? = null,
) {
    val name = author?.displayName?.takeIf { it.isNotBlank() }
        ?: author?.username?.takeIf { it.isNotBlank() }
        ?: "Member"
    val handle = author?.username?.takeIf { it.isNotBlank() }?.let { "@$it" }
    Row(
        modifier = modifier.fillMaxWidth().then(
            if (onClick != null) Modifier.clickable { onClick() } else Modifier,
        ),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        if (avatar != null) {
            avatar()
        } else {
            BsdcAvatarCircle(
                initials = name,
                online = online,
                modifier = Modifier.size(42.dp),
            )
        }
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(
                    text = name,
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f, fill = false),
                )
                BsdcVerifiedGlyph(verifiedUntil = author?.verifiedUntil)
            }
            if (!handle.isNullOrBlank()) {
                Text(
                    text = handle,
                    style = MaterialTheme.typography.labelSmall,
                    color = BsdcThemeTokens.colors.mutedText,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        trailing?.invoke()
    }
}

/** Interactive tag chip with a stable slug and an optional localized count. */
@Composable
fun BsdcTagFilterChip(
    slug: String,
    label: String,
    countLabel: String? = null,
    selected: Boolean = false,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    BsdcFilterPill(
        label = label.ifBlank { "#$slug" },
        selected = selected,
        onClick = onClick,
        modifier = modifier,
        countLabel = countLabel,
    )
}

/** Compact reaction control shared by feed-like lists without coupling the design system to a repository. */
@Composable
fun BsdcReactionChip(
    label: String,
    countLabel: String? = null,
    selected: Boolean = false,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    BsdcFilterPill(
        label = label,
        selected = selected,
        onClick = onClick,
        modifier = modifier,
        countLabel = countLabel,
    )
}

/** Reusable reduced-motion-aware shimmer surface. */
@Composable
fun BsdcShimmerBox(modifier: Modifier = Modifier) {
    Box(modifier = modifier.bsdcShimmerPlaceholder())
}

/** Standard localized error/empty retry surface; callers provide safe, localized copy. */
@Composable
fun BsdcErrorState(
    title: String,
    message: String,
    retryLabel: String,
    onRetry: () -> Unit,
    modifier: Modifier = Modifier,
) {
    BsdcCard(modifier = modifier.fillMaxWidth()) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Text(text = title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
            Text(
                text = message,
                style = MaterialTheme.typography.bodyMedium,
                color = BsdcThemeTokens.colors.mutedText,
            )
            BsdcButton(label = retryLabel, onClick = onRetry)
        }
    }
}

/** Standard feed card composition for screens that do not need the full interaction dock. */
@Composable
fun BsdcFeedCard(
    title: String,
    body: String,
    author: PostAuthorSummary?,
    modifier: Modifier = Modifier,
    tags: List<String> = emptyList(),
    onClick: (() -> Unit)? = null,
    onTagClick: ((String) -> Unit)? = null,
    reactions: (@Composable () -> Unit)? = null,
) {
    BsdcCard(modifier = modifier, onClick = onClick) {
        BsdcAuthorRow(author = author)
        if (title.isNotBlank()) {
            Text(
                text = title,
                style = MaterialTheme.typography.titleLarge,
                fontWeight = FontWeight.Bold,
            )
        }
        Text(
            text = markdownExcerpt(body, max = 280),
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            maxLines = 4,
            overflow = TextOverflow.Ellipsis,
        )
        if (tags.isNotEmpty()) {
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                tags.take(4).forEach { tag ->
                    if (onTagClick != null) {
                        BsdcTagFilterChip(
                            slug = tag,
                            label = "#$tag",
                            onClick = { onTagClick(tag) },
                        )
                    } else {
                        BsdcInfoPill(text = "#$tag", tone = bsdcTagTone(tag))
                    }
                }
            }
        }
        reactions?.invoke()
    }
}
