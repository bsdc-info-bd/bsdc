package bd.info.bsdc.app.feature.discover

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.EmojiEvents
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import bd.info.bsdc.app.core.designsystem.BsdcBackButton
import bd.info.bsdc.app.core.designsystem.BsdcEmptyState
import bd.info.bsdc.app.core.designsystem.BsdcResponsiveContainer
import bd.info.bsdc.app.core.designsystem.BsdcSectionHeader
import bd.info.bsdc.app.core.designsystem.BsdcStatusBanner
import bd.info.bsdc.app.core.designsystem.BsdcTone
import bd.info.bsdc.app.core.model.AppLanguage
import coil3.ImageLoader

/** Community ranking with the same sort/window RPC arguments as the web board. */
@Composable
fun LeaderboardScreen(
    repository: AchievementRepository,
    viewerUid: String?,
    imageLoader: ImageLoader,
    language: AppLanguage,
    onBack: () -> Unit,
    onOpenProfile: (String) -> Unit,
    onOpenBadges: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val bn = language == AppLanguage.BN
    var sort by rememberSaveable { mutableStateOf(AchievementSort.REPUTATION) }
    var window by rememberSaveable { mutableStateOf(AchievementWindow.ALL) }
    var rows by remember { mutableStateOf<List<LeaderboardRowDto>>(emptyList()) }
    var loading by remember { mutableStateOf(true) }
    var error by remember { mutableStateOf<String?>(null) }
    var reloadNonce by remember { mutableStateOf(0) }
    val windowed = sort == AchievementSort.POSTS || sort == AchievementSort.COMMENTS
    val effectiveWindow = if (windowed) window else AchievementWindow.ALL

    LaunchedEffect(sort, effectiveWindow, reloadNonce) {
        loading = true
        error = null
        repository.fetchLeaderboard(sort, effectiveWindow, limit = 50)
            .onSuccess { rows = it }
            .onFailure { failure -> error = failure.localizedMessage ?: "Could not load the leaderboard." }
        loading = false
    }

    val yourRow = rows.firstOrNull { it.uid == viewerUid }
    Column(modifier = modifier.fillMaxSize()) {
        Row(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            BsdcBackButton(onClick = onBack)
            Column(modifier = Modifier.weight(1f).padding(horizontal = 8.dp)) {
                Text(
                    text = if (bn) "লিডারবোর্ড" else "Leaderboard",
                    style = MaterialTheme.typography.titleLarge,
                    fontWeight = FontWeight.Bold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Text(
                    text = if (bn) "সুনাম, ব্যাজ ও কার্যকলাপ" else "Reputation, badges and activity",
                    style = MaterialTheme.typography.bodySmall,
                    color = bd.info.bsdc.app.core.designsystem.BsdcThemeTokens.colors.mutedText,
                )
            }
            TextButton(onClick = onOpenBadges) {
                Text(if (bn) "ব্যাজ" else "Badges")
            }
        }
        BsdcResponsiveContainer(modifier = Modifier.weight(1f), maxWidth = 820.dp) {
            LazyColumn(
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(horizontal = 16.dp, vertical = 12.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                item {
                    Row(
                        modifier = Modifier.horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        AchievementSort.entries.forEach { value ->
                            FilterChip(
                                selected = sort == value,
                                onClick = { sort = value },
                                label = { Text(leaderboardSortLabel(value, bn)) },
                            )
                        }
                    }
                }
                if (windowed) {
                    item {
                        Row(
                            modifier = Modifier.horizontalScroll(rememberScrollState()),
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            AchievementWindow.entries.forEach { value ->
                                FilterChip(
                                    selected = window == value,
                                    onClick = { window = value },
                                    label = { Text(leaderboardWindowLabel(value, bn)) },
                                )
                            }
                        }
                    }
                }
                yourRow?.let { mine ->
                    item {
                        BsdcStatusBanner(
                            title = if (bn) "আপনার র‍্যাঙ্কিং" else "Your ranking",
                            body = if (bn) {
                                "${leaderboardSortLabel(sort, bn)} অনুযায়ী #${mine.rank}"
                            } else {
                                "Rank #${mine.rank} by ${leaderboardSortLabel(sort, bn)}"
                            },
                            tone = BsdcTone.INFO,
                        )
                    }
                }
                if (loading) {
                    item {
                        Column(modifier = Modifier.fillMaxWidth().padding(32.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                            CircularProgressIndicator()
                        }
                    }
                }
                error?.let { message ->
                    item {
                        BsdcStatusBanner(
                            title = if (bn) "লিডারবোর্ড লোড করা যায়নি" else "Could not load leaderboard",
                            body = message,
                            tone = BsdcTone.BAD,
                            actionLabel = if (bn) "আবার চেষ্টা করুন" else "Try again",
                            onAction = { reloadNonce += 1 },
                        )
                    }
                }
                if (!loading && error == null && rows.isEmpty()) {
                    item {
                        BsdcEmptyState(
                            icon = Icons.Rounded.EmojiEvents,
                            title = if (bn) "এখনও কোনো র‍্যাঙ্কিং নেই" else "No rankings yet",
                            subtitle = if (bn) "সদস্যরা অবদান রাখলে র‍্যাঙ্কিং দেখা যাবে।" else "Rankings appear as members contribute.",
                        )
                    }
                }
                if (rows.isNotEmpty()) {
                    item {
                        BsdcSectionHeader(
                            title = if (bn) "পূর্ণ র‍্যাঙ্কিং" else "Full ranking",
                            subtitle = if (bn) "সর্বোচ্চ ৫০ জন" else "Top 50 members",
                        )
                    }
                }
                items(items = rows, key = { it.uid }) { row ->
                    val metric = when (sort) {
                        AchievementSort.REPUTATION -> row.reputation.toLong()
                        AchievementSort.BADGES -> row.badgeCount
                        AchievementSort.POSTS -> row.postsCount
                        AchievementSort.COMMENTS -> row.commentsCount
                        AchievementSort.FOLLOWERS -> row.followersCount
                    }
                    AchievementMemberRow(
                        username = row.username,
                        displayName = row.displayName.ifBlank { row.username ?: "Member" },
                        avatarUrl = row.avatarUrl,
                        imageLoader = imageLoader,
                        rank = row.rank,
                        subtitle = "${formatAchievementCount(metric, language)} ${leaderboardSortLabel(sort, bn)} · " +
                            "${formatAchievementCount(row.reputation.toLong(), language)} ${if (bn) "সুনাম" else "rep"}",
                        onClick = { onOpenProfile(row.username ?: row.uid) },
                    )
                }
            }
        }
    }
}

private fun leaderboardSortLabel(sort: AchievementSort, bn: Boolean): String = if (bn) {
    when (sort) {
        AchievementSort.REPUTATION -> "সুনাম"
        AchievementSort.BADGES -> "ব্যাজ"
        AchievementSort.POSTS -> "পোস্ট"
        AchievementSort.COMMENTS -> "মন্তব্য"
        AchievementSort.FOLLOWERS -> "অনুসরণকারী"
    }
} else {
    when (sort) {
        AchievementSort.REPUTATION -> "Reputation"
        AchievementSort.BADGES -> "Badges"
        AchievementSort.POSTS -> "Posts"
        AchievementSort.COMMENTS -> "Comments"
        AchievementSort.FOLLOWERS -> "Followers"
    }
}

private fun leaderboardWindowLabel(window: AchievementWindow, bn: Boolean): String = if (bn) {
    when (window) {
        AchievementWindow.ALL -> "সব সময়"
        AchievementWindow.MONTH -> "এই মাস"
        AchievementWindow.WEEK -> "এই সপ্তাহ"
    }
} else {
    when (window) {
        AchievementWindow.ALL -> "All time"
        AchievementWindow.MONTH -> "This month"
        AchievementWindow.WEEK -> "This week"
    }
}
