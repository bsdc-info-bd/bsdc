package bd.info.undal.app.core

/**
 * Discovery, in the words a customer reads — R44g, `0199`.
 *
 * The search field is the highest-traffic screen in a delivery app and the one least covered by
 * product thinking: most implementations filter a list and call it search. This is the pure half
 * of doing it properly, and everything here is a function of what the server returned, so the
 * parts that are easy to get wrong are testable without a screen or a network.
 *
 * ### The four decisions
 *
 *   1. **The parse is the server's, and this renders it.** [SearchEcho] says back what was
 *      understood — "biryani · under ৳300 · Zindabazar" — because a filter a customer cannot see
 *      is a filter they believe is broken. The words are the database's `parse_search`.
 *   2. **A correction is a question, not a replacement.** [Discovery.correction] is offered as
 *      "Did you mean …" and never applied automatically: silently searching for something else
 *      is how a customer concludes the app ignores them.
 *   3. **A dead end is not an empty list.** [Discovery.deadEnd] carries the popular dishes to
 *      suggest, because the moment a search fails is the moment a recommendation is welcome.
 *   4. **Money is taka in sentences and poisha in the model.** `৳180` is what a person reads;
 *      18000 is what the price filter compares, and converting in one place is what keeps the
 *      two from drifting.
 */

/** The price band a query asked for, in poisha, as the parser read it. */
data class PriceBand(val minPoisha: Long? = null, val maxPoisha: Long? = null) {
    val isEmpty: Boolean get() = minPoisha == null && maxPoisha == null

    /** "under ৳300", "from ৳150", "৳150 to ৳300" — the fragment that goes in the echo line. */
    val line: String
        get() = when {
            minPoisha != null && maxPoisha != null ->
                "৳${taka(minPoisha)} to ৳${taka(maxPoisha)}"
            maxPoisha != null -> "under ৳${taka(maxPoisha)}"
            minPoisha != null -> "from ৳${taka(minPoisha)}"
            else -> ""
        }
}

/** What the server understood, said back to the customer. */
data class SearchEcho(
    val term: String = "",
    val band: PriceBand = PriceBand(),
    val area: String? = null,
    val nearMe: Boolean = false,
    val openNow: Boolean = false,
    val sort: String = "relevance",
) {
    /**
     * The echo line, or empty when the query carried no filters at all.
     *
     * Empty rather than "Relevance · anywhere": a line that reports the defaults is noise under
     * a full-width text field, and the one case it helps — a customer wondering why a shop 9 km
     * away is first — is the case where a filter *was* applied.
     */
    val line: String
        get() {
            val parts = buildList {
                if (band.isEmpty.not()) add(band.line)
                if (area != null) add(area.replaceFirstChar { it.uppercase() })
                if (nearMe) add("near you")
                if (openNow) add("open now")
                when (sort) {
                    "price" -> add("cheapest first")
                    "rating" -> add("best rated first")
                    else -> Unit
                }
            }
            if (parts.isEmpty()) return ""
            val termPart = if (term.isBlank()) "" else "“$term” · "
            return termPart + parts.joinToString(" · ")
        }
}

/** The two halves of a result, kept apart for `0187`'s reason: a destination and a decision. */
data class StoreResult(
    val storeId: String,
    val storeName: String,
    val storeType: String,
    val avgRating: Double,
    val ratingCount: Int,
    val prepBaseMin: Int,
    val distanceKm: Double?,
    val cheapestPoisha: Long?,
    val matches: Int,
) {
    /** The facts a result row shows, in the order a hungry person reads them. */
    val metaLine: String
        get() {
            val parts = buildList {
                if (ratingCount > 0) add("★ ${"%.1f".format(avgRating)}")
                distanceKm?.let { add("${"%.1f".format(it)} km") }
                add("$prepBaseMin min")
                cheapestPoisha?.let { add("from ৳${taka(it)}") }
            }
            return parts.joinToString(" · ")
        }

    /** Why this row is here, when the reason is a dish rather than the name. */
    val matchLine: String
        get() = when {
            matches <= 0 -> ""
            matches == 1 -> "1 dish matches"
            else -> "$matches dishes match"
        }
}

data class ItemResult(
    val itemId: String,
    val itemName: String,
    val pricePoisha: Long,
    val storeId: String,
    val storeName: String,
    val avgRating: Double,
    val distanceKm: Double?,
) {
    val priceLine: String get() = "৳${taka(pricePoisha)}"

    val metaLine: String
        get() {
            val parts = buildList {
                add(storeName)
                if (avgRating > 0) add("★ ${"%.1f".format(avgRating)}")
                distanceKm?.let { add("${"%.1f".format(it)} km") }
            }
            return parts.joinToString(" · ")
        }
}

/** A popular dish offered when nothing matched. */
data class Suggestion(val itemId: String, val itemName: String, val storeId: String, val storeName: String)

/**
 * One search's answer.
 *
 * [state] is the whole reason this is a type rather than a list: a screen has four genuinely
 * different things to draw — a spinner, results, a correction, or a dead end with suggestions —
 * and a nullable list conflates the last two into "empty".
 */
data class Discovery(
    val raw: String = "",
    val echo: SearchEcho = SearchEcho(),
    val stores: List<StoreResult> = emptyList(),
    val items: List<ItemResult> = emptyList(),
    val total: Int = 0,
    val correction: String? = null,
    val suggestions: List<Suggestion> = emptyList(),
    val serverLine: String = "",
) {
    /** The one state the screen switches on. */
    val state: State
        get() = when {
            total > 0 -> State.RESULTS
            correction != null -> State.CORRECTION
            raw.isNotBlank() -> State.DEAD_END
            else -> State.IDLE
        }

    /** The sentence above the results: the server's, which knows whether it was a miss. */
    val line: String
        get() = serverLine.ifBlank {
            when (state) {
                State.RESULTS -> "$total result${if (total == 1) "" else "s"}"
                State.CORRECTION -> "Nothing for “$raw”. Did you mean $correction?"
                State.DEAD_END -> "Nothing matched “$raw”."
                State.IDLE -> ""
            }
        }

    /**
     * The dead end's heading.
     *
     * Not "0 results": a search that says zero is a search that has given up on the customer.
     * "We do not have that yet" is honest, and it is the sentence that makes the suggestions
     * below it read as help rather than as an advert.
     */
    val deadEnd: String
        get() = if (state == State.DEAD_END) {
            "We do not have “$raw” yet. Here is what people are ordering instead."
        } else {
            ""
        }

    val resultCountLine: String
        get() = when {
            stores.isEmpty() && items.isEmpty() -> ""
            stores.isEmpty() -> "${items.size} dish${if (items.size == 1) "" else "es"}"
            items.isEmpty() -> "${stores.size} kitchen${if (stores.size == 1) "" else "s"}"
            else -> "${stores.size} kitchen${if (stores.size == 1) "" else "s"} · " +
                "${items.size} dish${if (items.size == 1) "" else "es"}"
        }

    enum class State { IDLE, RESULTS, CORRECTION, DEAD_END }
}

/**
 * The rules for running a search at all.
 *
 * Shared by the field, the view model and the worker's `worth` check so the three cannot
 * disagree about whether a query happened — a disagreement that shows up as a spinner that
 * never resolves or a result list that never changes.
 */
object SearchRules {
    /** Two characters is the shortest query that can plausibly narrow a catalogue. */
    const val MIN_TERM = 2

    /**
     * Whether a keystroke is worth a request.
     *
     * The second half is the interesting one: `under 200` is one character of term and four of
     * digits, and it is a legitimate query — a filter, which the server can apply on its own.
     * A check that only counted letters would refuse it and leave the customer pressing a
     * button that does nothing.
     */
    fun isWorthRunning(query: String): Boolean {
        val trimmed = query.trim()
        return trimmed.length >= MIN_TERM || trimmed.any { it.isDigit() }
    }

    /**
     * How long to wait after the last keystroke before asking.
     *
     * 250ms: the average inter-keystroke interval on a soft keyboard is 120–200ms, so a shorter
     * debounce fires on most words and a longer one feels laggy. Suggestions use the same number
     * because two different debounces in one field is a field that behaves differently as you
     * type.
     */
    const val DEBOUNCE_MS = 250L

    /** The suggestion field needs two characters and nothing else on a phone keyboard. */
    fun suggestionsWorthRunning(prefix: String): Boolean = prefix.trim().length >= MIN_TERM

    /** Suggestion rows are capped in the UI as well as the server, so the list cannot grow. */
    const val SUGGESTIONS_MAX = 8
}

/**
 * What a correction does when tapped.
 *
 * A separate type because the two behaviours are different and only one of them is obvious: the
 * first replaces the query with the corrected name and searches again; the second keeps the
 * original and shows the correction as a hint. Undal uses the first, and says so, because a
 * customer who taps "Did you mean Biryani House?" wants Biryani House.
 */
data class CorrectionAction(val original: String, val corrected: String) {
    val label: String get() = "Search for “$corrected” instead"

    /** The query the field becomes. The original is kept so "back" can restore it. */
    val newQuery: String get() = corrected
}

// Taka comes from `Voucher.kt`'s single `internal fun taka(Long)`. A second private copy
// here was an overload Kotlin could not choose between — a compile error in the rider
// build, and the kind of duplicate a compiler catches and a linter cannot.
