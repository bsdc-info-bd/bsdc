package bd.info.bsdc.app.feature.discover

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.BookmarkRemove
import androidx.compose.material.icons.rounded.Undo
import androidx.compose.material.icons.rounded.WorkOutline
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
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
import bd.info.bsdc.app.core.designsystem.BsdcCard
import bd.info.bsdc.app.core.designsystem.BsdcEmptyState
import bd.info.bsdc.app.core.designsystem.BsdcSpatialCard3D
import bd.info.bsdc.app.core.designsystem.BsdcStatusBanner
import bd.info.bsdc.app.core.designsystem.BsdcThemeTokens
import bd.info.bsdc.app.core.designsystem.BsdcTone
import bd.info.bsdc.app.core.model.AppLanguage
import kotlinx.coroutines.launch

private val APPLICATION_TIMELINE_STEPS = listOf("submitted", "reviewing", "shortlisted", "hired")

private fun applicationTone(status: String): BsdcTone = when (status.lowercase()) {
    "submitted" -> BsdcTone.INFO
    "reviewing" -> BsdcTone.WARN
    "shortlisted", "hired" -> BsdcTone.OK
    "rejected" -> BsdcTone.BAD
    else -> BsdcTone.NEUTRAL
}

private fun applicationLabel(status: String, bn: Boolean): String = when (status.lowercase()) {
    "submitted" -> if (bn) "জমা দেওয়া" else "Submitted"
    "reviewing" -> if (bn) "পর্যালোচনাধীন" else "Reviewing"
    "shortlisted" -> if (bn) "শর্টলিস্টেড" else "Shortlisted"
    "hired" -> if (bn) "নিয়োগপ্রাপ্ত" else "Hired"
    "rejected" -> if (bn) "প্রত্যাখ্যাত" else "Rejected"
    "withdrawn" -> if (bn) "প্রত্যাহারকৃত" else "Withdrawn"
    else -> status
}

/**
 * Dedicated `/jobs/my-applications` screen wiring [DiscoverRepository.fetchMyApplications]
 * (`my_job_applications` RPC) and [DiscoverRepository.withdrawApplication] (`withdraw_application` RPC)
 * with status timeline badges, employer feedback notes, and withdrawal confirmation modal.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MyJobApplicationsScreen(
    viewerUid: String?,
    repository: DiscoverRepository,
    language: AppLanguage,
    onBack: () -> Unit,
    onOpenJob: (String) -> Unit,
    onSignInRequired: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val bn = language == AppLanguage.BN
    val tokens = BsdcThemeTokens.colors
    val scope = rememberCoroutineScope()
    var rows by remember { mutableStateOf<List<MyJobApplicationRowDto>>(emptyList()) }
    var loading by remember { mutableStateOf(false) }
    var errorMsg by remember { mutableStateOf<String?>(null) }
    var pendingWithdraw by remember { mutableStateOf<MyJobApplicationRowDto?>(null) }
    var statusFilter by remember { mutableStateOf("all") }
    var nonce by remember { mutableIntStateOf(0) }

    LaunchedEffect(viewerUid, nonce) {
        if (viewerUid.isNullOrBlank()) return@LaunchedEffect
        loading = true
        repository.fetchMyApplications(viewerUid)
            .onSuccess { list ->
                rows = list
                errorMsg = null
            }
            .onFailure { err -> errorMsg = err.message }
        loading = false
    }

    val visible = remember(rows, statusFilter) {
        if (statusFilter == "all") rows
        else rows.filter { it.status.equals(statusFilter, ignoreCase = true) }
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
                title = { Text(if (bn) "আমার চাকরির আবেদন" else "My Job Applications") },
            )
        },
    ) { padding ->
        if (viewerUid.isNullOrBlank()) {
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(padding)
                    .padding(24.dp),
                verticalArrangement = Arrangement.Center,
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                BsdcEmptyState(
                    icon = Icons.Rounded.WorkOutline,
                    title = if (bn) "সাইন ইন প্রয়োজন" else "Sign in required",
                    subtitle = if (bn) "আপনার আবেদনগুলো দেখতে সাইন ইন করুন।" else "Sign in to track and manage your job applications.",
                )
                Spacer(Modifier.height(12.dp))
                BsdcButton(label = if (bn) "সাইন ইন" else "Sign in", onClick = onSignInRequired)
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
                item {
                    LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        val filters = listOf("all", "submitted", "reviewing", "shortlisted", "hired", "rejected", "withdrawn")
                        items(filters) { key ->
                            FilterChip(
                                selected = statusFilter == key,
                                onClick = { statusFilter = key },
                                label = {
                                    Text(if (key == "all") (if (bn) "সব (${rows.size})" else "All (${rows.size})") else applicationLabel(key, bn))
                                },
                            )
                        }
                    }
                }
                errorMsg?.let { msg ->
                    item {
                        BsdcStatusBanner(
                            title = if (bn) "লোড ব্যর্থ" else "Could not load",
                            body = msg,
                            tone = BsdcTone.BAD,
                        )
                    }
                }
                if (!loading && visible.isEmpty()) {
                    item {
                        BsdcEmptyState(
                            icon = Icons.Rounded.WorkOutline,
                            title = if (bn) "কোনো আবেদন নেই" else "No applications yet",
                            subtitle = if (bn) "চাকরি বোর্ড থেকে পছন্দের পদে আবেদন করুন।" else "Applications you submit on Web or Android appear here.",
                        )
                    }
                }
                items(visible, key = { it.id }) { app ->
                    val canWithdraw = app.status.lowercase() in setOf("submitted", "reviewing", "shortlisted")
                    val currentStep = APPLICATION_TIMELINE_STEPS.indexOf(app.status.lowercase())

                    BsdcSpatialCard3D(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable(enabled = app.jobSlug.isNotBlank()) { onOpenJob(app.jobSlug) },
                    ) {
                        Column(
                            modifier = Modifier.padding(14.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.Top,
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(
                                        text = app.jobTitle.ifBlank { app.jobSlug },
                                        style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold),
                                        maxLines = 2,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                    if (app.company.isNotBlank()) {
                                        Text(
                                            text = app.company,
                                            style = MaterialTheme.typography.bodySmall,
                                            color = tokens.mutedText,
                                        )
                                    }
                                }
                                BsdcBadge(
                                    label = applicationLabel(app.status, bn),
                                    tone = applicationTone(app.status),
                                )
                            }

                            if (currentStep >= 0) {
                                LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                    items(APPLICATION_TIMELINE_STEPS.indices.toList()) { idx ->
                                        val stepKey = APPLICATION_TIMELINE_STEPS[idx]
                                        BsdcBadge(
                                            label = applicationLabel(stepKey, bn),
                                            tone = if (idx <= currentStep) BsdcTone.OK else BsdcTone.NEUTRAL,
                                        )
                                    }
                                }
                            }

                            app.rejectionReason?.takeIf { it.isNotBlank() }?.let { note ->
                                BsdcStatusBanner(
                                    title = if (bn) "নিয়োগকর্তার নোট" else "Employer feedback",
                                    body = note,
                                    tone = BsdcTone.INFO,
                                )
                            }

                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text(
                                    text = app.createdAt?.take(10).orEmpty(),
                                    style = MaterialTheme.typography.labelSmall,
                                    color = tokens.mutedText,
                                )
                                if (canWithdraw) {
                                    BsdcButton(
                                        label = if (bn) "প্রত্যাহার" else "Withdraw",
                                        leadingIcon = Icons.Rounded.Undo,
                                        secondary = true,
                                        onClick = { pendingWithdraw = app },
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    pendingWithdraw?.let { target ->
        AlertDialog(
            onDismissRequest = { pendingWithdraw = null },
            title = { Text(if (bn) "আবেদন প্রত্যাহার করবেন?" else "Withdraw application?") },
            text = {
                Text(
                    if (bn) "“${target.jobTitle}” পদের জন্য আপনার আবেদন প্রত্যাহার করা হবে।"
                    else "Your application for \"${target.jobTitle}\" will be marked as withdrawn.",
                )
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        pendingWithdraw = null
                        scope.launch {
                            repository.withdrawApplication(target.id)
                                .onSuccess {
                                    rows = rows.map { r ->
                                        if (r.id == target.id) r.copy(status = "withdrawn") else r
                                    }
                                }
                                .onFailure { err -> errorMsg = err.message }
                        }
                    },
                ) {
                    Text(
                        if (bn) "নিশ্চিত করুন" else "Withdraw",
                        color = MaterialTheme.colorScheme.error,
                    )
                }
            },
            dismissButton = {
                TextButton(onClick = { pendingWithdraw = null }) {
                    Text(if (bn) "বাতিল" else "Cancel")
                }
            },
        )
    }
}

/**
 * Dedicated `/saved` screen displaying cross-platform synced saved Jobs, Gigs, Events,
 * and Projects powered by `my_saved_opportunities` & `toggle_saved_opportunity` (migration 0206).
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SavedOpportunitiesScreen(
    viewerUid: String?,
    repository: DiscoverRepository,
    language: AppLanguage,
    onBack: () -> Unit,
    onSignInRequired: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val bn = language == AppLanguage.BN
    val tokens = BsdcThemeTokens.colors
    val scope = rememberCoroutineScope()
    var kind by remember { mutableStateOf<String?>(null) }
    var items by remember { mutableStateOf<List<SavedOpportunityDto>>(emptyList()) }
    var loading by remember { mutableStateOf(false) }
    var errorMsg by remember { mutableStateOf<String?>(null) }
    var nonce by remember { mutableIntStateOf(0) }

    LaunchedEffect(viewerUid, kind, nonce) {
        if (viewerUid.isNullOrBlank()) return@LaunchedEffect
        loading = true
        repository.fetchMySavedOpportunities(kind = kind)
            .onSuccess {
                items = it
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
                title = { Text(if (bn) "সংরক্ষিত সুযোগসমূহ" else "Saved Opportunities") },
            )
        },
    ) { padding ->
        if (viewerUid.isNullOrBlank()) {
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(padding)
                    .padding(24.dp),
                verticalArrangement = Arrangement.Center,
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                BsdcEmptyState(
                    icon = Icons.Rounded.BookmarkRemove,
                    title = if (bn) "সাইন ইন প্রয়োজন" else "Sign in required",
                    subtitle = if (bn) "সংরক্ষিত চাকরি, গিগ, ইভেন্ট ও প্রজেক্ট দেখতে সাইন ইন করুন।" else "Sign in to view your synced saved items across Web and Android.",
                )
                Spacer(Modifier.height(12.dp))
                BsdcButton(label = if (bn) "সাইন ইন" else "Sign in", onClick = onSignInRequired)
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
                item {
                    LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        val tabs = listOf(null to (if (bn) "সব" else "All"), "job" to "Jobs", "gig" to "Gigs", "event" to "Events", "project" to "Projects")
                        items(tabs) { (key, label) ->
                            FilterChip(
                                selected = kind == key,
                                onClick = { kind = key },
                                label = { Text(label) },
                            )
                        }
                    }
                }
                errorMsg?.let { msg ->
                    item {
                        BsdcStatusBanner(
                            title = if (bn) "লোড ব্যর্থ" else "Could not load",
                            body = msg,
                            tone = BsdcTone.BAD,
                        )
                    }
                }
                if (!loading && items.isEmpty()) {
                    item {
                        BsdcEmptyState(
                            icon = Icons.Rounded.BookmarkRemove,
                            title = if (bn) "কিছু সংরক্ষিত নেই" else "No saved opportunities",
                            subtitle = if (bn) "ওয়েব বা অ্যাপে সংরক্ষিত সব চাকরি, গিগ ও ইভেন্ট এখানে সিঙ্ক থাকে।" else "Items you save on Web or Android automatically sync here.",
                        )
                    }
                }
                items(items, key = { it.id }) { row ->
                    BsdcCard(modifier = Modifier.fillMaxWidth()) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween,
                        ) {
                            Column(
                                modifier = Modifier.weight(1f),
                                verticalArrangement = Arrangement.spacedBy(4.dp),
                            ) {
                                BsdcBadge(label = row.kind.uppercase(), tone = BsdcTone.OK)
                                if (row.note.isNotBlank()) {
                                    Text(text = row.note, style = MaterialTheme.typography.bodySmall)
                                }
                                Text(
                                    text = "${row.targetId.take(8)} · ${row.createdAt.take(10)}",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = tokens.mutedText,
                                )
                            }
                            IconButton(
                                onClick = {
                                    scope.launch {
                                        repository.toggleSavedOpportunity(row.kind, row.targetId)
                                            .onSuccess { saved ->
                                                if (!saved) items = items.filterNot { it.id == row.id }
                                            }
                                            .onFailure { err -> errorMsg = err.message }
                                    }
                                },
                            ) {
                                Icon(
                                    Icons.Rounded.BookmarkRemove,
                                    contentDescription = if (bn) "সরান" else "Remove",
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}
