package bd.info.bsdc.app.ui

import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import bd.info.bsdc.app.core.designsystem.BsdcMotionSpecs
import bd.info.bsdc.app.core.model.BsdcHosts
import bd.info.bsdc.app.feature.discover.DiscoverSection
import bd.info.bsdc.app.feature.market.MarketSection
import kotlinx.serialization.Serializable
import java.net.URLDecoder

/**
 * Type-safe Jetpack Navigation 2.8 route graph for the BSDC Android app.
 * Replaces the 14 fragile `Boolean`/`String?` shell overlay flags with a real,
 * predictive-back-capable, process-death-safe `NavHost` back stack.
 */
@Serializable
sealed interface BsdcRoute {
    /** Five-tab root shell (Home, Verify, Create, Messages, Explore). */
    @Serializable
    data object TabRoot : BsdcRoute

    @Serializable
    data class PostDetail(val slugOrId: String, val commentId: String? = null) : BsdcRoute

    @Serializable
    data object Notifications : BsdcRoute

    @Serializable
    data class ChannelFeed(val groupSlug: String, val channelSlug: String) : BsdcRoute

    @Serializable
    data class GroupDetail(val slug: String) : BsdcRoute

    @Serializable
    data class EventDetail(val slug: String) : BsdcRoute

    /** AI tech tips directory (0233) — public, guest-browsable. */
    @Serializable
    data object Tips : BsdcRoute

    /** One AI tech tip by slug. */
    @Serializable
    data class TipDetail(val slug: String) : BsdcRoute

    @Serializable
    data class JobDetail(val slug: String) : BsdcRoute

    @Serializable
    data class GigDetail(val slug: String) : BsdcRoute

    @Serializable
    data class ProjectDetail(val slug: String) : BsdcRoute

    @Serializable
    data class MemberProfile(val usernameOrUid: String) : BsdcRoute

    @Serializable
    data class NewsReader(val url: String) : BsdcRoute

    @Serializable
    data class Marketplace(val sectionName: String = MarketSection.SHOP.name) : BsdcRoute

    @Serializable
    data object AdsDashboard : BsdcRoute

    @Serializable
    data object Settings : BsdcRoute

    @Serializable
    data object SystemDiagnostics : BsdcRoute

    @Serializable
    data class TagFeed(val slug: String) : BsdcRoute

    @Serializable
    data object Bookmarks : BsdcRoute

    @Serializable
    data object Trash : BsdcRoute

    @Serializable
    data class EditPost(val postId: String) : BsdcRoute

    @Serializable
    data object MediaGallery : BsdcRoute

    @Serializable
    data object Playground : BsdcRoute

    @Serializable
    data object MyJobApplications : BsdcRoute

    @Serializable
    data class JobApplications(val slug: String) : BsdcRoute

    @Serializable
    data class GigProposals(val slug: String) : BsdcRoute

    @Serializable
    data class ProjectEdit(val slug: String) : BsdcRoute

    @Serializable
    data object SavedOpportunities : BsdcRoute

    @Serializable
    data class SettingsPanel(val panel: String = "account") : BsdcRoute

    @Serializable
    data class UserModeration(val utcDate: String? = null, val reportId: String? = null) : BsdcRoute

    @Serializable
    data class AccessRestricted(val reason: String = "", val legalNotice: String = "") : BsdcRoute

    @Serializable
    data class LegalPage(val slug: String) : BsdcRoute

    @Serializable
    data class MarketShop(val slug: String) : BsdcRoute

    @Serializable
    data class MarketVendor(val slug: String) : BsdcRoute

    @Serializable
    data class MarketProduct(val productId: String) : BsdcRoute

    @Serializable
    data class MarketCheckout(val slug: String) : BsdcRoute

    @Serializable
    data class StaffConsole(val panel: String = "overview") : BsdcRoute

    /**
     * The paid verified badge.
     *
     * Four destinations rather than the web's ten: the web splits renew from
     * apply because a renewal needs its own URL to carry a chosen plan, and here
     * one screen does both — the projection that makes a renewal different is
     * computed from the cover the member already has. Help and analytics are not
     * native yet, and their paths resolve to the offer screen, which is where
     * both are reachable from.
     */
    @Serializable
    data object BadgeOffer : BsdcRoute

    @Serializable
    data class BadgeApply(val plan: String = "") : BsdcRoute

    @Serializable
    data object BadgeStatus : BsdcRoute

    @Serializable
    data object BadgeHistory : BsdcRoute

    /** Automatic achievement catalog, detail, ranking and public digest. */
    @Serializable
    data object Badges : BsdcRoute

    @Serializable
    data class BadgeDetail(val slug: String) : BsdcRoute

    @Serializable
    data object Leaderboard : BsdcRoute

    @Serializable
    data object Digest : BsdcRoute

    /** Member-owned deterministic Mini AI and daily activity streak. */
    @Serializable
    data object MiniAi : BsdcRoute

    @Serializable
    data object Streak : BsdcRoute
}

/**
 * Spatial Emerald 2.0 screen transition curves for `NavHost`.
 * Automatically collapses to instant swaps under `MotionPreference.REDUCED`.
 */
object BsdcNavTransitions {
    fun enter(reducedMotion: Boolean): EnterTransition = if (reducedMotion) {
        EnterTransition.None
    } else {
        fadeIn(tween(180, easing = BsdcMotionSpecs.SmoothDecelerateEasing)) +
            slideInHorizontally(
                animationSpec = tween(220, easing = BsdcMotionSpecs.SmoothDecelerateEasing),
                initialOffsetX = { (it * 0.10f).toInt() },
            )
    }

    fun exit(reducedMotion: Boolean): ExitTransition = if (reducedMotion) {
        ExitTransition.None
    } else {
        fadeOut(tween(130)) +
            slideOutHorizontally(
                animationSpec = tween(180, easing = BsdcMotionSpecs.SmoothDecelerateEasing),
                targetOffsetX = { -(it * 0.04f).toInt() },
            )
    }

    fun popEnter(reducedMotion: Boolean): EnterTransition = if (reducedMotion) {
        EnterTransition.None
    } else {
        fadeIn(tween(170, easing = BsdcMotionSpecs.SmoothDecelerateEasing)) +
            slideInHorizontally(
                animationSpec = tween(200, easing = BsdcMotionSpecs.SmoothDecelerateEasing),
                initialOffsetX = { -(it * 0.05f).toInt() },
            )
    }

    fun popExit(reducedMotion: Boolean): ExitTransition = if (reducedMotion) {
        ExitTransition.None
    } else {
        fadeOut(tween(140)) +
            slideOutHorizontally(
                animationSpec = tween(200, easing = BsdcMotionSpecs.SmoothDecelerateEasing),
                targetOffsetX = { (it * 0.12f).toInt() },
            )
    }
}

/**
 * Parsed outcome of a native BSDC path such as `/p/hello`, `/@handle` or `/handle`,
 * `/g/bsdcland/c/ship-it`, `/marketplace/orders`, or `/verify?code=...`.
 */
internal data class ResolvedDeepLink(
    val allowGuest: Boolean = false,
    val tab: MainTab? = null,
    val discoverSection: DiscoverSection? = null,
    val stack: List<BsdcRoute> = emptyList(),
    val messengerConversationId: String? = null,
)

/** Map every admin URL representation to the one RBAC-protected native staff route. */
internal fun resolveAdminRoute(rawPath: String): BsdcRoute.StaffConsole {
    val cleanPath = rawPath.substringBefore('?').substringBefore('#')
    val segments = cleanPath.split('/').filter { it.isNotBlank() }
    val panel = if (segments.firstOrNull()?.equals("admin", ignoreCase = true) == true) {
        segments.getOrNull(1)
            ?.let(::decodeSafePathSegment)
            ?.takeUnless { it.isBlank() }
            ?: "overview"
    } else {
        "overview"
    }
    return BsdcRoute.StaffConsole(panel)
}

private fun pathOnly(rawPath: String): String =
    rawPath.substringBefore('?').substringBefore('#')

private fun matchesPathOrChild(rawPath: String, routeRoot: String, ignoreCase: Boolean = false): Boolean {
    val candidate = pathOnly(rawPath).trimEnd('/').ifBlank { "/" }
    return candidate.equals(routeRoot, ignoreCase = ignoreCase) ||
        candidate.startsWith("$routeRoot/", ignoreCase = ignoreCase)
}

private fun isSafePathSegment(segment: String): Boolean =
    segment.isNotBlank() &&
        segment.length <= 128 &&
        segment != "." &&
        !segment.contains("..") &&
        '%' !in segment &&
        '/' !in segment &&
        92.toChar() !in segment &&
        segment.none {
            Character.isWhitespace(it) || Character.isSpaceChar(it) ||
                Character.isISOControl(it) || it.code == 0xfffd ||
                it == '?' || it == '#' || it == ':'
        }

private fun decodeSafePathSegment(rawSegment: String): String? {
    if (rawSegment.length > 2048) return null
    // Decode once so legitimate UTF-8 paths survive; validate the decoded value before routing.
    val decoded = try {
        // `+` is literal in a URI path segment; URLDecoder normally treats it as a space.
        URLDecoder.decode(rawSegment.replace("+", "%2B"), "UTF-8")
    } catch (_: IllegalArgumentException) {
        return null
    }
    return decoded.takeIf(::isSafePathSegment)
}

private fun singlePathSegment(rawPath: String, routePrefix: String): String? {
    val candidate = pathOnly(rawPath).trimEnd('/')
    if (!candidate.startsWith(routePrefix)) return null
    val segment = candidate.removePrefix(routePrefix)
    return decodeSafePathSegment(segment)
}

private fun isKnownMarketPath(rawPath: String): Boolean {
    val path = pathOnly(rawPath).trimEnd('/').ifBlank { "/" }.lowercase()
    return path in setOf(
        "/marketplace",
        "/marketplace/shop",
        "/marketplace/vendor",
        "/marketplace/product",
        "/marketplace/checkout",
        "/marketplace/cart",
        "/marketplace/orders",
        "/marketplace/apply",
        "/shop",
        "/cart",
        "/orders",
        "/vendor",
        "/vendor/products",
        "/vendor/orders",
        "/vendor/payouts",
        "/vendor/apply",
        "/vendor/console",
        "/checkout",
    )
}

private fun safeConversationId(raw: String): String? =
    raw.takeIf(::isSafePathSegment)

internal fun resolveNativePath(rawPath: String): ResolvedDeepLink {
    val p = rawPath.trim().ifBlank { "/" }
    return when {
        p.startsWith("/p/") -> {
            val parts = pathOnly(p).trimEnd('/').removePrefix("/p/")
                .split('/').filter { it.isNotBlank() }
            val slug = parts.getOrNull(0)?.let(::decodeSafePathSegment)
            val commentId = if (parts.size == 3 && parts[1] == "comments") {
                parts.getOrNull(2)?.let(::decodeSafePathSegment)
            } else {
                null
            }
            val validShape = parts.size == 1 || (parts.size == 3 && parts[1] == "comments")
            if (validShape && !slug.isNullOrBlank() &&
                (parts.size == 1 || !commentId.isNullOrBlank())
            ) {
                ResolvedDeepLink(
                    allowGuest = true,
                    tab = MainTab.HOME,
                    stack = listOf(BsdcRoute.PostDetail(slug, commentId)),
                )
            } else {
                ResolvedDeepLink(allowGuest = true, tab = MainTab.HOME)
            }
        }
        p.startsWith("/@") -> {
            val handle = singlePathSegment(p, "/@")?.let { "@$it" }
            if (!handle.isNullOrBlank()) {
                ResolvedDeepLink(
                    allowGuest = true,
                    stack = listOf(BsdcRoute.MemberProfile(handle)),
                )
            } else {
                ResolvedDeepLink(allowGuest = true, tab = MainTab.HOME)
            }
        }
        pathOnly(p).trimEnd('/') == "/notifications" -> {
            ResolvedDeepLink(stack = listOf(BsdcRoute.Notifications))
        }
        pathOnly(p).trimEnd('/') == "/mini-ai" -> {
            ResolvedDeepLink(stack = listOf(BsdcRoute.MiniAi))
        }
        pathOnly(p).trimEnd('/') == "/streak" -> {
            ResolvedDeepLink(stack = listOf(BsdcRoute.Streak))
        }
        pathOnly(p).trimEnd('/') == "/moderation" -> {
            // The website's legacy `/admin/moderation` route redirects here. Keep this
            // canonical alias on the staff console; user-owned moderation history is `/u/moderation`.
            ResolvedDeepLink(stack = listOf(BsdcRoute.StaffConsole("moderation")))
        }
        matchesPathOrChild(p, "/u/moderation") -> {
            val clean = pathOnly(p).trimEnd('/')
            val rest = clean.removePrefix("/u").removePrefix("/moderation").trim('/')
            val parts = rest.split('/').filter { it.isNotBlank() }
            when (parts.size) {
                0 -> ResolvedDeepLink(stack = listOf(BsdcRoute.UserModeration()))
                2 -> {
                    val date = decodeSafePathSegment(parts[0])
                    val reportId = decodeSafePathSegment(parts[1])
                    if (date != null && reportId != null) {
                        ResolvedDeepLink(
                            stack = listOf(BsdcRoute.UserModeration(utcDate = date, reportId = reportId)),
                        )
                    } else {
                        ResolvedDeepLink(allowGuest = true, tab = MainTab.HOME)
                    }
                }
                else -> ResolvedDeepLink(allowGuest = true, tab = MainTab.HOME)
            }
        }
        pathOnly(p).startsWith("/u/") -> {
            val uid = singlePathSegment(p, "/u/")
            if (!uid.isNullOrBlank()) {
                ResolvedDeepLink(allowGuest = true, stack = listOf(BsdcRoute.MemberProfile(uid)))
            } else {
                ResolvedDeepLink(allowGuest = true, tab = MainTab.HOME)
            }
        }
        pathOnly(p).trimEnd('/') == "/access-restricted" -> {
            ResolvedDeepLink(allowGuest = true, stack = listOf(BsdcRoute.AccessRestricted()))
        }
        pathOnly(p).startsWith("/settings/") -> {
            val panels = pathOnly(p).removePrefix("/settings/").split('/').filter { it.isNotBlank() }
            when (panels.size) {
                0 -> ResolvedDeepLink(stack = listOf(BsdcRoute.SettingsPanel("account")))
                1 -> {
                    val panel = decodeSafePathSegment(panels.single())
                    if (panel != null) {
                        ResolvedDeepLink(stack = listOf(BsdcRoute.SettingsPanel(panel)))
                    } else {
                        ResolvedDeepLink(allowGuest = true, tab = MainTab.HOME)
                    }
                }
                else -> ResolvedDeepLink(allowGuest = true, tab = MainTab.HOME)
            }
        }
        pathOnly(p).trimEnd('/') == "/settings" -> {
            ResolvedDeepLink(stack = listOf(BsdcRoute.SettingsPanel("account")))
        }
        pathOnly(p).trimEnd('/') == "/system-check" -> {
            ResolvedDeepLink(allowGuest = true, stack = listOf(BsdcRoute.SystemDiagnostics))
        }
        pathOnly(p).trimEnd('/') == "/news" -> {
            // `/news` on the community site is a hub for the isolated news origin.
            ResolvedDeepLink(
                allowGuest = true,
                stack = listOf(BsdcRoute.NewsReader(BsdcHosts.NEWS_ORIGIN)),
            )
        }
        // Automatic achievements are public and must be claimed before the
        // web's bare `/:handle` fallback turns /badges into a profile.
        pathOnly(p).trimEnd('/') == "/badges" -> {
            ResolvedDeepLink(allowGuest = true, stack = listOf(BsdcRoute.Badges))
        }
        pathOnly(p).startsWith("/badge/") -> {
            val slug = singlePathSegment(p, "/badge/")
            if (!slug.isNullOrBlank()) {
                ResolvedDeepLink(allowGuest = true, stack = listOf(BsdcRoute.BadgeDetail(slug)))
            } else {
                ResolvedDeepLink(allowGuest = true, tab = MainTab.HOME)
            }
        }
        pathOnly(p).trimEnd('/') == "/leaderboard" -> {
            ResolvedDeepLink(allowGuest = true, stack = listOf(BsdcRoute.Leaderboard))
        }
        pathOnly(p).trimEnd('/') == "/digest" -> {
            ResolvedDeepLink(allowGuest = true, stack = listOf(BsdcRoute.Digest))
        }
        pathOnly(p).trimEnd('/') == "/about" || pathOnly(p).trimEnd('/') == "/guidelines" ||
            pathOnly(p).trimEnd('/') == "/privacy" || pathOnly(p).trimEnd('/') == "/terms" ||
            pathOnly(p).trimEnd('/') == "/account-deletion" || pathOnly(p).trimEnd('/') == "/contact" -> {
            ResolvedDeepLink(
                allowGuest = true,
                stack = listOf(BsdcRoute.LegalPage(pathOnly(p).trimEnd('/').trim('/'))),
            )
        }
        // Before `/verify`, which is the QR scanner tab: `startsWith("/verify")`
        // also matches `/verified`, so ordering is the difference between the
        // price list and a camera.
        matchesPathOrChild(p, "/verified") -> {
            val clean = p.substringBefore('?').substringBefore('#').trimEnd('/')
            val plan = p.substringAfter("plan=", "").substringBefore('&').substringBefore('#').trim()
            when (clean) {
                "/verified/apply", "/verified/renew" ->
                    ResolvedDeepLink(stack = listOf(BsdcRoute.BadgeApply(plan)))
                "/verified/status" -> ResolvedDeepLink(stack = listOf(BsdcRoute.BadgeStatus))
                "/verified/history" -> ResolvedDeepLink(stack = listOf(BsdcRoute.BadgeHistory))
                // The native offer screen includes a direct link to the full public FAQ page.
                "/verified/help", "/verified/analytics" ->
                    ResolvedDeepLink(allowGuest = true, stack = listOf(BsdcRoute.BadgeOffer))
                // The offer is readable signed out, because a member who cannot
                // see the price before signing in cannot decide to pay it.
                "/verified" -> ResolvedDeepLink(allowGuest = true, stack = listOf(BsdcRoute.BadgeOffer))
                else -> ResolvedDeepLink(allowGuest = true, tab = MainTab.HOME)
            }
        }
        matchesPathOrChild(p, "/verify") || pathOnly(p).trimEnd('/') == "/notices" -> {
            ResolvedDeepLink(allowGuest = true, tab = MainTab.VERIFY)
        }
        pathOnly(p).startsWith("/compose/") && pathOnly(p).trimEnd('/') != "/compose" -> {
            val postId = singlePathSegment(p, "/compose/")
            if (!postId.isNullOrBlank()) {
                ResolvedDeepLink(stack = listOf(BsdcRoute.EditPost(postId)))
            } else {
                ResolvedDeepLink(allowGuest = true, tab = MainTab.HOME)
            }
        }
        matchesPathOrChild(p, "/compose") || pathOnly(p).trimEnd('/') == "/create" -> {
            ResolvedDeepLink(tab = MainTab.CREATE)
        }
        p.substringBefore('?').substringBefore('#').trimEnd('/') == "/projects/new" -> {
            ResolvedDeepLink(tab = MainTab.CREATE)
        }
        p.startsWith("/tag/") -> {
            val slug = singlePathSegment(p, "/tag/")
            if (!slug.isNullOrBlank()) {
                ResolvedDeepLink(allowGuest = true, stack = listOf(BsdcRoute.TagFeed(slug)))
            } else {
                ResolvedDeepLink(allowGuest = true, tab = MainTab.HOME)
            }
        }
        pathOnly(p).trimEnd('/') == "/bookmarks" -> {
            ResolvedDeepLink(stack = listOf(BsdcRoute.Bookmarks))
        }
        pathOnly(p).trimEnd('/') == "/trash" -> {
            ResolvedDeepLink(stack = listOf(BsdcRoute.Trash))
        }
        pathOnly(p).trimEnd('/') == "/gallery" -> {
            ResolvedDeepLink(stack = listOf(BsdcRoute.MediaGallery))
        }
        pathOnly(p).trimEnd('/') == "/playground" -> {
            ResolvedDeepLink(allowGuest = true, stack = listOf(BsdcRoute.Playground))
        }
        pathOnly(p).trimEnd('/') == "/jobs/my-applications" || pathOnly(p).trimEnd('/') == "/my-job-applications" -> {
            ResolvedDeepLink(stack = listOf(BsdcRoute.MyJobApplications))
        }
        pathOnly(p).trimEnd('/') == "/saved" -> {
            ResolvedDeepLink(stack = listOf(BsdcRoute.SavedOpportunities))
        }
        pathOnly(p).trimEnd('/') == "/messages" || pathOnly(p).trimEnd('/').startsWith("/messages/") -> {
            val cleanPath = pathOnly(p).trimEnd('/')
            if (cleanPath == "/messages") {
                ResolvedDeepLink(tab = MainTab.MESSAGES)
            } else {
                val conversationId = singlePathSegment(p, "/messages/")?.let(::safeConversationId)
                if (conversationId != null) {
                    ResolvedDeepLink(
                        tab = MainTab.MESSAGES,
                        messengerConversationId = conversationId,
                    )
                } else {
                    ResolvedDeepLink(allowGuest = true, tab = MainTab.HOME)
                }
            }
        }
        matchesPathOrChild(p, "/admin", ignoreCase = true) -> {
            ResolvedDeepLink(stack = listOf(resolveAdminRoute(p)))
        }
        pathOnly(p).trimEnd('/') == "/ads" -> {
            ResolvedDeepLink(allowGuest = true, stack = listOf(BsdcRoute.AdsDashboard))
        }
        pathOnly(p).startsWith("/shop/") && pathOnly(p).trimEnd('/') != "/shop" -> {
            val slug = singlePathSegment(p, "/shop/")
            if (!slug.isNullOrBlank()) {
                // Legacy `/shop/:slug` links redirect to the public marketplace landing page on web.
                ResolvedDeepLink(
                    allowGuest = true,
                    stack = listOf(BsdcRoute.Marketplace(MarketSection.SHOP.name)),
                )
            } else {
                ResolvedDeepLink(allowGuest = true, tab = MainTab.HOME)
            }
        }
        p.startsWith("/marketplace/shop/") -> {
            val clean = pathOnly(p).trimEnd('/')
            val slug = singlePathSegment(p, "/marketplace/shop/")
            when {
                clean == "/marketplace/shop" ->
                    ResolvedDeepLink(allowGuest = true, stack = listOf(BsdcRoute.Marketplace(MarketSection.SHOP.name)))
                !slug.isNullOrBlank() -> ResolvedDeepLink(allowGuest = true, stack = listOf(BsdcRoute.MarketShop(slug)))
                else -> ResolvedDeepLink(allowGuest = true, tab = MainTab.HOME)
            }
        }
        p.startsWith("/marketplace/vendor/") -> {
            val clean = pathOnly(p).trimEnd('/')
            val slug = singlePathSegment(p, "/marketplace/vendor/")
            when {
                clean == "/marketplace/vendor" ->
                    ResolvedDeepLink(allowGuest = true, stack = listOf(BsdcRoute.Marketplace(MarketSection.SHOP.name)))
                !slug.isNullOrBlank() -> ResolvedDeepLink(allowGuest = true, stack = listOf(BsdcRoute.MarketVendor(slug)))
                else -> ResolvedDeepLink(allowGuest = true, tab = MainTab.HOME)
            }
        }
        p.startsWith("/marketplace/product/") -> {
            val clean = pathOnly(p).trimEnd('/')
            val pid = singlePathSegment(p, "/marketplace/product/")
            when {
                clean == "/marketplace/product" ->
                    ResolvedDeepLink(allowGuest = true, stack = listOf(BsdcRoute.Marketplace(MarketSection.SHOP.name)))
                !pid.isNullOrBlank() -> ResolvedDeepLink(allowGuest = true, stack = listOf(BsdcRoute.MarketProduct(pid)))
                else -> ResolvedDeepLink(allowGuest = true, tab = MainTab.HOME)
            }
        }
        p.startsWith("/marketplace/checkout/") -> {
            val clean = pathOnly(p).trimEnd('/')
            val slug = singlePathSegment(p, "/marketplace/checkout/")
            when {
                clean == "/marketplace/checkout" ->
                    ResolvedDeepLink(stack = listOf(BsdcRoute.Marketplace(MarketSection.CART.name)))
                !slug.isNullOrBlank() -> ResolvedDeepLink(stack = listOf(BsdcRoute.MarketCheckout(slug)))
                else -> ResolvedDeepLink(allowGuest = true, tab = MainTab.HOME)
            }
        }
        isKnownMarketPath(p) -> {
            val cleanMarketPath = p.substringBefore('?').substringBefore('#').lowercase()
            val section = when {
                matchesPathOrChild(cleanMarketPath, "/cart") || matchesPathOrChild(cleanMarketPath, "/marketplace/cart") ||
                    matchesPathOrChild(cleanMarketPath, "/marketplace/checkout") || matchesPathOrChild(cleanMarketPath, "/checkout") -> MarketSection.CART
                matchesPathOrChild(cleanMarketPath, "/orders") || matchesPathOrChild(cleanMarketPath, "/marketplace/orders") -> MarketSection.ORDERS
                matchesPathOrChild(cleanMarketPath, "/vendor") || matchesPathOrChild(cleanMarketPath, "/marketplace/apply") -> MarketSection.VENDOR
                else -> MarketSection.SHOP
            }
            ResolvedDeepLink(
                allowGuest = section == MarketSection.SHOP,
                stack = listOf(BsdcRoute.Marketplace(section.name)),
            )
        }
        p != "/" -> {
            val cleanPath = p.substringBefore('?').substringBefore('#').trimEnd('/')
            val groupSlug = extractSlashSlug(p, "/g/", "/groups/")
            val channelTarget = extractChannelTarget(p, listOf("/g/", "/groups/"))
            val eventSlug = extractSlashSlug(p, "/events/")
            val jobSlug = extractSlashSlug(p, "/jobs/")
            val gigSlug = extractSlashSlug(p, "/gigs/", "/freelance/", "/gig/")
            val projectSlug = extractSlashSlug(p, "/projects/")?.takeUnless { it == "new" }
            val learnSlug = singlePathSegment(p, "/learn/")
            val courseSlug = singlePathSegment(p, "/courses/")
            val tipSlug = singlePathSegment(p, "/tips/")
            // AI tech tips (0233): native directory/detail, guest-browsable.
            // Resolved before the member-handle fallback below so /tips never
            // becomes the (nonexistent) @tips profile, and push deep links
            // (/tips/<slug>) open the tip in-app like every other entity.
            if (cleanPath == "/tips" || tipSlug != null) {
                ResolvedDeepLink(
                    allowGuest = true,
                    stack = if (tipSlug != null) {
                        listOf(BsdcRoute.Tips, BsdcRoute.TipDetail(tipSlug))
                    } else {
                        listOf(BsdcRoute.Tips)
                    },
                )
            } else {
            val knownBrowseRoots = setOf(
                "/groups", "/g", "/events", "/jobs", "/gigs", "/freelance", "/gig",
                "/projects", "/courses", "/learn", "/people", "/search",
            )
            val knownDiscoverPath = channelTarget != null || groupSlug != null || eventSlug != null ||
                jobSlug != null || gigSlug != null || projectSlug != null || learnSlug != null ||
                courseSlug != null || cleanPath in knownBrowseRoots

            if (!knownDiscoverPath) {
                // The web router treats one unclaimed path segment as a member permalink
                // (`/:handle`). Normalize it to the explicit @ form so a maximum-length
                // username is not mistaken for a UID by the profile loader. Unknown nested
                // paths must not become partial details or Explore/Search destinations.
                val bareHandle = cleanPath
                    .takeIf { it.startsWith("/") && !it.startsWith("//") }
                    ?.split('/')
                    ?.filter { it.isNotBlank() }
                    ?.singleOrNull()
                    ?.let(::decodeSafePathSegment)
                if (!bareHandle.isNullOrBlank()) {
                    val profileTarget = if (bareHandle.startsWith('@')) bareHandle else "@$bareHandle"
                    ResolvedDeepLink(
                        allowGuest = true,
                        stack = listOf(BsdcRoute.MemberProfile(profileTarget)),
                    )
                } else {
                    // Unsupported multi-segment paths are harmlessly consumed into Home.
                    ResolvedDeepLink(allowGuest = true, tab = MainTab.HOME)
                }
            } else {
                val section = when {
                    groupSlug != null || cleanPath == "/groups" || cleanPath.startsWith("/groups/") ||
                        cleanPath == "/g" || cleanPath.startsWith("/g/") -> DiscoverSection.GROUPS
                    eventSlug != null || cleanPath == "/events" || cleanPath.startsWith("/events/") -> DiscoverSection.EVENTS
                    jobSlug != null || cleanPath == "/jobs" || cleanPath.startsWith("/jobs/") -> DiscoverSection.JOBS
                    gigSlug != null || cleanPath == "/gigs" || cleanPath.startsWith("/gigs/") ||
                        cleanPath == "/freelance" || cleanPath.startsWith("/freelance/") ||
                        cleanPath == "/gig" || cleanPath.startsWith("/gig/") -> DiscoverSection.GIGS
                    projectSlug != null || cleanPath == "/projects" || cleanPath.startsWith("/projects/") ->
                        DiscoverSection.PROJECTS
                    learnSlug != null || courseSlug != null || cleanPath == "/courses" || cleanPath == "/learn" ->
                        DiscoverSection.COURSES
                    cleanPath == "/people" || cleanPath.startsWith("/people/") -> DiscoverSection.PEOPLE
                    else -> DiscoverSection.SEARCH
                }

                val requiresAccountAction = cleanPath.endsWith("/applications") ||
                    cleanPath.endsWith("/proposals") || cleanPath.endsWith("/edit") ||
                    cleanPath == "/projects/new"
                val routes = buildList {
                    when {
                        channelTarget != null -> {
                            add(BsdcRoute.GroupDetail(channelTarget.first))
                            add(BsdcRoute.ChannelFeed(channelTarget.first, channelTarget.second))
                        }
                        groupSlug != null -> add(BsdcRoute.GroupDetail(groupSlug))
                        eventSlug != null -> add(BsdcRoute.EventDetail(eventSlug))
                        jobSlug != null -> {
                            add(BsdcRoute.JobDetail(jobSlug))
                            if (cleanPath.endsWith("/applications")) {
                                add(BsdcRoute.JobApplications(jobSlug))
                            }
                        }
                        gigSlug != null -> {
                            add(BsdcRoute.GigDetail(gigSlug))
                            if (cleanPath.endsWith("/proposals")) {
                                add(BsdcRoute.GigProposals(gigSlug))
                            }
                        }
                        projectSlug != null -> {
                            if (cleanPath.endsWith("/edit")) {
                                add(BsdcRoute.ProjectEdit(projectSlug))
                            } else {
                                add(BsdcRoute.ProjectDetail(projectSlug))
                            }
                        }
                    }
                }

                ResolvedDeepLink(
                    allowGuest = !requiresAccountAction,
                    tab = MainTab.EXPLORE,
                    discoverSection = section,
                    stack = routes,
                )
            }
            }
        }
        else -> ResolvedDeepLink(allowGuest = true, tab = MainTab.HOME)
    }
}

private fun extractChannelTarget(path: String, prefixes: List<String>): Pair<String, String>? {
    val clean = pathOnly(path).trimEnd('/')
    for (prefix in prefixes) {
        if (!clean.startsWith(prefix)) continue
        val parts = clean.removePrefix(prefix).split('/')
        if (parts.size != 3 || parts[1] != "c") continue
        val group = decodeSafePathSegment(parts[0]) ?: continue
        val channel = decodeSafePathSegment(parts[2]) ?: continue
        return group to channel
    }
    return null
}

private fun extractSlashSlug(path: String, vararg prefixes: String): String? {
    val clean = pathOnly(path).trimEnd('/')
    for (prefix in prefixes) {
        if (!clean.startsWith(prefix)) continue
        val parts = clean.removePrefix(prefix).split('/')
        val rawSlug = parts.firstOrNull() ?: continue
        val slug = decodeSafePathSegment(rawSlug) ?: continue
        val allowedAction = when (prefix) {
            "/jobs/" -> "applications"
            "/gigs/", "/freelance/", "/gig/" -> "proposals"
            "/projects/" -> "edit"
            else -> null
        }
        if (parts.size == 1) return slug
        if (parts.size == 2 && parts[1] == allowedAction) return slug
    }
    return null
}

internal fun parseMarketSection(name: String): MarketSection =
    MarketSection.entries.firstOrNull { it.name == name } ?: MarketSection.SHOP
