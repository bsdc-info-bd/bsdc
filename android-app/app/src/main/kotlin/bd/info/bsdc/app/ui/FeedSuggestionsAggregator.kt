package bd.info.bsdc.app.ui

import bd.info.bsdc.app.core.model.FeedPost
import bd.info.bsdc.app.feature.compose.ComposeRepository
import bd.info.bsdc.app.feature.compose.PostableChannel
import bd.info.bsdc.app.feature.discover.DiscoverRepository
import bd.info.bsdc.app.feature.discover.EventCalendarDto
import bd.info.bsdc.app.feature.discover.FollowSuggestionDto
import bd.info.bsdc.app.feature.discover.GigDto
import bd.info.bsdc.app.feature.discover.GroupDirectoryDto
import bd.info.bsdc.app.feature.discover.JobBoardDto
import bd.info.bsdc.app.feature.feed.FeedRepository
import bd.info.bsdc.app.feature.feed.FeedSuggestionCandidate
import bd.info.bsdc.app.feature.feed.FeedSuggestionItemData
import bd.info.bsdc.app.feature.feed.FeedSuggestionKind
import bd.info.bsdc.app.feature.feed.FeedSuggestionRailData
import bd.info.bsdc.app.feature.feed.FeedSuggestionsPolicy
import bd.info.bsdc.app.feature.market.MkListedShopDto
import bd.info.bsdc.app.feature.market.MkRepository
import bd.info.bsdc.app.feature.market.MkStorefrontProductDto
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope

/**
 * Builds the personalised suggestion rails for the home feed from the discover repository's existing
 * sources - people to follow, jobs, events, gigs and groups.
 *
 * Two principles keep this safe and honest:
 *  - **Fail soft, per source.** Every source is fetched in parallel and each `getOrNull()`s, so one
 *    slow or broken endpoint contributes no candidates instead of blanking the whole rail set or
 *    throwing into the feed's composition.
 *  - **The policy owns the thinking.** Affinity (skill + city), recency, popularity, dedup, ordering,
 *    caps and "never suggest what the member already acted on" all live in [FeedSuggestionsPolicy];
 *    this file only maps DTOs to candidates and cards. That is why two members in different cities
 *    with different skills see different rails from the same endpoints.
 *
 * A tap on a card returns an opaque `"<kind>:<id>"` route token that [BsdcAppShell] resolves to a
 * destination, so the feed module never learns the nav graph.
 */
object FeedSuggestionsAggregator {

    private const val PER_KIND = 12

    /**
     * How many shops the products rail is allowed to sample. There is no cross-vendor product
     * directory to read - `mk_products` has RLS enabled with no select policy, so products are only
     * reachable through the `security definer` `mk_vendor_page`. Sampling the best-scoring shops
     * keeps that to a small, bounded fan-out instead of a page of vendor calls.
     */
    private const val PRODUCT_SHOP_SAMPLE = 3

    /** One kind's ranked candidates plus the display cards keyed by the same id. */
    private class Pool(
        val candidates: List<FeedSuggestionCandidate>,
        val itemById: Map<String, FeedSuggestionItemData>,
    )

    suspend fun build(
        discover: DiscoverRepository,
        mk: MkRepository,
        compose: ComposeRepository,
        feed: FeedRepository,
        memberSkills: List<String>,
        memberLocation: String,
    ): List<FeedSuggestionRailData> = coroutineScope {
        val people = async { discover.fetchFollowSuggestions(limit = PER_KIND).getOrNull().orEmpty() }
        val jobs = async { discover.fetchJobs(limit = PER_KIND).getOrNull().orEmpty() }
        val events = async { discover.fetchEvents(limit = PER_KIND).getOrNull().orEmpty() }
        val gigs = async { discover.fetchGigs(limit = PER_KIND).getOrNull().orEmpty() }
        val groups = async { discover.fetchGroups(limit = PER_KIND).getOrNull().orEmpty() }
        // mk_list_vendors is granted to anon + authenticated, so a guest still gets a shops rail.
        val vendors = async { mk.listShops(type = null, query = "", origin = null, limit = PER_KIND).getOrNull().orEmpty() }
        // fetchPostableChannels returns a bare List (not Result) and can throw, so guard it here.
        val channels = async { runCatching { compose.fetchPostableChannels() }.getOrDefault(emptyList()) }
        // Engagement-ranked public posts; already fails soft inside the repository.
        val posts = async { feed.fetchTrendingPosts(limit = PER_KIND) }

        val vendorRows = vendors.await()
        val vendorPoolResult = vendorPool(vendorRows, memberSkills, memberLocation)
        val shopBySlug = vendorRows.filter { it.slug.isNotBlank() }.associateBy { it.slug }

        // Products ride along with the shops they belong to, so the pair carries the vendor's city
        // and name into the card without a second lookup.
        val productPairs = vendorPoolResult.candidates
            .sortedByDescending { FeedSuggestionsPolicy.score(it) }
            .take(PRODUCT_SHOP_SAMPLE)
            .mapNotNull { shopBySlug[it.id] }
            .map { shop ->
                async {
                    mk.fetchVendorPage(shop.slug).getOrNull()?.products.orEmpty().map { shop to it }
                }
            }
            .awaitAll()
            .flatten()

        val pools = linkedMapOf(
            FeedSuggestionKind.PEOPLE to peoplePool(people.await(), memberSkills, memberLocation),
            FeedSuggestionKind.JOBS to jobPool(jobs.await(), memberSkills, memberLocation),
            FeedSuggestionKind.EVENTS to eventPool(events.await(), memberSkills, memberLocation),
            FeedSuggestionKind.GIGS to gigPool(gigs.await(), memberSkills, memberLocation),
            FeedSuggestionKind.GROUPS to groupPool(groups.await(), memberSkills, memberLocation),
            FeedSuggestionKind.VENDORS to vendorPoolResult,
            FeedSuggestionKind.CHANNELS to channelPool(channels.await(), memberSkills, memberLocation),
            FeedSuggestionKind.POSTS to postPool(posts.await(), memberSkills, memberLocation),
            FeedSuggestionKind.PRODUCTS to productPool(productPairs, memberSkills, memberLocation),
        )

        val rails = FeedSuggestionsPolicy.buildRails(pools.values.flatMap { it.candidates })
        rails.mapNotNull { rail ->
            val pool = pools[rail.kind] ?: return@mapNotNull null
            val items = rail.candidateIds.mapNotNull { pool.itemById[it] }
            if (items.isEmpty()) return@mapNotNull null
            FeedSuggestionRailData(rail.kind, titleEn(rail.kind), titleBn(rail.kind), items)
        }
    }

    private fun peoplePool(rows: List<FollowSuggestionDto>, skills: List<String>, loc: String): Pool {
        val candidates = mutableListOf<FeedSuggestionCandidate>()
        val items = linkedMapOf<String, FeedSuggestionItemData>()
        rows.forEachIndexed { index, p ->
            val id = p.uid.ifBlank { p.username }
            if (id.isBlank()) return@forEachIndexed
            candidates += FeedSuggestionCandidate(
                id = id,
                kind = FeedSuggestionKind.PEOPLE,
                affinity = FeedSuggestionsPolicy.affinity(skills, loc, p.sharedSkills, p.location),
                recency = FeedSuggestionsPolicy.recencyByPosition(index, rows.size),
                popularity = FeedSuggestionsPolicy.popularityFromCount(p.followersCount + p.mutualCount),
            )
            items[id] = FeedSuggestionItemData(
                id = id,
                title = p.displayName.ifBlank { p.username },
                subtitle = p.location.ifBlank { "@${p.username}" },
                imageUrl = p.avatarUrl,
                routeToken = "person:$id",
            )
        }
        return Pool(candidates, items)
    }

    private fun jobPool(rows: List<JobBoardDto>, skills: List<String>, loc: String): Pool {
        val candidates = mutableListOf<FeedSuggestionCandidate>()
        val items = linkedMapOf<String, FeedSuggestionItemData>()
        rows.forEachIndexed { index, j ->
            val id = j.slug.ifBlank { j.id }
            if (id.isBlank()) return@forEachIndexed
            candidates += FeedSuggestionCandidate(
                id = id,
                kind = FeedSuggestionKind.JOBS,
                affinity = FeedSuggestionsPolicy.affinity(skills, loc, j.skills, j.city),
                recency = FeedSuggestionsPolicy.recencyByPosition(index, rows.size),
                popularity = FeedSuggestionsPolicy.popularityFromCount(j.applicationsCount),
                actedOn = j.myStatus != null,
            )
            items[id] = FeedSuggestionItemData(
                id = id,
                title = j.title,
                subtitle = listOf(j.company, j.city).filter { it.isNotBlank() }.joinToString(" · "),
                imageUrl = j.coverUrl,
                routeToken = "job:$id",
            )
        }
        return Pool(candidates, items)
    }

    private fun eventPool(rows: List<EventCalendarDto>, skills: List<String>, loc: String): Pool {
        val candidates = mutableListOf<FeedSuggestionCandidate>()
        val items = linkedMapOf<String, FeedSuggestionItemData>()
        rows.forEachIndexed { index, e ->
            val id = e.slug.ifBlank { e.id }
            if (id.isBlank()) return@forEachIndexed
            candidates += FeedSuggestionCandidate(
                id = id,
                kind = FeedSuggestionKind.EVENTS,
                affinity = FeedSuggestionsPolicy.affinity(skills, loc, emptyList(), e.city),
                recency = FeedSuggestionsPolicy.recencyByPosition(index, rows.size),
                popularity = FeedSuggestionsPolicy.popularityFromCount(e.goingCount),
                actedOn = e.myStatus != null,
            )
            items[id] = FeedSuggestionItemData(
                id = id,
                title = e.title,
                subtitle = e.city.ifBlank { e.venue },
                imageUrl = e.coverUrl,
                routeToken = "event:$id",
            )
        }
        return Pool(candidates, items)
    }

    private fun gigPool(rows: List<GigDto>, skills: List<String>, loc: String): Pool {
        val candidates = mutableListOf<FeedSuggestionCandidate>()
        val items = linkedMapOf<String, FeedSuggestionItemData>()
        rows.forEachIndexed { index, g ->
            val id = g.slug.ifBlank { g.id }
            if (id.isBlank()) return@forEachIndexed
            candidates += FeedSuggestionCandidate(
                id = id,
                kind = FeedSuggestionKind.GIGS,
                affinity = FeedSuggestionsPolicy.affinity(skills, loc, g.skills, ""),
                recency = FeedSuggestionsPolicy.recencyByPosition(index, rows.size),
                popularity = FeedSuggestionsPolicy.popularityFromCount(g.proposalsCount),
                actedOn = !g.status.equals("open", ignoreCase = true),
            )
            items[id] = FeedSuggestionItemData(
                id = id,
                title = g.title,
                subtitle = g.skills.take(2).joinToString(", "),
                imageUrl = g.coverUrl,
                routeToken = "gig:$id",
            )
        }
        return Pool(candidates, items)
    }

    private fun groupPool(rows: List<GroupDirectoryDto>, skills: List<String>, loc: String): Pool {
        val candidates = mutableListOf<FeedSuggestionCandidate>()
        val items = linkedMapOf<String, FeedSuggestionItemData>()
        rows.forEachIndexed { index, g ->
            val id = g.slug.ifBlank { g.id }
            if (id.isBlank()) return@forEachIndexed
            candidates += FeedSuggestionCandidate(
                id = id,
                kind = FeedSuggestionKind.GROUPS,
                affinity = FeedSuggestionsPolicy.affinity(skills, loc, emptyList(), ""),
                recency = FeedSuggestionsPolicy.recencyByPosition(index, rows.size),
                popularity = FeedSuggestionsPolicy.popularityFromCount(g.membersCount),
                actedOn = g.myRole != null || g.requestStatus != null,
            )
            items[id] = FeedSuggestionItemData(
                id = id,
                title = g.name,
                subtitle = g.description,
                imageUrl = g.avatarUrl,
                routeToken = "group:$id",
            )
        }
        return Pool(candidates, items)
    }

    private fun vendorPool(rows: List<MkListedShopDto>, skills: List<String>, loc: String): Pool {
        val candidates = mutableListOf<FeedSuggestionCandidate>()
        val items = linkedMapOf<String, FeedSuggestionItemData>()
        rows.forEachIndexed { index, v ->
            val id = v.slug
            if (id.isBlank()) return@forEachIndexed
            candidates += FeedSuggestionCandidate(
                id = id,
                kind = FeedSuggestionKind.VENDORS,
                // A shop's signal is "near you": city match drives affinity, reviews drive popularity.
                affinity = FeedSuggestionsPolicy.affinity(skills, loc, emptyList(), v.place_label),
                recency = FeedSuggestionsPolicy.recencyByPosition(index, rows.size),
                popularity = FeedSuggestionsPolicy.popularityFromCount(v.review_count),
            )
            items[id] = FeedSuggestionItemData(
                id = id,
                title = v.name,
                subtitle = listOf(v.place_label, v.vendor_type).filter { it.isNotBlank() }.joinToString(" · "),
                imageUrl = v.cover_url.ifBlank { v.logo_url },
                routeToken = "vendor:$id",
            )
        }
        return Pool(candidates, items)
    }

    private fun channelPool(rows: List<PostableChannel>, skills: List<String>, loc: String): Pool {
        val candidates = mutableListOf<FeedSuggestionCandidate>()
        val items = linkedMapOf<String, FeedSuggestionItemData>()
        rows.forEachIndexed { index, c ->
            val groupSlug = c.group?.slug.orEmpty()
            // ChannelFeed needs BOTH slugs, so a channel with no resolvable group cannot be a card.
            if (c.slug.isBlank() || groupSlug.isBlank()) return@forEachIndexed
            val id = "$groupSlug/${c.slug}"
            candidates += FeedSuggestionCandidate(
                id = id,
                kind = FeedSuggestionKind.CHANNELS,
                // Match the channel's topic + name vocabulary against the member's interests.
                affinity = FeedSuggestionsPolicy.affinity(skills, loc, listOf(c.topic, c.name), ""),
                recency = FeedSuggestionsPolicy.recencyByPosition(index, rows.size),
                // A channel the member is blocked from posting in is not a friendly suggestion.
                actedOn = !c.isWritable,
            )
            items[id] = FeedSuggestionItemData(
                id = id,
                title = c.name,
                subtitle = c.groupLabel.ifBlank { c.topic },
                imageUrl = "",
                routeToken = "channel:$id",
            )
        }
        return Pool(candidates, items)
    }

    private fun postPool(rows: List<FeedPost>, skills: List<String>, loc: String): Pool {
        val candidates = mutableListOf<FeedSuggestionCandidate>()
        val items = linkedMapOf<String, FeedSuggestionItemData>()
        rows.forEachIndexed { index, post ->
            val id = post.slug.ifBlank { post.id }
            if (id.isBlank()) return@forEachIndexed
            candidates += FeedSuggestionCandidate(
                id = id,
                kind = FeedSuggestionKind.POSTS,
                // A post's own tags are the interest vocabulary to match against the member's skills.
                affinity = FeedSuggestionsPolicy.affinity(skills, loc, post.tags, ""),
                recency = FeedSuggestionsPolicy.recencyByPosition(index, rows.size),
                popularity = FeedSuggestionsPolicy.popularityFromCount(post.likes + post.comments),
            )
            items[id] = FeedSuggestionItemData(
                id = id,
                title = post.title.ifBlank { post.excerpt }.ifBlank { post.body }.take(60),
                subtitle = post.author?.displayName?.takeIf { it.isNotBlank() }
                    ?: post.channelName?.takeIf { it.isNotBlank() }
                    ?: "",
                imageUrl = post.coverUrl.ifBlank { post.media.firstOrNull()?.url.orEmpty() },
                routeToken = "post:$id",
            )
        }
        return Pool(candidates, items)
    }

    private fun productPool(
        rows: List<Pair<MkListedShopDto, MkStorefrontProductDto>>,
        skills: List<String>,
        loc: String,
    ): Pool {
        val candidates = mutableListOf<FeedSuggestionCandidate>()
        val items = linkedMapOf<String, FeedSuggestionItemData>()
        rows.forEachIndexed { index, pair ->
            val shop = pair.first
            val p = pair.second
            val id = p.id
            // An out-of-stock product is a dead end, so it is not a suggestion.
            if (id.isBlank() || !p.in_stock) return@forEachIndexed
            candidates += FeedSuggestionCandidate(
                id = id,
                kind = FeedSuggestionKind.PRODUCTS,
                // The product inherits its shop's city: "near you" is the only signal a product row
                // carries, there being no per-product engagement counter in the schema.
                affinity = FeedSuggestionsPolicy.affinity(skills, loc, emptyList(), shop.place_label),
                recency = FeedSuggestionsPolicy.recencyByPosition(index, rows.size),
            )
            items[id] = FeedSuggestionItemData(
                id = id,
                title = p.name,
                subtitle = listOf(taka(p.price_poisha), shop.name).filter { it.isNotBlank() }.joinToString(" · "),
                imageUrl = p.image_url,
                routeToken = "product:$id",
            )
        }
        return Pool(candidates, items)
    }

    /** Integer poisha to a taka label - the schema stores money as whole poisha, never a float. */
    private fun taka(pricePoisha: Long): String {
        val whole = pricePoisha / 100
        val frac = pricePoisha % 100
        return if (frac == 0L) "৳$whole" else "৳$whole.${frac.toString().padStart(2, '0')}"
    }

    private fun titleEn(kind: FeedSuggestionKind): String = when (kind) {
        FeedSuggestionKind.PEOPLE -> "People to follow"
        FeedSuggestionKind.JOBS -> "Jobs matched to you"
        FeedSuggestionKind.EVENTS -> "Events near you"
        FeedSuggestionKind.GIGS -> "Gigs for your skills"
        FeedSuggestionKind.GROUPS -> "Groups to join"
        FeedSuggestionKind.VENDORS -> "Shops near you"
        FeedSuggestionKind.CHANNELS -> "Channels to explore"
        FeedSuggestionKind.POSTS -> "Trending posts"
        FeedSuggestionKind.PRODUCTS -> "Products near you"
        else -> "Suggested for you"
    }

    private fun titleBn(kind: FeedSuggestionKind): String = when (kind) {
        FeedSuggestionKind.PEOPLE -> "অনুসরণ করার জন্য মানুষ"
        FeedSuggestionKind.JOBS -> "আপনার সাথে মিলে এমন চাকরি"
        FeedSuggestionKind.EVENTS -> "আপনার কাছের ইভেন্ট"
        FeedSuggestionKind.GIGS -> "আপনার দক্ষতার গিগ"
        FeedSuggestionKind.GROUPS -> "যোগ দেওয়ার জন্য গ্রুপ"
        FeedSuggestionKind.VENDORS -> "আপনার কাছের দোকান"
        FeedSuggestionKind.CHANNELS -> "ঘুরে দেখার চ্যানেল"
        FeedSuggestionKind.POSTS -> "আলোচিত পোস্ট"
        FeedSuggestionKind.PRODUCTS -> "আপনার কাছের পণ্য"
        else -> "আপনার জন্য প্রস্তাবিত"
    }
}
