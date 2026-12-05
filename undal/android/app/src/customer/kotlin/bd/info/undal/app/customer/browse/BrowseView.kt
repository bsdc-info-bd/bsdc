package bd.info.undal.app.customer.browse

import bd.info.undal.app.core.Hours
import bd.info.undal.app.customer.data.StoreCardDto

/**
 * The home screen's ranked list, and the empty state that is specific to this market.
 *
 * `07` §4.1 C1 asks for the Brain's ranking, with the reason *shown*: a customer who
 * cannot tell why a shop is first assumes the list is bought. The rank reasons come
 * from `GET /v1/stores` and are drawn as one short chip under the card — never as a
 * score, which is a number the customer cannot act on.
 *
 * Two rules the screen must not break, both of them lessons from the doc:
 *
 *  * **A closed shop is never hidden, only dimmed and moved down.** Hiding a closed shop
 *    makes the customer who searched for it by name believe it has vanished; dimming it
 *    and saying "Opens 5:30 pm" answers the question they actually had.
 *  * **"No vendors in your area" is a distinct empty state from "nothing matched".** The
 *    first offers to widen the radius; the second offers to clear the search. One empty
 *    state for both is the reason customers conclude the app is broken.
 */
object BrowseRules {

    /**
     * The order the customer sees.
     *
     * Ranked list in, display order out: open shops in the Brain's order, then closed
     * ones in the Brain's order. A stable partition, not a re-sort — the rank score is
     * the only thing the Brain can justify, and re-sorting by distance here would
     * silently contradict every `rankReason` chip on the card.
     */
    fun displayOrder(stores: List<StoreCardDto>, openNow: (StoreCardDto) -> Boolean): List<StoreCardDto> {
        val (open, closed) = stores.partition(openNow)
        return open + closed
    }

    /** The chip under a card that explains its position. */
    fun rankChip(store: StoreCardDto): String? = when {
        !store.isOpenNow -> null
        store.rating >= 4.5 && store.ratingCount >= 20 -> "Loved nearby · ${"%.1f".format(store.rating)}★"
        store.prepMinutes <= 20 -> "Fast · ${store.prepMinutes} min"
        store.distanceKm <= 1.5 -> "Very close · ${"%.1f".format(store.distanceKm)} km"
        else -> null
    }

    /**
     * The line where a closed shop's hours go.
     *
     * Takes the two fields it reads rather than a `StoreCardDto`: the store page has a
     * `StoreDetailDto`, which is a different type carrying the same two facts. Asking for
     * the fields keeps one sentence for both screens; asking for the card type forced a
     * conversion the compiler refused, which is how this was found.
     */
    fun closedLine(isOpenNow: Boolean, opensInMinutes: Int?): String? {
        if (isOpenNow) return null
        return if (opensInMinutes != null) {
            "Opens in ${Hours.spokenDuration(opensInMinutes)}"
        } else {
            "Closed now"
        }
    }

    /** Convenience for the card, which is the common caller. */
    fun closedLine(store: StoreCardDto): String? = closedLine(store.isOpenNow, store.opensInMinutes)

    /**
     * Which empty state, if any.
     *
     * `hasQuery` is true when the customer typed something or picked a category; that
     * is the only thing that separates "we have no shops here" from "nothing matched".
     */
    sealed interface Emptiness {
        data object None : Emptiness
        /** No vendors cover this address at all: offer the radius, not a clear button. */
        data object NoVendorsNearby : Emptiness
        /** Vendors exist, this filter matched none: offer to clear the filter. */
        data class NoMatches(val query: String) : Emptiness
    }

    fun emptiness(stores: List<StoreCardDto>, query: String, totalVendorsNearby: Int): Emptiness =
        when {
            stores.isNotEmpty() -> Emptiness.None
            // `totalVendorsNearby` is the unfiltered count the home screen already has.
            totalVendorsNearby > 0 || query.isNotBlank() -> Emptiness.NoMatches(query)
            else -> Emptiness.NoVendorsNearby
        }
}
