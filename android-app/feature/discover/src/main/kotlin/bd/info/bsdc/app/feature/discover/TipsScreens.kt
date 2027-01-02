package bd.info.bsdc.app.feature.discover

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Lightbulb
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
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import bd.info.bsdc.app.core.designsystem.BsdcBackButton
import bd.info.bsdc.app.core.designsystem.BsdcBadge
import bd.info.bsdc.app.core.designsystem.BsdcCard
import bd.info.bsdc.app.core.designsystem.BsdcEmptyState
import bd.info.bsdc.app.core.designsystem.BsdcResponsiveContainer
import bd.info.bsdc.app.core.designsystem.BsdcSectionHeader
import bd.info.bsdc.app.core.designsystem.BsdcStatusBanner
import bd.info.bsdc.app.core.designsystem.BsdcTone
import bd.info.bsdc.app.core.model.AppLanguage

/**
 * AI tech tips — the Android twin of the web `/tips` directory and
 * `/tips/[slug]` page (0233). Same RPCs, same published-only rows, same
 * tag/difficulty filters; push deep links (`/tips/<slug>`) land here via
 * `BsdcNavGraph.resolveNativePath`.
 */

@Composable
fun TipsListScreen(
    repository: DiscoverRepository,
    language: AppLanguage,
    onBack: () -> Unit,
    onOpenTip: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    val bn = language == AppLanguage.BN
    var tips by remember { mutableStateOf<List<AiTipSummaryDto>>(emptyList()) }
    var tags by remember { mutableStateOf<List<AiTipTagDto>>(emptyList()) }
    var selectedTag by remember { mutableStateOf<String?>(null) }
    var loading by remember { mutableStateOf(true) }
    var error by remember { mutableStateOf<String?>(null) }
    var reloadNonce by remember { mutableStateOf(0) }

    LaunchedEffect(selectedTag, reloadNonce) {
        loading = true
        error = null
        repository.fetchTips(tag = selectedTag)
            .onSuccess { tips = it }
            .onFailure { failure -> error = failure.localizedMessage ?: "Could not load tips." }
        repository.fetchTipTags().onSuccess { tags = it }
        loading = false
    }

    Column(modifier = modifier.fillMaxSize()) {
        Row(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            BsdcBackButton(onClick = onBack)
            Text(
                text = if (bn) "AI টেক টিপস" else "AI tech tips",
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
                item {
                    BsdcSectionHeader(
                        title = if (bn) "AI টেক টিপস" else "AI tech tips",
                        subtitle = if (bn) {
                            "প্রতিদিন তৈরি হওয়া মাইক্রো-টিপস, চলনসই উদাহরণসহ।"
                        } else {
                            "Fresh micro-tips generated every day, each with a runnable example."
                        },
                    )
                }
                if (tags.isNotEmpty()) {
                    item {
                        LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            items(tags, key = { it.tag }) { entry ->
                                FilterChip(
                                    selected = selectedTag == entry.tag,
                                    onClick = {
                                        selectedTag = if (selectedTag == entry.tag) null else entry.tag
                                    },
                                    label = { Text("${entry.tag} · ${entry.tipsCount}") },
                                )
                            }
                        }
                    }
                }
                if (loading) {
                    item {
                        Column(
                            modifier = Modifier.fillMaxWidth().padding(32.dp),
                            horizontalAlignment = Alignment.CenterHorizontally,
                        ) {
                            CircularProgressIndicator()
                        }
                    }
                }
                error?.let { message ->
                    item {
                        BsdcStatusBanner(
                            title = if (bn) "টিপস লোড করা যায়নি" else "Could not load tips",
                            body = message,
                            tone = BsdcTone.BAD,
                            actionLabel = if (bn) "আবার চেষ্টা করুন" else "Try again",
                            onAction = { reloadNonce += 1 },
                        )
                    }
                }
                if (!loading && error == null && tips.isEmpty()) {
                    item {
                        BsdcEmptyState(
                            icon = Icons.Rounded.Lightbulb,
                            title = if (bn) "এখনো কোনো টিপস মেলেনি" else "No tips match yet",
                            subtitle = if (bn) {
                                "অন্য ফিল্টার দিয়ে চেষ্টা করুন।"
                            } else {
                                "Try another filter to browse every tip."
                            },
                        )
                    }
                }
                items(tips, key = { it.slug }) { tip ->
                    BsdcCard(onClick = { onOpenTip(tip.slug) }) {
                        Column(modifier = Modifier.padding(16.dp)) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text(
                                    text = tip.title,
                                    style = MaterialTheme.typography.titleSmall,
                                    fontWeight = FontWeight.Bold,
                                    modifier = Modifier.weight(1f),
                                )
                                BsdcBadge(label = tip.difficulty, tone = BsdcTone.NEUTRAL)
                            }
                            Text(
                                text = tip.summary,
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                modifier = Modifier.padding(top = 6.dp),
                            )
                            if (tip.categoryTags.isNotEmpty()) {
                                Text(
                                    text = tip.categoryTags.joinToString("  ") { "#$it" },
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.primary,
                                    modifier = Modifier.padding(top = 8.dp),
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
fun TipDetailScreen(
    slug: String,
    repository: DiscoverRepository,
    language: AppLanguage,
    onBack: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val bn = language == AppLanguage.BN
    var tip by remember(slug) { mutableStateOf<AiTipDetailDto?>(null) }
    var loading by remember(slug) { mutableStateOf(true) }
    var error by remember(slug) { mutableStateOf<String?>(null) }
    var notFound by remember(slug) { mutableStateOf(false) }
    var reloadNonce by remember { mutableStateOf(0) }

    LaunchedEffect(slug, reloadNonce) {
        loading = true
        error = null
        notFound = false
        repository.fetchTip(slug)
            .onSuccess { fetched ->
                tip = fetched
                notFound = fetched == null
            }
            .onFailure { failure -> error = failure.localizedMessage ?: "Could not load this tip." }
        loading = false
    }

    Column(modifier = modifier.fillMaxSize()) {
        Row(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            BsdcBackButton(onClick = onBack)
            Text(
                text = tip?.title ?: (if (bn) "টিপস" else "Tip"),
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
                        Column(
                            modifier = Modifier.fillMaxWidth().padding(32.dp),
                            horizontalAlignment = Alignment.CenterHorizontally,
                        ) {
                            CircularProgressIndicator()
                        }
                    }
                }
                error?.let { message ->
                    item {
                        BsdcStatusBanner(
                            title = if (bn) "টিপস লোড করা যায়নি" else "Could not load this tip",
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
                            icon = Icons.Rounded.Lightbulb,
                            title = if (bn) "এই টিপসটি নেই" else "This tip does not exist",
                            subtitle = if (bn) {
                                "এটি সরিয়ে ফেলা হতে পারে।"
                            } else {
                                "It may have been retired, or the address is mistyped."
                            },
                            actionLabel = if (bn) "সব টিপস" else "All tips",
                            onAction = onBack,
                        )
                    }
                }
                tip?.let { current ->
                    item {
                        Text(
                            text = current.title,
                            style = MaterialTheme.typography.headlineSmall,
                            fontWeight = FontWeight.Bold,
                        )
                    }
                    item {
                        Text(
                            text = current.summary,
                            style = MaterialTheme.typography.bodyLarge,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    item {
                        BsdcBadge(label = current.difficulty, tone = BsdcTone.NEUTRAL)
                    }
                    itemsIndexed(current.markdownBody.split("```")) { index, segment ->
                        TipMarkdownSegment(segment = segment, isCode = index % 2 == 1)
                    }
                    if (current.categoryTags.isNotEmpty()) {
                        item {
                            Text(
                                text = current.categoryTags.joinToString("  ") { "#$it" },
                                style = MaterialTheme.typography.labelMedium,
                                color = MaterialTheme.colorScheme.primary,
                            )
                        }
                    }
                    item {
                        Text(
                            text = if (bn) {
                                "AI দিয়ে তৈরি, বিএসডিসি প্রকাশনা পরীক্ষায় যাচাই করা।"
                            } else {
                                "Generated with AI, reviewed against the BSDC publishing checks."
                            },
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
            }
        }
    }
}

/**
 * Minimal markdown segment renderer: odd segments (between ``` fences) are
 * code blocks with the language line dropped; even segments are prose with
 * heading markers stripped. Deliberately plain — tips are short by design.
 */
@Composable
private fun TipMarkdownSegment(segment: String, isCode: Boolean) {
    if (isCode) {
        val body = segment.substringAfter("\n", segment).trimEnd('\n')
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(12.dp))
                .background(MaterialTheme.colorScheme.surfaceVariant)
                .padding(12.dp),
        ) {
            Text(
                text = body,
                style = MaterialTheme.typography.bodySmall,
                fontFamily = FontFamily.Monospace,
            )
        }
    } else {
        val text = segment.lines()
            .joinToString("\n") { line -> line.trim().trimStart('#', ' ', '*', '-') }
            .trim()
        if (text.isNotBlank()) {
            Text(text = text, style = MaterialTheme.typography.bodyMedium)
        }
    }
}
