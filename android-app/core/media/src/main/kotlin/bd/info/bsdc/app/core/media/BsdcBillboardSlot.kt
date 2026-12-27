package bd.info.bsdc.app.core.media

import android.content.Context
import android.graphics.Color as AndroidColor
import android.graphics.Rect as AndroidRect
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.OpenInNew
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.Popup
import androidx.compose.ui.window.PopupProperties
import bd.info.bsdc.app.core.designsystem.PostMarkdownRenderer
import bd.info.bsdc.app.core.model.AppLanguage
import bd.info.bsdc.app.core.model.BillboardEventKind
import bd.info.bsdc.app.core.model.BillboardModel
import bd.info.bsdc.app.core.model.BillboardPlacement
import bd.info.bsdc.app.core.model.BillboardTemplate
import bd.info.bsdc.app.core.network.BsdcSecurePrefs
import bd.info.bsdc.app.core.network.SupabaseRestClient
import bd.info.bsdc.app.core.network.fetchBillboards
import bd.info.bsdc.app.core.network.recordBillboardEvent
import coil3.ImageLoader
import coil3.compose.AsyncImage
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.util.UUID

enum class BillboardPresentation {
    INLINE,
    POPUP,
    SLIDE,
}

private const val BILLBOARD_PREFS = "bsdc_billboards_prefs"
private const val VIEWER_KEY = "viewer_token_v1"
private const val HIDDEN_KEY = "hidden_billboards_v1"
private val UUID_PATTERN = Regex(
    "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$",
)
private val VIEWER_TOKEN_PATTERN = Regex("^[A-Za-z0-9_-]{16,80}$")

/** Anonymous viewers get a stable token; signed-in viewers are keyed by Firebase UID server-side. */
object BsdcBillboardViewerToken {
    @Volatile
    private var cachedToken: String = ""

    fun getOrCreate(context: Context): String {
        if (cachedToken.length >= 16) return cachedToken
        val prefs = BsdcSecurePrefs.open(context, BILLBOARD_PREFS)
        val existing = prefs.getString(VIEWER_KEY, "").orEmpty().trim()
        if (VIEWER_TOKEN_PATTERN.matches(existing)) {
            cachedToken = existing
            return existing
        }
        val fresh = UUID.randomUUID().toString().replace("-", "")
        prefs.edit().putString(VIEWER_KEY, fresh).apply()
        cachedToken = fresh
        return fresh
    }
}

/** Opaque page keys are shared by sibling native slots, never persisted. */
object BsdcBillboardPageKeys {
    private var currentPath: String = ""
    private var currentKey: String = ""

    @Synchronized
    fun get(path: String): String {
        val cleanPath = path.trim().ifEmpty { "/" }
        if (currentPath != cleanPath || currentKey.length < 16) {
            currentPath = cleanPath
            currentKey = UUID.randomUUID().toString()
        }
        return currentKey
    }
}

/** Create a fresh key for a screen composition; key changes start a new page session. */
@Composable
fun rememberBsdcBillboardPageKey(key: String? = null): String =
    remember(key) { UUID.randomUUID().toString() }

object BsdcBillboardHiddenStore {
    fun read(context: Context): List<String> = runCatching {
        BsdcSecurePrefs.open(context, BILLBOARD_PREFS).getString(HIDDEN_KEY, "").orEmpty()
            .split(',').map { it.trim() }.filter { UUID_PATTERN.matches(it) }.distinct().takeLast(100)
    }.getOrDefault(emptyList())

    fun add(context: Context, id: String) {
        if (!UUID_PATTERN.matches(id)) return
        runCatching {
            val next = (read(context) + id).distinct().takeLast(100)
            BsdcSecurePrefs.open(context, BILLBOARD_PREFS).edit()
                .putString(HIDDEN_KEY, next.joinToString(",")).apply()
        }
    }
}

@Composable
fun BsdcBillboardSlot(
    placement: BillboardPlacement,
    supabase: SupabaseRestClient,
    imageLoader: ImageLoader,
    language: AppLanguage,
    onOpenExternal: (String) -> Unit,
    modifier: Modifier = Modifier,
    path: String = "/",
    tags: List<String> = emptyList(),
    slotIndex: Int = 0,
    presentation: BillboardPresentation = BillboardPresentation.INLINE,
    pageKey: String? = null,
) {
    val context = LocalContext.current
    val viewerToken = remember(context) { BsdcBillboardViewerToken.getOrCreate(context) }
    val requestedPageKey = pageKey?.trim().orEmpty()
    val resolvedPageKey = requestedPageKey.takeIf { VIEWER_TOKEN_PATTERN.matches(it) }
        ?: BsdcBillboardPageKeys.get(path)
    val session = remember(resolvedPageKey, viewerToken) {
        BsdcBillboardSlotSessions.get(BsdcBillboardSlotSessions.key(resolvedPageKey, viewerToken))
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
    val tagsKey = remember(tags) { tags.joinToString(",") }
    var items by remember(placement, path, tagsKey, resolvedPageKey, viewerToken) {
        mutableStateOf<List<BillboardModel>>(emptyList())
    }
    var localHidden by remember(resolvedPageKey, viewerToken) { mutableStateOf<Set<String>>(emptySet()) }
    var refreshTick by remember(resolvedPageKey, viewerToken) { mutableIntStateOf(0) }
    val localHiddenKey = localHidden.sorted().joinToString(",")
    val lifecycleRevision = session.lifecycleRevision

    LaunchedEffect(
        placement, path, tagsKey, viewerToken, resolvedPageKey,
        localHiddenKey, lifecycleRevision, refreshTick,
    ) {
        val excluded = (
            BsdcBillboardHiddenStore.read(context) + localHidden + session.hiddenIds() +
                session.exclusionsFor(slotId)
            ).distinct()
        val result = supabase.fetchBillboards(
            placement = placement,
            path = path,
            tags = if (tagsKey.isBlank()) emptyList() else tagsKey.split(','),
            // Filter local suppression before choosing a slot; a hidden first
            // result must not make a later slot disappear.
            limit = 6,
            viewerToken = viewerToken,
            pageKey = resolvedPageKey,
        )
        result.onSuccess { fetched -> items = fetched.filter { it.id !in excluded } }
    }

    val visible = remember(items, localHidden, sessionRevision, session, context) {
        val hidden = BsdcBillboardHiddenStore.read(context).toSet() + localHidden + session.hiddenIds()
        items.filter { it.id !in hidden }
    }
    val billboard = selectBsdcBillboardSlot(
        items = visible,
        slotIndex = slotIndex,
        hidden = emptySet(),
        claimedBySiblings = session.exclusionsFor(slotId),
        currentBillboardId = session.claimFor(slotId),
        billboardId = { it.id },
        canUse = { session.canUse(slotId, it) },
    )

    LaunchedEffect(session, slotId, billboard?.id) {
        val id = billboard?.id
        if (id == null) session.release(slotId) else session.claim(slotId, id)
    }
    var presentationDismissed by remember(placement, resolvedPageKey, billboard?.id) {
        mutableStateOf(false)
    }
    val scope = rememberCoroutineScope()
    if (billboard != null && !presentationDismissed) {
        val current = billboard
        val dismissCurrent: (Boolean) -> Unit = { viewable ->
            if (current.dismissible && !presentationDismissed) {
                presentationDismissed = true
                session.hide(slotId, current.id)
                localHidden = localHidden + current.id
                refreshTick += 1
                BsdcBillboardHiddenStore.add(context, current.id)
                scope.launch {
                    supabase.recordBillboardEvent(
                        billboardId = current.id,
                        kind = BillboardEventKind.DISMISS,
                        viewerToken = viewerToken,
                        viewable = viewable,
                        pageKey = resolvedPageKey,
                    )
                }
            }
        }
        val surfaceModifier = when (presentation) {
            BillboardPresentation.INLINE -> modifier
            BillboardPresentation.POPUP -> Modifier.fillMaxWidth().padding(16.dp)
            BillboardPresentation.SLIDE -> Modifier.fillMaxWidth().padding(12.dp)
        }
        val content: @Composable () -> Unit = {
            BsdcBillboardViewableSlot(
                billboard = current,
                supabase = supabase,
                imageLoader = imageLoader,
                language = language,
                viewerToken = viewerToken,
                pageKey = resolvedPageKey,
                onOpenExternal = onOpenExternal,
                onDismiss = dismissCurrent,
                modifier = surfaceModifier,
            )
        }
        when (presentation) {
            BillboardPresentation.INLINE -> content()
            BillboardPresentation.POPUP -> Dialog(
                onDismissRequest = { dismissCurrent(true) },
                properties = DialogProperties(usePlatformDefaultWidth = false),
            ) {
                Box(
                    modifier = Modifier.fillMaxSize().padding(16.dp),
                    contentAlignment = Alignment.BottomCenter,
                ) {
                    content()
                }
            }
            BillboardPresentation.SLIDE -> Popup(
                alignment = Alignment.BottomCenter,
                onDismissRequest = {},
                properties = PopupProperties(
                    focusable = false,
                    dismissOnBackPress = false,
                    dismissOnClickOutside = false,
                    clippingEnabled = false,
                ),
            ) {
                content()
            }
        }
    }
}

@Composable
private fun BsdcBillboardViewableSlot(
    billboard: BillboardModel,
    supabase: SupabaseRestClient,
    imageLoader: ImageLoader,
    language: AppLanguage,
    viewerToken: String,
    pageKey: String,
    onOpenExternal: (String) -> Unit,
    onDismiss: (Boolean) -> Unit,
    modifier: Modifier = Modifier,
) {
    val scope = rememberCoroutineScope()
    val rootView = LocalView.current
    val uriHandler = LocalUriHandler.current
    var layoutCoordinates by remember(billboard.id) { mutableStateOf<LayoutCoordinates?>(null) }
    var isViewable by remember(billboard.id) { mutableStateOf(false) }
    var visibleSinceMs by remember(billboard.id) { mutableLongStateOf(0L) }
    var impressionReported by remember(billboard.id) { mutableStateOf(false) }
    // Retain one key for this verified viewing session. A failed request can
    // retry the same event without creating a duplicate metric row.
    val impressionEventKey = remember(billboard.id) { UUID.randomUUID().toString() }

    // Layout callbacks alone do not reliably change while a LazyColumn scrolls.
    // Re-read both rectangles so an off-screen billboard cannot keep a stale
    // viewable=true state and record an impression.
    LaunchedEffect(billboard.id, rootView) {
        while (true) {
            val coordinates = layoutCoordinates
            val visible = runCatching {
                val local = AndroidRect()
                if (!rootView.getLocalVisibleRect(local)) {
                    null
                } else {
                    val origin = IntArray(2)
                    rootView.getLocationInWindow(origin)
                    local.offset(origin[0], origin[1])
                    local
                }
            }.getOrNull()
            val bounds = runCatching { coordinates?.boundsInWindow() }.getOrNull()
            if (bounds == null || visible == null) {
                isViewable = false
            } else {
                val area = bounds.width * bounds.height
                val visibleWidth = (minOf(bounds.right, visible.right.toFloat()) -
                    maxOf(bounds.left, visible.left.toFloat())).coerceAtLeast(0f)
                val visibleHeight = (minOf(bounds.bottom, visible.bottom.toFloat()) -
                    maxOf(bounds.top, visible.top.toFloat())).coerceAtLeast(0f)
                isViewable = area > 0f && (visibleWidth * visibleHeight) / area >= 0.5f
            }
            delay(250L)
        }
    }

    LaunchedEffect(billboard.id, isViewable) {
        if (!isViewable) {
            visibleSinceMs = 0L
            return@LaunchedEffect
        }
        if (visibleSinceMs == 0L) visibleSinceMs = System.currentTimeMillis()
        delay(1000L)
        while (isViewable && !impressionReported) {
            val dwell = (System.currentTimeMillis() - visibleSinceMs).coerceAtLeast(1000L).toInt()
            val recorded = supabase.recordBillboardEvent(
                billboardId = billboard.id,
                kind = BillboardEventKind.IMPRESSION,
                viewerToken = viewerToken,
                dwellMs = dwell,
                viewable = true,
                eventKey = impressionEventKey,
                pageKey = pageKey,
            ).getOrDefault(false)
            if (recorded) {
                impressionReported = true
            } else {
                // Keep the same key: if the first request reached the server but
                // its response was lost, the retry remains idempotent.
                delay(2000L)
            }
        }
    }

    val destination = BillboardContentSafety.safeUrl(billboard.ctaUrl)
    val image = BillboardContentSafety.safeUrl(billboard.imageUrl, image = true)
    val accent = BillboardContentSafety.safeAccent(billboard.accentColor)
        ?.let { runCatching { Color(AndroidColor.parseColor(it)) }.getOrNull() }
        ?: Color(0xFFE5E5E5)
    val markdown = listOf(
        BillboardContentSafety.markdownToSafeMarkdown(billboard.bodyMarkdown),
        BillboardContentSafety.markdownToSafeMarkdown(billboard.bodyHtml),
    ).filter { it.isNotBlank() }.joinToString("\n\n")
    val badge = if (billboard.badgeLabel == "Sponsored" || billboard.badgeLabel == "Announcement") {
        billboard.badgeLabel
    } else {
        if (language == AppLanguage.BN) " ঘোষণা " else "Announcement"
    }

    fun openDestination() {
        if (destination == null) return
        scope.launch {
            supabase.recordBillboardEvent(
                billboardId = billboard.id,
                kind = BillboardEventKind.CLICK,
                viewerToken = viewerToken,
                dwellMs = if (visibleSinceMs == 0L) 0 else (System.currentTimeMillis() - visibleSinceMs).toInt(),
                viewable = isViewable,
                pageKey = pageKey,
            )
        }
        if (destination.startsWith("/")) uriHandler.openUri(destination) else onOpenExternal(destination)
    }

    Surface(
        modifier = modifier
            .fillMaxWidth()
            .onGloballyPositioned { coordinates ->
                layoutCoordinates = coordinates
            },
        shape = RoundedCornerShape(8.dp),
        color = Color(0xFFFFFFFF),
        border = BorderStroke(1.dp, accent),
    ) {
        Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Text(
                    text = badge.trim(),
                    style = MaterialTheme.typography.labelSmall,
                    fontWeight = FontWeight.Bold,
                    color = Color(0xFF4B5563),
                )
                if (billboard.dismissible) {
                    IconButton(onClick = { onDismiss(isViewable) }, modifier = Modifier.size(28.dp)) {
                        Icon(Icons.Rounded.Close, contentDescription = if (language == AppLanguage.BN) "বিজ্ঞাপন লুকান" else "Dismiss billboard", modifier = Modifier.size(16.dp))
                    }
                }
            }
            if (image != null && billboard.template != BillboardTemplate.INLINE) {
                AsyncImage(
                    model = image,
                    contentDescription = billboard.imageAlt.ifBlank { badge },
                    imageLoader = imageLoader,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier
                        .fillMaxWidth()
                        .aspectRatio(if (billboard.template == BillboardTemplate.HERO) 1000f / 420f else 16f / 9f),
                )
            }
            if (billboard.template == BillboardTemplate.INLINE && image != null) {
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    AsyncImage(
                        model = image,
                        contentDescription = null,
                        imageLoader = imageLoader,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier.width(80.dp).aspectRatio(1f),
                    )
                    Column(modifier = Modifier.weight(1f)) {
                        BillboardBody(markdown = markdown, imageLoader = imageLoader)
                        BillboardCta(destination, billboard.ctaLabel, language, ::openDestination)
                    }
                }
            } else {
                BillboardBody(markdown = markdown, imageLoader = imageLoader)
                BillboardCta(destination, billboard.ctaLabel, language, ::openDestination)
            }
        }
    }
}

@Composable
private fun BillboardBody(markdown: String, imageLoader: ImageLoader) {
    if (markdown.isBlank()) return
    PostMarkdownRenderer(
        markdown = markdown,
        style = MaterialTheme.typography.bodyMedium,
        urlResolver = { url -> BillboardContentSafety.safeUrl(url) },
        imageBlock = { url, alt ->
            val safe = BillboardContentSafety.safeUrl(url, image = true)
            if (safe != null) {
                AsyncImage(
                    model = safe,
                    contentDescription = alt,
                    imageLoader = imageLoader,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxWidth().aspectRatio(16f / 9f),
                )
            }
        },
    )
}

@Composable
private fun BillboardCta(
    destination: String?,
    label: String,
    language: AppLanguage,
    onClick: () -> Unit,
) {
    if (destination == null) return
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
            .padding(vertical = 4.dp),
        horizontalArrangement = Arrangement.spacedBy(4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = label.ifBlank { if (language == AppLanguage.BN) "আরও দেখুন" else "Learn more" },
            color = Color(0xFF15803D),
            fontWeight = FontWeight.Bold,
            textDecoration = TextDecoration.Underline,
        )
        Icon(Icons.Rounded.OpenInNew, contentDescription = null, modifier = Modifier.size(14.dp), tint = Color(0xFF15803D))
    }
}
