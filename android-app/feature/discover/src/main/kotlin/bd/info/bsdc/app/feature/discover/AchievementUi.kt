package bd.info.bsdc.app.feature.discover

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.WorkspacePremium
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import bd.info.bsdc.app.core.common.BanglaDigitFormatter
import bd.info.bsdc.app.core.designsystem.BsdcBadge
import bd.info.bsdc.app.core.designsystem.BsdcCard
import bd.info.bsdc.app.core.designsystem.BsdcEmptyState
import bd.info.bsdc.app.core.designsystem.BsdcSectionHeader
import bd.info.bsdc.app.core.designsystem.BsdcThemeTokens
import bd.info.bsdc.app.core.designsystem.BsdcTone
import bd.info.bsdc.app.core.media.BsdcAvatar
import bd.info.bsdc.app.core.model.AppLanguage
import coil3.ImageLoader
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

@Composable
fun AchievementBadgeCard(
    badge: AchievementBadgeDto,
    earned: Boolean = false,
    language: AppLanguage = AppLanguage.EN,
    onClick: (() -> Unit)? = null,
) {
    val bn = language == AppLanguage.BN
    BsdcCard(onClick = onClick) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(
                modifier = Modifier
                    .size(54.dp)
                    .clip(RoundedCornerShape(17.dp))
                    .background(Brush.linearGradient(achievementGradient(badge.gradient))),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    text = badge.glyph.ifBlank { "★" },
                    style = MaterialTheme.typography.headlineSmall,
                )
            }
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(
                    text = badge.name.ifBlank { badge.slug },
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.Bold,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
                Text(
                    text = badge.tagline,
                    style = MaterialTheme.typography.bodySmall,
                    color = BsdcThemeTokens.colors.mutedText,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    BsdcBadge(
                        label = achievementTierLabel(badge.tier, bn),
                        tone = achievementTone(badge.tier),
                    )
                    if (earned) {
                        BsdcBadge(label = if (bn) "অর্জিত" else "Earned", tone = BsdcTone.OK)
                    }
                }
                Text(
                    text = if (bn) {
                        "${BanglaDigitFormatter.formatCount(badge.holdersCount.toLong(), language)} জন বহনকারী"
                    } else {
                        "${badge.holdersCount} holders"
                    },
                    style = MaterialTheme.typography.labelSmall,
                    color = BsdcThemeTokens.colors.mutedText,
                )
            }
        }
    }
}

@Composable
fun AchievementBadgeWall(
    badges: List<MemberAchievementBadge>,
    language: AppLanguage,
    onOpenBadge: (String) -> Unit,
) {
    if (badges.isEmpty()) {
        BsdcEmptyState(
            icon = Icons.Rounded.WorkspacePremium,
            title = if (language == AppLanguage.BN) "এখনও কোনো ব্যাজ নেই" else "No badges yet",
            subtitle = if (language == AppLanguage.BN) {
                "কমিউনিটিতে অবদান রেখে ব্যাজ অর্জন করা যায়।"
            } else {
                "Contribute to the community and your automatic badges will appear here."
            },
        )
        return
    }
    BsdcSectionHeader(
        title = if (language == AppLanguage.BN) "অর্জিত ব্যাজ" else "Earned badges",
        subtitle = if (language == AppLanguage.BN) {
            "স্বয়ংক্রিয়ভাবে আনলক করা অর্জন"
        } else {
            "Automatically unlocked achievements"
        },
    )
    badges.forEach { award ->
        AchievementBadgeCard(
            badge = award.badge,
            earned = true,
            language = language,
            onClick = { onOpenBadge(award.badgeSlug) },
        )
    }
}

@Composable
fun AchievementMemberRow(
    username: String?,
    displayName: String,
    avatarUrl: String,
    imageLoader: ImageLoader,
    subtitle: String,
    rank: Int? = null,
    onClick: (() -> Unit)? = null,
) {
    BsdcCard(onClick = onClick) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (rank != null) {
                Text(
                    text = "#$rank",
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.Bold,
                    color = BsdcThemeTokens.colors.mutedText,
                )
            }
            BsdcAvatar(
                avatarUrl = avatarUrl,
                displayName = displayName,
                imageLoader = imageLoader,
                size = 42.dp,
            )
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(
                    text = username?.takeIf { it.isNotBlank() }?.let { "@$it" } ?: displayName,
                    style = MaterialTheme.typography.bodyMedium,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Text(
                    text = subtitle,
                    style = MaterialTheme.typography.bodySmall,
                    color = BsdcThemeTokens.colors.mutedText,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

fun achievementGradient(key: String): List<Color> = when (key) {
    "sky" -> listOf(Color(0xFF38BDF8), Color(0xFF2563EB))
    "violet" -> listOf(Color(0xFFA78BFA), Color(0xFF6D28D9))
    "amber" -> listOf(Color(0xFFFBBF24), Color(0xFFD97706))
    "rose" -> listOf(Color(0xFFFB7185), Color(0xFFBE123C))
    "indigo" -> listOf(Color(0xFF818CF8), Color(0xFF4338CA))
    "teal" -> listOf(Color(0xFF2DD4BF), Color(0xFF0F766E))
    "fuchsia" -> listOf(Color(0xFFE879F9), Color(0xFFa21CAF))
    "cyan" -> listOf(Color(0xFF22D3EE), Color(0xFF0E7490))
    "orange" -> listOf(Color(0xFFFB923C), Color(0xFFC2410C))
    "lime" -> listOf(Color(0xFFA3E635), Color(0xFF4D7C0F))
    "slate" -> listOf(Color(0xFF94A3B8), Color(0xFF334155))
    else -> listOf(Color(0xFF6EE7B7), Color(0xFF047857))
}

fun achievementTone(tier: String): BsdcTone = when (tier) {
    "mythic" -> BsdcTone.VIOLET
    "legendary" -> BsdcTone.WARN
    "epic" -> BsdcTone.INFO
    "rare" -> BsdcTone.TEAL
    else -> BsdcTone.NEUTRAL
}

fun achievementTierLabel(tier: String, bn: Boolean): String = if (bn) {
    when (tier) {
        "rare" -> "বিরল"
        "epic" -> "এপিক"
        "legendary" -> "কিংবদন্তি"
        "mythic" -> "মিথিক"
        else -> "সাধারণ"
    }
} else {
    tier.replaceFirstChar { it.uppercase() }
}

fun achievementCategoryLabel(category: String, bn: Boolean): String = if (bn) {
    when (category) {
        "milestone" -> "মাইলস্টোন"
        "language" -> "ভাষা"
        "framework" -> "ফ্রেমওয়ার্ক"
        "domain" -> "ডোমেইন"
        "activity" -> "কার্যকলাপ"
        "reputation" -> "সুনাম"
        "reaction" -> "প্রতিক্রিয়া"
        "learning" -> "শেখা"
        "special" -> "বিশেষ"
        else -> "মান"
    }
} else {
    category.replaceFirstChar { it.uppercase() }
}

fun formatAchievementCount(value: Long, language: AppLanguage): String =
    BanglaDigitFormatter.formatCount(value, language)

fun formatAchievementDate(raw: String, language: AppLanguage): String {
    if (raw.isBlank()) return ""
    return runCatching {
        val formatter = DateTimeFormatter.ofPattern("MMM d, yyyy")
            .withLocale(if (language == AppLanguage.BN) Locale.forLanguageTag("bn-BD") else Locale.ENGLISH)
            .withZone(ZoneId.systemDefault())
        formatter.format(Instant.parse(raw))
    }.getOrDefault(raw.take(10))
}
