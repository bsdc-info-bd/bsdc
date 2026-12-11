package bd.info.bsdc.app.feature.badge

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.History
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
import bd.info.bsdc.app.core.designsystem.BsdcStatusBanner
import bd.info.bsdc.app.core.designsystem.BsdcTone
import bd.info.bsdc.app.core.model.AppLanguage

/**
 * Every request this member has sent, newest first, with what became of it.
 *
 * The list carries no NID number and no document addresses: `badge_my_applications`
 * does not return them, because the member already has both and a screen that
 * repeated an identity number back would only create somewhere to lose it. A
 * rejection shows the reviewer's reason, which is the part a member can act on.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BadgeHistoryScreen(
    repository: BadgeRepository,
    viewerUid: String?,
    language: AppLanguage,
    onBack: () -> Unit,
    onSignInRequired: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val s = badgeStrings(language)
    val signedIn = !viewerUid.isNullOrBlank()

    var applications by remember { mutableStateOf<List<BadgeApplicationDto>>(emptyList()) }
    var loading by remember { mutableStateOf(false) }
    var errorMsg by remember { mutableStateOf<String?>(null) }
    var nonce by remember { mutableIntStateOf(0) }

    LaunchedEffect(viewerUid, nonce) {
        if (!signedIn) return@LaunchedEffect
        loading = true
        repository.fetchMyApplications()
            .onSuccess {
                applications = it
                errorMsg = null
            }
            .onFailure { errorMsg = it.message }
        loading = false
    }

    Scaffold(
        modifier = modifier,
        topBar = {
            TopAppBar(
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Icon(Icons.AutoMirrored.Rounded.ArrowBack, contentDescription = null)
                    }
                },
                title = { Text(s.historyTitle) },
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
                verticalArrangement = Arrangement.spacedBy(10.dp),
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

                if (!loading && applications.isEmpty() && errorMsg == null) {
                    item {
                        BsdcEmptyState(
                            icon = Icons.Rounded.History,
                            title = s.historyEmpty,
                            subtitle = s.historyEmptyBody,
                        )
                    }
                }

                items(applications, key = { it.id }) { application ->
                    ApplicationRow(application = application, language = language)
                }
            }
        }
    }
}

@Composable
private fun ApplicationRow(application: BadgeApplicationDto, language: AppLanguage) {
    val s = badgeStrings(language)
    val state = application.status
    val note = application.review_note.trim()

    BsdcCard(modifier = Modifier.fillMaxWidth()) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(14.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = BadgePolicy.applicationLabel(application, language),
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.SemiBold,
                )
                Text(
                    text = s.lifetimeValue(
                        application.months,
                        BadgePolicy.taka(application.amount_poisha, language),
                    ),
                    style = MaterialTheme.typography.bodySmall,
                )
                val submitted = BadgeFormLogic.dateLabel(application.created_at, language)
                if (submitted.isNotBlank()) {
                    Text(
                        text = s.requestedOn(submitted),
                        style = MaterialTheme.typography.bodySmall,
                    )
                }
                val from = BadgeFormLogic.dateLabel(application.active_from, language)
                val to = BadgeFormLogic.dateLabel(application.active_until, language)
                if (from.isNotBlank() && to.isNotBlank()) {
                    Text(
                        text = s.coverRange(from, to),
                        style = MaterialTheme.typography.bodySmall,
                    )
                }
                if (state == "rejected" && note.isNotBlank()) {
                    // The reason is the useful part of a refusal, and the server
                    // requires at least five characters of it for exactly that
                    // reason, so it is shown in full rather than summarised away.
                    Text(
                        text = "${s.noteFromReviewer}: $note",
                        style = MaterialTheme.typography.bodySmall,
                        modifier = Modifier.padding(top = 4.dp),
                    )
                }
            }
            BsdcBadge(
                label = when (state) {
                    "approved" -> s.stateApproved
                    "rejected" -> s.stateRejected
                    else -> s.statePending
                },
                tone = when (state) {
                    "approved" -> BsdcTone.OK
                    "rejected" -> BsdcTone.BAD
                    else -> BsdcTone.WARN
                },
            )
        }
    }
}
