package bd.info.bsdc.app.feature.discover

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.ChatBubbleOutline
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Description
import androidx.compose.material.icons.rounded.WorkOutline
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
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
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import bd.info.bsdc.app.core.designsystem.BsdcBadge
import bd.info.bsdc.app.core.designsystem.BsdcButton
import bd.info.bsdc.app.core.designsystem.BsdcEmptyState
import bd.info.bsdc.app.core.designsystem.BsdcProgressRing3D
import bd.info.bsdc.app.core.designsystem.BsdcSpatialCard3D
import bd.info.bsdc.app.core.designsystem.BsdcStatusBanner
import bd.info.bsdc.app.core.designsystem.BsdcThemeTokens
import bd.info.bsdc.app.core.designsystem.BsdcTone
import bd.info.bsdc.app.core.media.BsdcAvatar
import bd.info.bsdc.app.core.model.AppLanguage
import coil3.ImageLoader
import kotlinx.coroutines.launch

/**
 * Dedicated `/jobs/:slug/applications` employer review queue screen backed by
 * `job_application_queue` & `decide_application`, with 3D skill-match ring,
 * status filters, resume/portfolio links, and 1-tap message applicant.
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun JobApplicationsScreen(
    jobSlug: String,
    repository: DiscoverRepository,
    imageLoader: ImageLoader,
    language: AppLanguage,
    onBack: () -> Unit,
    onOpenProfile: (String) -> Unit,
    onOpenExternal: (String) -> Unit,
    onMessageUser: ((String) -> Unit)? = null,
    modifier: Modifier = Modifier,
) {
    val bn = language == AppLanguage.BN
    val tokens = BsdcThemeTokens.colors
    val scope = rememberCoroutineScope()
    var job by remember(jobSlug) { mutableStateOf<JobDetailDto?>(null) }
    var applications by remember(jobSlug) { mutableStateOf<List<JobApplicationDto>>(emptyList()) }
    var filter by remember { mutableStateOf("all") }
    var loading by remember { mutableStateOf(true) }
    var errorMsg by remember { mutableStateOf<String?>(null) }
    var busyId by remember { mutableStateOf<String?>(null) }
    var nonce by remember { mutableIntStateOf(0) }

    LaunchedEffect(jobSlug, nonce) {
        loading = true
        repository.fetchJobDetail(jobSlug)
            .onSuccess { loaded ->
                job = loaded
                if (loaded != null) {
                    repository.fetchJobApplications(loaded.id)
                        .onSuccess { list ->
                            applications = list
                            errorMsg = null
                        }
                        .onFailure { err -> errorMsg = err.message }
                } else {
                    errorMsg = if (bn) "চাকরিটি পাওয়া যায়নি।" else "Job not found."
                }
            }
            .onFailure { err -> errorMsg = err.message }
        loading = false
    }

    val requiredSkills = remember(job) {
        job?.skills.orEmpty().map { it.trim().lowercase() }.filter { it.isNotEmpty() }.toSet()
    }
    val visible = remember(applications, filter) {
        if (filter == "all") applications
        else applications.filter { it.status.equals(filter, ignoreCase = true) }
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
                title = {
                    Column {
                        Text(
                            text = if (bn) "আবেদন পর্যালোচনা" else "Application Queue",
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        job?.title?.takeIf { it.isNotBlank() }?.let { t ->
                            Text(
                                text = t,
                                style = MaterialTheme.typography.labelSmall,
                                color = tokens.mutedText,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                },
            )
        },
    ) { padding ->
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
                item {
                    LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        val tabs = listOf("all", "submitted", "reviewing", "shortlisted", "hired", "rejected")
                        items(tabs) { key ->
                            FilterChip(
                                selected = filter == key,
                                onClick = { filter = key },
                                label = {
                                    Text(if (key == "all") (if (bn) "সব (${applications.size})" else "All (${applications.size})") else key)
                                },
                            )
                        }
                    }
                }
                errorMsg?.let { msg ->
                    item {
                        BsdcStatusBanner(
                            title = if (bn) "সমস্যা হয়েছে" else "Could not load queue",
                            body = msg,
                            tone = BsdcTone.BAD,
                        )
                    }
                }
                if (!loading && visible.isEmpty()) {
                    item {
                        BsdcEmptyState(
                            icon = Icons.Rounded.WorkOutline,
                            title = if (bn) "কোনো আবেদন নেই" else "No applications in this queue",
                            subtitle = if (bn) "নতুন আবেদন এলে এখানে দেখা যাবে।" else "Candidate submissions will appear here.",
                        )
                    }
                }
                items(visible, key = { it.id }) { app ->
                    val name = app.applicantName.ifBlank { app.displayName.orEmpty().ifBlank { "Member" } }
                    val candidateSkills = app.skills.map { it.trim().lowercase() }.filter { it.isNotEmpty() }.toSet()
                    val matchFraction = if (requiredSkills.isEmpty()) {
                        1f
                    } else {
                        requiredSkills.intersect(candidateSkills).size.toFloat() / requiredSkills.size.toFloat()
                    }
                    val matchPct = (matchFraction * 100).toInt().coerceIn(0, 100)

                    BsdcSpatialCard3D(modifier = Modifier.fillMaxWidth()) {
                        Column(
                            modifier = Modifier.padding(14.dp),
                            verticalArrangement = Arrangement.spacedBy(10.dp),
                        ) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(10.dp),
                            ) {
                                BsdcAvatar(
                                    avatarUrl = app.avatarUrl.orEmpty(),
                                    displayName = name,
                                    imageLoader = imageLoader,
                                    size = 42.dp,
                                )
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(
                                        text = name,
                                        style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold),
                                    )
                                    app.username?.takeIf { it.isNotBlank() }?.let { handle ->
                                        Text(
                                            text = "@$handle",
                                            style = MaterialTheme.typography.bodySmall,
                                            color = tokens.mutedText,
                                        )
                                    }
                                    BsdcBadge(label = app.status, tone = BsdcTone.INFO)
                                }
                                if (requiredSkills.isNotEmpty()) {
                                    BsdcProgressRing3D(
                                        progress = matchFraction,
                                        size = 46.dp,
                                        label = "$matchPct%",
                                    )
                                }
                            }

                            if (app.coverLetter.isNotBlank()) {
                                Text(
                                    text = app.coverLetter,
                                    style = MaterialTheme.typography.bodySmall,
                                    maxLines = 5,
                                    overflow = TextOverflow.Ellipsis,
                                )
                            }

                            FlowRow(
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                                verticalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                app.username?.takeIf { it.isNotBlank() }?.let { handle ->
                                    BsdcButton(
                                        label = if (bn) "প্রোফাইল" else "Profile",
                                        secondary = true,
                                        onClick = { onOpenProfile(handle) },
                                    )
                                }
                                val resume = DiscoverSearchEngine.safeHttpUrlOrEmpty(app.resumeUrl)
                                if (resume.isNotBlank()) {
                                    BsdcButton(
                                        label = if (bn) "রিজিউমি" else "Resume",
                                        leadingIcon = Icons.Rounded.Description,
                                        secondary = true,
                                        onClick = { onOpenExternal(resume) },
                                    )
                                }
                                val portfolio = DiscoverSearchEngine.safeHttpUrlOrEmpty(app.portfolioUrl)
                                if (portfolio.isNotBlank()) {
                                    BsdcButton(
                                        label = if (bn) "পোর্টফোলিও" else "Portfolio",
                                        secondary = true,
                                        onClick = { onOpenExternal(portfolio) },
                                    )
                                }
                                if (onMessageUser != null && app.applicantUid.isNotBlank()) {
                                    BsdcButton(
                                        label = if (bn) "মেসেজ" else "Message",
                                        leadingIcon = Icons.Rounded.ChatBubbleOutline,
                                        secondary = true,
                                        onClick = { onMessageUser(app.applicantUid) },
                                    )
                                }
                            }

                            FlowRow(
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                                verticalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                listOf(
                                    "reviewing" to (if (bn) "পর্যালোচনা" else "Reviewing"),
                                    "shortlisted" to (if (bn) "শর্টলিস্ট" else "Shortlist"),
                                    "hired" to (if (bn) "নিয়োগ" else "Hire"),
                                    "rejected" to (if (bn) "প্রত্যাখ্যান" else "Reject"),
                                ).forEach { (nextStatus, label) ->
                                    val isCurrent = app.status.equals(nextStatus, ignoreCase = true)
                                    BsdcButton(
                                        label = label,
                                        secondary = nextStatus != "shortlisted" && nextStatus != "hired",
                                        enabled = !isCurrent && busyId != app.id,
                                        busy = busyId == app.id && isCurrent,
                                        leadingIcon = if (nextStatus == "hired") Icons.Rounded.CheckCircle else if (nextStatus == "rejected") Icons.Rounded.Close else null,
                                        onClick = {
                                            busyId = app.id
                                            scope.launch {
                                                repository.decideApplication(app.id, nextStatus)
                                                    .onSuccess {
                                                        applications = applications.map { row ->
                                                            if (row.id == app.id) row.copy(status = nextStatus) else row
                                                        }
                                                    }
                                                    .onFailure { err -> errorMsg = err.message }
                                                busyId = null
                                            }
                                        },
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

/**
 * Dedicated `/freelance/:slug/proposals` client review queue screen backed by
 * `gig_proposal_queue` & `decide_gig_proposal`.
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun GigProposalsScreen(
    gigSlug: String,
    repository: DiscoverRepository,
    imageLoader: ImageLoader,
    language: AppLanguage,
    onBack: () -> Unit,
    onOpenProfile: (String) -> Unit,
    onMessageUser: ((String) -> Unit)? = null,
    modifier: Modifier = Modifier,
) {
    val bn = language == AppLanguage.BN
    val tokens = BsdcThemeTokens.colors
    val scope = rememberCoroutineScope()
    var gig by remember(gigSlug) { mutableStateOf<GigDto?>(null) }
    var proposals by remember(gigSlug) { mutableStateOf<List<GigProposalDto>>(emptyList()) }
    var filter by remember { mutableStateOf("all") }
    var loading by remember { mutableStateOf(true) }
    var errorMsg by remember { mutableStateOf<String?>(null) }
    var busyId by remember { mutableStateOf<String?>(null) }
    var nonce by remember { mutableIntStateOf(0) }

    LaunchedEffect(gigSlug, nonce) {
        loading = true
        repository.fetchGigDetail(gigSlug)
            .onSuccess { loaded ->
                gig = loaded
                if (loaded != null) {
                    repository.fetchGigProposalsForClient(loaded.id)
                        .onSuccess { list ->
                            proposals = list
                            errorMsg = null
                        }
                        .onFailure { err -> errorMsg = err.message }
                } else {
                    errorMsg = if (bn) "গিগটি পাওয়া যায়নি।" else "Gig not found."
                }
            }
            .onFailure { err -> errorMsg = err.message }
        loading = false
    }

    val visible = remember(proposals, filter) {
        if (filter == "all") proposals
        else proposals.filter { it.status.equals(filter, ignoreCase = true) }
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
                title = {
                    Column {
                        Text(if (bn) "প্রস্তাব পর্যালোচনা" else "Proposal Queue")
                        gig?.title?.takeIf { it.isNotBlank() }?.let { t ->
                            Text(
                                text = t,
                                style = MaterialTheme.typography.labelSmall,
                                color = tokens.mutedText,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                },
            )
        },
    ) { padding ->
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
                item {
                    LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        val tabs = listOf("all", "submitted", "shortlisted", "accepted", "rejected")
                        items(tabs) { key ->
                            FilterChip(
                                selected = filter == key,
                                onClick = { filter = key },
                                label = {
                                    Text(if (key == "all") (if (bn) "সব (${proposals.size})" else "All (${proposals.size})") else key)
                                },
                            )
                        }
                    }
                }
                errorMsg?.let { msg ->
                    item {
                        BsdcStatusBanner(
                            title = if (bn) "সমস্যা হয়েছে" else "Could not load proposals",
                            body = msg,
                            tone = BsdcTone.BAD,
                        )
                    }
                }
                if (!loading && visible.isEmpty()) {
                    item {
                        BsdcEmptyState(
                            icon = Icons.Rounded.WorkOutline,
                            title = if (bn) "কোনো প্রস্তাব নেই" else "No proposals yet",
                            subtitle = if (bn) "ফ্রিল্যান্সারদের প্রস্তাব এখানে জমা হবে।" else "Freelancer bids will appear here.",
                        )
                    }
                }
                items(visible, key = { it.id }) { p ->
                    val person = p.freelancer
                    val name = person.displayName.orEmpty().ifBlank { person.username.orEmpty().ifBlank { "Freelancer" } }
                    BsdcSpatialCard3D(modifier = Modifier.fillMaxWidth()) {
                        Column(
                            modifier = Modifier.padding(14.dp),
                            verticalArrangement = Arrangement.spacedBy(10.dp),
                        ) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(10.dp),
                            ) {
                                BsdcAvatar(
                                    avatarUrl = person.avatarUrl.orEmpty(),
                                    displayName = name,
                                    imageLoader = imageLoader,
                                    size = 42.dp,
                                )
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(
                                        text = name,
                                        style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold),
                                    )
                                    Text(
                                        text = "BDT ${p.bidAmount} · ${p.deliveryDays}d",
                                        style = MaterialTheme.typography.labelMedium,
                                        color = tokens.brandStrong,
                                    )
                                }
                                BsdcBadge(label = p.status, tone = BsdcTone.INFO)
                            }
                            if (p.pitch.isNotBlank()) {
                                Text(text = p.pitch, style = MaterialTheme.typography.bodySmall)
                            }
                            FlowRow(
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                                verticalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                person.username?.takeIf { it.isNotBlank() }?.let { handle ->
                                    BsdcButton(
                                        label = if (bn) "প্রোফাইল" else "Profile",
                                        secondary = true,
                                        onClick = { onOpenProfile(handle) },
                                    )
                                }
                                if (onMessageUser != null && p.freelancerUid.isNotBlank()) {
                                    BsdcButton(
                                        label = if (bn) "মেসেজ" else "Message",
                                        leadingIcon = Icons.Rounded.ChatBubbleOutline,
                                        secondary = true,
                                        onClick = { onMessageUser(p.freelancerUid) },
                                    )
                                }
                                listOf(
                                    "shortlisted" to (if (bn) "শর্টলিস্ট" else "Shortlist"),
                                    "accepted" to (if (bn) "গ্রহণ" else "Accept"),
                                    "rejected" to (if (bn) "প্রত্যাখ্যান" else "Reject"),
                                ).forEach { (nextStatus, label) ->
                                    val isCurrent = p.status.equals(nextStatus, ignoreCase = true)
                                    BsdcButton(
                                        label = label,
                                        secondary = nextStatus != "accepted",
                                        enabled = !isCurrent && busyId != p.id,
                                        onClick = {
                                            busyId = p.id
                                            scope.launch {
                                                repository.decideGigProposal(p.id, nextStatus)
                                                    .onSuccess {
                                                        proposals = proposals.map { row ->
                                                            if (row.id == p.id) row.copy(status = nextStatus) else row
                                                        }
                                                    }
                                                    .onFailure { err -> errorMsg = err.message }
                                                busyId = null
                                            }
                                        },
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
