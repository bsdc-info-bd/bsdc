package bd.info.bsdc.app.feature.news

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import bd.info.bsdc.app.core.common.BanglaDigitFormatter
import bd.info.bsdc.app.core.designsystem.BsdcButton
import bd.info.bsdc.app.core.designsystem.BsdcLightTopBar
import bd.info.bsdc.app.core.designsystem.BsdcBackButton
import bd.info.bsdc.app.core.designsystem.BsdcCard
import bd.info.bsdc.app.core.designsystem.BsdcStatusBanner
import bd.info.bsdc.app.core.designsystem.BsdcTone
import bd.info.bsdc.app.core.model.AppLanguage
import bd.info.bsdc.app.core.model.BsdcError
import bd.info.bsdc.app.core.model.BsdcUiState
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SystemCheckScreen(
    state: BsdcUiState<SystemDiagnosticsSnapshot>,
    language: AppLanguage,
    onBack: () -> Unit,
    onRefresh: () -> Unit,
    onCopyReport: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    val bn = language == AppLanguage.BN
    val snapshot = when (state) {
        is BsdcUiState.Content -> state.value
        is BsdcUiState.Offline -> state.cachedValue
        else -> null
    }
    var copied by remember { mutableStateOf(false) }

    Scaffold(
        modifier = modifier,
        topBar = {
            BsdcLightTopBar(
                title = if (bn) "সিস্টেম ডায়াগনস্টিকস" else "System diagnostics",
                onBack = onBack,
                navigationIcon = { BsdcBackButton(onClick = onBack) },
            )
        },
    ) { innerPadding ->
        LazyColumn(
            modifier = Modifier.fillMaxSize().padding(innerPadding),
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            item {
                StatusCard(state = state, language = language)
            }
            if (snapshot != null) {
                item {
                    BsdcCard {
                        Text(
                            text = if (bn) "অ্যাপ ও সেবা" else "App and services",
                            style = MaterialTheme.typography.titleMedium,
                        )
                        DiagnosticRow(if (bn) "অ্যাপ সংস্করণ" else "App version", snapshot.appVersionName)
                        DiagnosticRow(if (bn) "সংস্করণ কোড" else "Version code", number(snapshot.appVersionCode.toLong(), language))
                        DiagnosticRow(if (bn) "অ্যান্ড্রয়েড এপিআই" else "Android API", number(snapshot.androidApiLevel.toLong(), language))
                        DiagnosticRow(if (bn) "ডিভাইস শ্রেণি" else "Device class", deviceClassLabel(snapshot.deviceClass, bn))
                        DiagnosticRow(if (bn) "ব্যাকএন্ড কনফিগারেশন" else "Backend configuration", statusLabel(snapshot.backendStatus, bn))
                        DiagnosticRow(if (bn) "ফায়ারবেস এসডিকে" else "Firebase SDK", statusLabel(snapshot.firebaseStatus, bn))
                    }
                }
                item {
                    BsdcCard {
                        Text(
                            text = if (bn) "লিংক, অফলাইন ও স্টোরেজ" else "Links, offline queue & storage",
                            style = MaterialTheme.typography.titleMedium,
                        )
                        DiagnosticRow(
                            if (bn) "অ্যাপ লিংক যাচাই" else "App Links verified",
                            appLinksLabel(snapshot, bn, language),
                        )
                        DiagnosticRow(
                            if (bn) "পাঠানোর অপেক্ষায় বার্তা" else "Messages waiting to send",
                            snapshot.pendingOutboxCount?.let { number(it.toLong(), language) } ?: unknownLabel(bn),
                        )
                        DiagnosticRow(
                            if (bn) "রুম ডেটাবেস" else "Room database",
                            snapshot.databaseBytes?.let { formatBytes(it, language) } ?: unknownLabel(bn),
                        )
                        DiagnosticRow(
                            if (bn) "ইমেজ ক্যাশ" else "Image cache",
                            snapshot.imageCacheBytes?.let { formatBytes(it, language) } ?: unknownLabel(bn),
                        )
                        DiagnosticRow(
                            if (bn) "শেষ সিঙ্ক" else "Last sync",
                            snapshot.lastSyncEpochMillis?.let { formatTimestamp(it, bn) }
                                ?: if (bn) "এখনও সিঙ্ক হয়নি" else "Not synced yet",
                        )
                        DiagnosticRow(
                            if (bn) "পুশ নিবন্ধন" else "Push registration",
                            if (snapshot.pushRegistrationStatus == DiagnosticsStatus.NOT_CHECKED) {
                                if (bn) "যাচাই করা হয়নি; টোকেন পড়া হয়নি" else "Not checked; no token was read"
                            } else {
                                statusLabel(snapshot.pushRegistrationStatus, bn)
                            },
                        )
                    }
                }
                item {
                    BsdcCard {
                        Text(
                            text = if (bn) "সহায়তার রিপোর্ট" else "Support report",
                            style = MaterialTheme.typography.titleMedium,
                        )
                        Text(
                            text = if (bn) {
                                "রিপোর্টে শুধু অ্যাপের সংস্করণ ও অ-গোপনীয় অবস্থা থাকবে। কোনো লগইন, পুশ বা API টোকেন এতে পড়া বা কপি করা হয় না।"
                            } else {
                                "The report contains app version and non-secret status only. Login, push, and API tokens are never read or copied."
                            },
                            style = MaterialTheme.typography.bodySmall,
                        )
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            BsdcButton(
                                label = if (copied) {
                                    if (bn) "কপি হয়েছে" else "Copied"
                                } else if (bn) {
                                    "ডায়াগনস্টিকস কপি করুন"
                                } else {
                                    "Copy diagnostics"
                                },
                                secondary = true,
                                onClick = {
                                    onCopyReport(SystemDiagnosticsReportFormatter.format(snapshot))
                                    copied = true
                                },
                            )
                            OutlinedButton(
                                onClick = {
                                    copied = false
                                    onRefresh()
                                },
                            ) {
                                Icon(Icons.Rounded.Refresh, contentDescription = null)
                                Spacer(Modifier.size(6.dp))
                                Text(if (bn) "রিফ্রেশ" else "Refresh")
                            }
                        }
                        if (snapshot.remoteProbeStatus == DiagnosticsStatus.NOT_CHECKED) {
                            Text(
                                text = if (bn) {
                                    "এই সংস্করণে দূরবর্তী নেটওয়ার্ক পরীক্ষা চালানো হয় না।"
                                } else {
                                    "Remote network health probes are not run in this version."
                                },
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                }
            } else if (state is BsdcUiState.Loading) {
                item {
                    BsdcCard {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            CircularProgressIndicator(modifier = Modifier.size(22.dp), strokeWidth = 2.dp)
                            Text(if (bn) "ডায়াগনস্টিকস লোড হচ্ছে" else "Loading diagnostics")
                        }
                    }
                }
            }
            item {
                OutlinedButton(onClick = onRefresh, modifier = Modifier.fillMaxWidth()) {
                    Icon(Icons.Rounded.Refresh, contentDescription = null)
                    Spacer(Modifier.size(6.dp))
                    Text(if (bn) "আবার চেষ্টা করুন" else "Retry diagnostics")
                }
            }
        }
    }
}

@Composable
private fun StatusCard(state: BsdcUiState<SystemDiagnosticsSnapshot>, language: AppLanguage) {
    val bn = language == AppLanguage.BN
    when (state) {
        BsdcUiState.Loading -> Unit
        is BsdcUiState.Content -> if (state.refreshing) {
            BsdcStatusBanner(
                title = if (bn) "হালনাগাদ হচ্ছে" else "Refreshing",
                body = if (bn) "স্থানীয় অবস্থা আবার পড়া হচ্ছে।" else "Reading local status again.",
                tone = BsdcTone.INFO,
            )
        }
        BsdcUiState.Empty -> BsdcStatusBanner(
            title = if (bn) "কোনো ডায়াগনস্টিক তথ্য নেই" else "No diagnostics available",
            body = if (bn) "আবার চেষ্টা করুন।" else "Try refreshing this screen.",
            tone = BsdcTone.INFO,
        )
        is BsdcUiState.Offline -> BsdcStatusBanner(
            title = if (bn) "অফলাইন অবস্থা" else "Offline status",
            body = if (state.cachedValue == null) {
                if (bn) "সংযোগ ফিরে এলে আবার চেষ্টা করুন।" else "Reconnect and retry the local check."
            } else {
                if (bn) "সংরক্ষিত ডায়াগনস্টিক তথ্য দেখানো হচ্ছে।" else "Showing the last available diagnostics."
            },
            tone = BsdcTone.WARN,
        )
        is BsdcUiState.Error -> BsdcStatusBanner(
            title = if (bn) "ডায়াগনস্টিকস লোড হয়নি" else "Diagnostics could not be loaded",
            body = state.error.toLocalizedCopy(language),
            tone = BsdcTone.BAD,
        )
        BsdcUiState.Unauthorized -> BsdcStatusBanner(
            title = if (bn) "সাইন-ইন প্রয়োজন" else "Sign-in required",
            body = BsdcError.Unauthorized.toLocalizedCopy(language),
            tone = BsdcTone.WARN,
        )
        BsdcUiState.Restricted -> BsdcStatusBanner(
            title = if (bn) "অনুমতি নেই" else "Access restricted",
            body = BsdcError.Forbidden.toLocalizedCopy(language),
            tone = BsdcTone.BAD,
        )
    }
}

@Composable
private fun DiagnosticRow(label: String, value: String) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(label, modifier = Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
        Text(value, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

private fun appLinksLabel(
    snapshot: SystemDiagnosticsSnapshot,
    bangla: Boolean,
    language: AppLanguage,
): String = when {
    !snapshot.appLinks.platformSupported -> if (bangla) "এই অ্যান্ড্রয়েড সংস্করণে নেই" else "Not available on this Android version"
    snapshot.appLinks.verifiedHostCount == null -> unknownLabel(bangla)
    else -> {
        val verified = snapshot.appLinks.verifiedHostCount.coerceIn(0, snapshot.appLinks.expectedHostCount.coerceAtLeast(0))
        val expected = snapshot.appLinks.expectedHostCount.coerceAtLeast(0)
        if (bangla) {
            "${number(verified.toLong(), language)} / ${number(expected.toLong(), language)} যাচাইকৃত"
        } else {
            "$verified / $expected verified"
        }
    }
}

private fun statusLabel(status: DiagnosticsStatus, bangla: Boolean): String = when (status) {
    DiagnosticsStatus.READY -> if (bangla) "প্রস্তুত" else "Ready"
    DiagnosticsStatus.NOT_CONFIGURED -> if (bangla) "কনফিগার করা নেই" else "Not configured"
    DiagnosticsStatus.UNKNOWN -> unknownLabel(bangla)
    DiagnosticsStatus.NOT_CHECKED -> if (bangla) "যাচাই করা হয়নি" else "Not checked"
}

private fun deviceClassLabel(deviceClass: DiagnosticsDeviceClass, bangla: Boolean): String = when (deviceClass) {
    DiagnosticsDeviceClass.PHONE -> if (bangla) "ফোন" else "Phone"
    DiagnosticsDeviceClass.LARGE_SCREEN -> if (bangla) "ট্যাবলেট / বড় পর্দা" else "Tablet / large screen"
    DiagnosticsDeviceClass.UNKNOWN -> unknownLabel(bangla)
}

private fun formatBytes(bytes: Long, language: AppLanguage): String =
    "${BanglaDigitFormatter.formatCount(bytes.coerceAtLeast(0), language)} bytes"

private fun number(value: Long, language: AppLanguage): String = BanglaDigitFormatter.formatCount(value.coerceAtLeast(0), language)

private fun formatTimestamp(epochMillis: Long, bangla: Boolean): String {
    val locale = if (bangla) Locale("bn", "BD") else Locale.US
    return SimpleDateFormat("yyyy-MM-dd HH:mm", locale).format(Date(epochMillis))
}

private fun unknownLabel(bangla: Boolean): String = if (bangla) "অজানা" else "Unknown"
