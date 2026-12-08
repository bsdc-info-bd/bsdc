package bd.info.bsdc.app.feature.notifications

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
import androidx.compose.material.icons.rounded.GppBad
import androidx.compose.material.icons.rounded.Logout
import androidx.compose.material.icons.rounded.OpenInNew
import androidx.compose.material.icons.rounded.VerifiedUser
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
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
import bd.info.bsdc.app.core.designsystem.BsdcProgressRing3D
import bd.info.bsdc.app.core.designsystem.BsdcStatusBanner
import bd.info.bsdc.app.core.designsystem.BsdcThemeTokens
import bd.info.bsdc.app.core.designsystem.BsdcTone
import bd.info.bsdc.app.core.model.AppLanguage
import bd.info.bsdc.app.core.network.BsdcPlatformApi
import bd.info.bsdc.app.core.network.MyModerationCaseDto

/**
 * Member Moderation Standing, History & Case Receipt screen (`/moderation` and
 * `/moderation/:date/:id`) backed by `my_moderation_history` and `my_moderation_case` RPCs.
 * Replaces the old redirect to `NotificationsScreen`.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun UserModerationScreen(
    platformApi: BsdcPlatformApi,
    signedIn: Boolean,
    language: AppLanguage,
    initialUtcDate: String? = null,
    initialReportId: String? = null,
    onBack: () -> Unit,
    onSignInRequired: () -> Unit,
    onOpenExternal: (String) -> Unit,
) {
    val bn = language == AppLanguage.BN
    val colors = BsdcThemeTokens.colors
    var loading by remember { mutableStateOf(true) }
    var errorMsg by remember { mutableStateOf<String?>(null) }
    var cases by remember { mutableStateOf<List<MyModerationCaseDto>>(emptyList()) }
    var focusedCase by remember(initialReportId, initialUtcDate) {
        mutableStateOf<MyModerationCaseDto?>(null)
    }

    LaunchedEffect(signedIn, initialReportId, initialUtcDate) {
        if (!signedIn) {
            loading = false
            return@LaunchedEffect
        }
        loading = true
        errorMsg = null
        if (!initialReportId.isNullOrBlank() && !initialUtcDate.isNullOrBlank()) {
            platformApi.fetchMyModerationCase(initialReportId, initialUtcDate)
                .onSuccess { focusedCase = it }
                .onFailure { errorMsg = it.message }
        }
        platformApi.fetchMyModerationHistory(limit = 60)
            .onSuccess { cases = it }
            .onFailure { err -> if (errorMsg == null) errorMsg = err.message }
        loading = false
    }

    val activePenalties = cases.count {
        it.eventType == "subject" && it.action in setOf("warn", "hide_content", "suspend_account", "ban_account")
    }
    val standingScore = (1f - (activePenalties * 0.2f)).coerceIn(0.1f, 1f)
    val standingPct = (standingScore * 100).toInt()

    Scaffold(
        topBar = {
            TopAppBar(
                title = {
                    Text(
                        text = if (bn) "মডারেশন ও স্ট্যান্ডিং" else "Moderation & Standing",
                        fontWeight = FontWeight.Bold,
                    )
                },
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Icon(Icons.AutoMirrored.Rounded.ArrowBack, contentDescription = if (bn) "ফিরে যান" else "Back")
                    }
                },
            )
        },
    ) { innerPadding ->
        if (!signedIn) {
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(innerPadding)
                    .padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                BsdcEmptyState(
                    icon = Icons.Rounded.VerifiedUser,
                    title = if (bn) "সাইন ইন প্রয়োজন" else "Sign in required",
                    subtitle = if (bn) "আপনার মডারেশন ইতিহাস ও রসিদ দেখতে সাইন ইন করুন।" else "Sign in to view your account standing and moderation receipts.",
                )
                BsdcButton(label = if (bn) "সাইন ইন" else "Sign in", onClick = onSignInRequired)
            }
            return@Scaffold
        }

        LazyColumn(
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding),
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            item {
                BsdcCard {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(14.dp),
                        horizontalArrangement = Arrangement.spacedBy(14.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        BsdcProgressRing3D(
                            progress = standingScore,
                            size = 64.dp,
                            label = "$standingPct%",
                        )
                        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Text(
                                text = if (activePenalties == 0) {
                                    if (bn) "উত্তম স্ট্যান্ডিং" else "Good standing"
                                } else {
                                    if (bn) "সক্রিয় সিদ্ধান্ত: $activePenalties" else "$activePenalties recorded action(s)"
                                },
                                style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold),
                            )
                            Text(
                                text = if (bn) "সব মডারেশন সিদ্ধান্তে অপরিবর্তনীয় রসিদ আইডি থাকে।" else "Every moderation action carries an immutable receipt ID.",
                                style = MaterialTheme.typography.bodySmall,
                                color = colors.mutedText,
                            )
                        }
                    }
                }
            }

            errorMsg?.let { err ->
                item {
                    BsdcStatusBanner(
                        title = if (bn) "তথ্য লোড হয়নি" else "Could not load records",
                        body = err,
                        tone = BsdcTone.BAD,
                    )
                }
            }

            focusedCase?.let { c ->
                item {
                    ModerationCaseCard(item = c, bn = bn, highlighted = true, onAppeal = {
                        onOpenExternal("https://bsdc.info.bd/contact?case=${c.id}")
                    })
                }
            }

            if (!loading && cases.isEmpty() && focusedCase == null) {
                item {
                    BsdcEmptyState(
                        icon = Icons.Rounded.VerifiedUser,
                        title = if (bn) "কোনো মডারেশন রেকর্ড নেই" else "Clean record",
                        subtitle = if (bn) "আপনার অ্যাকাউন্টে কোনো সতর্কতা, রিপোর্ট বা নিষেধাজ্ঞা নেই।" else "No warnings, strikes, or reports are recorded on your account.",
                    )
                }
            } else {
                items(cases, key = { it.id }) { row ->
                    ModerationCaseCard(item = row, bn = bn, highlighted = false, onAppeal = {
                        onOpenExternal("https://bsdc.info.bd/contact?case=${row.id}")
                    })
                }
            }
        }
    }
}

@Composable
private fun ModerationCaseCard(
    item: MyModerationCaseDto,
    bn: Boolean,
    highlighted: Boolean,
    onAppeal: () -> Unit,
) {
    val colors = BsdcThemeTokens.colors
    val tone = when (item.action) {
        "ban_account", "suspend_account" -> BsdcTone.BAD
        "warn", "hide_content" -> BsdcTone.WARN
        "dismiss", "restore_content", "restore_account" -> BsdcTone.OK
        else -> BsdcTone.INFO
    }
    BsdcCard {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                BsdcBadge(
                    label = (if (highlighted) "RECEIPT · " else "") + (item.action ?: item.status).uppercase(),
                    tone = tone,
                )
                Text(
                    text = item.createdAt.take(10),
                    style = MaterialTheme.typography.labelSmall,
                    color = colors.mutedText,
                )
            }
            Text(
                text = "${item.subjectType.uppercase()} · ${item.reason}",
                style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold),
            )
            if (item.resolution.isNotBlank()) {
                Text(text = item.resolution, style = MaterialTheme.typography.bodySmall)
            } else if (item.details.isNotBlank()) {
                Text(text = item.details, style = MaterialTheme.typography.bodySmall, color = colors.mutedText)
            }
            Text(
                text = "ID: ${item.id.take(12)} · ${item.eventType}",
                style = MaterialTheme.typography.labelSmall,
                color = colors.mutedText,
            )
            if (item.eventType == "subject" && !item.action.isNullOrBlank()) {
                BsdcButton(
                    label = if (bn) "আপিল জমা দিন" else "Submit appeal",
                    leadingIcon = Icons.Rounded.OpenInNew,
                    secondary = true,
                    onClick = onAppeal,
                )
            }
        }
    }
}

/**
 * Non-bypassable suspension / permanent ban notice (`/access-restricted`) mirroring
 * Web `AccessRestrictedPage.tsx`, backed by `my_security_access`.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AccessRestrictedScreen(
    reason: String,
    legalNotice: String,
    language: AppLanguage,
    onSignOut: () -> Unit,
    onOpenExternal: (String) -> Unit,
) {
    val bn = language == AppLanguage.BN
    Scaffold(
        topBar = {
            TopAppBar(
                title = {
                    Text(
                        text = if (bn) "অ্যাক্সেস সীমিত" else "Access Restricted",
                        fontWeight = FontWeight.Bold,
                    )
                },
            )
        },
    ) { innerPadding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding)
                .padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            BsdcCard {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Icon(
                        imageVector = Icons.Rounded.GppBad,
                        contentDescription = null,
                        tint = BsdcThemeTokens.colors.danger,
                    )
                    Text(
                        text = if (bn) "এই অ্যাকাউন্ট বা নেটওয়ার্কের অ্যাক্সেস সীমিত করা হয়েছে" else "Access to this account or network is restricted",
                        style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold),
                    )
                    if (reason.isNotBlank()) {
                        BsdcStatusBanner(
                            title = if (bn) "কারণ" else "Reason",
                            body = reason,
                            tone = BsdcTone.BAD,
                        )
                    }
                    if (legalNotice.isNotBlank()) {
                        Text(text = legalNotice, style = MaterialTheme.typography.bodySmall)
                    }
                    BsdcButton(
                        label = if (bn) "সহায়তা ও আপিল" else "Contact support / Appeal",
                        leadingIcon = Icons.Rounded.OpenInNew,
                        secondary = true,
                        onClick = { onOpenExternal("https://bsdc.info.bd/contact") },
                        modifier = Modifier.fillMaxWidth(),
                    )
                    BsdcButton(
                        label = if (bn) "ডেটা মুছে ফেলার তথ্য" else "Account deletion options",
                        leadingIcon = Icons.Rounded.OpenInNew,
                        secondary = true,
                        onClick = { onOpenExternal("https://bsdc.info.bd/account-deletion") },
                        modifier = Modifier.fillMaxWidth(),
                    )
                    BsdcButton(
                        label = if (bn) "সাইন আউট" else "Sign out",
                        leadingIcon = Icons.Rounded.Logout,
                        onClick = onSignOut,
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
            }
        }
    }
}
