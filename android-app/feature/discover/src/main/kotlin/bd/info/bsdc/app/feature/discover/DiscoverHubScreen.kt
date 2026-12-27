package bd.info.bsdc.app.feature.discover

import bd.info.bsdc.app.core.designsystem.SmartInputField
import android.app.Activity
import android.content.Intent
import android.speech.RecognizerIntent
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.NotificationsActive
import androidx.compose.material.icons.rounded.NotificationsNone
import androidx.compose.material.icons.rounded.Code
import androidx.compose.material.icons.rounded.DeleteSweep
import androidx.compose.material.icons.rounded.Event
import androidx.compose.material.icons.rounded.Bookmark
import androidx.compose.material.icons.rounded.BookmarkBorder
import androidx.compose.material.icons.rounded.Explore
import androidx.compose.material.icons.rounded.Groups
import androidx.compose.material.icons.rounded.LocationOn
import androidx.compose.material.icons.rounded.Mic
import androidx.compose.material.icons.rounded.School
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material.icons.rounded.Star
import androidx.compose.material.icons.rounded.Work
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.AssistChip
import androidx.compose.material3.Checkbox
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import bd.info.bsdc.app.core.common.BanglaDigitFormatter
import bd.info.bsdc.app.core.designsystem.BsdcBadge
import bd.info.bsdc.app.core.designsystem.BsdcButton
import bd.info.bsdc.app.core.designsystem.BsdcCard
import bd.info.bsdc.app.core.designsystem.BsdcDirectorySkeletonCard
import bd.info.bsdc.app.core.designsystem.BsdcEmptyState
import bd.info.bsdc.app.core.designsystem.BsdcFilterPill
import bd.info.bsdc.app.core.designsystem.BsdcHeroBanner
import bd.info.bsdc.app.core.designsystem.BsdcInfoPill
import bd.info.bsdc.app.core.designsystem.BsdcResponsiveContainer
import bd.info.bsdc.app.core.designsystem.BsdcSectionHeader
import bd.info.bsdc.app.core.designsystem.BsdcStatusBanner
import bd.info.bsdc.app.core.designsystem.BsdcThemeTokens
import bd.info.bsdc.app.core.designsystem.BsdcTone
import bd.info.bsdc.app.core.designsystem.BsdcVerifiedGlyph
import bd.info.bsdc.app.core.media.BsdcAdSlot
import bd.info.bsdc.app.core.media.BsdcAvatar
import bd.info.bsdc.app.core.media.BsdcImgbbImage
import bd.info.bsdc.app.core.model.AdPlacement
import bd.info.bsdc.app.core.model.AppLanguage
import bd.info.bsdc.app.core.model.DevicePermissionKind
import bd.info.bsdc.app.core.permissions.rememberPermissionCoordinator
import coil3.ImageLoader
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun DiscoverHubScreen(
    repository: DiscoverRepository,
    imageLoader: ImageLoader,
    viewerUid: String?,
    language: AppLanguage,
    viewerSkills: List<String> = emptyList(),
    initialSection: DiscoverSection = DiscoverSection.SEARCH,
    onSignInRequired: () -> Unit,
    onOpenPost: (String) -> Unit,
    onOpenProfile: (String) -> Unit,
    onOpenProject: (String) -> Unit = {},
    onOpenJob: (String) -> Unit = {},
    onOpenGig: (String) -> Unit = {},
    onOpenGroup: (String) -> Unit = {},
    onOpenEvent: (String) -> Unit = {},
    onOpenVerifyCode: (String) -> Unit,
    onOpenExternal: (String) -> Unit,
    onOpenMarketplace: () -> Unit = {},
    onOpenNewsReader: () -> Unit = {},
    onOpenCreateHub: () -> Unit = {},
    onOpenAchievements: () -> Unit = {},
    modifier: Modifier = Modifier,
) {
    val bn = language == AppLanguage.BN
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val permissionCoordinator = rememberPermissionCoordinator()
    val recentSearches by repository.observeRecentSearches().collectAsState(initial = emptyList())
    val savedShelf by repository.observeSavedOpportunities().collectAsState(initial = emptyList())

    var section by rememberSaveable { mutableStateOf(initialSection) }
    LaunchedEffect(initialSection) {
        section = initialSection
    }
    var searchInput by rememberSaveable { mutableStateOf("") }
    var selectedKindFilter by rememberSaveable { mutableStateOf<String?>(null) }

    androidx.activity.compose.BackHandler(
        enabled = searchInput.isNotBlank() ||
            selectedKindFilter != null ||
            section != DiscoverSection.SEARCH,
    ) {
        when {
            searchInput.isNotBlank() -> searchInput = ""
            selectedKindFilter != null -> selectedKindFilter = null
            section != DiscoverSection.SEARCH -> section = DiscoverSection.SEARCH
        }
    }
    var searchResults by remember { mutableStateOf<List<SearchResultDto>>(emptyList()) }
    var liveSuggestions by remember { mutableStateOf<List<RichSearchSuggestionDto>>(emptyList()) }
    var syncedSavedSearches by remember(viewerUid) { mutableStateOf<List<SavedSearchDto>>(emptyList()) }
    var trending by remember { mutableStateOf<List<TrendingSearchDto>>(emptyList()) }
    var searchBusy by remember { mutableStateOf(false) }
    var nearMeCity by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(section, viewerUid) {
        if (section == DiscoverSection.SEARCH && !viewerUid.isNullOrBlank()) {
            repository.fetchSavedSearches(limit = 12)
                .onSuccess { syncedSavedSearches = it }
        } else if (viewerUid.isNullOrBlank()) {
            syncedSavedSearches = emptyList()
        }
    }

    LaunchedEffect(section, searchInput) {
        if (section != DiscoverSection.SEARCH) {
            liveSuggestions = emptyList()
            return@LaunchedEffect
        }
        val clean = searchInput.trim()
        if (clean.removePrefix("@").length < 2) {
            liveSuggestions = emptyList()
            return@LaunchedEffect
        }
        delay(220L)
        val rich = repository.fetchRichSuggestions(clean, limit = 10).getOrDefault(emptyList())
        if (rich.size >= 5) {
            liveSuggestions = rich
        } else {
            val basic = repository.fetchSuggestions(clean).getOrDefault(emptyList())
            val seen = rich.map { "${it.kind}:${it.slug}" }.toHashSet()
            val merged = rich + basic
                .filter { seen.add("${it.kind}:${it.slug}") }
                .map { item ->
                    RichSearchSuggestionDto(
                        kind = item.kind,
                        id = item.slug,
                        slug = item.slug,
                        title = item.title,
                    )
                }
            liveSuggestions = merged.take(10)
        }
    }

    var groups by remember { mutableStateOf<List<GroupDirectoryDto>>(emptyList()) }
    var events by remember { mutableStateOf<List<EventCalendarDto>>(emptyList()) }
    var jobs by remember { mutableStateOf<List<JobBoardDto>>(emptyList()) }
    var gigs by remember { mutableStateOf<List<GigDto>>(emptyList()) }
    var projects by remember { mutableStateOf<List<ProjectDto>>(emptyList()) }
    var courses by remember { mutableStateOf<List<CourseCatalogDto>>(emptyList()) }
    var people by remember { mutableStateOf<List<FollowSuggestionDto>>(emptyList()) }
    var listBusy by remember { mutableStateOf(false) }
    var bannerMessage by remember { mutableStateOf<String?>(null) }
    var bannerTone by remember { mutableStateOf(BsdcTone.INFO) }
    // "Mine" narrows the gig and job directories to the listings this member owns.
    var mineOnly by rememberSaveable { mutableStateOf(false) }
    var projectSort by rememberSaveable { mutableStateOf("popular") }
    var projectTech by rememberSaveable { mutableStateOf<String?>(null) }
    val viewerSkillsSafe = remember(viewerSkills) { DiscoverSearchEngine.normaliseSkills(viewerSkills) }

    /**
     * Derived on every recomposition rather than memoised inside the list builder: a
     * `LazyListScope` lambda is not composable, so `remember` cannot be called there. Both are
     * a few hundred string comparisons at most, far cheaper than the bug it would hide.
     */
    val techFacets: List<String> = projects
        .flatMap { it.tech }
        .groupingBy { it.trim().lowercase() }
        .eachCount()
        .filter { it.value >= 1 }
        .entries
        .sortedWith(compareByDescending<Map.Entry<String, Int>> { it.value }.thenBy { it.key })
        .take(10)
        .map { it.key }

    val visibleProjects: List<ProjectDto> = projectTech?.let { tech ->
        projects.filter { project -> project.tech.any { item -> item.trim().lowercase() == tech } }
    } ?: projects


    // Interactive modals: Job apply, Gig proposal, Course outline & quiz
    var applyingJob by remember { mutableStateOf<JobBoardDto?>(null) }
    var coverLetterInput by remember { mutableStateOf("") }
    var resumeUrlInput by remember { mutableStateOf("") }
    var applicantNameInput by remember { mutableStateOf("") }
    var applicantPhoneInput by remember { mutableStateOf("") }
    var applicantEmailInput by remember { mutableStateOf("") }

    // Bidding happens on GigDetailScreen, where the brief, the payout estimate and the
    // reader's own proposal status are all visible together.

    var activeCourse by remember { mutableStateOf<CourseCatalogDto?>(null) }
    var courseLessons by remember { mutableStateOf<List<CourseOutlineRowDto>>(emptyList()) }
    var courseQuizId by remember { mutableStateOf<String?>(null) }
    var quizQuestions by remember { mutableStateOf<List<QuizQuestionUi>>(emptyList()) }
    val selectedQuizAnswers = remember { mutableStateMapOf<String, String>() }
    var quizGrade by remember { mutableStateOf<GradeResultDto?>(null) }

    fun showInfo(msg: String, tone: BsdcTone = BsdcTone.OK) {
        bannerMessage = msg
        bannerTone = tone
    }

    fun executeSearch(q: String, isVoice: Boolean = false) {
        val clean = DiscoverSearchEngine.sanitizeSearchQuery(q)
        searchInput = clean
        if (clean.isEmpty()) return
        scope.launch {
            searchBusy = true
            val kinds = selectedKindFilter?.let { listOf(it) } ?: emptyList()
            repository.globalSearch(clean, kinds = kinds, isVoice = isVoice)
                .onSuccess { searchResults = it }
                .onFailure { err -> showInfo(err.localizedMessage ?: "Search error", BsdcTone.BAD) }
            searchBusy = false
        }
    }

    val voiceLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.StartActivityForResult(),
    ) { res ->
        if (res.resultCode == Activity.RESULT_OK) {
            val spoken = res.data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)?.firstOrNull()
            if (!spoken.isNullOrBlank()) {
                section = DiscoverSection.SEARCH
                executeSearch(spoken, isVoice = true)
            }
        }
    }

    fun launchVoiceSearch() {
        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, language.speechLocale)
            putExtra(
                RecognizerIntent.EXTRA_PROMPT,
                if (bn) "BSDC-তে অনুসন্ধান করতে বলুন..." else "Speak to search BSDC...",
            )
        }
        runCatching { voiceLauncher.launch(intent) }.onFailure {
            showInfo(
                if (bn) "এই ডিভাইসে ভয়েস সার্চ সেবা অনুপলব্ধ।" else "Voice recognition service unavailable on this device.",
                BsdcTone.WARN,
            )
        }
    }

    fun loadSectionData(target: DiscoverSection) {
        scope.launch {
            listBusy = true
            val failureHandler: (Throwable) -> Unit = { err ->
                showInfo(err.localizedMessage ?: (if (bn) "লোড ব্যর্থ হয়েছে।" else "Failed to load."), BsdcTone.BAD)
            }
            when (target) {
                DiscoverSection.SEARCH -> {
                    if (trending.isEmpty()) {
                        repository.fetchTrending().onSuccess { trending = it }.onFailure(failureHandler)
                    }
                }
                DiscoverSection.GROUPS -> repository.fetchGroups().onSuccess { groups = it }.onFailure(failureHandler)
                DiscoverSection.EVENTS -> repository.fetchEvents().onSuccess { events = it }.onFailure(failureHandler)
                DiscoverSection.JOBS -> repository.fetchJobs().onSuccess { jobs = it }.onFailure(failureHandler)
                DiscoverSection.GIGS -> repository.fetchGigs().onSuccess { gigs = it }.onFailure(failureHandler)
                DiscoverSection.PROJECTS -> repository.fetchProjects().onSuccess { projects = it }.onFailure(failureHandler)
                DiscoverSection.COURSES -> repository.fetchCourses().onSuccess { courses = it }.onFailure(failureHandler)
                DiscoverSection.PEOPLE -> {
                    if (!viewerUid.isNullOrBlank()) {
                        repository.fetchFollowSuggestions().onSuccess { people = it }.onFailure(failureHandler)
                    }
                }
            }
            listBusy = false
        }
    }

    LaunchedEffect(section, viewerUid) {
        loadSectionData(section)
    }

    BsdcResponsiveContainer(
        maxWidth = 860.dp,
        modifier = modifier.fillMaxSize(),
    ) {
    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item {
            BsdcCard {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    BsdcHeroBanner(
                        title = if (bn) "অন্বেষণ" else "Discover",
                        subtitle = if (bn) {
                            "চাকরি, ফ্রিল্যান্স গিগ, প্রজেক্ট, ইভেন্ট ও কোর্স — সব এক জায়গায়।"
                        } else {
                            "Jobs, freelance gigs, projects, events and courses in one place."
                        },
                        eyebrow = if (bn) "বাংলাদেশি ডেভেলপার নেটওয়ার্ক" else "Bangladesh's developer network",
                        icon = Icons.Rounded.Explore,
                        stats = buildList {
                            add((if (bn) "চাকরি" else "Jobs") to BanglaDigitFormatter.formatCount(jobs.size.toLong(), language))
                            add((if (bn) "গিগ" else "Gigs") to BanglaDigitFormatter.formatCount(gigs.size.toLong(), language))
                            add((if (bn) "প্রজেক্ট" else "Projects") to BanglaDigitFormatter.formatCount(projects.size.toLong(), language))
                        },
                        primaryActionLabel = if (bn) "গিগ দেখুন" else "Browse gigs",
                        onPrimaryAction = { section = DiscoverSection.GIGS },
                        secondaryActionLabel = if (bn) "চাকরি" else "Find jobs",
                        onSecondaryAction = { section = DiscoverSection.JOBS },
                    )

                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        DiscoverSection.entries.forEach { tab ->
                            val label = when (tab) {
                                DiscoverSection.SEARCH -> if (bn) "অনুসন্ধান" else "Search"
                                DiscoverSection.GROUPS -> if (bn) "গ্রুপ" else "Groups"
                                DiscoverSection.EVENTS -> if (bn) "ইভেন্ট" else "Events"
                                DiscoverSection.JOBS -> if (bn) "চাকরি" else "Jobs"
                                DiscoverSection.GIGS -> if (bn) "ফ্রিল্যান্স গিগ" else "Gigs"
                                DiscoverSection.PROJECTS -> if (bn) "প্রজেক্ট" else "Projects"
                                DiscoverSection.COURSES -> if (bn) "কোর্স" else "Courses"
                                DiscoverSection.PEOPLE -> if (bn) "সদস্য" else "People"
                            }
                            FilterChip(
                                selected = section == tab,
                                onClick = { section = tab },
                                label = { Text(label) },
                            )
                        }
                        FilterChip(
                            selected = false,
                            onClick = onOpenNewsReader,
                            label = { Text(if (bn) "নিউজ" else "News") },
                        )
                        FilterChip(
                            selected = false,
                            onClick = onOpenAchievements,
                            label = { Text(if (bn) "ব্যাজ" else "Badges") },
                        )
                    }

                    // Local commerce sits under its region label, never among
                    // the global sections - the same contract the web's
                    // RegionMenu keeps in the header.
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(
                            text = if (bn) {
                                "বাংলাদেশ · স্থানীয় বাণিজ্য"
                            } else {
                                "Bangladesh · Local commerce"
                            },
                            style = MaterialTheme.typography.labelMedium
                                .copy(fontWeight = FontWeight.SemiBold),
                            color = BsdcThemeTokens.colors.mutedText,
                        )
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            FilterChip(
                                selected = false,
                                onClick = onOpenMarketplace,
                                label = { Text(if (bn) "মার্কেটপ্লেস" else "Market") },
                            )
                        }
                    }
                }
            }
        }

        if (!bannerMessage.isNullOrBlank()) {
            item {
                BsdcStatusBanner(
                    title = bannerMessage.orEmpty(),
                    body = "",
                    tone = bannerTone,
                )
            }
        }

        if (listBusy || searchBusy) {
            item { LinearProgressIndicator(modifier = Modifier.fillMaxWidth()) }
        }

        when (section) {
            DiscoverSection.SEARCH -> {
                item {
                    BsdcCard {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            SmartInputField(
                                value = searchInput,
                                onValueChange = {
                                    searchInput = it
                                    if (it.isBlank()) searchResults = emptyList()
                                },
                                label = { Text(if (bn) "পোস্ট, মানুষ (@handle), কোর্স, চাকরি..." else "Search posts, people (@handle), courses...") },
                                singleLine = true,
                                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                                keyboardActions = KeyboardActions(onSearch = { executeSearch(searchInput) }),
                                modifier = Modifier.weight(1f),
                                trailingIcon = {
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        if (searchInput.isNotEmpty()) {
                                            IconButton(onClick = { searchInput = ""; searchResults = emptyList(); liveSuggestions = emptyList() }) {
                                                Icon(
                                                    imageVector = Icons.Rounded.Close,
                                                    contentDescription = if (bn) "মুছুন" else "Clear",
                                                )
                                            }
                                        }
                                        IconButton(onClick = { launchVoiceSearch() }) {
                                            Icon(
                                                imageVector = Icons.Rounded.Mic,
                                                contentDescription = if (bn) "ভয়েস সার্চ" else "Voice Search",
                                            )
                                        }
                                    }
                                },
                            )
                        }
                        if (liveSuggestions.isNotEmpty() && searchInput.trim().isNotEmpty()) {
                            Surface(
                                shape = RoundedCornerShape(14.dp),
                                color = MaterialTheme.colorScheme.surface,
                                border = BorderStroke(1.dp, BsdcThemeTokens.colors.border),
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                Column {
                                    liveSuggestions.forEachIndexed { idx, sug ->
                                        if (idx > 0) HorizontalDivider(color = BsdcThemeTokens.colors.border)
                                        Row(
                                            modifier = Modifier
                                                .fillMaxWidth()
                                                .clickable {
                                                    liveSuggestions = emptyList()
                                                    when (sug.kind.lowercase()) {
                                                        "person" -> onOpenProfile(sug.slug.ifBlank { sug.id })
                                                        "post" -> onOpenPost(sug.slug.ifBlank { sug.id })
                                                        "group" -> section = DiscoverSection.GROUPS
                                                        "course" -> section = DiscoverSection.COURSES
                                                        "job" -> section = DiscoverSection.JOBS
                                                        "project" -> section = DiscoverSection.PROJECTS
                                                        else -> executeSearch(sug.title)
                                                    }
                                                }
                                                .padding(horizontal = 12.dp, vertical = 10.dp),
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                                        ) {
                                            BsdcAvatar(
                                                avatarUrl = sug.imageUrl,
                                                displayName = sug.title.ifBlank { sug.kind },
                                                imageLoader = imageLoader,
                                                size = 34.dp,
                                            )
                                            Column(modifier = Modifier.weight(1f)) {
                                                Text(
                                                    text = sug.title,
                                                    style = MaterialTheme.typography.titleSmall,
                                                    maxLines = 1,
                                                    overflow = TextOverflow.Ellipsis,
                                                )
                                                if (sug.subtitle.isNotBlank()) {
                                                    Text(
                                                        text = sug.subtitle,
                                                        style = MaterialTheme.typography.bodySmall,
                                                        color = BsdcThemeTokens.colors.mutedText,
                                                        maxLines = 1,
                                                        overflow = TextOverflow.Ellipsis,
                                                    )
                                                }
                                            }
                                            BsdcBadge(label = sug.kind.uppercase(), tone = BsdcTone.INFO)
                                        }
                                    }
                                }
                            }
                        }
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            val kinds = listOf(null to (if (bn) "সব" else "All"), "post" to "Post", "person" to "Person", "group" to "Group", "course" to "Course", "job" to "Job", "project" to "Project")
                            kinds.forEach { (k, label) ->
                                FilterChip(
                                    selected = selectedKindFilter == k,
                                    onClick = { selectedKindFilter = k },
                                    label = { Text(label) },
                                )
                            }
                        }
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            BsdcButton(
                                label = if (bn) "খুঁজুন" else "Search",
                                leadingIcon = Icons.Rounded.Search,
                                onClick = { executeSearch(searchInput) },
                                enabled = searchInput.isNotBlank() && !searchBusy,
                                modifier = Modifier.weight(1f),
                            )
                            OutlinedButton(
                                onClick = {
                                    if (!DiscoverLocationHelper.hasLocationPermission(context)) {
                                        permissionCoordinator.request(DevicePermissionKind.LOCATION)
                                    } else {
                                        scope.launch {
                                            val coords = DiscoverLocationHelper.fetchApproximateCoordinates(context)
                                            if (coords != null) {
                                                repository.resolveCityFromCoords(coords.first, coords.second, language)
                                                    .onSuccess { place ->
                                                        if (place.isNotBlank()) {
                                                            nearMeCity = place
                                                            executeSearch(place)
                                                        }
                                                    }
                                            }
                                        }
                                    }
                                },
                            ) {
                                Icon(Icons.Rounded.LocationOn, contentDescription = null)
                                Spacer(modifier = Modifier.size(4.dp))
                                Text(nearMeCity ?: (if (bn) "নিকটস্থ" else "Near me"))
                            }
                        }
                    }
                }

                if (savedShelf.isNotEmpty() && searchResults.isEmpty()) {
                    item {
                        BsdcCard {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                BsdcSectionHeader(
                                    title = if (bn) "সংরক্ষিত" else "Saved",
                                    subtitle = if (bn) {
                                        "${savedShelf.size}টি সুযোগ — অফলাইনেও থাকবে।"
                                    } else {
                                        "${savedShelf.size} opportunit${if (savedShelf.size == 1) "y" else "ies"} — kept on this device."
                                    },
                                    modifier = Modifier.weight(1f),
                                )
                                IconButton(
                                    onClick = { scope.launch { repository.clearSavedOpportunities() } },
                                ) {
                                    Icon(Icons.Rounded.DeleteSweep, contentDescription = if (bn) "সব মুছুন" else "Clear")
                                }
                            }
                            savedShelf.take(8).forEach { saved ->
                                Surface(
                                    shape = RoundedCornerShape(14.dp),
                                    color = BsdcThemeTokens.colors.surfaceElevated,
                                    border = BorderStroke(1.dp, BsdcThemeTokens.colors.border),
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .clickable {
                                            when (saved.kind) {
                                                "job" -> onOpenJob(saved.slug.ifBlank { saved.remoteId })
                                                "gig" -> onOpenGig(saved.slug.ifBlank { saved.remoteId })
                                                "project" -> onOpenProject(saved.slug.ifBlank { saved.remoteId })
                                                "event" -> onOpenEvent(saved.slug.ifBlank { saved.remoteId })
                                                else -> Unit
                                            }
                                        },
                                ) {
                                    Row(
                                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                                    ) {
                                        Icon(
                                            imageVector = when (saved.kind) {
                                                "job" -> Icons.Rounded.Work
                                                "gig" -> Icons.Rounded.Work
                                                "project" -> Icons.Rounded.Code
                                                else -> Icons.Rounded.Event
                                            },
                                            contentDescription = null,
                                            tint = BsdcThemeTokens.colors.brandStrong,
                                        )
                                        Column(modifier = Modifier.weight(1f)) {
                                            Text(
                                                text = saved.title,
                                                style = MaterialTheme.typography.titleSmall,
                                                maxLines = 1,
                                                overflow = TextOverflow.Ellipsis,
                                            )
                                            if (saved.subtitle.isNotBlank()) {
                                                Text(
                                                    text = saved.subtitle,
                                                    style = MaterialTheme.typography.bodySmall,
                                                    color = BsdcThemeTokens.colors.mutedText,
                                                    maxLines = 1,
                                                    overflow = TextOverflow.Ellipsis,
                                                )
                                            }
                                        }
                                        BsdcBadge(
                                            label = saved.kind.uppercase(),
                                            tone = BsdcTone.INFO,
                                        )
                                    }
                                }
                            }
                        }
                    }
                }

                if (!viewerUid.isNullOrBlank() && (syncedSavedSearches.isNotEmpty() || searchInput.trim().length >= 2)) {
                    item {
                        BsdcCard {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text(
                                    text = if (bn) "সংরক্ষিত অনুসন্ধান" else "Saved searches",
                                    style = MaterialTheme.typography.titleSmall,
                                )
                                if (searchInput.trim().length >= 2) {
                                    TextButton(
                                        onClick = {
                                            val q = searchInput.trim()
                                            val sc = selectedKindFilter ?: "all"
                                            scope.launch {
                                                repository.saveSearchQuery(viewerUid, q, sc)
                                                    .onSuccess {
                                                        repository.fetchSavedSearches(limit = 12)
                                                            .onSuccess { syncedSavedSearches = it }
                                                    }
                                            }
                                        },
                                    ) {
                                        Text(if (bn) "সংরক্ষণ" else "Save")
                                    }
                                }
                            }
                            if (syncedSavedSearches.isNotEmpty()) {
                                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                    syncedSavedSearches.forEach { saved ->
                                        AssistChip(
                                            onClick = { executeSearch(saved.query) },
                                            leadingIcon = {
                                                IconButton(
                                                    onClick = {
                                                        val nextAlert = !saved.alertEnabled
                                                        scope.launch {
                                                            repository.setSavedSearchAlert(saved.id, nextAlert)
                                                                .onSuccess {
                                                                    syncedSavedSearches = syncedSavedSearches.map { item ->
                                                                        if (item.id == saved.id) item.copy(alertEnabled = nextAlert) else item
                                                                    }
                                                                }
                                                        }
                                                    },
                                                    modifier = Modifier.size(18.dp),
                                                ) {
                                                    Icon(
                                                        imageVector = if (saved.alertEnabled) Icons.Rounded.NotificationsActive else Icons.Rounded.NotificationsNone,
                                                        contentDescription = if (bn) "অ্যালার্ট টগল" else "Toggle match alert",
                                                        modifier = Modifier.size(14.dp),
                                                    )
                                                }
                                            },
                                            label = { Text(saved.query) },
                                            trailingIcon = {
                                                IconButton(
                                                    onClick = {
                                                        scope.launch {
                                                            repository.deleteSavedSearch(saved.id)
                                                                .onSuccess {
                                                                    syncedSavedSearches = syncedSavedSearches
                                                                        .filterNot { it.id == saved.id }
                                                                }
                                                        }
                                                    },
                                                    modifier = Modifier.size(18.dp),
                                                ) {
                                                    Icon(
                                                        imageVector = Icons.Rounded.Close,
                                                        contentDescription = if (bn) "মুছুন" else "Remove",
                                                        modifier = Modifier.size(14.dp),
                                                    )
                                                }
                                            },
                                        )
                                    }
                                }
                            }
                        }
                    }
                }

                if (trending.isNotEmpty() && searchResults.isEmpty()) {
                    item {
                        BsdcCard {
                            Text(
                                text = if (bn) "জনপ্রিয় অনুসন্ধান" else "Trending searches",
                                style = MaterialTheme.typography.titleSmall,
                            )
                            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                trending.forEach { t ->
                                    AssistChip(
                                        onClick = { executeSearch(t.term) },
                                        label = { Text("${t.term} (${t.uses})") },
                                    )
                                }
                            }
                        }
                    }
                }

                if (recentSearches.isNotEmpty()) {
                    item {
                        BsdcCard {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text(
                                    text = if (bn) "সাম্প্রতিক অনুসন্ধান" else "Recent searches",
                                    style = MaterialTheme.typography.titleSmall,
                                )
                                IconButton(onClick = { scope.launch { repository.clearRecentSearches() } }) {
                                    Icon(Icons.Rounded.DeleteSweep, contentDescription = "Clear")
                                }
                            }
                            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                recentSearches.forEach { s ->
                                    AssistChip(
                                        onClick = { executeSearch(s.query) },
                                        label = { Text(if (s.isVoiceQuery) "🎙 ${s.query}" else s.query) },
                                    )
                                }
                            }
                        }
                    }
                }

                item("search_ad") {
                    val trimmedSearch = searchInput.trim()
                    BsdcAdSlot(
                        placement = AdPlacement.SEARCH,
                        supabase = repository.restClient,
                        imageLoader = imageLoader,
                        language = language,
                        topic = trimmedSearch.takeIf { it.isNotEmpty() },
                        topics = if (trimmedSearch.isNotEmpty()) {
                            trimmedSearch.split(Regex("[\\s,/]+")).filter { it.isNotBlank() }
                        } else {
                            emptyList()
                        },
                        city = nearMeCity,
                        slotIndex = 0,
                        slotContext = "android_discover_search",
                        pageKey = "discover",
                        onOpenExternal = onOpenExternal,
                    )
                }

                items(searchResults, key = { "${it.kind}_${it.id}" }) { row ->
                    BsdcCard(
                        modifier = Modifier.clickable {
                            when (row.kind.lowercase()) {
                                "post" -> onOpenPost(row.slug.ifBlank { row.id })
                                "person" -> onOpenProfile(row.slug.ifBlank { row.id })
                                "group" -> section = DiscoverSection.GROUPS
                                "course" -> section = DiscoverSection.COURSES
                                "job" -> section = DiscoverSection.JOBS
                                "project" -> section = DiscoverSection.PROJECTS
                                else -> Unit
                            }
                        },
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                        ) {
                            BsdcAvatar(
                                avatarUrl = row.imageUrl,
                                displayName = row.title.ifBlank { row.kind },
                                imageLoader = imageLoader,
                                size = 40.dp,
                            )
                            Column(modifier = Modifier.weight(1f)) {
                                BsdcBadge(label = row.kind.uppercase(), tone = BsdcTone.INFO)
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                                ) {
                                    Text(
                                        text = row.title,
                                        style = MaterialTheme.typography.titleMedium,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                        modifier = Modifier.weight(1f, fill = false),
                                    )
                                    // Search is the surface where a stranger
                                    // decides whom to trust, which is exactly
                                    // where the mark has to be visible.
                                    BsdcVerifiedGlyph(verifiedUntil = row.verifiedUntil)
                                }
                                if (row.subtitle.isNotBlank()) {
                                    Text(
                                        text = row.subtitle,
                                        style = MaterialTheme.typography.bodySmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    )
                                }
                            }
                        }
                    }
                }
            }

            DiscoverSection.GROUPS -> {
                if (groups.isEmpty() && !listBusy) {
                    item {
                        BsdcEmptyState(
                            icon = Icons.Rounded.Groups,
                            title = if (bn) "কোনো গ্রুপ পাওয়া যায়নি" else "No groups yet",
                            subtitle = if (bn) "কমিউনিটি গ্রুপ এখানে দেখা যাবে।" else "Community developer groups appear here.",
                        )
                    }
                }
                items(groups, key = { it.id }) { g ->
                    // A directory tab is a list you filter, not scroll once: the
                    // rows move when the filter changes, and that movement is the
                    // answer to the tap.
                    BsdcCard(modifier = Modifier.animateItem()) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            BsdcAvatar(
                                avatarUrl = g.avatarUrl,
                                displayName = g.name,
                                imageLoader = imageLoader,
                                size = 42.dp,
                            )
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = g.name,
                                    style = MaterialTheme.typography.titleMedium,
                                    fontWeight = FontWeight.SemiBold,
                                    modifier = Modifier.clickable { onOpenGroup(g.slug) },
                                )
                                Text(
                                    text = "${g.privacy.uppercase()} • ${BanglaDigitFormatter.formatCount(g.membersCount.toLong(), language)} ${if (bn) "সদস্য" else "members"}",
                                    style = MaterialTheme.typography.labelMedium,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                            when (GroupDetailLogic.joinAction(g.privacy, g.myRole, g.requestStatus, !viewerUid.isNullOrBlank())) {
                                GroupJoinAction.OPEN -> OutlinedButton(
                                    onClick = {
                                        scope.launch {
                                            repository.leaveGroup(g.id)
                                                .onSuccess { loadSectionData(DiscoverSection.GROUPS) }
                                                .onFailure { err -> showInfo(err.localizedMessage ?: "Failed", BsdcTone.BAD) }
                                        }
                                    },
                                ) { Text(if (bn) "ছেড়ে দিন" else "Leave") }
                                GroupJoinAction.JOIN, GroupJoinAction.REQUEST -> BsdcButton(
                                    label = if (g.privacy == "private") {
                                        if (bn) "অনুরোধ" else "Request"
                                    } else {
                                        if (bn) "যোগ দিন" else "Join"
                                    },
                                    onClick = {
                                        scope.launch {
                                            repository.joinGroup(g.id)
                                                .onSuccess { loadSectionData(DiscoverSection.GROUPS) }
                                                .onFailure { err -> showInfo(err.localizedMessage ?: "Failed", BsdcTone.BAD) }
                                        }
                                    },
                                )
                                GroupJoinAction.PENDING -> BsdcButton(
                                    label = if (bn) "অপেক্ষমান" else "Pending",
                                    enabled = false,
                                    onClick = {},
                                )
                                GroupJoinAction.CLOSED -> Unit
                            }
                        }
                        if (g.description.isNotBlank()) {
                            Text(text = g.description, style = MaterialTheme.typography.bodySmall)
                        }
                    }
                }
            }

            DiscoverSection.EVENTS -> {
                if (events.isEmpty() && !listBusy) {
                    item {
                        BsdcEmptyState(
                            icon = Icons.Rounded.Event,
                            title = if (bn) "কোনো আসন্ন ইভেন্ট নেই" else "No upcoming events",
                            subtitle = if (bn) "মিটআপ ও হ্যাকাথন এখানে তালিকাভুক্ত হবে।" else "Developer meetups & workshops appear here.",
                        )
                    }
                }
                items(events, key = { it.id }) { ev ->
                    BsdcCard(modifier = Modifier.animateItem()) {
                        if (ev.coverUrl.isNotBlank()) {
                            BsdcImgbbImage(
                                fullUrl = ev.coverUrl,
                                thumbUrl = ev.coverUrl,
                                contentDescription = ev.title,
                                imageLoader = imageLoader,
                                modifier = Modifier.fillMaxWidth().clickable { onOpenEvent(ev.slug) },
                            )
                        }
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            BsdcBadge(label = ev.mode.uppercase(), tone = BsdcTone.INFO)
                            val goingTxt = BanglaDigitFormatter.formatCount(ev.goingCount.toLong(), language)
                            BsdcBadge(label = if (bn) "${goingTxt} অংশগ্রহণ" else "$goingTxt going", tone = BsdcTone.OK)
                        }
                        Text(
                            text = ev.title,
                            style = MaterialTheme.typography.titleMedium,
                            fontWeight = FontWeight.SemiBold,
                            modifier = Modifier.clickable { onOpenEvent(ev.slug) },
                        )
                        val place = listOf(ev.venue, ev.city).filter { it.isNotBlank() }.joinToString(", ")
                        if (place.isNotBlank()) {
                            Text(text = place, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                        Text(
                            text = EventDetailLogic.formatWhen(ev.startsAt, ev.endsAt, ev.timezone, bn),
                            style = MaterialTheme.typography.labelMedium,
                        )
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            listOf("going" to (if (bn) "যাচ্ছি" else "Going"), "interested" to (if (bn) "আগ্রহী" else "Interested")).forEach { (st, lbl) ->
                                FilterChip(
                                    selected = ev.myStatus == st,
                                    onClick = {
                                        if (viewerUid.isNullOrBlank()) {
                                            onSignInRequired()
                                        } else {
                                            scope.launch {
                                                repository.rsvpEvent(ev.id, st)
                                                    .onSuccess { loadSectionData(DiscoverSection.EVENTS) }
                                                    .onFailure { err -> showInfo(err.localizedMessage ?: "Failed", BsdcTone.BAD) }
                                            }
                                        }
                                    },
                                    label = { Text(lbl) },
                                )
                            }
                        }
                    }
                }
            }

            DiscoverSection.JOBS -> {
                item {
                    BsdcHeroBanner(
                        title = if (bn) "চাকরি" else "Jobs",
                        subtitle = if (bn) {
                            "বাংলাদেশি টেক কোম্পানির ইঞ্জিনিয়ারিং ও সফটওয়্যার পদ।"
                        } else {
                            "Engineering and software roles at Bangladeshi tech companies."
                        },
                        eyebrow = if (bn) "কর্মসংস্থান" else "Employment",
                        icon = Icons.Rounded.Work,
                        stats = buildList {
                            add((if (bn) "খোলা" else "Open") to BanglaDigitFormatter.formatCount(jobs.size.toLong(), language))
                            add(
                                (if (bn) "আবেদন" else "Applied") to
                                    BanglaDigitFormatter.formatCount(jobs.count { it.myStatus != null }.toLong(), language),
                            )
                        },
                        primaryActionLabel = if (bn) "চাকরি পোস্ট করুন" else "Post a job",
                        onPrimaryAction = onOpenCreateHub,
                    )
                }
                if (jobs.isEmpty() && !listBusy) {
                    item {
                        BsdcDirectorySkeletonCard()
                    }
                    item {
                        BsdcEmptyState(
                            icon = Icons.Rounded.Work,
                            title = if (bn) "কোনো চাকরির বিজ্ঞপ্তি নেই" else "No open job listings",
                            subtitle = if (bn) {
                                "বাংলাদেশি টেক কোম্পানির চাকরির খবর এখানে পাবেন।"
                            } else {
                                "Engineering and software positions appear here."
                            },
                            actionLabel = if (bn) "চাকরি পোস্ট করুন" else "Post the first job",
                            onAction = onOpenCreateHub,
                        )
                    }
                }
                items(jobs, key = { it.id }) { job ->
                    val match = DiscoverSearchEngine.skillMatchPercent(job.skills, viewerSkillsSafe)
                    BsdcCard(
                        modifier = Modifier.animateItem(),
                        onClick = { onOpenJob(job.slug) },
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.Top,
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = job.title,
                                    style = MaterialTheme.typography.titleMedium,
                                    fontWeight = FontWeight.SemiBold,
                                    maxLines = 2,
                                    overflow = TextOverflow.Ellipsis,
                                )
                                Text(
                                    text = "${job.company} • ${job.city.ifBlank { if (bn) "বাংলাদেশ" else "Bangladesh" }}",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = BsdcThemeTokens.colors.mutedText,
                                )
                            }
                            job.myStatus?.takeIf { JobDetailLogic.isApplied(it) }?.let { status ->
                                BsdcBadge(
                                    label = JobDetailLogic.applicationStatusLabel(status, bn),
                                    tone = BsdcTone.OK,
                                )
                            }
                        }
                        Text(
                            text = DiscoverSearchEngine.formatCompensation(
                                job.salaryMin,
                                job.salaryMax,
                                job.salaryCurrency,
                                job.salaryPeriod,
                                bn,
                            ),
                            style = MaterialTheme.typography.labelLarge,
                            color = BsdcThemeTokens.colors.brandStrong,
                        )
                        FlowRow(
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                            verticalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            BsdcInfoPill(text = job.workMode.uppercase(), tone = BsdcTone.INFO)
                            BsdcInfoPill(text = job.jobType.replace("_", " ").uppercase())
                            if (job.applicationsCount > 0) {
                                BsdcInfoPill(
                                    text = if (bn) {
                                        "${BanglaDigitFormatter.formatCount(job.applicationsCount.toLong(), language)} আবেদন"
                                    } else {
                                        "${job.applicationsCount} applicant${if (job.applicationsCount == 1) "" else "s"}"
                                    },
                                )
                            }
                            if (match > 0) {
                                BsdcInfoPill(
                                    text = if (bn) "$match% মিল" else "$match% match",
                                    tone = BsdcTone.OK,
                                )
                            }
                        }
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            BsdcButton(
                                label = if (bn) "বিস্তারিত" else "View role",
                                onClick = { onOpenJob(job.slug) },
                                secondary = true,
                                modifier = Modifier.weight(1f),
                            )
                            if (job.myStatus == null) {
                                BsdcButton(
                                    label = if (bn) "আবেদন" else "Apply",
                                    onClick = {
                                        if (viewerUid.isNullOrBlank()) {
                                            onSignInRequired()
                                        } else {
                                            applyingJob = job
                                            coverLetterInput = ""
                                            resumeUrlInput = ""
                                            applicantNameInput = ""
                                            applicantPhoneInput = ""
                                            applicantEmailInput = ""
                                        }
                                    },
                                    modifier = Modifier.weight(1f),
                                )
                            }
                        }
                    }
                }
            }

            DiscoverSection.GIGS -> {
                if (viewerUid.isNullOrBlank()) {
                    item {
                        BsdcStatusBanner(
                            title = if (bn) "প্রস্তাব দিতে সাইন ইন করুন" else "Sign in to send a proposal",
                            body = if (bn) {
                                "গিগ দেখা যায় সবার জন্য; প্রস্তাব পাঠাতে অ্যাকাউন্ট লাগে।"
                            } else {
                                "Anyone can read a gig; sending a proposal needs an account."
                            },
                            tone = BsdcTone.INFO,
                            actionLabel = if (bn) "সাইন ইন" else "Sign in",
                            onAction = onSignInRequired,
                        )
                    }
                }
                if (viewerUid.isNullOrBlank()) {
                    item {
                        BsdcFilterPill(
                            label = if (bn) "সব গিগ" else "All gigs",
                            selected = true,
                            onClick = {},
                            leadingIcon = Icons.Rounded.Work,
                        )
                    }
                } else {
                    item {
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            BsdcFilterPill(
                                label = if (bn) "সব গিগ" else "All gigs",
                                selected = !mineOnly,
                                onClick = {
                                    mineOnly = false
                                    scope.launch {
                                        listBusy = true
                                        repository.fetchGigs().onSuccess { gigs = it }
                                        listBusy = false
                                    }
                                },
                                leadingIcon = Icons.Rounded.Work,
                            )
                            BsdcFilterPill(
                                label = if (bn) "আমার গিগ" else "My gigs",
                                selected = mineOnly,
                                onClick = {
                                    mineOnly = true
                                    scope.launch {
                                        listBusy = true
                                        repository.fetchMyGigs(viewerUid)
                                            .onSuccess { gigs = it }
                                            .onFailure { err ->
                                                showInfo(
                                                    err.localizedMessage
                                                        ?: if (bn) "লোড ব্যর্থ হয়েছে।" else "Failed to load.",
                                                    BsdcTone.BAD,
                                                )
                                            }
                                        listBusy = false
                                    }
                                },
                                leadingIcon = Icons.Rounded.Work,
                            )
                        }
                    }
                }

                if (gigs.isEmpty() && !listBusy) {
                    item {
                        BsdcDirectorySkeletonCard()
                    }
                    item {
                        BsdcEmptyState(
                            icon = Icons.Rounded.Work,
                            title = if (bn) "কোনো ফ্রিল্যান্স গিগ নেই" else "No open freelance gigs",
                            subtitle = if (bn) {
                                "কনট্রাক্ট ও ফ্রিল্যান্স কাজের প্রস্তাব দিন।"
                            } else {
                                "Freelance contracts appear here."
                            },
                            actionLabel = if (bn) "গিগ তৈরি করুন" else "Post a gig",
                            onAction = { section = DiscoverSection.GIGS },
                        )
                    }
                }

                items(gigs, key = { it.id }) { gig ->
                    val match = DiscoverSearchEngine.skillMatchPercent(gig.skills, viewerSkillsSafe)
                    BsdcCard(onClick = { onOpenGig(gig.slug.ifBlank { gig.id }) }) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.Top,
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = gig.title,
                                    style = MaterialTheme.typography.titleMedium,
                                    fontWeight = FontWeight.SemiBold,
                                    maxLines = 2,
                                    overflow = TextOverflow.Ellipsis,
                                )
                                Text(
                                    text = DiscoverSearchEngine.formatBudget(
                                        gig.budgetMin,
                                        gig.budgetMax,
                                        gig.currency,
                                        gig.isHourly,
                                        gig.durationDays,
                                        bn,
                                    ),
                                    style = MaterialTheme.typography.labelLarge,
                                    color = BsdcThemeTokens.colors.brandStrong,
                                )
                            }
                            BsdcBadge(
                                label = GigDetailLogic.gigStatusLabel(gig.status, bn).uppercase(),
                                tone = if (GigDetailLogic.isAcceptingProposals(gig.status)) BsdcTone.OK else BsdcTone.WARN,
                            )
                        }
                        if (gig.description.isNotBlank()) {
                            Text(
                                text = gig.description.replace(Regex("\\s+"), " ").take(180),
                                style = MaterialTheme.typography.bodySmall,
                                maxLines = 2,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                        FlowRow(
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                            verticalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            if (gig.proposalsCount > 0) {
                                BsdcInfoPill(
                                    text = if (bn) {
                                        "${BanglaDigitFormatter.formatCount(gig.proposalsCount.toLong(), language)} প্রস্তাব"
                                    } else {
                                        "${gig.proposalsCount} proposal${if (gig.proposalsCount == 1) "" else "s"}"
                                    },
                                    icon = Icons.Rounded.Work,
                                )
                            }
                            if (match > 0) {
                                BsdcInfoPill(
                                    text = if (bn) "$match% মিল" else "$match% match",
                                    tone = BsdcTone.OK,
                                )
                            }
                        }
                        if (gig.skills.isNotEmpty()) {
                            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                DiscoverSearchEngine.normaliseSkills(gig.skills).take(6).forEach { skill ->
                                    val have = viewerSkillsSafe.contains(skill)
                                    BsdcInfoPill(
                                        text = skill,
                                        tone = if (have) BsdcTone.OK else BsdcTone.NEUTRAL,
                                    )
                                }
                            }
                        }
                        BsdcButton(
                            label = if (bn) "বিস্তারিত ও প্রস্তাব" else "Open and propose",
                            onClick = {
                                if (viewerUid.isNullOrBlank()) {
                                    onSignInRequired()
                                } else {
                                    onOpenGig(gig.slug.ifBlank { gig.id })
                                }
                            },
                            modifier = Modifier.fillMaxWidth(),
                        )
                    }
                }
            }

            DiscoverSection.PROJECTS -> {
                item {
                    BsdcHeroBanner(
                        title = if (bn) "ওপেন-সোর্স প্রজেক্ট" else "Open-source projects",
                        subtitle = if (bn) {
                            "বাংলাদেশি ডেভেলপারদের প্রজেক্ট — স্টার দিন, অবদান রাখুন।"
                        } else {
                            "Projects built by Bangladeshi developers — star them, contribute to them."
                        },
                        eyebrow = if (bn) "কোড ও কমিউনিটি" else "Code and community",
                        icon = Icons.Rounded.Code,
                        stats = buildList {
                            add((if (bn) "প্রজেক্ট" else "Projects") to BanglaDigitFormatter.formatCount(projects.size.toLong(), language))
                            add(
                                (if (bn) "অবদান চায়" else "Seeking help") to
                                    BanglaDigitFormatter.formatCount(projects.count { it.lookingForContributors }.toLong(), language),
                            )
                        },
                        primaryActionLabel = if (bn) "প্রজেক্ট যোগ করুন" else "Add a project",
                        onPrimaryAction = onOpenCreateHub,
                    )
                }

                item {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        BsdcFilterPill(
                            label = if (bn) "জনপ্রিয়" else "Popular",
                            selected = projectSort == "popular",
                            onClick = {
                                projectSort = "popular"
                                scope.launch {
                                    listBusy = true
                                    repository.fetchProjects(sort = "popular").onSuccess { projects = it }
                                    listBusy = false
                                }
                            },
                            leadingIcon = Icons.Rounded.Star,
                        )
                        BsdcFilterPill(
                            label = if (bn) "নতুন" else "Recent",
                            selected = projectSort == "recent",
                            onClick = {
                                projectSort = "recent"
                                scope.launch {
                                    listBusy = true
                                    repository.fetchProjects(sort = "recent").onSuccess { projects = it }
                                    listBusy = false
                                }
                            },
                            leadingIcon = Icons.Rounded.Explore,
                        )
                    }
                }

                if (techFacets.isNotEmpty()) {
                    item {
                        FlowRow(
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                            verticalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            BsdcFilterPill(
                                label = if (bn) "সব প্রযুক্তি" else "All tech",
                                selected = projectTech == null,
                                onClick = { projectTech = null },
                            )
                            techFacets.forEach { tech ->
                                BsdcFilterPill(
                                    label = tech,
                                    selected = projectTech == tech,
                                    onClick = { projectTech = if (projectTech == tech) null else tech },
                                )
                            }
                        }
                    }
                }

                if (visibleProjects.isEmpty() && !listBusy) {
                    item {
                        BsdcDirectorySkeletonCard()
                    }
                    item {
                        BsdcEmptyState(
                            icon = Icons.Rounded.Code,
                            title = if (bn) "কোনো ওপেন-সোর্স প্রজেক্ট নেই" else "No showcase projects yet",
                            subtitle = if (bn) {
                                "বাংলাদেশি ডেভেলপারদের ওপেন-সোর্স প্রজেক্ট।"
                            } else {
                                "Community open-source projects appear here."
                            },
                            actionLabel = if (bn) "প্রজেক্ট যোগ করুন" else "Add the first project",
                            onAction = onOpenCreateHub,
                        )
                    }
                }

                items(visibleProjects, key = { it.id }) { proj ->
                    BsdcCard(onClick = { onOpenProject(proj.slug) }) {
                        if (proj.coverUrl.isNotBlank()) {
                            BsdcImgbbImage(
                                fullUrl = proj.coverUrl,
                                thumbUrl = proj.coverUrl,
                                contentDescription = proj.name,
                                imageLoader = imageLoader,
                                modifier = Modifier.fillMaxWidth().clickable { onOpenProject(proj.slug) },
                            )
                        }
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = proj.name,
                                    style = MaterialTheme.typography.titleMedium,
                                    fontWeight = FontWeight.SemiBold,
                                    maxLines = 2,
                                    overflow = TextOverflow.Ellipsis,
                                    modifier = Modifier.clickable { onOpenProject(proj.slug) },
                                )
                                if (proj.tagline.isNotBlank()) {
                                    Text(
                                        text = proj.tagline,
                                        style = MaterialTheme.typography.bodySmall,
                                        maxLines = 2,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                }
                            }
                            OutlinedButton(
                                onClick = {
                                    if (viewerUid.isNullOrBlank()) {
                                        onSignInRequired()
                                    } else {
                                        scope.launch {
                                            repository.toggleProjectStar(proj.id)
                                                .onSuccess { loadSectionData(DiscoverSection.PROJECTS) }
                                                .onFailure { err ->
                                                    showInfo(err.localizedMessage ?: "Failed", BsdcTone.BAD)
                                                }
                                        }
                                    }
                                },
                            ) {
                                Icon(Icons.Rounded.Star, contentDescription = null)
                                Spacer(modifier = Modifier.size(4.dp))
                                Text(BanglaDigitFormatter.formatCount(proj.starsCount.toLong(), language))
                            }
                        }
                        FlowRow(
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                            verticalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            if (proj.lookingForContributors) {
                                BsdcInfoPill(
                                    text = if (bn) "অবদানকারী চায়" else "Seeking contributors",
                                    tone = BsdcTone.OK,
                                )
                            }
                            ProjectDetailLogic.techChips(proj.tech).take(8).forEach { tech ->
                                BsdcInfoPill(text = tech, tone = BsdcTone.NEUTRAL)
                            }
                        }
                    }
                }
            }

            DiscoverSection.COURSES -> {
                if (courses.isEmpty() && !listBusy) {
                    item {
                        BsdcEmptyState(
                            icon = Icons.Rounded.School,
                            title = if (bn) "কোনো কোর্স প্রকাশিত হয়নি" else "No courses published",
                            subtitle = if (bn) "টিউটোরিয়াল কোর্স ও কুইজ এখানে পাবেন।" else "Interactive courses & certificates appear here.",
                        )
                    }
                }
                items(courses, key = { it.id }) { course ->
                    BsdcCard {
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            BsdcBadge(label = course.level.uppercase(), tone = BsdcTone.INFO)
                            if (course.hasCertificate) {
                                BsdcBadge(label = if (bn) "সার্টিফিকেট" else "CERTIFICATE", tone = BsdcTone.OK)
                            }
                        }
                        Text(text = course.title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                        if (course.summary.isNotBlank()) {
                            Text(text = course.summary, style = MaterialTheme.typography.bodySmall)
                        }
                        if (course.myProgress != null) {
                            LinearProgressIndicator(
                                progress = { (course.myProgress.coerceIn(0, 100)) / 100f },
                                modifier = Modifier.fillMaxWidth(),
                            )
                        }
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            if (course.myStatus == null) {
                                BsdcButton(
                                    label = if (bn) "ভর্তি হন" else "Enroll Free",
                                    onClick = {
                                        if (viewerUid.isNullOrBlank()) {
                                            onSignInRequired()
                                        } else {
                                            scope.launch {
                                                repository.enrollInCourse(course.id)
                                                    .onSuccess { loadSectionData(DiscoverSection.COURSES) }
                                                    .onFailure { err -> showInfo(err.localizedMessage ?: "Failed", BsdcTone.BAD) }
                                            }
                                        }
                                    },
                                    modifier = Modifier.weight(1f),
                                )
                            }
                            OutlinedButton(
                                onClick = {
                                    scope.launch {
                                        activeCourse = course
                                        quizQuestions = emptyList()
                                        quizGrade = null
                                        selectedQuizAnswers.clear()
                                        repository.fetchCourseOutline(course.slug)
                                            .onSuccess { courseLessons = it }
                                            .onFailure { err -> showInfo(err.localizedMessage ?: "Failed", BsdcTone.BAD) }
                                        courseQuizId = repository.fetchCourseQuizId(course.id)
                                    }
                                },
                                modifier = Modifier.weight(1f),
                            ) {
                                Text(if (bn) "পাঠ্যক্রম ও কুইজ" else "Lessons & Quiz")
                            }
                        }
                    }
                }
            }

            DiscoverSection.PEOPLE -> {
                if (viewerUid.isNullOrBlank()) {
                    item {
                        BsdcCard {
                            Text(
                                text = if (bn) "সদস্য সুপারিশ দেখতে সাইন ইন করুন" else "Sign in for personalized member recommendations",
                                style = MaterialTheme.typography.titleMedium,
                            )
                            BsdcButton(
                                label = if (bn) "সাইন ইন" else "Sign in",
                                onClick = onSignInRequired,
                                modifier = Modifier.fillMaxWidth(),
                            )
                        }
                    }
                }
                items(people, key = { it.uid }) { person ->
                    BsdcCard(modifier = Modifier.clickable { onOpenProfile(person.username.ifBlank { person.uid }) }) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                        ) {
                            BsdcAvatar(
                                avatarUrl = person.avatarUrl,
                                displayName = person.displayName.ifBlank { person.username },
                                imageLoader = imageLoader,
                                size = 44.dp,
                            )
                            Column(modifier = Modifier.weight(1f)) {
                                Text(text = person.displayName, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                                Text(
                                    text = "@${person.username} • ${DiscoverSearchEngine.followReasonLabel(person.reason, person.mutualCount, person.sharedSkills, bn)}",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                        }
                    }
                }
            }
        }
    }
    }

    // Apply to Job dialog
    applyingJob?.let { job ->
        val applicationDraft = JobDetailLogic.ApplicationDraft(
            applicantName = applicantNameInput,
            phone = applicantPhoneInput,
            email = applicantEmailInput,
            coverLetter = coverLetterInput,
            resumeUrl = resumeUrlInput,
        )
        val applicationErrors = JobDetailLogic.validateApplicationDraft(applicationDraft)
        AlertDialog(
            onDismissRequest = { applyingJob = null },
            title = { Text(job.title) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    SmartInputField(
                        value = applicantNameInput,
                        onValueChange = { applicantNameInput = it.take(60) },
                        label = { Text(if (bn) "আপনার নাম" else "Your name") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    SmartInputField(
                        value = applicantPhoneInput,
                        onValueChange = { applicantPhoneInput = it.take(20) },
                        label = { Text(if (bn) "ফোন" else "Phone") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    SmartInputField(
                        value = applicantEmailInput,
                        onValueChange = { applicantEmailInput = it.take(320) },
                        label = { Text(if (bn) "ইমেইল" else "Email") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    SmartInputField(
                        value = coverLetterInput,
                        onValueChange = { coverLetterInput = it },
                        label = { Text(if (bn) "কভার লেটার" else "Cover letter") },
                        minLines = 3,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    SmartInputField(
                        value = resumeUrlInput,
                        onValueChange = { resumeUrlInput = it },
                        label = { Text(if (bn) "রিজিউমি লিংক (ঐচ্ছিক)" else "Resume URL (optional)") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    if (applicationErrors.isNotEmpty()) {
                        Text(
                            text = if (bn) "নাম, ফোন বা ইমেইল, এবং অন্তত ২০ অক্ষরের কভার লেটার দিন।"
                            else "Add your name, a phone number or email, and a cover letter of at least 20 characters.",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.error,
                        )
                    }
                }
            },
            confirmButton = {
                TextButton(
                    enabled = applicationErrors.isEmpty(),
                    onClick = {
                        scope.launch {
                            repository.applyToJob(job.id, JobDetailLogic.toApplicationSubmission(applicationDraft))
                                .onSuccess {
                                    applyingJob = null
                                    showInfo(if (bn) "চাকরির আবেদন জমা হয়েছে।" else "Application submitted.")
                                    loadSectionData(DiscoverSection.JOBS)
                                }
                                .onFailure { err -> showInfo(err.localizedMessage ?: "Failed", BsdcTone.BAD) }
                        }
                    },
                ) { Text(if (bn) "জমা দিন" else "Submit") }
            },
            dismissButton = {
                TextButton(onClick = { applyingJob = null }) { Text(if (bn) "বাতিল" else "Cancel") }
            },
        )
    }

    // Course Outline & Interactive Quiz dialog
    activeCourse?.let { course ->
        AlertDialog(
            onDismissRequest = { activeCourse = null },
            title = { Text(course.title) },
            text = {
                LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    items(courseLessons, key = { it.lessonId }) { lesson ->
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            Checkbox(
                                checked = lesson.completed,
                                onCheckedChange = {
                                    if (!viewerUid.isNullOrBlank()) {
                                        scope.launch {
                                            repository.completeLesson(lesson.lessonId)
                                                .onSuccess {
                                                    repository.fetchCourseOutline(course.slug).onSuccess { courseLessons = it }
                                                    loadSectionData(DiscoverSection.COURSES)
                                                }
                                                .onFailure { err -> showInfo(err.localizedMessage ?: "Failed", BsdcTone.BAD) }
                                        }
                                    }
                                },
                            )
                            Column {
                                Text(text = lesson.title, style = MaterialTheme.typography.titleSmall)
                                if (lesson.body.isNotBlank()) {
                                    Text(text = lesson.body.take(160), style = MaterialTheme.typography.bodySmall)
                                }
                            }
                        }
                    }

                    if (!courseQuizId.isNullOrBlank() && quizQuestions.isEmpty()) {
                        item {
                            BsdcButton(
                                label = if (bn) "কুইজ শুরু করুন" else "Take Course Quiz",
                                onClick = {
                                    if (viewerUid.isNullOrBlank()) {
                                        onSignInRequired()
                                    } else {
                                        scope.launch {
                                            repository.fetchQuizPaper(courseQuizId!!)
                                                .onSuccess { quizQuestions = it }
                                                .onFailure { err -> showInfo(err.localizedMessage ?: "Failed", BsdcTone.BAD) }
                                        }
                                    }
                                },
                                modifier = Modifier.fillMaxWidth(),
                            )
                        }
                    }

                    items(quizQuestions, key = { it.id }) { q ->
                        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Text(text = q.prompt, style = MaterialTheme.typography.titleSmall)
                            q.options.forEach { opt ->
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    modifier = Modifier.clickable { selectedQuizAnswers[q.id] = opt.id },
                                ) {
                                    RadioButton(
                                        selected = selectedQuizAnswers[q.id] == opt.id,
                                        onClick = { selectedQuizAnswers[q.id] = opt.id },
                                    )
                                    Text(text = opt.label, style = MaterialTheme.typography.bodySmall)
                                }
                            }
                        }
                    }

                    if (quizQuestions.isNotEmpty() && quizGrade == null) {
                        item {
                            BsdcButton(
                                label = if (bn) "কুইজ জমা দিন" else "Submit Quiz",
                                onClick = {
                                    scope.launch {
                                        repository.gradeQuiz(courseQuizId!!, selectedQuizAnswers.toMap())
                                            .onSuccess { quizGrade = it }
                                            .onFailure { err -> showInfo(err.localizedMessage ?: "Failed", BsdcTone.BAD) }
                                    }
                                },
                                modifier = Modifier.fillMaxWidth(),
                            )
                        }
                    }

                    quizGrade?.let { res ->
                        item {
                            BsdcStatusBanner(
                                title = if (res.passed) {
                                    if (bn) "উত্তীর্ণ! স্কোর: ${res.score}%" else "Passed! Score: ${res.score}%"
                                } else {
                                    if (bn) "স্কোর: ${res.score}%" else "Score: ${res.score}%"
                                },
                                body = res.certificateCode?.let { "Certificate: $it" } ?: "",
                                tone = if (res.passed) BsdcTone.OK else BsdcTone.WARN,
                            )
                            res.certificateCode?.let { certCode ->
                                OutlinedButton(
                                    onClick = {
                                        activeCourse = null
                                        onOpenVerifyCode(certCode)
                                    },
                                    modifier = Modifier.fillMaxWidth(),
                                ) {
                                    Text(if (bn) "সার্টিফিকেট যাচাই করুন" else "Verify Certificate")
                                }
                            }
                        }
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = { activeCourse = null }) { Text(if (bn) "বন্ধ করুন" else "Close") }
            },
        )
    }
}
