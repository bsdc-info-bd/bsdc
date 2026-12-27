package bd.info.bsdc.app.feature.discover

import bd.info.bsdc.app.core.designsystem.SmartInputField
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
import androidx.compose.material.icons.rounded.Category
import androidx.compose.material.icons.rounded.WorkspacePremium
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
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import bd.info.bsdc.app.core.designsystem.BsdcBackButton
import bd.info.bsdc.app.core.designsystem.BsdcEmptyState
import bd.info.bsdc.app.core.designsystem.BsdcMetricTile
import bd.info.bsdc.app.core.designsystem.BsdcResponsiveContainer
import bd.info.bsdc.app.core.designsystem.BsdcStatusBanner
import bd.info.bsdc.app.core.designsystem.BsdcTone
import bd.info.bsdc.app.core.model.AppLanguage

/** Public, searchable catalog of every automatic achievement. */
@Composable
fun BadgesScreen(
    repository: AchievementRepository,
    viewerUid: String?,
    language: AppLanguage,
    onBack: () -> Unit,
    onOpenBadge: (String) -> Unit,
    onOpenLeaderboard: () -> Unit,
    onOpenDigest: () -> Unit,
    onSignInRequired: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val bn = language == AppLanguage.BN
    var badges by remember { mutableStateOf<List<AchievementBadgeDto>>(emptyList()) }
    var loading by remember { mutableStateOf(true) }
    var error by remember { mutableStateOf<String?>(null) }
    var syncMessage by remember { mutableStateOf<String?>(null) }
    var reloadNonce by remember { mutableStateOf(0) }
    var query by rememberSaveable { mutableStateOf("") }
    var selectedCategory by rememberSaveable { mutableStateOf("all") }
    var selectedTier by rememberSaveable { mutableStateOf("all") }

    LaunchedEffect(viewerUid, reloadNonce) {
        loading = true
        error = null
        syncMessage = null
        if (!viewerUid.isNullOrBlank()) {
            repository.syncMyBadges().onSuccess { count ->
                if (count > 0) {
                    syncMessage = if (bn) {
                        "আপনি {{count}}টি নতুন ব্যাজ আনলক করেছেন।".replace("{{count}}", count.toString())
                    } else {
                        "You unlocked $count new ${if (count == 1) "badge" else "badges"}."
                    }
                }
            }
            // A stale/expired token must not prevent the public catalog loading.
        }
        repository.fetchBadgeCatalog()
            .onSuccess { badges = it }
            .onFailure { failure -> error = failure.localizedMessage ?: "Could not load badges." }
        loading = false
    }

    val categories = remember(badges) {
        listOf("all") + badges.map { it.category }.filter { it.isNotBlank() }.distinct().sorted()
    }
    val tiers = listOf("all", "common", "rare", "epic", "legendary", "mythic")
    val visibleBadges = remember(badges, query, selectedCategory, selectedTier) {
        val needle = query.trim().lowercase()
        badges.filter { badge ->
            (selectedCategory == "all" || badge.category == selectedCategory) &&
                (selectedTier == "all" || badge.tier == selectedTier) &&
                (needle.isEmpty() ||
                    badge.name.lowercase().contains(needle) ||
                    badge.tagline.lowercase().contains(needle) ||
                    badge.slug.contains(needle))
        }
    }

    Column(modifier = modifier.fillMaxSize()) {
        Row(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            BsdcBackButton(onClick = onBack)
            Column(modifier = Modifier.weight(1f).padding(horizontal = 8.dp)) {
                Text(
                    text = if (bn) "ব্যাজ ও অর্জন" else "Badges & Achievements",
                    style = MaterialTheme.typography.titleLarge,
                    fontWeight = androidx.compose.ui.text.font.FontWeight.Bold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Text(
                    text = if (bn) "১,০০০+ স্বয়ংক্রিয় অর্জন" else "1,000+ automatic achievements",
                    style = MaterialTheme.typography.bodySmall,
                    color = bd.info.bsdc.app.core.designsystem.BsdcThemeTokens.colors.mutedText,
                )
            }
            TextButton(onClick = onOpenLeaderboard) {
                Text(if (bn) "র‍্যাঙ্কিং" else "Ranks")
            }
            TextButton(onClick = onOpenDigest) {
                Text(if (bn) "ডাইজেস্ট" else "Digest")
            }
        }

        BsdcResponsiveContainer(modifier = Modifier.weight(1f), maxWidth = 900.dp) {
            LazyColumn(
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(horizontal = 16.dp, vertical = 12.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                item {
                    SmartInputField(
                        value = query,
                        onValueChange = { query = it },
                        modifier = Modifier.fillMaxWidth(),
                        label = { Text(if (bn) "ব্যাজ খুঁজুন" else "Search badges") },
                        placeholder = { Text(if (bn) "নাম, ট্যাগ বা অর্জন" else "Name, tag or achievement") },
                        singleLine = true,
                    )
                }
                item {
                    Row(
                        modifier = Modifier.horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        categories.forEach { category ->
                            FilterChip(
                                selected = selectedCategory == category,
                                onClick = { selectedCategory = category },
                                label = {
                                    Text(
                                        if (category == "all") if (bn) "সব" else "All"
                                        else achievementCategoryLabel(category, bn),
                                    )
                                },
                            )
                        }
                    }
                }
                item {
                    Row(
                        modifier = Modifier.horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        tiers.forEach { tier ->
                            FilterChip(
                                selected = selectedTier == tier,
                                onClick = { selectedTier = tier },
                                label = {
                                    Text(
                                        if (tier == "all") if (bn) "যেকোনো স্তর" else "Any tier"
                                        else achievementTierLabel(tier, bn),
                                    )
                                },
                            )
                        }
                    }
                }
                item {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        BsdcMetricTile(
                            label = if (bn) "ব্যাজ" else "Badges",
                            value = badges.size.toString(),
                            icon = Icons.Rounded.WorkspacePremium,
                            modifier = Modifier.weight(1f),
                        )
                        BsdcMetricTile(
                            label = if (bn) "বিভাগ" else "Categories",
                            value = (categories.size - 1).toString(),
                            icon = Icons.Rounded.Category,
                            modifier = Modifier.weight(1f),
                        )
                        BsdcMetricTile(
                            label = if (bn) "বহনকারী" else "Holders",
                            value = badges.sumOf { it.holdersCount }.toString(),
                            icon = Icons.Rounded.WorkspacePremium,
                            modifier = Modifier.weight(1f),
                        )
                    }
                }
                if (viewerUid.isNullOrBlank()) {
                    item {
                        BsdcStatusBanner(
                            title = if (bn) "আপনার ব্যাজ সিঙ্ক করুন" else "Sync your badges",
                            body = if (bn) {
                                "সাইন ইন করলে নতুন অর্জন স্বয়ংক্রিয়ভাবে যোগ হবে।"
                            } else {
                                "Sign in to top up the badges earned by your activity."
                            },
                            tone = BsdcTone.INFO,
                            actionLabel = if (bn) "সাইন ইন" else "Sign in",
                            onAction = onSignInRequired,
                        )
                    }
                }
                syncMessage?.let { message ->
                    item {
                        BsdcStatusBanner(
                            title = if (bn) "নতুন ব্যাজ" else "New badges unlocked",
                            body = message,
                            tone = BsdcTone.OK,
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
                            title = if (bn) "ব্যাজ লোড করা যায়নি" else "Could not load badges",
                            body = message,
                            tone = BsdcTone.BAD,
                            actionLabel = if (bn) "আবার চেষ্টা করুন" else "Try again",
                            onAction = { reloadNonce += 1 },
                        )
                    }
                }
                if (!loading && error == null && visibleBadges.isEmpty()) {
                    item {
                        BsdcEmptyState(
                            icon = Icons.Rounded.WorkspacePremium,
                            title = if (bn) "কোনো ব্যাজ মেলেনি" else "No badges match",
                            subtitle = if (bn) "অনুসন্ধান বা ফিল্টার পরিবর্তন করুন।" else "Try a different search or filter.",
                            actionLabel = if (bn) "ফিল্টার পরিষ্কার" else "Clear filters",
                            onAction = {
                                query = ""
                                selectedCategory = "all"
                                selectedTier = "all"
                            },
                        )
                    }
                }
                items(items = visibleBadges, key = { it.slug }) { badge ->
                    AchievementBadgeCard(
                        badge = badge,
                        language = language,
                        onClick = { onOpenBadge(badge.slug) },
                    )
                }
            }
        }
    }
}
