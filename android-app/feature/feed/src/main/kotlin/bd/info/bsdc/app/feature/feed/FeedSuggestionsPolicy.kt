package bd.info.bsdc.app.feature.feed

/**
 * The deterministic brain behind suggested-content rails in the home feed.
 *
 * The feed already ranks *posts*; this decides what *non-post* rails (people to follow, groups,
 * channels, recommended posts, marketplace vendors and products, events, jobs, gigs) to surface
 * between them, in what order, and where. It is pure and side-effect free so the personalisation can
 * be reasoned about and unit-tested without a device, a database or Compose - the repositories fetch
 * the candidates and compute each one's `affinity` (skill / interest overlap, usually via
 * `BsdcSuggestionsEngine.computeSkillOverlap`), and this policy turns that into rails.
 *
 * Three rules keep it honest:
 *  - **Never suggest what the member already acted on.** A person they follow, a group they joined,
 *    a job they applied to, an event they RSVP'd to, a product in their cart is filtered out before
 *    ranking, so a rail never wastes a card on a done deal.
 *  - **Personalisation is a blend, not a single signal.** Affinity dominates, but recency and
 *    popularity break ties so a rail is never just "the most-followed thing everyone already saw".
 *  - **Everything is deterministic.** Equal scores fall back to a stable order (candidate id, then a
 *    fixed kind order), so the same inputs always produce the same feed - no flicker between frames,
 *    no surprise on a configuration change.
 */
enum class FeedSuggestionKind {
    PEOPLE,
    GROUPS,
    CHANNELS,
    POSTS,
    VENDORS,
    PRODUCTS,
    EVENTS,
    JOBS,
    GIGS,
}

/**
 * One suggested item before it is ranked.
 *
 * @param affinity 0..1 - how well this matches *this* member (skill / interest overlap). The caller
 *   computes it; the policy only consumes it.
 * @param recency 0..1 - newer is higher.
 * @param popularity 0..1 - more engagement is higher.
 * @param actedOn true when the member already follows / joined / applied / RSVP'd / starred / carted
 *   it, so it must never be suggested.
 */
data class FeedSuggestionCandidate(
    val id: String,
    val kind: FeedSuggestionKind,
    val affinity: Float = 0f,
    val recency: Float = 0f,
    val popularity: Float = 0f,
    val actedOn: Boolean = false,
)

/** A ready-to-render rail: one kind, and the ids of its cards in display order. */
data class FeedSuggestionRail(
    val kind: FeedSuggestionKind,
    val candidateIds: List<String>,
)

object FeedSuggestionsPolicy {

    /** A rail needs at least this many cards to be worth showing - a lone suggestion looks broken. */
    const val MIN_CANDIDATES_PER_RAIL = 2

    /** Hard cap on cards in one rail, so a single kind cannot dominate the feed. */
    const val MAX_CARDS_PER_RAIL = 8

    /** At most this many rails per loaded page, so suggestions never outnumber posts. */
    const val MAX_RAILS_PER_PAGE = 4

    /** Posts between two rails. With [FIRST_RAIL_AFTER] this spreads them instead of clustering. */
    const val RAIL_SPACING = 6

    /** The first rail sits after this many posts, so the member reads real content first. */
    const val FIRST_RAIL_AFTER = 3

    // Personalisation weights. Affinity leads: a suggestion that matches the member beats a merely
    // fresh or merely popular one. They sum to 1 so `score` stays in 0..1.
    private const val W_AFFINITY = 0.55f
    private const val W_RECENCY = 0.20f
    private const val W_POPULARITY = 0.25f

    /** Fixed order used only to break score ties deterministically. */
    private val KIND_ORDER: List<FeedSuggestionKind> = FeedSuggestionKind.entries.toList()

    private fun unit(value: Float): Float =
        if (value.isNaN()) 0f else value.coerceIn(0f, 1f)

    /** Blended 0..1 relevance score for one candidate. */
    fun score(candidate: FeedSuggestionCandidate): Float =
        W_AFFINITY * unit(candidate.affinity) +
            W_RECENCY * unit(candidate.recency) +
            W_POPULARITY * unit(candidate.popularity)

    /**
     * Rank one kind: drop acted-on and blank-id candidates, dedupe by id, sort by score descending
     * (id ascending as the stable tie-break), and cap at [maxCards].
     */
    fun rankKind(
        candidates: List<FeedSuggestionCandidate>,
        maxCards: Int = MAX_CARDS_PER_RAIL,
    ): List<FeedSuggestionCandidate> {
        if (maxCards <= 0) return emptyList()
        return candidates
            .asSequence()
            .filter { !it.actedOn && it.id.isNotBlank() }
            .distinctBy { it.id }
            .sortedWith(
                compareByDescending<FeedSuggestionCandidate> { score(it) }.thenBy { it.id },
            )
            .take(maxCards)
            .toList()
    }

    /**
     * Turn every candidate into the ordered rails to show. A kind only becomes a rail if it still has
     * at least [minPerRail] cards after dedup; rails are ordered by their best card's score (most
     * relevant rail first), ties broken by [KIND_ORDER]; at most [maxRails] are returned.
     */
    fun buildRails(
        candidates: List<FeedSuggestionCandidate>,
        maxRails: Int = MAX_RAILS_PER_PAGE,
        maxCards: Int = MAX_CARDS_PER_RAIL,
        minPerRail: Int = MIN_CANDIDATES_PER_RAIL,
    ): List<FeedSuggestionRail> {
        if (maxRails <= 0) return emptyList()
        val byKind = candidates.groupBy { it.kind }
        val scored = mutableListOf<Pair<FeedSuggestionRail, Float>>()
        for (kind in KIND_ORDER) {
            val ranked = rankKind(byKind[kind].orEmpty(), maxCards)
            if (ranked.size < minPerRail) continue
            val priority = ranked.maxOfOrNull { score(it) } ?: continue
            scored.add(FeedSuggestionRail(kind, ranked.map { it.id }) to priority)
        }
        // sortedByDescending is stable, so equal-priority rails keep their KIND_ORDER sequence.
        return scored.sortedByDescending { it.second }.take(maxRails).map { it.first }
    }

    /**
     * The post-list indices at which to insert rails, spread by [spacing] starting after
     * [firstOffset] posts. Only positions that actually fit before [postCount] are returned, so a
     * short feed shows fewer rails rather than trailing them past the end. Pair the result with
     * [buildRails]: insert `rails[i]` before post `positions[i]`, and drop any rail with no position.
     */
    fun railInsertPositions(
        postCount: Int,
        railCount: Int,
        spacing: Int = RAIL_SPACING,
        firstOffset: Int = FIRST_RAIL_AFTER,
    ): List<Int> {
        if (postCount <= 0 || railCount <= 0 || spacing <= 0 || firstOffset < 0) return emptyList()
        val positions = mutableListOf<Int>()
        var index = firstOffset
        while (positions.size < railCount && index < postCount) {
            positions.add(index)
            index += spacing
        }
        return positions
    }

    /**
     * Maps a post index to the order-position of the rail that renders just *after* it, which is how
     * the feed places rails without adding a separate list item - so a rail never shifts a post's
     * index and the impression / prefetch / pagination maths over `visiblePosts` stays exact. Derived
     * straight from [railInsertPositions]; an empty map means "no rails fit this page".
     */
    fun railIndexByPostIndex(
        postCount: Int,
        railCount: Int,
        spacing: Int = RAIL_SPACING,
        firstOffset: Int = FIRST_RAIL_AFTER,
    ): Map<Int, Int> =
        railInsertPositions(postCount, railCount, spacing, firstOffset)
            .withIndex()
            .associate { (railIndex, postIndex) -> postIndex to railIndex }

    /**
     * Personalisation score in 0..1 for one item against one member: how much of the item's own
     * skill / interest vocabulary the member shares, lifted by a same-city match. Interest leads
     * (0.75); a shared city adds the rest (0.25), so "near you" surfaces without drowning relevance.
     * Blank inputs score 0 rather than throwing, so a guest with no profile still gets a sane feed.
     */
    fun affinity(
        memberSkills: List<String>,
        memberLocation: String,
        itemSkills: List<String>,
        itemLocation: String,
    ): Float {
        val mine = memberSkills.map { it.trim().lowercase() }.filter { it.isNotEmpty() }.toSet()
        val itemDistinct = itemSkills.map { it.trim().lowercase() }.filter { it.isNotEmpty() }.distinct()
        val interest = if (mine.isEmpty() || itemDistinct.isEmpty()) {
            0f
        } else {
            itemDistinct.count { it in mine }.toFloat() / itemDistinct.size
        }
        val sameCity = memberLocation.isNotBlank() && itemLocation.isNotBlank() &&
            itemLocation.trim().equals(memberLocation.trim(), ignoreCase = true)
        return (0.75f * interest + if (sameCity) 0.25f else 0f).coerceIn(0f, 1f)
    }

    /**
     * Recency from list position: the suggestion sources arrive newest-first, so an earlier index is
     * fresher. Avoids parsing timestamps - the order the database returned is the recency signal.
     */
    fun recencyByPosition(index: Int, count: Int): Float =
        if (count <= 1) 1f else (1f - index.toFloat() / (count - 1)).coerceIn(0f, 1f)

    /** A saturating 0..1 popularity from a raw engagement count - rises toward 1, never past it. */
    fun popularityFromCount(count: Int, softCap: Int = 50): Float =
        if (count <= 0) 0f else count.toFloat() / (count + softCap)
}

/**
 * One renderable suggestion card. `routeToken` is an opaque `"<kind>:<id>"` string the app shell
 * resolves to a navigation target, which keeps the feed module decoupled from the nav graph - the
 * feed only ever hands the token back through `onOpenSuggestion`.
 */
data class FeedSuggestionItemData(
    val id: String,
    val title: String,
    val subtitle: String,
    val imageUrl: String,
    val routeToken: String,
)

/** A renderable rail: one kind, its localised heading, and its cards in display order. */
data class FeedSuggestionRailData(
    val kind: FeedSuggestionKind,
    val titleEn: String,
    val titleBn: String,
    val items: List<FeedSuggestionItemData>,
)
