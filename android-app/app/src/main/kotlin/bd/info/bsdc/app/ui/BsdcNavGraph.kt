package bd.info.bsdc.app.ui

import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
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
}

/**
 * Spatial Emerald 2.0 screen transition curves for `NavHost`.
 * Automatically collapses to instant swaps under `MotionPreference.REDUCED`.
 */
object BsdcNavTransitions {
    fun enter(reducedMotion: Boolean): EnterTransition = if (reducedMotion) {
        EnterTransition.None
    } else {
        fadeIn(tween(220, easing = BsdcMotionSpecs.SmoothDecelerateEasing)) +
            slideInHorizontally(
                animationSpec = tween(260, easing = BsdcMotionSpecs.SmoothDecelerateEasing),
                initialOffsetX = { (it * 0.14f).toInt() },
            ) +
            scaleIn(
                initialScale = 0.985f,
                animationSpec = tween(260, easing = BsdcMotionSpecs.SmoothDecelerateEasing),
            )
    }

    fun exit(reducedMotion: Boolean): ExitTransition = if (reducedMotion) {
        ExitTransition.None
    } else {
        fadeOut(tween(170)) +
            scaleOut(targetScale = 0.975f, animationSpec = tween(220))
    }

    fun popEnter(reducedMotion: Boolean): EnterTransition = if (reducedMotion) {
        EnterTransition.None
    } else {
        fadeIn(tween(200, easing = BsdcMotionSpecs.SmoothDecelerateEasing)) +
            scaleIn(initialScale = 0.975f, animationSpec = tween(240))
    }

    fun popExit(reducedMotion: Boolean): ExitTransition = if (reducedMotion) {
        ExitTransition.None
    } else {
        fadeOut(tween(180)) +
            slideOutHorizontally(
                animationSpec = tween(240, easing = BsdcMotionSpecs.SmoothDecelerateEasing),
                targetOffsetX = { (it * 0.16f).toInt() },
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
        p.startsWith("/notifications") || p.startsWith("/moderation") -> {
            ResolvedDeepLink(stack = listOf(BsdcRoute.Notifications))
        }
        p.startsWith("/settings") -> {
            ResolvedDeepLink(stack = listOf(BsdcRoute.Settings))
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
        p.startsWith("/ads") -> {
            ResolvedDeepLink(allowGuest = true, stack = listOf(BsdcRoute.AdsDashboard))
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
