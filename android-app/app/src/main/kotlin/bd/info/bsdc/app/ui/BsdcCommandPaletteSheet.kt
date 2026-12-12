package bd.info.bsdc.app.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.AddCircleOutline
import androidx.compose.material.icons.rounded.Animation
import androidx.compose.material.icons.rounded.Campaign
import androidx.compose.material.icons.rounded.ChatBubbleOutline
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Contrast
import androidx.compose.material.icons.rounded.DarkMode
import androidx.compose.material.icons.rounded.Explore
import androidx.compose.material.icons.rounded.Groups
import androidx.compose.material.icons.rounded.Home
import androidx.compose.material.icons.rounded.Language
import androidx.compose.material.icons.rounded.LightMode
import androidx.compose.material.icons.rounded.Newspaper
import androidx.compose.material.icons.rounded.Notifications
import androidx.compose.material.icons.rounded.School
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material.icons.rounded.Settings
import androidx.compose.material.icons.rounded.ShoppingBag
import androidx.compose.material.icons.rounded.VerifiedUser
import androidx.compose.material.icons.rounded.WorkOutline
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import bd.info.bsdc.app.core.designsystem.BsdcThemeTokens
import bd.info.bsdc.app.core.model.AppLanguage
import bd.info.bsdc.app.core.model.MotionPreference
import bd.info.bsdc.app.core.model.ThemeMode
import bd.info.bsdc.app.feature.discover.DiscoverSection

private data class CommandPaletteItem(
    val id: String,
    val groupEn: String,
    val groupBn: String,
    val labelEn: String,
    val labelBn: String,
    val keywords: String,
    val icon: ImageVector,
    val onRun: () -> Unit,
)

/**
 * Native Android Spotlight Quick-Jump Command Palette matching Web's `CommandPalette.tsx`.
 * Provides bilingual fuzzy search across navigation, directories, quick-create,
 * theme (including High-Contrast AAA), Spatial 3D motion tiers, and language switching.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BsdcCommandPaletteSheet(
    language: AppLanguage,
    themeMode: ThemeMode,
    motionPreference: MotionPreference,
    signedIn: Boolean,
    onDismiss: () -> Unit,
    onSelectTab: (MainTab) -> Unit,
    onOpenDiscoverSection: (DiscoverSection) -> Unit,
    onOpenMarketplace: () -> Unit,
    onOpenAds: () -> Unit,
    onOpenNews: () -> Unit,
    onOpenNotifications: () -> Unit,
    onOpenSettings: () -> Unit,
    onChangeTheme: (ThemeMode) -> Unit,
    onChangeMotion: (MotionPreference) -> Unit,
    onChangeLanguage: (AppLanguage) -> Unit,
) {
    BackHandler { onDismiss() }

    val bn = language == AppLanguage.BN
    val colors = BsdcThemeTokens.colors
    var query by remember { mutableStateOf("") }

    val allItems = remember(language, themeMode, motionPreference, signedIn) {
        buildList {
            if (signedIn) {
                add(
                    CommandPaletteItem(
                        id = "create",
                        groupEn = "Quick Create",
                        groupBn = "দ্রুত তৈরি",
                        labelEn = "Create post, event, job, gig, project or group",
                        labelBn = "নতুন পোস্ট, ইভেন্ট, চাকরি, গিগ, প্রজেক্ট বা গ্রুপ তৈরি করুন",
                        keywords = "compose write publish post create event job gig group",
                        icon = Icons.Rounded.AddCircleOutline,
                        onRun = { onSelectTab(MainTab.CREATE); onDismiss() },
                    ),
                )
            }
            add(
                CommandPaletteItem(
                    id = "home",
                    groupEn = "Navigation",
                    groupBn = "নেভিগেশন",
                    labelEn = "Go to Home Feed",
                    labelBn = "হোম ফিডে যান",
                    keywords = "home feed latest posts",
                    icon = Icons.Rounded.Home,
                    onRun = { onSelectTab(MainTab.HOME); onDismiss() },
                ),
            )
            add(
                CommandPaletteItem(
                    id = "messages",
                    groupEn = "Navigation",
                    groupBn = "নেভিগেশন",
                    labelEn = "Open Messenger",
                    labelBn = "মেসেঞ্জার খুলুন",
                    keywords = "chat messages inbox dm",
                    icon = Icons.Rounded.ChatBubbleOutline,
                    onRun = { onSelectTab(MainTab.MESSAGES); onDismiss() },
                ),
            )
            add(
                CommandPaletteItem(
                    id = "notifications",
                    groupEn = "Navigation",
                    groupBn = "নেভিগেশন",
                    labelEn = "Open Notifications",
                    labelBn = "বিজ্ঞপ্তি খুলুন",
                    keywords = "alerts notifications bell",
                    icon = Icons.Rounded.Notifications,
                    onRun = { onOpenNotifications(); onDismiss() },
                ),
            )
            add(
                CommandPaletteItem(
                    id = "verify",
                    groupEn = "Navigation",
                    groupBn = "নেভিগেশন",
                    labelEn = "Verify Certificate, ID or Notice",
                    labelBn = "সার্টিফিকেট, আইডি বা নোটিশ যাচাই করুন",
                    keywords = "verify certificate qr code id notice",
                    icon = Icons.Rounded.VerifiedUser,
                    onRun = { onSelectTab(MainTab.VERIFY); onDismiss() },
                ),
            )
            add(
                CommandPaletteItem(
                    id = "market",
                    groupEn = "Ecosystem",
                    groupBn = "ইকোসিস্টেম",
                    labelEn = "Open Marketplace & Shop",
                    labelBn = "মার্কেটপ্লেস ও শপ খুলুন",
                    keywords = "shop store market cart orders vendor",
                    icon = Icons.Rounded.ShoppingBag,
                    onRun = { onOpenMarketplace(); onDismiss() },
                ),
            )
            add(
                CommandPaletteItem(
                    id = "ads",
                    groupEn = "Ecosystem",
                    groupBn = "ইকোসিস্টেম",
                    labelEn = "Open Ads Dashboard",
                    labelBn = "বিজ্ঞাপন ড্যাশবোর্ড খুলুন",
                    keywords = "ads campaign promote sponsor",
                    icon = Icons.Rounded.Campaign,
                    onRun = { onOpenAds(); onDismiss() },
                ),
            )
            add(
                CommandPaletteItem(
                    id = "news",
                    groupEn = "Ecosystem",
                    groupBn = "ইকোসিস্টেম",
                    labelEn = "Open BSDC News Reader",
                    labelBn = "বিএসডিসি নিউজ রিডার খুলুন",
                    keywords = "news articles blog press",
                    icon = Icons.Rounded.Newspaper,
                    onRun = { onOpenNews(); onDismiss() },
                ),
            )
            add(
                CommandPaletteItem(
                    id = "groups",
                    groupEn = "Directories",
                    groupBn = "ডিরেক্টরি",
                    labelEn = "Browse Groups & Channels",
                    labelBn = "গ্রুপ ও চ্যানেল দেখুন",
                    keywords = "groups community channels rooms",
                    icon = Icons.Rounded.Groups,
                    onRun = { onOpenDiscoverSection(DiscoverSection.GROUPS); onDismiss() },
                ),
            )
            add(
                CommandPaletteItem(
                    id = "jobs",
                    groupEn = "Directories",
                    groupBn = "ডিরেক্টরি",
                    labelEn = "Browse Jobs Board",
                    labelBn = "চাকরির বোর্ড দেখুন",
                    keywords = "jobs careers hiring work",
                    icon = Icons.Rounded.WorkOutline,
                    onRun = { onOpenDiscoverSection(DiscoverSection.JOBS); onDismiss() },
                ),
            )
            add(
                CommandPaletteItem(
                    id = "courses",
                    groupEn = "Directories",
                    groupBn = "ডিরেক্টরি",
                    labelEn = "Browse Academy Courses",
                    labelBn = "একাডেমি কোর্স দেখুন",
                    keywords = "learn academy courses lms study",
                    icon = Icons.Rounded.School,
                    onRun = { onOpenDiscoverSection(DiscoverSection.COURSES); onDismiss() },
                ),
            )
            add(
                CommandPaletteItem(
                    id = "explore",
                    groupEn = "Directories",
                    groupBn = "ডিরেক্টরি",
                    labelEn = "Global Search & Explore",
                    labelBn = "সার্চ ও এক্সপ্লোর করুন",
                    keywords = "search discover events gigs projects people",
                    icon = Icons.Rounded.Explore,
                    onRun = { onOpenDiscoverSection(DiscoverSection.SEARCH); onDismiss() },
                ),
            )
            add(
                CommandPaletteItem(
                    id = "settings",
                    groupEn = "Preferences",
                    groupBn = "পছন্দসমূহ",
                    labelEn = "Settings & Diagnostics",
                    labelBn = "সেটিংস ও ডায়াগনস্টিকস",
                    keywords = "settings privacy account sync diagnostics",
                    icon = Icons.Rounded.Settings,
                    onRun = { onOpenSettings(); onDismiss() },
                ),
            )
            add(
                CommandPaletteItem(
                    id = "theme-light",
                    groupEn = "Preferences",
                    groupBn = "পছন্দসমূহ",
                    labelEn = "Theme: Light",
                    labelBn = "থিম: হালকা",
                    keywords = "theme light mode appearance",
                    icon = Icons.Rounded.LightMode,
                    onRun = { onChangeTheme(ThemeMode.LIGHT); onDismiss() },
                ),
            )
            add(
                CommandPaletteItem(
                    id = "theme-dark",
                    groupEn = "Preferences",
                    groupBn = "পছন্দসমূহ",
                    labelEn = "Theme: Dark",
                    labelBn = "থিম: গাঢ়",
                    keywords = "theme dark night mode appearance",
                    icon = Icons.Rounded.DarkMode,
                    onRun = { onChangeTheme(ThemeMode.DARK); onDismiss() },
                ),
            )
            add(
                CommandPaletteItem(
                    id = "theme-hc",
                    groupEn = "Preferences",
                    groupBn = "পছন্দসমূহ",
                    labelEn = "Theme: High Contrast (AAA)",
                    labelBn = "থিম: হাই কনট্রাস্ট (AAA)",
                    keywords = "theme high contrast accessibility aaa",
                    icon = Icons.Rounded.Contrast,
                    onRun = { onChangeTheme(ThemeMode.HIGH_CONTRAST); onDismiss() },
                ),
            )
            add(
                CommandPaletteItem(
                    id = "motion-toggle",
                    groupEn = "Preferences",
                    groupBn = "পছন্দসমূহ",
                    labelEn = when (motionPreference) {
                        MotionPreference.FULL_3D -> "Motion: Switch to Balanced"
                        MotionPreference.BALANCED -> "Motion: Switch to Reduced"
                        MotionPreference.REDUCED -> "Motion: Switch to Full 3D Spatial"
                    },
                    labelBn = when (motionPreference) {
                        MotionPreference.FULL_3D -> "মোশন: ভারসাম্যপূর্ণ করুন"
                        MotionPreference.BALANCED -> "মোশন: কম মোশন করুন"
                        MotionPreference.REDUCED -> "মোশন: পূর্ণ থ্রিডি স্প্যাশাল করুন"
                    },
                    keywords = "motion 3d animation reduced spatial",
                    icon = Icons.Rounded.Animation,
                    onRun = {
                        val next = when (motionPreference) {
                            MotionPreference.FULL_3D -> MotionPreference.BALANCED
                            MotionPreference.BALANCED -> MotionPreference.REDUCED
                            MotionPreference.REDUCED -> MotionPreference.FULL_3D
                        }
                        onChangeMotion(next)
                        onDismiss()
                    },
                ),
            )
            add(
                CommandPaletteItem(
                    id = "lang-toggle",
                    groupEn = "Preferences",
                    groupBn = "পছন্দসমূহ",
                    labelEn = if (bn) "Switch Language to English" else "Switch Language to বাংলা",
                    labelBn = if (bn) "ভাষা English-এ পরিবর্তন করুন" else "ভাষা বাংলায় পরিবর্তন করুন",
                    keywords = "language bangla english locale bn en",
                    icon = Icons.Rounded.Language,
                    onRun = {
                        onChangeLanguage(if (bn) AppLanguage.EN else AppLanguage.BN)
                        onDismiss()
                    },
                ),
            )
        }
    }

    val filtered = remember(query, allItems) {
        val needle = query.trim().lowercase()
        if (needle.isBlank()) {
            allItems
        } else {
            allItems.filter { item ->
                item.labelEn.lowercase().contains(needle) ||
                    item.labelBn.lowercase().contains(needle) ||
                    item.keywords.contains(needle) ||
                    item.groupEn.lowercase().contains(needle) ||
                    item.groupBn.contains(needle)
            }
        }
    }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = MaterialTheme.colorScheme.surface,
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp)
                .padding(bottom = 20.dp),
        ) {
            Text(
                text = if (bn) "দ্রুত কমান্ড ও নেভিগেশন" else "Quick Jump & Commands",
                style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold),
                color = MaterialTheme.colorScheme.onSurface,
            )
            Spacer(Modifier.height(10.dp))
            OutlinedTextField(
                value = query,
                onValueChange = { query = it },
                modifier = Modifier.fillMaxWidth(),
                singleLine = true,
                shape = RoundedCornerShape(16.dp),
                placeholder = {
                    Text(
                        if (bn) "বিএসডিসিতে খুঁজুন বা কমান্ড লিখুন…"
                        else "Jump to screen or run a command…",
                    )
                },
                leadingIcon = { Icon(Icons.Rounded.Search, contentDescription = null) },
                trailingIcon = {
                    if (query.isNotEmpty()) {
                        IconButton(onClick = { query = "" }) {
                            Icon(
                                Icons.Rounded.Close,
                                contentDescription = if (bn) "মুছুন" else "Clear",
                            )
                        }
                    }
                },
            )
            Spacer(Modifier.height(10.dp))
            HorizontalDivider(color = colors.border)
            LazyColumn(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(max = 420.dp)
                    .padding(top = 6.dp),
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                if (filtered.isEmpty()) {
                    item {
                        Text(
                            text = if (bn) "কোনো কমান্ড মেলেনি" else "No matching command",
                            style = MaterialTheme.typography.bodyMedium,
                            color = colors.mutedText,
                            modifier = Modifier.padding(vertical = 24.dp, horizontal = 8.dp),
                        )
                    }
                } else {
                    items(filtered, key = { it.id }) { item ->
                        Surface(
                            color = MaterialTheme.colorScheme.surface,
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(14.dp))
                                .clickable(onClick = item.onRun),
                        ) {
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(horizontal = 12.dp, vertical = 12.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(12.dp),
                            ) {
                                Icon(
                                    imageVector = item.icon,
                                    contentDescription = null,
                                    tint = colors.brandStrong,
                                    modifier = Modifier.size(20.dp),
                                )
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(
                                        text = if (bn) item.labelBn else item.labelEn,
                                        style = MaterialTheme.typography.bodyMedium.copy(
                                            fontWeight = FontWeight.Medium,
                                        ),
                                        color = MaterialTheme.colorScheme.onSurface,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                    Text(
                                        text = if (bn) item.groupBn else item.groupEn,
                                        style = MaterialTheme.typography.labelSmall,
                                        color = colors.mutedText,
                                        maxLines = 1,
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
