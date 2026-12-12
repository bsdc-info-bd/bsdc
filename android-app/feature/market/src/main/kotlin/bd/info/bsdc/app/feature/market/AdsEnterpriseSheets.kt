package bd.info.bsdc.app.feature.market

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Edit
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import bd.info.bsdc.app.core.designsystem.BsdcBadge
import bd.info.bsdc.app.core.designsystem.BsdcButton
import bd.info.bsdc.app.core.designsystem.BsdcCard
import bd.info.bsdc.app.core.designsystem.BsdcStatusBanner
import bd.info.bsdc.app.core.designsystem.BsdcThemeTokens
import bd.info.bsdc.app.core.designsystem.BsdcTone
import kotlinx.coroutines.launch
import java.util.Locale

private fun poishaToTakaLabel(poisha: Long): String {
    val taka = poisha / 100.0
    return if (poisha % 100L == 0L) "৳${poisha / 100L}" else String.format(Locale.US, "৳%.2f", taka)
}

/**
 * Wallet transaction ledger sheet backed by `ad_wallet_history` RPC.
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun AdWalletLedgerSheet(
    visible: Boolean,
    bn: Boolean,
    repository: AdsRepository,
    onDismiss: () -> Unit,
) {
    if (!visible) return
    var entries by remember { mutableStateOf<List<AdWalletEntryDto>>(emptyList()) }
    var filter by remember { mutableStateOf("all") }
    var loading by remember { mutableStateOf(true) }
    var error by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(visible) {
        loading = true
        repository.fetchWalletHistory(limit = 80)
            .onSuccess {
                entries = it
                error = null
            }
            .onFailure { error = it.message }
        loading = false
    }

    ModalBottomSheet(onDismissRequest = onDismiss) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Text(
                text = if (bn) "অ্যাড ওয়ালেট লেজার" else "Ad Wallet Ledger",
                style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold),
            )
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                listOf("all", "credit", "spend", "refund").forEach { key ->
                    FilterChip(
                        selected = filter == key,
                        onClick = { filter = key },
                        label = { Text(key.replaceFirstChar { it.uppercase() }) },
                    )
                }
            }
            error?.let {
                BsdcStatusBanner(
                    title = if (bn) "লোড করা যায়নি" else "Load failed",
                    body = it,
                    tone = BsdcTone.BAD,
                )
            }
            val shown = entries.filter { e ->
                filter == "all" || e.kind.contains(filter, ignoreCase = true)
            }
            if (!loading && shown.isEmpty()) {
                Text(
                    text = if (bn) "কোনো লেনদেন পাওয়া যায়নি।" else "No wallet transactions found.",
                    style = MaterialTheme.typography.bodySmall,
                    color = BsdcThemeTokens.colors.mutedText,
                    modifier = Modifier.padding(vertical = 16.dp),
                )
            } else {
                LazyColumn(
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(max = 360.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    items(shown, key = { it.id.ifBlank { "${it.createdAt}-${it.amount}" } }) { row ->
                        BsdcCard {
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(12.dp),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(
                                        text = row.memo.ifBlank { row.kind },
                                        style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.SemiBold),
                                    )
                                    Text(
                                        text = "${row.kind} · ${row.createdAt.take(10)}",
                                        style = MaterialTheme.typography.labelSmall,
                                        color = BsdcThemeTokens.colors.mutedText,
                                    )
                                }
                                BsdcBadge(
                                    label = poishaToTakaLabel(row.amount),
                                    tone = if (row.amount >= 0) BsdcTone.OK else BsdcTone.WARN,
                                )
                            }
                        }
                    }
                }
            }
            TextButton(onClick = onDismiss, modifier = Modifier.align(Alignment.End)) {
                Text(if (bn) "বন্ধ করুন" else "Close")
            }
        }
    }
}

/**
 * Off-app business ad credit billing reference submission & status tracker
 * (`request_ad_credits` + `my_ad_credit_requests`). Displays an explicit Play Store
 * B2B off-app billing disclosure.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AdCreditTopUpSheet(
    visible: Boolean,
    bn: Boolean,
    repository: AdsRepository,
    onDismiss: () -> Unit,
    onSubmitted: () -> Unit = {},
) {
    if (!visible) return
    val scope = rememberCoroutineScope()
    var creditsText by remember { mutableStateOf("500") }
    var senderNumber by remember { mutableStateOf("") }
    var txnId by remember { mutableStateOf("") }
    var requests by remember { mutableStateOf<List<AdCreditRequestDto>>(emptyList()) }
    var submitting by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(visible) {
        repository.fetchMyAdCreditRequests(limit = 30)
            .onSuccess { requests = it }
    }

    ModalBottomSheet(onDismissRequest = onDismiss) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Text(
                text = if (bn) "অ্যাড ক্রেডিট অনুরোধ (B2B ইনভয়েস)" else "Ad Credit Request (Business Billing)",
                style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold),
            )
            BsdcStatusBanner(
                title = if (bn) "অফ-অ্যাপ ব্যবসায়িক বিলিং তথ্য" else "Off-app business ad billing notice",
                body = if (bn) {
                    "বিজ্ঞাপন প্রচারের ক্রেডিট একটি ব্যবসায়িক (B2B) পরিষেবা। পেমেন্ট রেফারেন্স যাচাই করার পর স্টাফ রিভিউয়ের মাধ্যমে ক্রেডিট যুক্ত হয়; এটি ইন-অ্যাপ ডিজিটাল পণ্য নয়।"
                } else {
                    "Advertising credits are commercial B2B campaign funds reconciled via staff invoice review after an external transfer reference is submitted — not digital consumer content."
                },
                tone = BsdcTone.INFO,
            )
            OutlinedTextField(
                value = creditsText,
                onValueChange = { creditsText = it.filter(Char::isDigit).take(7) },
                label = { Text(if (bn) "ক্রেডিট পরিমাণ (৳)" else "Credit amount (BDT)") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
            )
            OutlinedTextField(
                value = senderNumber,
                onValueChange = { senderNumber = it.take(20) },
                label = { Text(if (bn) "প্রেরকের মোবাইল নম্বর (bKash)" else "Sender mobile (bKash ref)") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
            )
            OutlinedTextField(
                value = txnId,
                onValueChange = { txnId = it.trim().uppercase().take(32) },
                label = { Text(if (bn) "ট্রানজেকশন আইডি (TrxID)" else "Transaction reference (TrxID)") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
            )
            message?.let {
                Text(text = it, style = MaterialTheme.typography.bodySmall, color = BsdcThemeTokens.colors.brandStrong)
            }
            BsdcButton(
                label = if (bn) "অনুরোধ জমা দিন" else "Submit credit request",
                busy = submitting,
                enabled = !submitting && (creditsText.toIntOrNull() ?: 0) > 0 && senderNumber.isNotBlank() && txnId.length >= 4,
                onClick = {
                    val credits = creditsText.toIntOrNull() ?: return@BsdcButton
                    submitting = true
                    scope.launch {
                        repository.requestAdCredits(credits, senderNumber, txnId)
                            .onSuccess {
                                message = if (bn) "অনুরোধ রিভিউয়ের জন্য জমা হয়েছে।" else "Submitted for billing review."
                                txnId = ""
                                repository.fetchMyAdCreditRequests(limit = 30).onSuccess { requests = it }
                                onSubmitted()
                            }
                            .onFailure { err ->
                                message = err.message ?: (if (bn) "জমা দেওয়া যায়নি।" else "Submission failed.")
                            }
                        submitting = false
                    }
                },
                modifier = Modifier.fillMaxWidth(),
            )
            if (requests.isNotEmpty()) {
                Text(
                    text = if (bn) "সাম্প্রতিক অনুরোধসমূহ" else "Recent requests",
                    style = MaterialTheme.typography.titleSmall,
                )
                LazyColumn(
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(max = 180.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    items(requests, key = { it.id.ifBlank { it.txnId } }) { req ->
                        BsdcCard {
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(10.dp),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(
                                        text = "৳${req.credits} · ${req.txnId}",
                                        style = MaterialTheme.typography.bodySmall.copy(fontWeight = FontWeight.SemiBold),
                                    )
                                    if (req.reviewNote.isNotBlank()) {
                                        Text(
                                            text = req.reviewNote,
                                            style = MaterialTheme.typography.labelSmall,
                                            color = BsdcThemeTokens.colors.mutedText,
                                        )
                                    }
                                }
                                BsdcBadge(
                                    label = req.status.uppercase(),
                                    tone = when (req.status.lowercase()) {
                                        "approved" -> BsdcTone.OK
                                        "rejected" -> BsdcTone.BAD
                                        else -> BsdcTone.WARN
                                    },
                                )
                            }
                        }
                    }
                }
            }
            TextButton(onClick = onDismiss, modifier = Modifier.align(Alignment.End)) {
                Text(if (bn) "বন্ধ করুন" else "Close")
            }
        }
    }
}

/**
 * Campaign analytics & creative editor sheet backed by `campaign_daily`,
 * `campaign_creatives`, and `edit_campaign_creative`.
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun CampaignDetailAnalyticsSheet(
    campaign: AdCampaignDto?,
    bn: Boolean,
    repository: AdsRepository,
    onDismiss: () -> Unit,
) {
    if (campaign == null) return
    val scope = rememberCoroutineScope()
    val colors = BsdcThemeTokens.colors
    var daily by remember(campaign.id) { mutableStateOf<List<AdCampaignDayDto>>(emptyList()) }
    var creatives by remember(campaign.id) { mutableStateOf<List<AdCreativeItemDto>>(emptyList()) }
    var metric by remember(campaign.id) { mutableStateOf("impressions") }
    var editing by remember(campaign.id) { mutableStateOf<AdCreativeItemDto?>(null) }
    var editHeadline by remember(editing?.id) { mutableStateOf(editing?.headline.orEmpty()) }
    var editBody by remember(editing?.id) { mutableStateOf(editing?.body.orEmpty()) }
    var editCta by remember(editing?.id) { mutableStateOf(editing?.ctaLabel.orEmpty()) }
    var savingCreative by remember { mutableStateOf(false) }

    LaunchedEffect(campaign.id) {
        repository.fetchCampaignDaily(campaign.id, days = 14).onSuccess { daily = it }
        repository.fetchCampaignCreatives(campaign.id).onSuccess { creatives = it }
    }

    ModalBottomSheet(onDismissRequest = onDismiss) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Text(
                text = campaign.name,
                style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold),
            )
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                listOf("impressions", "clicks", "spend").forEach { key ->
                    FilterChip(
                        selected = metric == key,
                        onClick = { metric = key },
                        label = {
                            Text(
                                when (key) {
                                    "impressions" -> if (bn) "ইমপ্রেশন" else "Impressions"
                                    "clicks" -> if (bn) "ক্লিক" else "Clicks"
                                    else -> if (bn) "খরচ (৳)" else "Spend (৳)"
                                },
                            )
                        },
                    )
                }
            }
            if (daily.isNotEmpty()) {
                val values = daily.takeLast(14).map { d ->
                    when (metric) {
                        "clicks" -> d.clicks.toFloat()
                        "spend" -> d.spend / 100f
                        else -> d.impressions.toFloat()
                    }
                }
                val maxVal = (values.maxOrNull() ?: 1f).coerceAtLeast(1f)
                val barColor = colors.brandStrong
                BsdcCard {
                    Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Canvas(
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(110.dp),
                        ) {
                            val gap = 6.dp.toPx()
                            val barWidth = ((size.width - gap * (values.size - 1)) / values.size.coerceAtLeast(1))
                                .coerceAtLeast(4f)
                            values.forEachIndexed { idx, v ->
                                val h = ((v / maxVal) * size.height).coerceAtLeast(4f)
                                val x = idx * (barWidth + gap)
                                drawRoundRect(
                                    color = barColor,
                                    topLeft = Offset(x, size.height - h),
                                    size = Size(barWidth, h),
                                    cornerRadius = CornerRadius(6f, 6f),
                                )
                            }
                        }
                        val totalImp = daily.sumOf { it.impressions }
                        val totalClk = daily.sumOf { it.clicks }
                        val ctr = if (totalImp > 0) String.format(Locale.US, "%.2f%%", (totalClk * 100.0) / totalImp) else "0.00%"
                        Text(
                            text = if (bn) "১৪ দিনের CTR: $ctr · ইমপ্রেশন: $totalImp · ক্লিক: $totalClk" else "14d CTR: $ctr · Impressions: $totalImp · Clicks: $totalClk",
                            style = MaterialTheme.typography.labelSmall,
                            color = colors.mutedText,
                        )
                    }
                }
            }

            Text(
                text = if (bn) "ক্রিয়েটিভসমূহ (${creatives.size})" else "Creatives (${creatives.size})",
                style = MaterialTheme.typography.titleSmall,
            )
            LazyColumn(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(max = 220.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                items(creatives, key = { it.id }) { cr ->
                    BsdcCard {
                        Column(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(12.dp),
                            verticalArrangement = Arrangement.spacedBy(4.dp),
                        ) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                BsdcBadge(label = cr.placement.uppercase(), tone = BsdcTone.INFO)
                                TextButton(
                                    onClick = {
                                        editing = cr
                                        editHeadline = cr.headline
                                        editBody = cr.body
                                        editCta = cr.ctaLabel
                                    },
                                ) {
                                    Text(if (bn) "সম্পাদনা" else "Edit")
                                }
                            }
                            Text(
                                text = cr.headline,
                                style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.Bold),
                            )
                            if (cr.body.isNotBlank()) {
                                Text(text = cr.body, style = MaterialTheme.typography.bodySmall)
                            }
                            Text(
                                text = "CTA: ${cr.ctaLabel} · ${cr.impressions} imp · ${cr.clicks} clicks",
                                style = MaterialTheme.typography.labelSmall,
                                color = colors.mutedText,
                            )
                        }
                    }
                }
            }
            TextButton(onClick = onDismiss, modifier = Modifier.align(Alignment.End)) {
                Text(if (bn) "বন্ধ করুন" else "Close")
            }
        }
    }

    val target = editing
    if (target != null) {
        AlertDialog(
            onDismissRequest = { editing = null },
            title = { Text(if (bn) "ক্রিয়েটিভ সম্পাদনা" else "Edit creative") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        value = editHeadline,
                        onValueChange = { editHeadline = it.take(120) },
                        label = { Text(if (bn) "শিরোনাম" else "Headline") },
                        singleLine = true,
                    )
                    OutlinedTextField(
                        value = editBody,
                        onValueChange = { editBody = it.take(280) },
                        label = { Text(if (bn) "বিবরণ" else "Body copy") },
                        minLines = 2,
                    )
                    OutlinedTextField(
                        value = editCta,
                        onValueChange = { editCta = it.take(40) },
                        label = { Text(if (bn) "বোতাম লেখা (CTA)" else "CTA label") },
                        singleLine = true,
                    )
                }
            },
            confirmButton = {
                BsdcButton(
                    label = if (bn) "সংরক্ষণ" else "Save",
                    leadingIcon = Icons.Rounded.Edit,
                    busy = savingCreative,
                    enabled = !savingCreative && editHeadline.isNotBlank(),
                    onClick = {
                        savingCreative = true
                        scope.launch {
                            repository.editCampaignCreative(target.id, editHeadline, editBody, editCta)
                                .onSuccess {
                                    creatives = creatives.map { item ->
                                        if (item.id == target.id) {
                                            item.copy(
                                                headline = editHeadline.trim(),
                                                body = editBody.trim(),
                                                ctaLabel = editCta.trim(),
                                            )
                                        } else {
                                            item
                                        }
                                    }
                                    editing = null
                                }
                            savingCreative = false
                        }
                    },
                )
            },
            dismissButton = {
                TextButton(onClick = { editing = null }) {
                    Text(if (bn) "বাতিল" else "Cancel")
                }
            },
        )
    }
}
