package bd.info.bsdc.app.feature.feed

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import bd.info.bsdc.app.core.common.BanglaDigitFormatter
import bd.info.bsdc.app.core.designsystem.BsdcStatusBanner
import bd.info.bsdc.app.core.designsystem.BsdcTone
import bd.info.bsdc.app.core.model.AppLanguage
import kotlinx.coroutines.delay

/**
 * The feed's transient status: offline-cache notice, one-line feedback toast, and the
 * "N new posts" pill.
 *
 * # Why this is a class and not three `remember` vars in `FeedScreen`
 *
 * Fourteen different interactions write the feedback message - reacting, bookmarking,
 * voting in a poll, following, blocking, deleting, reporting, copying a link - and one
 * small strip above the list reads it. A composable recomposes when state it *reads*
 * changes, so while these lived as local variables in `FeedScreen`, the body read them to
 * draw the banner and every `feedbackBanner = ...` re-ran the whole 1400-line body. That
 * re-executes the `LazyColumn` content lambda, which produces fresh item lambdas and
 * recomposes every visible post card: a bookmark tap repainted the entire screen.
 *
 * Holding the state in a `@Stable` object means `FeedScreen` only ever *writes* it (from
 * event lambdas, which never trigger recomposition of their own scope) and only
 * [FeedStatusStrip] reads it. The recomposition now stops at the strip.
 */
@Stable
class FeedStatusState {

    /** One-line feedback toast, auto-dismissed by [FeedStatusStrip]. `null` hides it. */
    var message: String? by mutableStateOf(null)

    /** Unseen posts found by the background poll; `0` hides the refresh pill. */
    var newPostCount: Int by mutableIntStateOf(0)

    /** True while the list is showing rows served from the offline cache. */
    var fromCache: Boolean by mutableStateOf(false)
}

/** The strip's state, retained across recomposition and configuration-independent. */
@Composable
fun rememberFeedStatusState(): FeedStatusState = remember { FeedStatusState() }

/**
 * Offline-cache notice, feedback toast and new-posts pill.
 *
 * Reads [FeedStatusState] and nothing else from the feed, so showing or hiding any of the
 * three banners recomposes this strip only - never the post list underneath it.
 *
 * @param onRefresh invoked by the new-posts pill; the strip deliberately does not know how
 *   the feed loads, so the caller keeps that decision.
 */
@Composable
fun FeedStatusStrip(
    state: FeedStatusState,
    language: AppLanguage,
    onRefresh: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val bn = language == AppLanguage.BN
    val message = state.message
    val newPostCount = state.newPostCount
    val fromCache = state.fromCache

    // Auto-dismiss transient feedback toast banners cleanly.
    LaunchedEffect(message) {
        if (message != null) {
            delay(3_200L)
            state.message = null
        }
    }

    Column(modifier = modifier.fillMaxWidth()) {
        AnimatedVisibility(visible = fromCache) {
            BsdcStatusBanner(
                title = if (bn) {
                    "অফলাইন ক্যাশ মোড"
                } else {
                    "Viewing offline cached feed"
                },
                body = if (bn) {
                    "ইন্টারনেট সংযোগ ফিরে এলে স্বয়ংক্রিয়ভাবে নতুন পোস্ট সিঙ্ক হবে।"
                } else {
                    "Pull down to refresh once connectivity returns."
                },
                tone = BsdcTone.WARN,
                modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
            )
        }

        AnimatedVisibility(visible = message != null) {
            message?.let { msg ->
                BsdcStatusBanner(
                    title = if (bn) "তথ্য" else "Update",
                    body = msg,
                    tone = BsdcTone.INFO,
                    modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
                )
            }
        }

        AnimatedVisibility(visible = newPostCount > 0) {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 4.dp),
                contentAlignment = Alignment.Center,
            ) {
                Surface(
                    shape = RoundedCornerShape(999.dp),
                    color = MaterialTheme.colorScheme.primary,
                    modifier = Modifier.clickable(onClick = onRefresh),
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 14.dp, vertical = 7.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.Refresh,
                            contentDescription = null,
                            tint = MaterialTheme.colorScheme.onPrimary,
                            modifier = Modifier.size(16.dp),
                        )
                        val countStr = BanglaDigitFormatter.formatCount(newPostCount.toLong(), language)
                        Text(
                            text = if (bn) {
                                "${countStr}টি নতুন পোস্ট — রিফ্রেশ করুন"
                            } else {
                                "$countStr new posts — tap to load"
                            },
                            style = MaterialTheme.typography.labelLarge,
                            color = MaterialTheme.colorScheme.onPrimary,
                        )
                    }
                }
            }
        }
    }
}
