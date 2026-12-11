package bd.info.bsdc.app.ui

import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import bd.info.bsdc.app.core.designsystem.BsdcMotionSpecs
import bd.info.bsdc.app.feature.discover.DiscoverSection
import bd.info.bsdc.app.feature.market.MarketSection
import kotlinx.serialization.Serializable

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
    data class PostDetail(val slugOrId: String) : BsdcRoute

    @Serializable
    data object Notifications : BsdcRoute

    @Serializable
    data class ChannelFeed(val groupSlug: String, val channelSlug: String) : BsdcRoute

    @Serializable
    data class GroupDetail(val slug: String) : BsdcRoute

    @Serializable
    data class EventDetail(val slug: String) : BsdcRoute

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
 * Parsed outcome of a native BSDC path such as `/p/hello`, `/@handle`,
 * `/g/bsdcland/c/ship-it`, `/marketplace/orders`, or `/verify?code=...`.
 */
internal data class ResolvedDeepLink(
    val allowGuest: Boolean = false,
    val tab: MainTab? = null,
    val discoverSection: DiscoverSection? = null,
    val stack: List<BsdcRoute> = emptyList(),
)

internal fun resolveNativePath(rawPath: String): ResolvedDeepLink {
    val p = rawPath.trim().ifBlank { "/" }
    return when {
        p.startsWith("/p/") -> {
            val slug = p.removePrefix("/p/").substringBefore('?').substringBefore('#').trim('/')
            if (slug.isNotBlank()) {
                ResolvedDeepLink(
                    allowGuest = true,
                    tab = MainTab.HOME,
                    stack = listOf(BsdcRoute.PostDetail(slug)),
                )
            } else {
                ResolvedDeepLink(allowGuest = true, tab = MainTab.HOME)
            }
        }
        p.startsWith("/@") -> {
            val handle = p.removePrefix("/").substringBefore('?').substringBefore('#').trim('/')
            if (handle.isNotBlank()) {
                ResolvedDeepLink(
                    allowGuest = true,
                    stack = listOf(BsdcRoute.MemberProfile(handle)),
                )
            } else {
                ResolvedDeepLink(allowGuest = true, tab = MainTab.HOME)
            }
        }
        p.startsWith("/notifications") -> {
            ResolvedDeepLink(stack = listOf(BsdcRoute.Notifications))
        }
        p.startsWith("/moderation") || p.startsWith("/u/moderation") -> {
            val clean = p.substringBefore('?').substringBefore('#').trimEnd('/')
            val rest = clean.removePrefix("/u").removePrefix("/moderation").trim('/')
            val parts = rest.split('/').filter { it.isNotBlank() }
            if (parts.size >= 2) {
                ResolvedDeepLink(stack = listOf(BsdcRoute.UserModeration(utcDate = parts[0], reportId = parts[1])))
            } else {
                ResolvedDeepLink(stack = listOf(BsdcRoute.UserModeration()))
            }
        }
        p.startsWith("/access-restricted") -> {
            ResolvedDeepLink(allowGuest = true, stack = listOf(BsdcRoute.AccessRestricted()))
        }
        p.startsWith("/settings/") -> {
            val panel = p.removePrefix("/settings/").substringBefore('?').substringBefore('#').trim('/')
                .ifBlank { "account" }
            ResolvedDeepLink(stack = listOf(BsdcRoute.SettingsPanel(panel)))
        }
        p.startsWith("/settings") -> {
            ResolvedDeepLink(stack = listOf(BsdcRoute.SettingsPanel("account")))
        }
        p.startsWith("/system-check") -> {
            ResolvedDeepLink(allowGuest = true, stack = listOf(BsdcRoute.Settings))
        }
        p == "/about" || p == "/guidelines" || p == "/privacy" || p == "/terms" ||
            p == "/account-deletion" || p == "/contact" -> {
            ResolvedDeepLink(allowGuest = true, stack = listOf(BsdcRoute.LegalPage(p.trim('/'))))
        }
        // Before `/verify`, which is the QR scanner tab: `startsWith("/verify")`
        // also matches `/verified`, so ordering is the difference between the
        // price list and a camera.
        p.startsWith("/verified") -> {
            val clean = p.substringBefore('?').substringBefore('#').trimEnd('/')
            val plan = p.substringAfter("plan=", "").substringBefore('&').substringBefore('#').trim()
            when (clean) {
                "/verified/apply", "/verified/renew" ->
                    ResolvedDeepLink(stack = listOf(BsdcRoute.BadgeApply(plan)))
                "/verified/status" -> ResolvedDeepLink(stack = listOf(BsdcRoute.BadgeStatus))
                "/verified/history" -> ResolvedDeepLink(stack = listOf(BsdcRoute.BadgeHistory))
                // The offer is readable signed out, because a member who cannot
                // see the price before signing in cannot decide to pay it.
                else -> ResolvedDeepLink(allowGuest = true, stack = listOf(BsdcRoute.BadgeOffer))
            }
        }
        p.startsWith("/verify") -> {
            ResolvedDeepLink(allowGuest = true, tab = MainTab.VERIFY)
        }
        p.startsWith("/compose/") -> {
            val postId = p.removePrefix("/compose/").substringBefore('?').substringBefore('#').trim('/')
            if (postId.isNotBlank()) {
                ResolvedDeepLink(stack = listOf(BsdcRoute.EditPost(postId)))
            } else {
                ResolvedDeepLink(tab = MainTab.CREATE)
            }
        }
        p.startsWith("/compose") || p.startsWith("/create") -> {
            ResolvedDeepLink(tab = MainTab.CREATE)
        }
        p.startsWith("/tag/") -> {
            val slug = p.removePrefix("/tag/").substringBefore('?').substringBefore('#').trim('/')
            if (slug.isNotBlank()) {
                ResolvedDeepLink(allowGuest = true, stack = listOf(BsdcRoute.TagFeed(slug)))
            } else {
                ResolvedDeepLink(allowGuest = true, tab = MainTab.HOME)
            }
        }
        p.startsWith("/bookmarks") -> {
            ResolvedDeepLink(stack = listOf(BsdcRoute.Bookmarks))
        }
        p.startsWith("/trash") -> {
            ResolvedDeepLink(stack = listOf(BsdcRoute.Trash))
        }
        p.startsWith("/gallery") -> {
            ResolvedDeepLink(stack = listOf(BsdcRoute.MediaGallery))
        }
        p.startsWith("/playground") -> {
            ResolvedDeepLink(allowGuest = true, stack = listOf(BsdcRoute.Playground))
        }
        p.startsWith("/jobs/my-applications") || p.startsWith("/my-job-applications") -> {
            ResolvedDeepLink(stack = listOf(BsdcRoute.MyJobApplications))
        }
        p.startsWith("/saved") -> {
            ResolvedDeepLink(stack = listOf(BsdcRoute.SavedOpportunities))
        }
        p.startsWith("/messages") -> {
            ResolvedDeepLink(tab = MainTab.MESSAGES)
        }
        p.startsWith("/admin/") -> {
            val panel = p.removePrefix("/admin/").substringBefore('?').substringBefore('#').trim('/')
                .ifBlank { "overview" }
            ResolvedDeepLink(stack = listOf(BsdcRoute.StaffConsole(panel)))
        }
        p == "/admin" -> {
            ResolvedDeepLink(stack = listOf(BsdcRoute.StaffConsole("overview")))
        }
        p.startsWith("/ads") -> {
            ResolvedDeepLink(allowGuest = true, stack = listOf(BsdcRoute.AdsDashboard))
        }
        p.startsWith("/marketplace/shop/") -> {
            val slug = p.removePrefix("/marketplace/shop/").substringBefore('?').substringBefore('#').trim('/')
            if (slug.isNotBlank()) {
                ResolvedDeepLink(allowGuest = true, stack = listOf(BsdcRoute.MarketShop(slug)))
            } else {
                ResolvedDeepLink(allowGuest = true, stack = listOf(BsdcRoute.Marketplace(MarketSection.SHOP.name)))
            }
        }
        p.startsWith("/marketplace/vendor/") -> {
            val slug = p.removePrefix("/marketplace/vendor/").substringBefore('?').substringBefore('#').trim('/')
            if (slug.isNotBlank()) {
                ResolvedDeepLink(allowGuest = true, stack = listOf(BsdcRoute.MarketVendor(slug)))
            } else {
                ResolvedDeepLink(allowGuest = true, stack = listOf(BsdcRoute.Marketplace(MarketSection.SHOP.name)))
            }
        }
        p.startsWith("/marketplace/product/") -> {
            val pid = p.removePrefix("/marketplace/product/").substringBefore('?').substringBefore('#').trim('/')
            if (pid.isNotBlank()) {
                ResolvedDeepLink(allowGuest = true, stack = listOf(BsdcRoute.MarketProduct(pid)))
            } else {
                ResolvedDeepLink(allowGuest = true, stack = listOf(BsdcRoute.Marketplace(MarketSection.SHOP.name)))
            }
        }
        p.startsWith("/marketplace/checkout/") -> {
            val slug = p.removePrefix("/marketplace/checkout/").substringBefore('?').substringBefore('#').trim('/')
            if (slug.isNotBlank()) {
                ResolvedDeepLink(stack = listOf(BsdcRoute.MarketCheckout(slug)))
            } else {
                ResolvedDeepLink(stack = listOf(BsdcRoute.Marketplace(MarketSection.CART.name)))
            }
        }
        p.startsWith("/marketplace") || p.startsWith("/shop") || p.startsWith("/cart") ||
            p.startsWith("/orders") || p.startsWith("/vendor") || p.startsWith("/checkout") -> {
            val section = when {
                p.startsWith("/cart") || p.startsWith("/marketplace/cart") ||
                    p.startsWith("/marketplace/checkout") || p.startsWith("/checkout") -> MarketSection.CART
                p.startsWith("/orders") || p.startsWith("/marketplace/orders") -> MarketSection.ORDERS
                p.startsWith("/vendor") || p.startsWith("/marketplace/apply") -> MarketSection.VENDOR
                else -> MarketSection.SHOP
            }
            ResolvedDeepLink(
                allowGuest = true,
                stack = listOf(BsdcRoute.Marketplace(section.name)),
            )
        }
        p != "/" -> {
            val groupSlug = extractSlashSlug(p, "/g/", "/groups/")
            val channelTarget = extractChannelTarget(p, listOf("/g/", "/groups/"))
            val eventSlug = extractSlashSlug(p, "/events/")
            val jobSlug = extractSlashSlug(p, "/jobs/")
            val gigSlug = extractSlashSlug(p, "/gigs/", "/freelance/", "/gig/")
            val projectSlug = extractSlashSlug(p, "/projects/")?.takeUnless { it == "new" }

            val section = when {
                groupSlug != null || p.startsWith("/groups") || p.startsWith("/g/") -> DiscoverSection.GROUPS
                eventSlug != null || p.startsWith("/events") -> DiscoverSection.EVENTS
                jobSlug != null || p.startsWith("/jobs") -> DiscoverSection.JOBS
                gigSlug != null || p.startsWith("/gigs") || p.startsWith("/freelance") -> DiscoverSection.GIGS
                projectSlug != null || p.startsWith("/projects") -> DiscoverSection.PROJECTS
                p.startsWith("/courses") || p.startsWith("/learn") -> DiscoverSection.COURSES
                p.startsWith("/people") -> DiscoverSection.PEOPLE
                else -> DiscoverSection.SEARCH
            }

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
                        if (p.substringBefore('?').trimEnd('/').endsWith("/applications")) {
                            add(BsdcRoute.JobApplications(jobSlug))
                        }
                    }
                    gigSlug != null -> {
                        add(BsdcRoute.GigDetail(gigSlug))
                        if (p.substringBefore('?').trimEnd('/').endsWith("/proposals")) {
                            add(BsdcRoute.GigProposals(gigSlug))
                        }
                    }
                    projectSlug != null -> {
                        if (p.substringBefore('?').trimEnd('/').endsWith("/edit")) {
                            add(BsdcRoute.ProjectEdit(projectSlug))
                        } else {
                            add(BsdcRoute.ProjectDetail(projectSlug))
                        }
                    }
                }
            }

            ResolvedDeepLink(
                allowGuest = true,
                tab = MainTab.EXPLORE,
                discoverSection = section,
                stack = routes,
            )
        }
        else -> ResolvedDeepLink(tab = MainTab.HOME)
    }
}

private fun extractChannelTarget(path: String, prefixes: List<String>): Pair<String, String>? {
    val clean = path.trim()
    for (prefix in prefixes) {
        if (!clean.startsWith(prefix)) continue
        val rest = clean.removePrefix(prefix)
        val group = rest.substringBefore('/').substringBefore('?').substringBefore('#').trim()
        val tail = rest.substringAfter('/', "")
        if (group.isBlank() || !tail.startsWith("c/")) continue
        val channel = tail.removePrefix("c/").substringBefore('/').substringBefore('?').substringBefore('#').trim()
        if (channel.isBlank()) continue
        return group to channel
    }
    return null
}

private fun extractSlashSlug(path: String, vararg prefixes: String): String? {
    val clean = path.trim()
    for (prefix in prefixes) {
        if (!clean.startsWith(prefix)) continue
        val rest = clean.removePrefix(prefix).substringBefore('/').substringBefore('?').substringBefore('#').trim()
        return rest.ifBlank { null }
    }
    return null
}

internal fun parseMarketSection(name: String): MarketSection =
    MarketSection.entries.firstOrNull { it.name == name } ?: MarketSection.SHOP
