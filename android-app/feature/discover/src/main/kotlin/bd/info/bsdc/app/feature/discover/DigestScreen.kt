package bd.info.bsdc.app.feature.discover

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.TrendingUp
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
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import bd.info.bsdc.app.core.designsystem.BsdcBackButton
import bd.info.bsdc.app.core.designsystem.BsdcButton
import bd.info.bsdc.app.core.designsystem.BsdcCard
import bd.info.bsdc.app.core.designsystem.BsdcEmptyState
import bd.info.bsdc.app.core.designsystem.BsdcResponsiveContainer
import bd.info.bsdc.app.core.designsystem.BsdcSectionHeader
import bd.info.bsdc.app.core.designsystem.BsdcStatusBanner
import bd.info.bsdc.app.core.designsystem.BsdcThemeTokens
import bd.info.bsdc.app.core.designsystem.BsdcTone
import bd.info.bsdc.app.core.model.AppLanguage
import coil3.ImageLoader

/** Public weekly snapshot composed from the same public reads as the web digest. */
@Composable
fun DigestScreen(
    repository: AchievementRepository,
    imageLoader: ImageLoader,
    language: AppLanguage,
    onBack: () -> Unit,
    onOpenBadge: (String) -> Unit,
    onOpenProfile: (String) -> Unit,
    onOpenTag: (String) -> Unit,
    onOpenLeaderboard: () -> Unit,
    onOpenBadges: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val bn = language == AppLanguage.BN
    var rising by remember { mutableStateOf<List<LeaderboardRowDto>>(emptyList()) }
    var freshAwards by remember { mutableStateOf<List<RecentAchievementAward>>(emptyList()) }
    var voices by remember { mutableStateOf<List<LeaderboardRowDto>>(emptyList()) }
    var tags by remember { mutableStateOf<List<AchievementTagDto>>(emptyList()) }
    var loading by remember { mutableStateOf(true) }
    var error by remember { mutableStateOf<String?>(null) }
    var reloadNonce by remember { mutableStateOf(0) }

    LaunchedEffect(reloadNonce) {
        loading = true
        error = null
        var failed = false
        repository.fetchLeaderboard(AchievementSort.POSTS, AchievementWindow.WEEK, limit = 6)
            .onSuccess { rising = it }
            .onFailure { failed = true }
        repository.fetchRecentAwards(limit = 12)
            .onSuccess { freshAwards = it }
            .onFailure { failed = true }
        repository.fetchLeaderboard(AchievementSort.REPUTATION, AchievementWindow.ALL, limit = 6)
            .onSuccess { voices = it }
            .onFailure { failed = true }
        repository.fetchTrendingTags(limit = 10)
            .onSuccess { tags = it }
            .onFailure { failed = true }
        if (failed) error = if (bn) "কিছু অংশ লোড করা যায়নি।" else "Some digest sections could not be loaded."
        loading = false
    }

    Column(modifier = modifier.fillMaxSize()) {
        Row(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            BsdcBackButton(onClick = onBack)
            Column(modifier = Modifier.weight(1f).padding(horizontal = 8.dp)) {
                Text(
                    text = if (bn) "সম্প্রদায় ডাইজেস্ট" else "Community digest",
                    style = MaterialTheme.typography.titleLarge,
                    fontWeight = FontWeight.Bold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Text(
                    text = if (bn) "এই সপ্তাহের অর্জন ও কণ্ঠ" else "This week's achievements and voices",
                    style = MaterialTheme.typography.bodySmall,
                    color = BsdcThemeTokens.colors.mutedText,
                )
            }
            TextButton(onClick = onOpenBadges) { Text(if (bn) "ব্যাজ" else "Badges") }
            TextButton(onClick = onOpenLeaderboard) { Text(if (bn) "র‍্যাঙ্ক" else "Ranks") }
        }
        BsdcResponsiveContainer(modifier = Modifier.weight(1f), maxWidth = 900.dp) {
            LazyColumn(
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(horizontal = 16.dp, vertical = 12.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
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
                            title = if (bn) "ডাইজেস্ট লোড করা যায়নি" else "Could not load digest",
                            body = message,
                            tone = BsdcTone.BAD,
                            actionLabel = if (bn) "আবার চেষ্টা করুন" else "Try again",
                            onAction = { reloadNonce += 1 },
                        )
                    }
                }
                if (!loading && rising.isEmpty() && freshAwards.isEmpty() && voices.isEmpty() && tags.isEmpty()) {
                    item {
                        BsdcEmptyState(
                            icon = Icons.Rounded.TrendingUp,
                            title = if (bn) "এখনও কিছু রিপোর্ট করার নেই" else "Nothing to report yet",
                            subtitle = if (bn) "সম্প্রদায় সক্রিয় হলে ডাইজেস্ট পূর্ণ হবে।" else "The digest fills as the community becomes active.",
                        )
                    }
                }
                if (rising.isNotEmpty()) {
                    item {
                        BsdcSectionHeader(
                            title = if (bn) "এই সপ্তাহে উঠে আসছে" else "Rising this week",
                            subtitle = if (bn) "সর্বোচ্চ প্রকাশিত পোস্ট" else "Most published this week",
                            actionLabel = if (bn) "সব দেখুন" else "View all",
                            onAction = onOpenLeaderboard,
                        )
                    }
                    items(items = rising, key = { "rising-${it.uid}" }) { row ->
                        AchievementMemberRow(
                            username = row.username,
                            displayName = row.displayName.ifBlank { row.username ?: "Member" },
                            avatarUrl = row.avatarUrl,
                            imageLoader = imageLoader,
                            rank = row.rank,
                            subtitle = "${formatAchievementCount(row.postsCount, language)} ${if (bn) "পোস্ট" else "posts"}",
                            onClick = { onOpenProfile(row.username ?: row.uid) },
                        )
                    }
                }
                if (freshAwards.isNotEmpty()) {
                    item {
                        BsdcSectionHeader(
                            title = if (bn) "এইমাত্র আনলক" else "Just unlocked",
                            subtitle = if (bn) "সম্প্রদায়ের নতুন অর্জন" else "Newest community awards",
                            actionLabel = if (bn) "ব্যাজ দেখুন" else "Explore badges",
                            onAction = onOpenBadges,
                        )
                    }
                    items(
                        items = freshAwards,
                        key = { "fresh-${it.uid}-${it.badgeSlug}-${it.awardedAt}" },
                    ) { award ->
                        DigestAwardCard(
                            award = award,
                            language = language,
                            onClick = { onOpenBadge(award.badgeSlug) },
                        )
                    }
                }
                if (voices.isNotEmpty()) {
                    item {
                        BsdcSectionHeader(
                            title = if (bn) "শীর্ষ কণ্ঠ" else "Top voices",
                            subtitle = if (bn) "সব সময়ের সুনাম" else "All-time reputation",
                            actionLabel = if (bn) "সব দেখুন" else "View all",
                            onAction = onOpenLeaderboard,
                        )
                    }
                    items(items = voices, key = { "voice-${it.uid}" }) { row ->
                        AchievementMemberRow(
                            username = row.username,
                            displayName = row.displayName.ifBlank { row.username ?: "Member" },
                            avatarUrl = row.avatarUrl,
                            imageLoader = imageLoader,
                            rank = row.rank,
                            subtitle = "${formatAchievementCount(row.reputation.toLong(), language)} ${if (bn) "সুনাম" else "rep"}",
                            onClick = { onOpenProfile(row.username ?: row.uid) },
                        )
                    }
                }
                if (tags.isNotEmpty()) {
                    item {
                        BsdcCard {
                            BsdcSectionHeader(
                                title = if (bn) "ট্রেন্ডিং ট্যাগ" else "Trending tags",
                                subtitle = if (bn) "সম্প্রদায় কী নিয়ে পোস্ট করছে" else "What the community is posting about",
                            )
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                tags.forEach { tag ->
                                    FilterChip(
                                        selected = false,
                                        onClick = { onOpenTag(tag.slug) },
                                        label = {
                                            Text("#${tag.slug} · ${formatAchievementCount(tag.postsCount.toLong(), language)}")
                                        },
                                    )
                                }
                            }
                        }
                    }
                }
                item {
                    BsdcCard {
                        BsdcSectionHeader(
                            title = if (bn) "আপনার অর্জন" else "Your achievements",
                            subtitle = if (bn) "অবদানই স্বীকৃতি" else "Contribution is recognition",
                        )
                        Text(
                            text = if (bn) {
                                "পোস্ট, সাহায্য, অনুসরণ এবং সময়ের সাথে থাকার প্রতিটি পদক্ষেপ স্বয়ংক্রিয়ভাবে ট্র্যাক হয়।"
                            } else {
                                "Every post, helpful answer, follow and year on BSDC is tracked automatically."
                            },
                            style = MaterialTheme.typography.bodyMedium,
                            color = BsdcThemeTokens.colors.mutedText,
                        )
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            BsdcButton(
                                label = if (bn) "ব্যাজ দেখুন" else "Explore badges",
                                onClick = onOpenBadges,
                                modifier = Modifier.weight(1f),
                            )
                            BsdcButton(
                                label = if (bn) "লিডারবোর্ড" else "Leaderboard",
                                onClick = onOpenLeaderboard,
                                secondary = true,
                                modifier = Modifier.weight(1f),
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun DigestAwardCard(
    award: RecentAchievementAward,
    language: AppLanguage,
    onClick: () -> Unit,
) {
    BsdcCard(onClick = onClick) {
        Row(
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(
                modifier = Modifier
                    .size(44.dp)
                    .clip(RoundedCornerShape(14.dp))
                    .background(Brush.linearGradient(achievementGradient(award.badge.gradient))),
                contentAlignment = Alignment.Center,
            ) {
                Text(text = award.badge.glyph.ifBlank { "★" }, style = MaterialTheme.typography.titleLarge)
            }
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(
                    text = award.badge.name.ifBlank { award.badgeSlug },
                    style = MaterialTheme.typography.bodyMedium,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Text(
                    text = award.username?.let { "@$it" } ?: award.displayName,
                    style = MaterialTheme.typography.bodySmall,
                    color = BsdcThemeTokens.colors.mutedText,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            Text(
                text = if (language == AppLanguage.BN) "নতুন" else "New",
                style = MaterialTheme.typography.labelSmall,
                color = BsdcThemeTokens.colors.brandStrong,
            )
        }
    }
}
