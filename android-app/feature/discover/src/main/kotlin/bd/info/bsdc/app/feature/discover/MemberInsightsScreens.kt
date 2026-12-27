package bd.info.bsdc.app.feature.discover

import bd.info.bsdc.app.core.designsystem.SmartInputField
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Fireplace
import androidx.compose.material.icons.rounded.Send
import androidx.compose.material.icons.rounded.SmartToy
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import bd.info.bsdc.app.core.designsystem.BsdcBackButton
import bd.info.bsdc.app.core.designsystem.BsdcButton
import bd.info.bsdc.app.core.designsystem.BsdcCard
import bd.info.bsdc.app.core.designsystem.BsdcEmptyState
import bd.info.bsdc.app.core.designsystem.BsdcResponsiveContainer
import bd.info.bsdc.app.core.designsystem.BsdcStatusBanner
import bd.info.bsdc.app.core.designsystem.BsdcThemeTokens
import bd.info.bsdc.app.core.designsystem.BsdcTone
import bd.info.bsdc.app.core.model.AppLanguage
import java.time.LocalDate
import java.time.ZoneId
import java.util.TimeZone
import kotlinx.coroutines.launch

private fun copy(bn: Boolean, english: String, bangla: String): String = if (bn) bangla else english

@Composable
private fun insightHeader(
    language: AppLanguage,
    title: String,
    subtitle: String,
    onBack: () -> Unit,
) {
    Row(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        BsdcBackButton(onClick = onBack)
        Column(modifier = Modifier.padding(horizontal = 8.dp)) {
            Text(title, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
            Text(
                subtitle,
                style = MaterialTheme.typography.bodySmall,
                color = BsdcThemeTokens.colors.mutedText,
            )
        }
    }
}

/** Native daily streak and automatic-timezone reminder preferences. */
@Composable
fun StreakScreen(
    repository: MemberInsightsRepository,
    language: AppLanguage,
    signedIn: Boolean,
    onBack: () -> Unit,
    onOpenMiniAi: () -> Unit,
    onSignInRequired: () -> Unit,
    onNavigatePath: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    val bn = language == AppLanguage.BN
    var insights by remember { mutableStateOf<MemberInsights?>(null) }
    var loading by remember { mutableStateOf(signedIn) }
    var error by remember { mutableStateOf<String?>(null) }
    var reload by remember { mutableStateOf(0) }
    var preferences by remember { mutableStateOf(ReminderPreferences()) }
    var saving by remember { mutableStateOf(false) }
    var saved by remember { mutableStateOf(false) }
    var saveError by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()

    LaunchedEffect(signedIn, reload) {
        if (!signedIn) {
            insights = null
            preferences = ReminderPreferences()
            error = null
            loading = false
            return@LaunchedEffect
        }
        // Never render a previous member's cached insights while a new load is
        // in flight. A failed request must not leave stale account data visible.
        insights = null
        preferences = ReminderPreferences()
        saved = false
        saveError = false
        loading = true
        error = null
        val timezone = TimeZone.getDefault().id
        repository.syncDeviceTimezone(timezone)
        repository.fetchMemberInsights(timezone)
            .onSuccess { value ->
                insights = value
                preferences = ReminderPreferences(
                    reminderEnabled = value.reminderEnabled,
                    reminderTime = value.reminderTime,
                    miniAiEnabled = value.miniAiEnabled,
                )
            }
            .onFailure { error = it.message ?: copy(bn, "Could not load your streak.", "আপনার স্ট্রীক লোড করা যায়নি।") }
        loading = false
    }

    Column(modifier = modifier.fillMaxSize()) {
        insightHeader(
            language,
            copy(bn, "My daily streak", "আমার দৈনিক স্ট্রীক"),
            copy(bn, "One meaningful action a day", "প্রতিদিন একটি অর্থপূর্ণ কাজ"),
            onBack = onBack,
        )
        BsdcResponsiveContainer(modifier = Modifier.weight(1f), maxWidth = 900.dp) {
            if (!signedIn) {
                Column(modifier = Modifier.fillMaxSize().padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    BsdcEmptyState(
                        icon = Icons.Rounded.Fireplace,
                        title = copy(bn, "Sign in for your streak", "আপনার স্ট্রীকের জন্য সাইন ইন করুন"),
                        subtitle = copy(bn, "Your activity and reminders stay private to your account.", "আপনার কার্যকলাপ ও রিমাইন্ডার আপনার অ্যাকাউন্টে থাকবে।"),
                    )
                    Spacer(Modifier.height(12.dp))
                    BsdcButton(label = copy(bn, "Sign in", "সাইন ইন"), onClick = onSignInRequired)
                }
                return@BsdcResponsiveContainer
            }
            LazyColumn(
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(16.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                if (loading) item {
                    Column(modifier = Modifier.fillMaxWidth().padding(32.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                        CircularProgressIndicator()
                    }
                }
                error?.let { message -> item {
                    BsdcStatusBanner(
                        title = copy(bn, "Could not load your streak", "আপনার স্ট্রীক লোড করা যায়নি"),
                        body = message,
                        tone = BsdcTone.BAD,
                        actionLabel = copy(bn, "Try again", "আবার চেষ্টা করুন"),
                        onAction = { reload += 1 },
                    )
                } }
                insights?.let { value ->
                    item {
                        BsdcCard {
                            Text(
                                copy(bn, "Current streak", "বর্তমান স্ট্রীক"),
                                style = MaterialTheme.typography.titleMedium,
                                color = BsdcThemeTokens.colors.mutedText,
                            )
                            Text(
                                "${value.currentStreak} ${copy(bn, "days", "দিন")}",
                                style = MaterialTheme.typography.headlineMedium,
                                fontWeight = FontWeight.Bold,
                                color = BsdcThemeTokens.colors.brandStrong,
                            )
                            Text(
                                copy(bn, "Longest streak: ${value.longestStreak} days", "দীর্ঘতম স্ট্রীক: ${value.longestStreak} দিন"),
                                style = MaterialTheme.typography.bodyMedium,
                            )
                            Text(
                                if (value.activeToday) copy(bn, "Checked in today", "আজ চেক ইন করেছেন") else copy(bn, "Today is still open", "আজ এখনো খোলা"),
                                style = MaterialTheme.typography.bodySmall,
                                color = BsdcThemeTokens.colors.brandStrong,
                            )
                        }
                    }
                    item {
                        BsdcCard {
                            Text(
                                copy(bn, "Your last 7 days", "গত ৭ দিন"),
                                style = MaterialTheme.typography.titleMedium,
                                fontWeight = FontWeight.Bold,
                            )
                            val active = value.activeDates.toSet()
                            val zone = runCatching { ZoneId.of(value.timezone) }.getOrDefault(ZoneId.of("Asia/Dhaka"))
                            val today = LocalDate.now(zone)
                            (6 downTo 0).forEach { offset ->
                                val date = today.minusDays(offset.toLong())
                                val key = date.toString()
                                Row(
                                    modifier = Modifier.fillMaxWidth().padding(vertical = 5.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    Text(key, modifier = Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
                                    Text(
                                        if (key in active) copy(bn, "Active", "সক্রিয়") else copy(bn, "No activity", "কার্যকলাপ নেই"),
                                        color = if (key in active) BsdcThemeTokens.colors.brandStrong else BsdcThemeTokens.colors.mutedText,
                                        style = MaterialTheme.typography.bodySmall,
                                    )
                                }
                            }
                        }
                    }
                    item {
                        BsdcCard {
                            Text(
                                copy(bn, "Everyday reminders", "প্রতিদিনের রিমাইন্ডার"),
                                style = MaterialTheme.typography.titleMedium,
                                fontWeight = FontWeight.Bold,
                            )
                            Text(
                                copy(bn, "A push at your local time when today still needs activity.", "আজকের কার্যকলাপ বাকি থাকলে আপনার স্থানীয় সময়ে পুশ পাবেন।"),
                                style = MaterialTheme.typography.bodySmall,
                                color = BsdcThemeTokens.colors.mutedText,
                            )
                            Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                                Text(copy(bn, "Daily reminder", "দৈনিক রিমাইন্ডার"), modifier = Modifier.weight(1f))
                                Switch(
                                    checked = preferences.reminderEnabled,
                                    onCheckedChange = { preferences = preferences.copy(reminderEnabled = it); saved = false },
                                )
                            }
                            SmartInputField(
                                value = preferences.reminderTime,
                                onValueChange = { preferences = preferences.copy(reminderTime = it.take(5)); saved = false },
                                label = { Text(copy(bn, "Reminder time", "রিমাইন্ডার সময়")) },
                                singleLine = true,
                                modifier = Modifier.fillMaxWidth(),
                            )
                            Text(
                                copy(bn, "Timezone: ${value.timezone}", "সময় অঞ্চল: ${value.timezone}") + "\n" + copy(bn, "Detected automatically; no location permission is used.", "স্বয়ংক্রিয়ভাবে শনাক্ত করা হয়েছে; অবস্থানের অনুমতি প্রয়োজন নেই।"),
                                style = MaterialTheme.typography.bodySmall,
                                color = BsdcThemeTokens.colors.mutedText,
                            )
                            Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                                Text(copy(bn, "Mini AI", "Mini AI"), modifier = Modifier.weight(1f))
                                Switch(
                                    checked = preferences.miniAiEnabled,
                                    onCheckedChange = { preferences = preferences.copy(miniAiEnabled = it); saved = false },
                                )
                            }
                            BsdcButton(
                                label = copy(bn, "Save preferences", "পছন্দ সংরক্ষণ করুন"),
                                busy = saving,
                                onClick = {
                                    if (!Regex("^([01]\\d|2[0-3]):[0-5]\\d$").matches(preferences.reminderTime)) {
                                        saveError = true
                                        return@BsdcButton
                                    }
                                    saving = true
                                    saveError = false
                                    scope.launch {
                                        repository.saveReminderPreferences(preferences)
                                            .onSuccess {
                                                val current = insights
                                                if (current != null) {
                                                    insights = current.copy(
                                                        reminderEnabled = preferences.reminderEnabled,
                                                        reminderTime = preferences.reminderTime,
                                                        miniAiEnabled = preferences.miniAiEnabled,
                                                        suggestions = if (preferences.miniAiEnabled) {
                                                            current.suggestions
                                                        } else {
                                                            emptyList()
                                                        },
                                                    )
                                                }
                                                saved = true
                                                repository.fetchMemberInsights(TimeZone.getDefault().id)
                                                    .onSuccess { value -> insights = value }
                                            }
                                            .onFailure { saved = false; saveError = true }
                                        saving = false
                                    }
                                },
                                modifier = Modifier.fillMaxWidth(),
                            )
                            if (saved) Text(copy(bn, "Preferences saved.", "পছন্দ সংরক্ষিত হয়েছে।"), color = BsdcThemeTokens.colors.brandStrong)
                            if (saveError) Text(copy(bn, "Preferences could not be saved.", "পছন্দ সংরক্ষণ করা যায়নি।"), color = BsdcThemeTokens.colors.danger)
                        }
                    }
                    item {
                        BsdcButton(
                            label = copy(bn, "Ask Mini AI", "Mini AI-কে জিজ্ঞাসা করুন"),
                            onClick = onOpenMiniAi,
                            modifier = Modifier.fillMaxWidth(),
                        )
                    }
                    if (value.miniAiEnabled && value.suggestions.isNotEmpty()) item {
                        Text(copy(bn, "Recommended for you", "আপনার জন্য সুপারিশ"), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                    }
                    items(if (value.miniAiEnabled) value.suggestions else emptyList(), key = { it.key }) { suggestion ->
                        BsdcCard(onClick = { onNavigatePath(suggestion.url) }) {
                            Text(suggestion.title.forLanguage(language), style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
                            Text(suggestion.body.forLanguage(language), style = MaterialTheme.typography.bodyMedium)
                        }
                    }
                }
            }
        }
    }
}

private data class NativeChatMessage(
    val id: Int,
    val member: Boolean,
    val text: MemberLocalizedText,
    val url: String? = null,
)

private fun initialChatMessages(): List<NativeChatMessage> = listOf(
    NativeChatMessage(
        1,
        false,
        MemberLocalizedText(
            "Hi! I can help you keep your streak, continue learning, find a community, or explore opportunities.",
            "হ্যালো! আমি আপনার স্ট্রীক, শেখা, কমিউনিটি বা সুযোগ সম্পর্কে সাহায্য করতে পারি।",
        ),
    ),
)

/** Native deterministic Mini AI chat; answers never leave the device for a model. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun MiniAiScreen(
    repository: MemberInsightsRepository,
    language: AppLanguage,
    signedIn: Boolean,
    onBack: () -> Unit,
    onOpenStreak: () -> Unit,
    onSignInRequired: () -> Unit,
    onNavigatePath: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    val bn = language == AppLanguage.BN
    var insights by remember { mutableStateOf<MemberInsights?>(null) }
    var loading by remember { mutableStateOf(signedIn) }
    var error by remember { mutableStateOf<String?>(null) }
    var reload by remember { mutableStateOf(0) }
    var input by remember { mutableStateOf("") }
    var nextId by remember { mutableStateOf(2) }
    var messages by remember { mutableStateOf(initialChatMessages()) }
    val miniAiDisabled = insights?.miniAiEnabled == false

    LaunchedEffect(signedIn, reload) {
        // Chat is account-specific. Clear both the preference snapshot and the
        // transcript on sign-out or a fresh load so stale data cannot be reused.
        insights = null
        error = null
        input = ""
        nextId = 2
        messages = initialChatMessages()
        if (!signedIn) {
            loading = false
            return@LaunchedEffect
        }
        loading = true
        repository.fetchMemberInsights(TimeZone.getDefault().id)
            .onSuccess { insights = it }
            .onFailure {
                insights = null
                error = it.message ?: copy(bn, "Mini AI could not load guidance.", "Mini AI গাইড লোড করতে পারেনি।")
            }
        loading = false
    }

    fun send(prompt: String) {
        val clean = prompt.trim().take(500)
        if (clean.isBlank() || loading || insights?.miniAiEnabled != true) return
        val answer = answerMiniAi(clean, insights)
        messages = messages + NativeChatMessage(nextId, true, MemberLocalizedText(clean, clean)) +
            NativeChatMessage(nextId + 1, false, answer.text, answer.url)
        nextId += 2
        input = ""
    }

    Column(modifier = modifier.fillMaxSize()) {
        insightHeader(
            language,
            copy(bn, "Mini AI", "Mini AI"),
            copy(bn, "Deterministic · BSDC hosted", "নির্ধারিত · বিএসডিসি হোস্টেড"),
            onBack = onBack,
        )
        BsdcResponsiveContainer(modifier = Modifier.weight(1f), maxWidth = 900.dp) {
            if (!signedIn) {
                Column(modifier = Modifier.fillMaxSize().padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    BsdcEmptyState(
                        icon = Icons.Rounded.SmartToy,
                        title = copy(bn, "Sign in to ask Mini AI", "Mini AI জিজ্ঞাসা করতে সাইন ইন করুন"),
                        subtitle = copy(bn, "No external AI API is used.", "বাহ্যিক AI API ব্যবহার হয় না।"),
                    )
                    Spacer(Modifier.height(12.dp))
                    BsdcButton(label = copy(bn, "Sign in", "সাইন ইন"), onClick = onSignInRequired)
                }
                return@BsdcResponsiveContainer
            }
            if (loading) {
                Column(
                    modifier = Modifier.fillMaxSize(),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.Center,
                ) {
                    CircularProgressIndicator()
                }
                return@BsdcResponsiveContainer
            }
            if (insights == null) {
                Column(modifier = Modifier.fillMaxSize().padding(24.dp)) {
                    BsdcStatusBanner(
                        title = copy(bn, "Guidance unavailable", "গাইড পাওয়া যায়নি"),
                        body = error ?: copy(bn, "Mini AI could not load guidance.", "Mini AI গাইড লোড করতে পারেনি।"),
                        tone = BsdcTone.BAD,
                        actionLabel = copy(bn, "Try again", "আবার চেষ্টা করুন"),
                        onAction = { reload += 1 },
                    )
                }
                return@BsdcResponsiveContainer
            }
            if (miniAiDisabled) {
                Column(modifier = Modifier.fillMaxSize().padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    BsdcEmptyState(
                        icon = Icons.Rounded.SmartToy,
                        title = copy(bn, "Mini AI is turned off", "Mini AI বন্ধ আছে"),
                        subtitle = copy(bn, "Your saved preference disables Mini AI chat and recommendations. Turn it back on in your streak preferences.", "আপনার সংরক্ষিত পছন্দ Mini AI চ্যাট ও সুপারিশ বন্ধ করে রাখে। স্ট্রীক পছন্দ থেকে আবার চালু করতে পারেন।"),
                    )
                    Spacer(Modifier.height(12.dp))
                    BsdcButton(label = copy(bn, "Open streak preferences", "স্ট্রীক পছন্দ খুলুন"), onClick = onOpenStreak)
                }
                return@BsdcResponsiveContainer
            }
            Column(modifier = Modifier.fillMaxSize().padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                BsdcStatusBanner(
                    title = copy(bn, "Local deterministic assistant", "স্থানীয় নির্ধারিত সহকারী"),
                    body = copy(bn, "No third-party LLM or external AI API.", "তৃতীয় পক্ষের LLM বা বাহ্যিক AI API নেই।"),
                    tone = BsdcTone.OK,
                )
                error?.let { BsdcStatusBanner(title = copy(bn, "Guidance unavailable", "গাইড পাওয়া যায়নি"), body = it, tone = BsdcTone.BAD) }
                LazyColumn(modifier = Modifier.weight(1f).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    items(messages, key = { it.id }) { message ->
                        Row(verticalAlignment = Alignment.Top, horizontalArrangement = if (message.member) Arrangement.End else Arrangement.Start) {
                            Surface(
                                shape = MaterialTheme.shapes.large,
                                color = if (message.member) MaterialTheme.colorScheme.primary else BsdcThemeTokens.colors.surfaceElevated,
                                modifier = Modifier.fillMaxWidth(0.88f),
                            ) {
                                Column(modifier = Modifier.padding(12.dp)) {
                                    Text(message.text.forLanguage(language), color = if (message.member) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurface)
                                    if (message.url != null) TextButton(onClick = { onNavigatePath(message.url) }) {
                                        Text(copy(bn, "Open", "খোলুন"))
                                    }
                                }
                            }
                        }
                    }
                }
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    MINI_AI_QUICK_PROMPTS.forEach { prompt ->
                        TextButton(onClick = { send(prompt.prompt) }) {
                            Text(prompt.label.forLanguage(language), style = MaterialTheme.typography.labelSmall)
                        }
                    }
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    SmartInputField(
                        value = input,
                        onValueChange = { input = it.take(500) },
                        placeholder = { Text(copy(bn, "Ask about your streak, learning or jobs…", "আপনার স্ট্রীক, শেখা বা চাকরি সম্পর্কে জিজ্ঞাসা করুন…")) },
                        modifier = Modifier.weight(1f),
                        maxLines = 3,
                    )
                    Spacer(Modifier.width(8.dp))
                    BsdcButton(
                        label = copy(bn, "Send", "পাঠান"),
                        enabled = input.isNotBlank(),
                        onClick = { send(input) },
                        leadingIcon = Icons.Rounded.Send,
                    )
                }
                TextButton(onClick = onOpenStreak) { Text(copy(bn, "Open my streak", "আমার স্ট্রীক দেখুন")) }
            }
        }
    }
}
