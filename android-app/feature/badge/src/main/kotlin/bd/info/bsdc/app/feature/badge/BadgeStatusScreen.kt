package bd.info.bsdc.app.feature.badge

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.CalendarMonth
import androidx.compose.material.icons.rounded.History
import androidx.compose.material.icons.rounded.Payments
import androidx.compose.material.icons.rounded.Schedule
import androidx.compose.material.icons.rounded.VerifiedUser
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import bd.info.bsdc.app.core.designsystem.BsdcBadge
import bd.info.bsdc.app.core.designsystem.BsdcButton
import bd.info.bsdc.app.core.designsystem.BsdcCard
import bd.info.bsdc.app.core.designsystem.BsdcEmptyState
import bd.info.bsdc.app.core.designsystem.BsdcMetricTile
import bd.info.bsdc.app.core.designsystem.BsdcProgressRing3D
import bd.info.bsdc.app.core.designsystem.BsdcSectionHeader
import bd.info.bsdc.app.core.designsystem.BsdcStatusBanner
import bd.info.bsdc.app.core.designsystem.BsdcTone
import bd.info.bsdc.app.core.model.AppLanguage

/**
 * The state of one member's badge.
 *
 * Every judgement on this screen is the server's: `badge_my_status` answers
 * whether the badge is on, how many days are left and whether a renewal is due,
 * and [BadgePolicy] turns that into one of four states. Nothing here recomputes
 * an expiry from a cached flag, because a badge that outlived its payment on one
 * screen and not on another is exactly the disagreement the database helpers
 * exist to prevent.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BadgeStatusScreen(
    repository: BadgeRepository,
    viewerUid: String?,
    language: AppLanguage,
    onBack: () -> Unit,
    onRenew: () -> Unit,
    onSeeRequests: () -> Unit,
    onSignInRequired: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val s = badgeStrings(language)
    val signedIn = !viewerUid.isNullOrBlank()

    var status by remember { mutableStateOf<BadgeStatusDto?>(null) }
    var loading by remember { mutableStateOf(false) }
    var errorMsg by remember { mutableStateOf<String?>(null) }
    var nonce by remember { mutableIntStateOf(0) }

    LaunchedEffect(viewerUid, nonce) {
        if (!signedIn) return@LaunchedEffect
        loading = true
        repository.fetchMyStatus()
            .onSuccess {
                status = it
                errorMsg = null
            }
            .onFailure { errorMsg = it.message }
        loading = false
    }

    val state = BadgePolicy.stateOf(status)
    val covered = state == BadgePolicy.BadgeState.ACTIVE || state == BadgePolicy.BadgeState.RENEWAL_DUE
    val untilLabel = BadgeFormLogic.dateLabel(status?.verified_until, language)

    Scaffold(
        modifier = modifier,
        topBar = {
            TopAppBar(
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Icon(Icons.AutoMirrored.Rounded.ArrowBack, contentDescription = null)
                    }
                },
                title = { Text(s.statusTitle) },
            )
        },
    ) { padding ->
        if (!signedIn) {
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(padding)
                    .padding(24.dp),
                verticalArrangement = Arrangement.Center,
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                BsdcEmptyState(
                    icon = Icons.Rounded.VerifiedUser,
                    title = s.signInForStatus,
                    subtitle = s.signInForStatusBody,
                )
                BsdcButton(
                    label = s.signInToApply,
                    onClick = onSignInRequired,
                    modifier = Modifier.padding(top = 12.dp),
                )
            }
            return@Scaffold
        }

        PullToRefreshBox(
            isRefreshing = loading,
            onRefresh = { nonce++ },
            modifier = Modifier
                .fillMaxSize()
                .padding(padding),
        ) {
            LazyColumn(
                contentPadding = PaddingValues(16.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                errorMsg?.let { message ->
                    item {
                        BsdcStatusBanner(
                            title = s.loadFailed,
                            body = message,
                            tone = BsdcTone.BAD,
                            actionLabel = s.retry,
                            onAction = { nonce++ },
                        )
                    }
                }

                item {
                    BsdcCard(modifier = Modifier.fillMaxWidth()) {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(16.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            // The ring shows how much of the bought term has been
                            // used, which is the number that decides whether to
                            // renew now or next week. It is drawn from the two
                            // timestamps the server wrote, never from a client
                            // idea of when the term began.
                            BsdcProgressRing3D(
                                progress = BadgePolicy.coverUsedFraction(status).toFloat(),
                                label = if (covered && untilLabel.isNotBlank()) {
                                    s.daysLeft(status?.days_remaining ?: 0)
                                } else {
                                    null
                                },
                                accessibilityLabel = s.coverProgressLabel(untilLabel),
                            )
                            Column(modifier = Modifier.padding(start = 16.dp)) {
                                Text(
                                    text = when (state) {
                                        BadgePolicy.BadgeState.ACTIVE -> s.stateActiveTitle
                                        BadgePolicy.BadgeState.RENEWAL_DUE -> s.stateRenewalTitle
                                        BadgePolicy.BadgeState.EXPIRED -> s.stateExpiredTitle
                                        BadgePolicy.BadgeState.NONE -> s.stateNoneTitle
                                    },
                                    style = MaterialTheme.typography.titleMedium,
                                    fontWeight = FontWeight.Bold,
                                )
                                Text(
                                    text = when (state) {
                                        BadgePolicy.BadgeState.ACTIVE -> s.stateActiveBody(untilLabel)
                                        BadgePolicy.BadgeState.RENEWAL_DUE -> s.stateRenewalBody(untilLabel)
                                        BadgePolicy.BadgeState.EXPIRED -> s.stateExpiredBody(untilLabel)
                                        BadgePolicy.BadgeState.NONE -> s.stateNoneBody
                                    },
                                    style = MaterialTheme.typography.bodyMedium,
                                    modifier = Modifier.padding(top = 4.dp),
                                )
                                Row(modifier = Modifier.padding(top = 8.dp)) {
                                    // A state word, not a repeat of the heading
                                    // above it and not a call to action: the
                                    // button that renews is further down.
                                    BsdcBadge(
                                        label = when (state) {
                                            BadgePolicy.BadgeState.ACTIVE -> s.badgeWord
                                            BadgePolicy.BadgeState.RENEWAL_DUE -> s.stateBadgeRenewalDue
                                            BadgePolicy.BadgeState.EXPIRED -> s.stateBadgeExpired
                                            BadgePolicy.BadgeState.NONE -> s.stateBadgeNone
                                        },
                                        tone = when (state) {
                                            BadgePolicy.BadgeState.ACTIVE -> BsdcTone.OK
                                            BadgePolicy.BadgeState.RENEWAL_DUE -> BsdcTone.WARN
                                            BadgePolicy.BadgeState.EXPIRED -> BsdcTone.BAD
                                            BadgePolicy.BadgeState.NONE -> BsdcTone.NEUTRAL
                                        },
                                    )
                                }
                            }
                        }
                    }
                }

                if (status?.has_pending_request == true) {
                    item {
                        BsdcStatusBanner(
                            title = s.pendingReview,
                            body = s.pendingBody,
                            tone = BsdcTone.INFO,
                            actionLabel = s.seeRequestsCta,
                            onAction = onSeeRequests,
                        )
                    }
                }

                item {
                    BsdcSectionHeader(title = s.lifetimeLabel)
                }
                item {
                    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        BsdcMetricTile(
                            label = s.lifetimeLabel,
                            value = s.lifetimeValue(
                                status?.lifetime_months ?: 0,
                                BadgePolicy.taka(status?.lifetime_poisha ?: 0L, language),
                            ),
                            icon = Icons.Rounded.Payments,
                            tone = BsdcTone.NEUTRAL,
                        )
                        // The date, where the ring carries the day count: two
                        // different facts rather than one fact said twice.
                        BsdcMetricTile(
                            label = s.timeLeftLabel,
                            value = untilLabel.ifBlank { "—" },
                            icon = Icons.Rounded.CalendarMonth,
                            tone = when {
                                !covered -> BsdcTone.NEUTRAL
                                BadgePolicy.urgencyOf(status?.days_remaining ?: 0) ==
                                    BadgePolicy.Urgency.URGENT -> BsdcTone.BAD
                                BadgePolicy.urgencyOf(status?.days_remaining ?: 0) ==
                                    BadgePolicy.Urgency.SOON -> BsdcTone.WARN
                                else -> BsdcTone.OK
                            },
                        )
                    }
                }

                item {
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        BsdcButton(
                            label = s.renewCta,
                            onClick = onRenew,
                            modifier = Modifier.weight(1f),
                            leadingIcon = Icons.Rounded.Schedule,
                        )
                        BsdcButton(
                            label = s.seeRequestsCta,
                            onClick = onSeeRequests,
                            secondary = true,
                            modifier = Modifier.weight(1f),
                            leadingIcon = Icons.Rounded.History,
                        )
                    }
                }
            }
        }
    }
}
