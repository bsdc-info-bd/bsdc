package bd.info.bsdc.app.feature.feed

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import bd.info.bsdc.app.core.designsystem.BsdcStatusBanner
import bd.info.bsdc.app.core.designsystem.BsdcTone
import bd.info.bsdc.app.core.model.AppLanguage
import kotlinx.coroutines.delay

/**
 * The feed's transient status: offline-cache notice and one-line feedback toast.
 *
 * # Why this is a class and not two `remember` vars in `FeedScreen`
 *
 * Fourteen different interactions write the feedback message - reacting, bookmarking,
 * voting in a poll, following, blocking, deleting, reporting, copying a link - and one
 * small strip above the list reads it. A composable recomposes when state it *reads*
 * changes, so while these lived as local variables in `FeedScreen`, the body read them to
 * draw the banners and every `feedbackBanner = ...` re-ran the whole body. That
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

    /** True while the list is showing rows served from the offline cache. */
    var fromCache: Boolean by mutableStateOf(false)
}

/** The strip's state, retained across recomposition and configuration-independent. */
@Composable
fun rememberFeedStatusState(): FeedStatusState = remember { FeedStatusState() }

/**
 * Offline-cache notice and feedback toast.
 *
 * Reads [FeedStatusState] and nothing else from the feed, so showing or hiding either
 * banner recomposes this strip only - never the post list underneath it.
 *
 * The old floating "N new posts" refresh pill is gone on purpose: feed updates arrive
 * through pagination and pull-to-refresh, and the pill's 25-second network poller spent
 * battery and requests to say what a refresh already shows.
 */
@Composable
fun FeedStatusStrip(
    state: FeedStatusState,
    language: AppLanguage,
    modifier: Modifier = Modifier,
) {
    val bn = language == AppLanguage.BN
    val message = state.message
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
    }
}
