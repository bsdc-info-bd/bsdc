package bd.info.bsdc.app.core.media

import android.content.Context
import android.graphics.Color as AndroidColor
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Campaign
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Info
import androidx.compose.material.icons.rounded.OpenInNew
import androidx.compose.material.icons.rounded.Verified
import androidx.compose.material.icons.rounded.VisibilityOff
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import bd.info.bsdc.app.core.designsystem.BsdcBadge
import bd.info.bsdc.app.core.designsystem.BsdcThemeTokens
import bd.info.bsdc.app.core.designsystem.BsdcTone
import bd.info.bsdc.app.core.model.AdEventKind
import bd.info.bsdc.app.core.model.AdLayout
import bd.info.bsdc.app.core.model.AdPlacement
import bd.info.bsdc.app.core.model.AdSafetyValidator
import bd.info.bsdc.app.core.model.AppLanguage
import bd.info.bsdc.app.core.model.ServedAdModel
import bd.info.bsdc.app.core.network.BsdcSecurePrefs
import bd.info.bsdc.app.core.network.SupabaseRestClient
import bd.info.bsdc.app.core.network.fetchServedAds
import bd.info.bsdc.app.core.network.recordAdEvent
import bd.info.bsdc.app.core.network.submitAdFeedback
import coil3.ImageLoader
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.util.UUID

object BsdcAdViewerToken {
    private const val PREFS_NAME = "bsdc_ads_prefs"
    private const val KEY_VIEWER_TOKEN = "viewer_token_v1"

    @Volatile
    private var cachedToken: String = ""

    fun getOrCreate(context: Context): String {
        if (cachedToken.length >= 16) return cachedToken
        val prefs = BsdcSecurePrefs.open(context, PREFS_NAME)
        val existing = prefs.getString(KEY_VIEWER_TOKEN, "").orEmpty().trim()
        if (existing.length >= 16) {
            cachedToken = existing
            return existing
        }
        val fresh = UUID.randomUUID().toString().replace("-", "")
        prefs.edit().putString(KEY_VIEWER_TOKEN, fresh).apply()
        cachedToken = fresh
        return fresh
    }
}

/** Encrypted local store for viewer-hidden creatives so hides take effect immediately for all users. */
object BsdcAdHiddenStore {
    private const val PREFS_NAME = "bsdc_ads_prefs"
    private const val KEY_HIDDEN_IDS = "hidden_creatives_v1"
    private val UUID_PATTERN = Regex(
        "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$",
    )

    fun read(context: Context): List<String> = runCatching {
        val raw = BsdcSecurePrefs.open(context, PREFS_NAME).getString(KEY_HIDDEN_IDS, "").orEmpty()
        raw.split(',')
            .map { it.trim() }
            .filter { UUID_PATTERN.matches(it) }
            .distinct()
            .takeLast(40)
    }.getOrDefault(emptyList())

    fun add(context: Context, creativeId: String) {
        val clean = creativeId.trim()
        if (!UUID_PATTERN.matches(clean)) return
        runCatching {
            val next = (read(context) + clean).distinct().takeLast(40)
            BsdcSecurePrefs.open(context, PREFS_NAME)
                .edit()
                .putString(KEY_HIDDEN_IDS, next.joinToString(","))
                .apply()
        }
    }
}

private data class AdFeedbackChoice(
    val reason: String,
    val en: String,
    val bn: String,
)

private val AD_FEEDBACK_CHOICES = listOf(
    AdFeedbackChoice("not_relevant", "Not relevant", "প্রাসঙ্গিক নয়"),
    AdFeedbackChoice("seen_too_often", "Seen too often", "বারবার দেখছি"),
    AdFeedbackChoice("already_bought", "Already joined", "যুক্ত আছি"),
    AdFeedbackChoice("inappropriate", "Report ad", "রিপোর্ট করুন"),
)

/**
 * Self-contained native sponsored slot backed by the 0207 algorithmic auction
 * (`serve_ads` + `record_ad_event` + `ad_submit_feedback`).
 *
 * Reliability upgrades:
 *  - Passes full `topics[]`, dual `contentLanguage`, encrypted `viewerToken`,
 *    locally hidden `excludeCreatives`, and `allowFallback = true` so Article
 *    and Marketplace Shop slots reliably fill on Android.
 *  - Retries once with brief backoff on transient network errors so ads never
 *    permanently disappear from a momentary mobile drop.
 *  - Supports multi-slot deduplication via [slotIndex].
 *  - Atomically flushes the impression before a fast (< 1 s) tap click so real
 *    clicks are never dropped by the server's impression-before-click check.
 */
@Composable
fun BsdcAdSlot(
    placement: AdPlacement,
    supabase: SupabaseRestClient,
    imageLoader: ImageLoader,
    language: AppLanguage,
    onOpenExternal: (String) -> Unit,
    modifier: Modifier = Modifier,
    topic: String? = null,
    topics: List<String> = emptyList(),
    city: String? = null,
    contentLanguage: AppLanguage? = null,
    slotIndex: Int = 0,
    slotContext: String? = null,
    allowFallback: Boolean = true,
    /** Explicit page/session key; defaults to the slot context for simple screens. */
    pageKey: String? = null,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val viewerToken = remember(context) { BsdcAdViewerToken.getOrCreate(context) }
    val resolvedPageKey = pageKey?.trim().orEmpty().ifEmpty {
        slotContext?.trim().orEmpty().ifEmpty { "default" }
    }
    val session = remember(resolvedPageKey, viewerToken) {
        BsdcAdSlotSessions.get(BsdcAdSlotSessions.key(resolvedPageKey, viewerToken))
    }
    val slotId = remember { UUID.randomUUID().toString() }
    var sessionRevision by remember(session) { mutableIntStateOf(session.revision) }
    DisposableEffect(session, slotId) {
        val unsubscribe = session.subscribe { sessionRevision = session.revision }
        onDispose {
            unsubscribe()
            session.release(slotId)
        }
    }
    val topicsKey = remember(topics) {
        topics.map { it.trim().lowercase() }.filter { it.isNotEmpty() }.distinct().take(16).joinToString(",")
    }
    val safeIndex = slotIndex.coerceAtLeast(0)
    // All slots in one context share one eight-item auction batch. Page claims
    // and RPC exclusions prevent duplicates across different placements too.
    val batchLimit = 8
    val exclusionKey = session.exclusionsFor(slotId).sorted().joinToString(",")
    val sessionHiddenKey = session.hiddenIds().sorted().joinToString(",")

    var refreshTick by remember(resolvedPageKey, viewerToken) { mutableIntStateOf(0) }
    var ads by remember(
        placement,
        language.tag,
        contentLanguage?.tag,
        topic,
        topicsKey,
        city,
        allowFallback,
        slotContext,
        resolvedPageKey,
        batchLimit,
    ) {
        mutableStateOf<List<ServedAdModel>>(emptyList())
    }
    var localHidden by remember(resolvedPageKey, viewerToken) { mutableStateOf<Set<String>>(emptySet()) }
    var impressionReportedId by remember { mutableStateOf<String?>(null) }
    var isViewable by remember { mutableStateOf(false) }
    var visibleSinceMs by remember { mutableLongStateOf(0L) }

    LaunchedEffect(
        placement,
        language.tag,
        contentLanguage?.tag.orEmpty(),
        topic.orEmpty(),
        topicsKey,
        city.orEmpty(),
        allowFallback,
        slotContext.orEmpty(),
        resolvedPageKey,
        batchLimit,
        refreshTick,
        exclusionKey,
        sessionHiddenKey,
    ) {
        val excluded = (
            BsdcAdHiddenStore.read(context) + localHidden + session.hiddenIds() +
                session.exclusionsFor(slotId)
            ).distinct()
        val parsedTopics = if (topicsKey.isEmpty()) emptyList() else topicsKey.split(',')
        var fetched: List<ServedAdModel>? = null
        for (attempt in 0..1) {
            val result = supabase.fetchServedAds(
                placement = placement,
                limit = batchLimit,
                language = language,
                topic = topic,
                city = city,
                viewerToken = viewerToken,
                topics = parsedTopics,
                excludeCreatives = excluded,
                allowFallback = allowFallback,
                contentLanguage = contentLanguage,
                slotContext = slotContext,
            )
            if (result.isSuccess) {
                fetched = result.getOrDefault(emptyList())
                break
            }
            if (attempt == 0) delay(900L)
        }
        if (fetched != null) {
            ads = fetched
        }
        isViewable = false
        visibleSinceMs = 0L
    }

    val visiblePool = remember(ads, localHidden, refreshTick, context, sessionRevision) {
        val persistedHidden = BsdcAdHiddenStore.read(context).toSet()
        val hidden = persistedHidden.toSet() + localHidden + session.hiddenIds()
        ads.filter {
            it.creativeId !in hidden && AdSafetyValidator.isSafeTargetUrl(it.targetUrl)
        }
    }
    val activeAd = selectBsdcAdSlot(
        items = visiblePool,
        slotIndex = safeIndex,
        hidden = emptySet(),
        claimedBySiblings = session.exclusionsFor(slotId),
        currentCreativeId = session.claimFor(slotId),
        creativeId = { it.creativeId },
        canUse = { session.canUse(slotId, it) },
    )
    LaunchedEffect(activeAd?.creativeId, session, slotId) {
        val creativeId = activeAd?.creativeId
        if (creativeId == null) session.release(slotId) else session.claim(slotId, creativeId)
    }
    if (activeAd == null) return

    LaunchedEffect(activeAd.creativeId) {
        visibleSinceMs = 0L
        isViewable = false
        impressionReportedId = null
    }

    LaunchedEffect(activeAd.creativeId, isViewable) {
        if (isViewable && visibleSinceMs == 0L) {
            visibleSinceMs = System.currentTimeMillis()
        }
        if (isViewable && impressionReportedId != activeAd.creativeId) {
            delay(1000L)
            if (isViewable && impressionReportedId != activeAd.creativeId) {
                impressionReportedId = activeAd.creativeId
                val dwell = if (visibleSinceMs > 0L) {
                    (System.currentTimeMillis() - visibleSinceMs).toInt().coerceAtLeast(0)
                } else {
                    1000
                }
                supabase.recordAdEvent(
                    creativeId = activeAd.creativeId,
                    kind = AdEventKind.IMPRESSION,
                    viewerToken = viewerToken,
                    slotPlacement = placement,
                    dwellMs = dwell,
                    viewable = true,
                )
            }
        }
    }

    val handleOpen: (String) -> Unit = { destination ->
        val cid = activeAd.creativeId
        val dwell = if (visibleSinceMs > 0L) {
            (System.currentTimeMillis() - visibleSinceMs).toInt().coerceAtLeast(0)
        } else {
            0
        }
        scope.launch {
            if (impressionReportedId != cid) {
                impressionReportedId = cid
                supabase.recordAdEvent(
                    creativeId = cid,
                    kind = AdEventKind.IMPRESSION,
                    viewerToken = viewerToken,
                    slotPlacement = placement,
                    dwellMs = dwell,
                    viewable = true,
                )
            }
            supabase.recordAdEvent(
                creativeId = cid,
                kind = AdEventKind.CLICK,
                viewerToken = viewerToken,
                slotPlacement = placement,
                dwellMs = dwell,
                viewable = true,
            )
        }
        onOpenExternal(destination)
    }

    BsdcSponsoredAdCard(
        ad = activeAd,
        imageLoader = imageLoader,
        language = language,
        placement = placement,
        modifier = modifier,
        onViewabilityChanged = { visible -> isViewable = visible },
        onClick = { handleOpen(activeAd.targetUrl) },
        onSecondaryClick = if (
            activeAd.secondaryCtaLabel.isNotBlank() &&
            AdSafetyValidator.isSafeTargetUrl(activeAd.secondaryCtaUrl)
        ) {
            { handleOpen(activeAd.secondaryCtaUrl) }
        } else {
            null
        },
        onHide = { reason ->
            val cid = activeAd.creativeId
            session.hide(slotId, cid)
            localHidden = localHidden + cid
            BsdcAdHiddenStore.add(context, cid)
            scope.launch {
                // Succeeds for authenticated members; cleanly ignored for guests.
                supabase.submitAdFeedback(creativeId = cid, reason = reason)
            }
            refreshTick += 1
        },
    )
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun BsdcSponsoredAdCard(
    ad: ServedAdModel,
    imageLoader: ImageLoader,
    language: AppLanguage,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    placement: AdPlacement = AdPlacement.FEED,
    onViewabilityChanged: (Boolean) -> Unit = {},
    onSecondaryClick: (() -> Unit)? = null,
    onHide: ((String) -> Unit)? = null,
) {
    val bn = language == AppLanguage.BN
    val tokens = BsdcThemeTokens.colors
    val rootView = LocalView.current
    var infoOpen by remember(ad.creativeId) { mutableStateOf(false) }

    val layout = remember(ad.layout, placement) {
        val wire = AdLayout.fromWire(ad.layout)
        if (placement == AdPlacement.ARTICLE && wire == AdLayout.CARD) {
            AdLayout.INLINE_ARTICLE
        } else {
            wire
        }
    }
    val accentColor = remember(ad.accentColor) {
        AdSafetyValidator.sanitizeHexColor(ad.accentColor)?.let { hex ->
            runCatching { Color(AndroidColor.parseColor(hex)) }.getOrNull()
        }
    }
    val hasImage = ad.imageUrl.isNotBlank() && ImgbbUrlAllowlist.isRepairableImageUrl(ad.imageUrl)
    val badgeText = if (bn) "স্পনসরড" else "Sponsored"
    val ctaText = ad.ctaLabel.trim().ifEmpty { if (bn) "বিস্তারিত দেখুন" else "Learn more" }
    val imageDescription = ad.imageAlt.trim().ifEmpty { ad.headline }
    val isSpotlight = layout == AdLayout.SPOTLIGHT
    val isInlineArticle = layout == AdLayout.INLINE_ARTICLE
    val effectiveAccent = accentColor ?: tokens.brandStrong

    Surface(
        onClick = onClick,
        modifier = modifier
            .fillMaxWidth()
            .onGloballyPositioned { coords ->
                val rect = coords.boundsInWindow()
                val winW = rootView.width.toFloat().coerceAtLeast(1f)
                val winH = rootView.height.toFloat().coerceAtLeast(1f)
                val area = (rect.width * rect.height).coerceAtLeast(1f)
                val visW = (minOf(rect.right, winW) - maxOf(rect.left, 0f)).coerceAtLeast(0f)
                val visH = (minOf(rect.bottom, winH) - maxOf(rect.top, 0f)).coerceAtLeast(0f)
                onViewabilityChanged((visW * visH) / area >= 0.35f)
            },
        shape = RoundedCornerShape(18.dp),
        color = if (layout == AdLayout.NATIVE || isSpotlight || isInlineArticle) {
            MaterialTheme.colorScheme.surface
        } else {
            MaterialTheme.colorScheme.surfaceVariant
        },
        tonalElevation = when {
            isSpotlight -> 4.dp
            layout == AdLayout.NATIVE || isInlineArticle -> 2.dp
            else -> 0.dp
        },
        border = BorderStroke(
            width = if (isSpotlight || isInlineArticle) 1.5.dp else 1.dp,
            color = accentColor ?: if (isInlineArticle || isSpotlight) tokens.brandStrong.copy(alpha = 0.45f) else tokens.border,
        ),
    ) {
        Column(modifier = Modifier.fillMaxWidth()) {
            if (isSpotlight || isInlineArticle) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(3.dp)
                        .background(effectiveAccent),
                )
            }

            Column(
                modifier = Modifier.padding(14.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Row(
                        modifier = Modifier.weight(1f),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.Campaign,
                            contentDescription = null,
                            tint = effectiveAccent,
                            modifier = Modifier.size(16.dp),
                        )
                        Text(
                            text = badgeText.uppercase(),
                            style = MaterialTheme.typography.labelSmall,
                            color = tokens.mutedText,
                            fontWeight = FontWeight.SemiBold,
                            maxLines = 1,
                        )
                        if (ad.badgeLabel.isNotBlank()) {
                            BsdcBadge(label = ad.badgeLabel, tone = BsdcTone.INFO)
                        }
                        if (ad.advertiserName.isNotBlank()) {
                            Text(
                                text = ad.advertiserName,
                                style = MaterialTheme.typography.labelSmall,
                                fontWeight = FontWeight.Medium,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                            if (ad.verifiedAdvertiser) {
                                Icon(
                                    imageVector = Icons.Rounded.Verified,
                                    contentDescription = if (bn) "যাচাইকৃত বিজ্ঞাপনদাতা" else "Verified advertiser",
                                    tint = effectiveAccent,
                                    modifier = Modifier.size(14.dp),
                                )
                            }
                        }
                    }

                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        Box(
                            contentAlignment = Alignment.Center,
                            modifier = Modifier
                                .size(26.dp)
                                .clip(CircleShape)
                                .clickable(role = Role.Button) { infoOpen = !infoOpen },
                        ) {
                            Icon(
                                imageVector = if (infoOpen) Icons.Rounded.Close else Icons.Rounded.Info,
                                contentDescription = if (bn) "কেন এই বিজ্ঞাপন দেখছেন" else "Why this ad",
                                tint = tokens.mutedText,
                                modifier = Modifier.size(16.dp),
                            )
                        }
                        if (onHide != null) {
                            Box(
                                contentAlignment = Alignment.Center,
                                modifier = Modifier
                                    .size(26.dp)
                                    .clip(CircleShape)
                                    .clickable(role = Role.Button) { onHide("hide") },
                            ) {
                                Icon(
                                    imageVector = Icons.Rounded.VisibilityOff,
                                    contentDescription = if (bn) "বিজ্ঞাপন লুকান" else "Hide ad",
                                    tint = tokens.mutedText,
                                    modifier = Modifier.size(16.dp),
                                )
                            }
                        }
                    }
                }

                if (infoOpen) {
                    Surface(
                        shape = RoundedCornerShape(12.dp),
                        color = MaterialTheme.colorScheme.surfaceVariant,
                        border = BorderStroke(1.dp, tokens.border),
                    ) {
                        Column(
                            modifier = Modifier.padding(10.dp),
                            verticalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            Text(
                                text = if (bn) "কেন এই বিজ্ঞাপনটি দেখানো হয়েছে" else "Why you are seeing this ad",
                                style = MaterialTheme.typography.labelMedium,
                                fontWeight = FontWeight.SemiBold,
                            )
                            Text(
                                text = ad.whyShown.ifBlank {
                                    if (bn) {
                                        "বিএসডিসি-তে সক্রিয় অনুমোদিত স্পনসর ক্যাম্পেইন থেকে নির্বাচিত।"
                                    } else {
                                        "Selected from active BSDC sponsor inventory relevant to this screen."
                                    }
                                },
                                style = MaterialTheme.typography.bodySmall,
                                color = tokens.mutedText,
                            )
                            if (onHide != null) {
                                FlowRow(
                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                    verticalArrangement = Arrangement.spacedBy(6.dp),
                                ) {
                                    AD_FEEDBACK_CHOICES.forEach { choice ->
                                        Surface(
                                            onClick = {
                                                infoOpen = false
                                                onHide(choice.reason)
                                            },
                                            shape = RoundedCornerShape(999.dp),
                                            color = MaterialTheme.colorScheme.surface,
                                            border = BorderStroke(1.dp, tokens.border),
                                        ) {
                                            Text(
                                                text = if (bn) choice.bn else choice.en,
                                                style = MaterialTheme.typography.labelSmall,
                                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp),
                                            )
                                        }
                                    }
                                }
                            }
                        }
                    }
                }

                if (ad.sponsoredSublabel.isNotBlank()) {
                    Text(
                        text = ad.sponsoredSublabel,
                        style = MaterialTheme.typography.labelSmall,
                        color = tokens.mutedText,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }

                if (layout == AdLayout.COMPACT && hasImage) {
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        BsdcImgbbImage(
                            fullUrl = ad.imageUrl,
                            thumbUrl = ad.thumbUrl.ifBlank { ad.imageUrl },
                            contentDescription = imageDescription,
                            imageLoader = imageLoader,
                            targetWidthPx = 160,
                            cornerRadiusDp = 12,
                            modifier = Modifier.size(72.dp),
                        )
                        Column(
                            modifier = Modifier.weight(1f),
                            verticalArrangement = Arrangement.spacedBy(4.dp),
                        ) {
                            Text(
                                text = ad.headline,
                                style = MaterialTheme.typography.titleMedium,
                                fontWeight = FontWeight.SemiBold,
                                maxLines = 2,
                                overflow = TextOverflow.Ellipsis,
                            )
                            if (ad.body.isNotBlank()) {
                                Text(
                                    text = ad.body,
                                    style = MaterialTheme.typography.bodySmall,
                                    color = tokens.mutedText,
                                    maxLines = 2,
                                    overflow = TextOverflow.Ellipsis,
                                )
                            }
                            Spacer(Modifier.height(2.dp))
                            AdCtaPill(label = ctaText, accentColor = accentColor)
                        }
                    }
                } else {
                    if (hasImage) {
                        BsdcImgbbImage(
                            fullUrl = ad.imageUrl,
                            thumbUrl = ad.thumbUrl.ifBlank { ad.imageUrl },
                            contentDescription = imageDescription,
                            imageLoader = imageLoader,
                            targetWidthPx = if (isSpotlight) 960 else 720,
                            contentScale = ContentScale.Crop,
                            cornerRadiusDp = 12,
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(
                                    when (layout) {
                                        AdLayout.BANNER -> 132.dp
                                        AdLayout.INLINE_ARTICLE -> 156.dp
                                        AdLayout.SPOTLIGHT -> 200.dp
                                        else -> 180.dp
                                    },
                                ),
                        )
                    }
                    Text(
                        text = ad.headline,
                        style = if (isSpotlight) {
                            MaterialTheme.typography.titleLarge
                        } else {
                            MaterialTheme.typography.titleMedium
                        },
                        fontWeight = FontWeight.SemiBold,
                    )
                    if (ad.body.isNotBlank()) {
                        Text(
                            text = ad.body,
                            style = MaterialTheme.typography.bodyMedium,
                            color = tokens.mutedText,
                        )
                    }
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        AdCtaPill(label = ctaText, accentColor = accentColor)
                        if (onSecondaryClick != null && ad.secondaryCtaLabel.isNotBlank()) {
                            Surface(
                                onClick = onSecondaryClick,
                                shape = RoundedCornerShape(10.dp),
                                color = MaterialTheme.colorScheme.surfaceVariant,
                                border = BorderStroke(1.dp, tokens.border),
                            ) {
                                Text(
                                    text = ad.secondaryCtaLabel,
                                    style = MaterialTheme.typography.labelLarge,
                                    fontWeight = FontWeight.Medium,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

/** Picks dark or white CTA ink by WCAG relative luminance so custom advertiser colors stay AA legible. */
private fun readableInkOn(background: Color): Color {
    val bgLum = background.luminance()
    val whiteContrast = (1.0f + 0.05f) / (bgLum + 0.05f)
    val darkContrast = (bgLum + 0.05f) / (0.01f + 0.05f)
    return if (whiteContrast >= darkContrast) Color.White else Color(0xFF0B1410)
}

@Composable
private fun AdCtaPill(label: String, accentColor: Color?) {
    val bg = accentColor ?: BsdcThemeTokens.colors.brandStrong
    val fg = readableInkOn(bg)
    Surface(
        shape = RoundedCornerShape(10.dp),
        color = bg,
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp),
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
        ) {
            Text(
                text = label,
                style = MaterialTheme.typography.labelLarge,
                color = fg,
                fontWeight = FontWeight.SemiBold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Icon(
                imageVector = Icons.Rounded.OpenInNew,
                contentDescription = null,
                tint = fg,
                modifier = Modifier.size(13.dp),
            )
        }
    }
}
