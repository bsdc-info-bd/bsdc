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
import androidx.compose.material.icons.rounded.People
import androidx.compose.material.icons.rounded.WorkspacePremium
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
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
import bd.info.bsdc.app.core.designsystem.BsdcBadge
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

/** Long-form achievement story, earning criteria, related badges and holders. */
@Composable
fun BadgeDetailScreen(
    slug: String,
    viewerUid: String?,
    repository: AchievementRepository,
    imageLoader: ImageLoader,
    language: AppLanguage,
    onBack: () -> Unit,
    onOpenBadge: (String) -> Unit,
    onOpenProfile: (String) -> Unit,
    onOpenLeaderboard: () -> Unit,
    onOpenCatalog: () -> Unit,
    onSignInRequired: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val bn = language == AppLanguage.BN
    var badge by remember(slug) { mutableStateOf<AchievementBadgeDto?>(null) }
    var holders by remember(slug) { mutableStateOf<List<AchievementHolder>>(emptyList()) }
    var related by remember(slug) { mutableStateOf<List<AchievementBadgeDto>>(emptyList()) }
    var ownSlugs by remember(slug, viewerUid) { mutableStateOf<Set<String>>(emptySet()) }
    var memberCount by remember { mutableStateOf<Int?>(null) }
    var loading by remember(slug) { mutableStateOf(true) }
    var error by remember(slug) { mutableStateOf<String?>(null) }
    var notFound by remember(slug) { mutableStateOf(false) }
    var reloadNonce by remember { mutableStateOf(0) }

    LaunchedEffect(slug, viewerUid, reloadNonce) {
        loading = true
        error = null
        notFound = false
        badge = null
        holders = emptyList()
        related = emptyList()
        ownSlugs = emptySet()
        memberCount = null
        if (!viewerUid.isNullOrBlank()) {
            repository.syncMyBadges()
            repository.fetchMemberBadges(viewerUid).onSuccess { awards ->
                ownSlugs = awards.map { it.badgeSlug }.toSet()
            }
        }
        repository.fetchBadge(slug)
            .onSuccess { fetched ->
                badge = fetched
                if (fetched == null) {
                    notFound = true
                } else {
                    repository.fetchBadgeHolders(fetched.slug, limit = 12)
                        .onSuccess { holders = it }
                    repository.fetchBadgesBySlugs(fetched.related)
                        .onSuccess { related = it }
                    repository.fetchMemberCount().onSuccess { memberCount = it }
                }
            }
            .onFailure { failure -> error = failure.localizedMessage ?: "Could not load this badge." }
        loading = false
    }

    val current = badge
    val earned = current != null && ownSlugs.contains(current.slug)
    val memberCountLabel = memberCount?.let { count ->
        if (bn) "${formatAchievementCount(count.toLong(), language)} জন সদস্য"
        else "$count members"
    } ?: if (bn) "সদস্য সংখ্যা পাওয়া যায়নি" else "Member count unavailable"
    Column(modifier = modifier.fillMaxSize()) {
        Row(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            BsdcBackButton(onClick = onBack)
            Text(
                text = current?.name ?: (if (bn) "ব্যাজ" else "Badge"),
                modifier = Modifier.weight(1f).padding(horizontal = 8.dp),
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.SemiBold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        BsdcResponsiveContainer(modifier = Modifier.weight(1f), maxWidth = 820.dp) {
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
                            title = if (bn) "ব্যাজ লোড করা যায়নি" else "Could not load badge",
                            body = message,
                            tone = BsdcTone.BAD,
                            actionLabel = if (bn) "আবার চেষ্টা করুন" else "Try again",
                            onAction = { reloadNonce += 1 },
                        )
                    }
                }
                if (!loading && notFound) {
                    item {
                        BsdcEmptyState(
                            icon = Icons.Rounded.WorkspacePremium,
                            title = if (bn) "ব্যাজ পাওয়া যায়নি" else "Badge not found",
                            subtitle = if (bn) "এটি সরানো হয়ে থাকতে পারে।" else "It may have been renamed or retired.",
                            actionLabel = if (bn) "ক্যাটালগে ফিরুন" else "Back to catalog",
                            onAction = onOpenCatalog,
                        )
                    }
                }
                current?.let { badgeRow ->
                    item {
                        BsdcCard(elevated = true) {
                            Row(
                                horizontalArrangement = Arrangement.spacedBy(14.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Box(
                                    modifier = Modifier
                                        .size(72.dp)
                                        .clip(RoundedCornerShape(22.dp))
                                        .background(Brush.linearGradient(achievementGradient(badgeRow.gradient))),
                                    contentAlignment = Alignment.Center,
                                ) {
                                    Text(text = badgeRow.glyph.ifBlank { "★" }, style = MaterialTheme.typography.headlineMedium)
                                }
                                Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(5.dp)) {
                                    Text(
                                        text = badgeRow.name,
                                        style = MaterialTheme.typography.headlineSmall,
                                        fontWeight = FontWeight.Bold,
                                    )
                                    Text(
                                        text = badgeRow.tagline,
                                        style = MaterialTheme.typography.bodyMedium,
                                        color = BsdcThemeTokens.colors.mutedText,
                                    )
                                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                        BsdcBadge(
                                            label = achievementTierLabel(badgeRow.tier, bn),
                                            tone = achievementTone(badgeRow.tier),
                                        )
                                        if (earned) {
                                            BsdcBadge(label = if (bn) "অর্জিত" else "Earned", tone = BsdcTone.OK)
                                        }
                                    }
                                }
                            }
                            Text(
                                text = if (bn) {
                                    "${formatAchievementCount(badgeRow.holdersCount.toLong(), language)} জন বহনকারী · $memberCountLabel"
                                } else {
                                    "${badgeRow.holdersCount} holders · $memberCountLabel"
                                },
                                style = MaterialTheme.typography.bodySmall,
                                color = BsdcThemeTokens.colors.mutedText,
                            )
                        }
                    }
                    if (viewerUid.isNullOrBlank()) {
                        item {
                            BsdcStatusBanner(
                                title = if (bn) "আপনার ব্যাজ ট্র্যাক করুন" else "Track your badges",
                                body = if (bn) "সাইন ইন করে নিজের অর্জন দেখুন।" else "Sign in to see which achievements you have earned.",
                                tone = BsdcTone.INFO,
                                actionLabel = if (bn) "সাইন ইন" else "Sign in",
                                onAction = onSignInRequired,
                            )
                        }
                    } else if (earned) {
                        item {
                            BsdcStatusBanner(
                                title = if (bn) "আপনি এই ব্যাজটি অর্জন করেছেন" else "You have earned this badge",
                                body = if (bn) "পরবর্তী ধাপের জন্য অবদান রাখতে থাকুন।" else "Keep contributing to unlock the next rungs.",
                                tone = BsdcTone.OK,
                            )
                        }
                    }
                    item {
                        BsdcCard {
                            BsdcSectionHeader(
                                title = if (bn) "গল্প" else "The story",
                                subtitle = if (bn) "কেন এই অর্জন গুরুত্বপূর্ণ" else "Why this achievement matters",
                            )
                            Text(text = badgeRow.description, style = MaterialTheme.typography.bodyMedium)
                        }
                    }
                    item {
                        BsdcCard {
                            BsdcSectionHeader(
                                title = if (bn) "অর্জনের শর্ত" else "Earning criteria",
                                subtitle = badgeRow.criteria,
                            )
                        }
                    }
                    if (badgeRow.howToEarn.isNotEmpty()) {
                        item {
                            BsdcCard {
                                BsdcSectionHeader(
                                    title = if (bn) "কীভাবে অর্জন করবেন" else "How to earn it",
                                    subtitle = if (bn) "প্রতিটি ধাপ স্বয়ংক্রিয়ভাবে পরীক্ষা হয়" else "Each step is checked automatically",
                                )
                                badgeRow.howToEarn.forEachIndexed { index, step ->
                                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                        Text(
                                            text = "${index + 1}.",
                                            style = MaterialTheme.typography.bodyMedium,
                                            fontWeight = FontWeight.Bold,
                                            color = BsdcThemeTokens.colors.brandStrong,
                                        )
                                        Text(text = step, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1f))
                                    }
                                }
                            }
                        }
                    }
                    if (badgeRow.trivia.isNotEmpty()) {
                        item {
                            BsdcCard {
                                BsdcSectionHeader(title = if (bn) "জানা ভালো" else "Good to know")
                                badgeRow.trivia.forEach { fact ->
                                    Text(text = "• $fact", style = MaterialTheme.typography.bodySmall)
                                }
                            }
                        }
                    }
                    if (related.isNotEmpty()) {
                        item {
                            BsdcCard {
                                BsdcSectionHeader(title = if (bn) "সম্পর্কিত ব্যাজ" else "Related badges")
                                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    related.forEach { relatedBadge ->
                                        FilterChip(
                                            selected = false,
                                            onClick = { onOpenBadge(relatedBadge.slug) },
                                            label = { Text(relatedBadge.name) },
                                        )
                                    }
                                }
                            }
                        }
                    }
                    item {
                        BsdcSectionHeader(
                            title = if (bn) "সাম্প্রতিক বহনকারী" else "Recent holders",
                            subtitle = if (bn) "নতুন অর্জন আগে" else "Newest awards first",
                        )
                    }
                    if (holders.isEmpty()) {
                        item {
                            BsdcEmptyState(
                                icon = Icons.Rounded.People,
                                title = if (bn) "এখনও কোনো বহনকারী নেই" else "No holders yet",
                                subtitle = if (bn) "প্রথম হন।" else "Be the first to earn it.",
                            )
                        }
                    }
                    items(items = holders, key = { it.uid }) { holder ->
                        AchievementMemberRow(
                            username = holder.username,
                            displayName = holder.displayName,
                            avatarUrl = holder.avatarUrl,
                            imageLoader = imageLoader,
                            subtitle = if (bn) {
                                "${formatAchievementDate(holder.awardedAt, language)} তারিখে অর্জিত"
                            } else {
                                "Earned ${formatAchievementDate(holder.awardedAt, language)}"
                            },
                            onClick = { onOpenProfile(holder.username ?: holder.uid) },
                        )
                    }
                    item {
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            BsdcButton(
                                label = if (bn) "লিডারবোর্ড" else "Leaderboard",
                                onClick = onOpenLeaderboard,
                                secondary = true,
                                modifier = Modifier.weight(1f),
                            )
                            BsdcButton(
                                label = if (bn) "সব ব্যাজ" else "All badges",
                                onClick = onOpenCatalog,
                                modifier = Modifier.weight(1f),
                            )
                        }
                    }
                }
            }
        }
    }
}
