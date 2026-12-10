package bd.info.bsdc.app.feature.feed

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.ArrowUpward
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import bd.info.bsdc.app.core.designsystem.BsdcIconPillButton
import bd.info.bsdc.app.core.designsystem.BsdcThemeTokens
import bd.info.bsdc.app.core.model.AppLanguage

/**
 * The feed's paging state: what to ask for next, whether a page is in flight, and whether the
 * end has been reached.
 *
 * A holder for the same reason [FeedStatusState] is one: `FeedScreen` only writes these, and only
 * the footer row reads them, so fetching the next page recomposes one row at the bottom of the
 * list instead of the body and every visible card.
 */
@Stable
class FeedPagingState {

    /** The `published_at` cursor for the next page, or `null` when the feed is exhausted. */
    var nextCursor: String? by mutableStateOf(null)

    /** True while a continuation is in flight, so a second trigger cannot start another. */
    var isLoadingMore: Boolean by mutableStateOf(false)

    /** True when the last page arrived and it was the last one: the footer can say so. */
    var reachedEnd: Boolean by mutableStateOf(false)

    /** Back to page one: a new tab, a refresh, or a sign-in changes what the feed contains. */
    fun reset() {
        nextCursor = null
        isLoadingMore = false
        reachedEnd = false
    }
}

/** The feed's paging state, retained across recomposition. */
@Composable
fun rememberFeedPagingState(): FeedPagingState = remember { FeedPagingState() }

/**
 * The row after the last post: a spinner while the next page is on its way, and one line when the
 * feed genuinely runs out.
 *
 * It is always composed and collapses to zero height when idle, so the list's item structure never
 * changes and the body never has to read [FeedPagingState] to decide whether to emit it.
 */
@Composable
fun FeedLoadMoreFooter(
    state: FeedPagingState,
    language: AppLanguage,
    modifier: Modifier = Modifier,
) {
    val bn = language == AppLanguage.BN
    val tokens = BsdcThemeTokens.colors
    val reduced = BsdcThemeTokens.reducedMotion
    val isLoadingMore = state.isLoadingMore
    val reachedEnd = state.reachedEnd
    val enter = if (reduced) fadeIn(tween(0)) else fadeIn(tween(140))
    val exit = if (reduced) fadeOut(tween(0)) else fadeOut(tween(120))

    Column(modifier = modifier.fillMaxWidth()) {
        AnimatedVisibility(visible = isLoadingMore, enter = enter, exit = exit) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(vertical = 20.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp, Alignment.CenterHorizontally),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                CircularProgressIndicator(
                    modifier = Modifier.size(16.dp),
                    strokeWidth = 2.dp,
                    color = tokens.brandStrong,
                )
                Text(
                    text = if (bn) "আরও পোস্ট আনা হচ্ছে…" else "Loading more posts…",
                    style = MaterialTheme.typography.labelLarge,
                    color = tokens.mutedText,
                )
            }
        }

        AnimatedVisibility(
            visible = !isLoadingMore && reachedEnd,
            enter = enter,
            exit = exit,
        ) {
            Text(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(vertical = 24.dp),
                textAlign = TextAlign.Center,
                text = if (bn) {
                    "এই মুহূর্তে এতটুকুই — নতুন পোস্ট এলে জানাবো"
                } else {
                    "You are all caught up"
                },
                style = MaterialTheme.typography.labelLarge,
                color = tokens.mutedText,
            )
        }
    }
}

/**
 * Offers the jump back to the top once the member has scrolled a screen and a half down.
 *
 * The scroll index is read inside `derivedStateOf`, so the feed body recomposes when the answer
 * flips - twice in a scroll - and not on every item crossed. Reading `firstVisibleItemIndex`
 * directly in composition would recompose the list continuously, which is the one scroll mistake
 * worth never making.
 */
@Composable
fun FeedScrollToTopButton(
    listState: LazyListState,
    language: AppLanguage,
    onScrollToTop: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val bn = language == AppLanguage.BN
    val tokens = BsdcThemeTokens.colors
    val reduced = BsdcThemeTokens.reducedMotion
    val visible by remember {
        derivedStateOf { FeedPagination.shouldOfferScrollToTop(listState.firstVisibleItemIndex) }
    }

    AnimatedVisibility(
        visible = visible,
        modifier = modifier,
        enter = if (reduced) {
            fadeIn(tween(0))
        } else {
            fadeIn(tween(160)) + scaleIn(tween(240), initialScale = 0.82f)
        },
        exit = if (reduced) {
            fadeOut(tween(0))
        } else {
            fadeOut(tween(140)) + scaleOut(tween(200), targetScale = 0.86f)
        },
    ) {
        Surface(
            shape = CircleShape,
            color = tokens.surfaceElevated,
            contentColor = tokens.brandStrong,
            shadowElevation = if (reduced) 0.dp else 8.dp,
            border = BorderStroke(1.dp, tokens.border),
        ) {
            Box(contentAlignment = Alignment.Center) {
                // The house icon button already carries the haptic tick, the press bounce and the
                // ripple, so this affordance feels like every other control in the app.
                BsdcIconPillButton(
                    icon = Icons.Rounded.ArrowUpward,
                    contentDescription = if (bn) "উপরে ফিরে যান" else "Back to top",
                    onClick = onScrollToTop,
                    // `active` is what gives the arrow the brand tint; the pill's own background is
                    // suppressed because the Surface already draws the disc, and two discs stacked
                    // read as a smudge rather than a button.
                    active = true,
                    activeBg = Color.Transparent,
                    modifier = Modifier.size(46.dp),
                )
            }
        }
    }
}
