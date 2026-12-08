package bd.info.bsdc.app.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.AdminPanelSettings
import androidx.compose.material.icons.rounded.Campaign
import androidx.compose.material.icons.rounded.DevicesOther
import androidx.compose.material.icons.rounded.Login
import androidx.compose.material.icons.rounded.Logout
import androidx.compose.material.icons.rounded.Newspaper
import androidx.compose.material.icons.rounded.Person
import androidx.compose.material.icons.rounded.Security
import androidx.compose.material.icons.rounded.Settings
import androidx.compose.material.icons.rounded.ShoppingBag
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import bd.info.bsdc.app.core.designsystem.BsdcAuroraSurface
import bd.info.bsdc.app.core.designsystem.BsdcThemeTokens
import bd.info.bsdc.app.core.media.BsdcAvatar
import bd.info.bsdc.app.core.model.AppLanguage
import bd.info.bsdc.app.core.model.MotionPreference
import bd.info.bsdc.app.core.model.ThemeMode
import coil3.ImageLoader

/**
 * Spatial Emerald 2.0 account, quick-settings, and ecosystem drawer sheet.
 * Declutters the `TopAppBar` from 6 crowded icons to 3 clean targets while
 * keeping Language, Theme (including AAA High-Contrast), Spatial 3D Motion,
 * Permissions, Settings, Marketplace, Ads, News, and Sign-Out (incl. global
 * session revocation) one tap away.
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun BsdcAccountDrawerSheet(
    signedIn: Boolean,
    displayName: String,
    handle: String?,
    avatarUrl: String,
    imageLoader: ImageLoader,
    allPermissionsGranted: Boolean,
    language: AppLanguage,
    themeMode: ThemeMode,
    motionPreference: MotionPreference,
    onDismiss: () -> Unit,
    onOpenProfile: () -> Unit,
    onOpenSignIn: () -> Unit,
    onOpenMarketplace: () -> Unit,
    onOpenAds: () -> Unit,
    onOpenNews: () -> Unit,
    onOpenPermissions: () -> Unit,
    onOpenSettings: () -> Unit,
    onChangeLanguage: (AppLanguage) -> Unit,
    onChangeTheme: (ThemeMode) -> Unit,
    onChangeMotion: (MotionPreference) -> Unit,
    onSignOut: () -> Unit,
    onRevokeAllSessions: () -> Unit,
    staffRoleLabel: String? = null,
    onOpenStaffConsole: (() -> Unit)? = null,
) {
    BackHandler { onDismiss() }

    val bn = language == AppLanguage.BN
    val colors = BsdcThemeTokens.colors

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = MaterialTheme.colorScheme.surface,
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 16.dp)
                .padding(bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            BsdcAuroraSurface(cornerRadius = 20.dp) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(14.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    BsdcAvatar(
                        avatarUrl = avatarUrl,
                        displayName = displayName.ifBlank { "B" },
                        imageLoader = imageLoader,
                        size = 48.dp,
                    )
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = if (signedIn) {
                                displayName.ifBlank { if (bn) "বিএসডিসি সদস্য" else "BSDC Member" }
                            } else {
                                if (bn) "অতিথি মোড" else "Guest Mode"
                            },
                            style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold),
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        Text(
                            text = if (signedIn && !handle.isNullOrBlank()) {
                                "@${handle.removePrefix("@")}"
                            } else if (signedIn) {
                                if (bn) "যাচাইকৃত অ্যাকাউন্ট" else "Signed-in account"
                            } else {
                                if (bn) "পোস্ট ও মেসেঞ্জারের জন্য সাইন ইন করুন"
                                else "Sign in to post, chat & order"
                            },
                            style = MaterialTheme.typography.bodySmall,
                            color = colors.mutedText,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                    if (!signedIn) {
                        Button(onClick = { onDismiss(); onOpenSignIn() }) {
                            Icon(Icons.Rounded.Login, contentDescription = null, modifier = Modifier.size(16.dp))
                            Spacer(Modifier.size(6.dp))
                            Text(if (bn) "সাইন ইন" else "Sign in")
                        }
                    }
                }
            }

            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                if (signedIn) {
                    AccountSheetRow(
                        icon = Icons.Rounded.Person,
                        label = if (bn) "আমার প্রোফাইল" else "My Profile",
                        onClick = { onDismiss(); onOpenProfile() },
                    )
                }
                AccountSheetRow(
                    icon = Icons.Rounded.ShoppingBag,
                    label = if (bn) "মার্কেটপ্লেস ও শপ" else "Marketplace & Shop",
                    onClick = { onDismiss(); onOpenMarketplace() },
                )
                AccountSheetRow(
                    icon = Icons.Rounded.Campaign,
                    label = if (bn) "বিজ্ঞাপন ড্যাশবোর্ড" else "Ads Dashboard",
                    onClick = { onDismiss(); onOpenAds() },
                )
                AccountSheetRow(
                    icon = Icons.Rounded.Newspaper,
                    label = if (bn) "বিএসডিসি নিউজ রিডার" else "BSDC News Reader",
                    onClick = { onDismiss(); onOpenNews() },
                )
                AccountSheetRow(
                    icon = Icons.Rounded.Security,
                    label = if (bn) "অ্যাপ অনুমতিসমূহ" else "App Permissions",
                    badgeText = if (allPermissionsGranted) {
                        if (bn) "সক্রিয়" else "Ready"
                    } else {
                        if (bn) "অপেক্ষমাণ" else "Review"
                    },
                    iconTint = if (allPermissionsGranted) colors.brandStrong else colors.warn,
                    onClick = { onDismiss(); onOpenPermissions() },
                )
                AccountSheetRow(
                    icon = Icons.Rounded.Settings,
                    label = if (bn) "সেটিংস ও ডায়াগনস্টিকস" else "Settings & Diagnostics",
                    onClick = { onDismiss(); onOpenSettings() },
                )
                if (signedIn && !staffRoleLabel.isNullOrBlank() && onOpenStaffConsole != null) {
                    AccountSheetRow(
                        icon = Icons.Rounded.AdminPanelSettings,
                        label = if (bn) "স্টাফ কনসোল" else "Staff Console",
                        badgeText = staffRoleLabel,
                        iconTint = colors.brandStrong,
                        onClick = { onDismiss(); onOpenStaffConsole() },
                    )
                }
            }

            HorizontalDivider(color = colors.border)

            Text(
                text = if (bn) "ভাষা ও থিম" else "Language & Theme",
                style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.Bold),
                color = colors.mutedText,
            )
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                AppLanguage.entries.forEach { lang ->
                    FilterChip(
                        selected = language == lang,
                        onClick = { onChangeLanguage(lang) },
                        label = { Text(lang.nativeLabel) },
                    )
                }
                ThemeMode.entries.forEach { mode ->
                    FilterChip(
                        selected = themeMode == mode,
                        onClick = { onChangeTheme(mode) },
                        label = {
                            Text(
                                when (mode) {
                                    ThemeMode.SYSTEM -> if (bn) "সিস্টেম" else "System"
                                    ThemeMode.LIGHT -> if (bn) "হালকা" else "Light"
                                    ThemeMode.DARK -> if (bn) "গাঢ়" else "Dark"
                                    ThemeMode.HIGH_CONTRAST -> if (bn) "হাই কনট্রাস্ট" else "High Contrast"
                                },
                            )
                        },
                    )
                }
            }

            Text(
                text = if (bn) "মোশন ও থ্রিডি গভীরতা" else "Motion & 3D Depth",
                style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.Bold),
                color = colors.mutedText,
            )
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                MotionPreference.entries.forEach { pref ->
                    FilterChip(
                        selected = motionPreference == pref,
                        onClick = { onChangeMotion(pref) },
                        label = {
                            Text(
                                when (pref) {
                                    MotionPreference.FULL_3D -> if (bn) "পূর্ণ থ্রিডি" else "Full 3D"
                                    MotionPreference.BALANCED -> if (bn) "ভারসাম্যপূর্ণ" else "Balanced"
                                    MotionPreference.REDUCED -> if (bn) "কম মোশন" else "Reduced"
                                },
                            )
                        },
                    )
                }
            }

            if (signedIn) {
                HorizontalDivider(color = colors.border)
                AccountSheetRow(
                    icon = Icons.Rounded.DevicesOther,
                    label = if (bn) "সব ডিভাইস থেকে সাইন আউট" else "Sign out everywhere",
                    iconTint = colors.danger,
                    textColor = colors.danger,
                    onClick = { onDismiss(); onRevokeAllSessions() },
                )
                AccountSheetRow(
                    icon = Icons.Rounded.Logout,
                    label = if (bn) "সাইন আউট" else "Sign out",
                    iconTint = colors.danger,
                    textColor = colors.danger,
                    onClick = { onDismiss(); onSignOut() },
                )
            }
            Spacer(Modifier.height(4.dp))
        }
    }
}

@Composable
private fun AccountSheetRow(
    icon: ImageVector,
    label: String,
    onClick: () -> Unit,
    badgeText: String? = null,
    iconTint: Color = BsdcThemeTokens.colors.brandStrong,
    textColor: Color = MaterialTheme.colorScheme.onSurface,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .clickable(onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Icon(
            imageVector = icon,
            contentDescription = null,
            tint = iconTint,
            modifier = Modifier.size(20.dp),
        )
        Text(
            text = label,
            style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.Medium),
            color = textColor,
            modifier = Modifier.weight(1f),
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        if (!badgeText.isNullOrBlank()) {
            Text(
                text = badgeText,
                style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.SemiBold),
                color = iconTint,
            )
        }
    }
}
