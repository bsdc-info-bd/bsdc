package bd.info.undal.app.customer.browse

import bd.info.undal.app.core.CorrectionAction
import bd.info.undal.app.core.Discovery
import bd.info.undal.app.core.ItemResult
import bd.info.undal.app.core.PriceBand
import bd.info.undal.app.core.SearchEcho
import bd.info.undal.app.core.SearchRules
import bd.info.undal.app.core.StoreResult
import bd.info.undal.app.core.Suggestion
import bd.info.undal.app.customer.data.DiscoveryDto
import bd.info.undal.app.customer.data.SearchApiContract
import bd.info.undal.app.net.ApiError
import bd.info.undal.app.net.ApiResult
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/**
 * The search field and its results — R44g, `0199`.
 *
 * ### The six decisions
 *
 *  1. **One debounce, and it is `:core`'s number.** [SearchRules.DEBOUNCE_MS] is 250ms because
 *     that is about the gap between keystrokes; a shorter one fires mid-word and a longer one
 *     feels broken. Suggestions share it, because two debounces in one field is a field that
 *     behaves differently as you type.
 *  2. **A cancelled request is not a failure.** Every new keystroke cancels the previous job,
 *     and the cancellation is checked *before* the state is written — otherwise a slow reply for
 *     "bir" lands after the fast one for "biryani" and the screen shows the wrong results.
 *  3. **A filter-only query runs.** `under 200` has no term and is a real search; the gate is
 *     [SearchRules.isWorthRunning], which the worker uses too, so the two agree about whether a
 *     spinner should appear.
 *  4. **The last good results survive a failure.** A customer on a lift with one bar keeps
 *     seeing the page they had, with a quiet line saying it could not refresh. An empty screen is
 *     a worse answer than a stale one when the alternative is nothing.
 *  5. **A correction is a button, never an automatic search.** The customer asked for something;
 *     replacing it silently is how an app looks like it ignores them.
 *  6. **Tapping a suggestion searches for it**, which is the whole reason a dead end shows them.
 */
enum class SearchPhase { IDLE, TYPING, LOADING, RESULTS, FAILED }

data class SearchUiState(
    val phase: SearchPhase = SearchPhase.IDLE,
    /** What is in the field right now, including whitespace the customer typed. */
    val query: String = "",
    val discovery: Discovery = Discovery(),
    val suggestions: List<String> = emptyList(),
    val message: String? = null,
    /** The coordinates the search runs with; set once by the screen from the last location. */
    val lat: Double? = null,
    val lng: Double? = null,
) {
    val canSearch: Boolean get() = SearchRules.isWorthRunning(query)

    /** The echo line under the field: what was understood. Empty when nothing was filtered. */
    val echoLine: String get() = discovery.echo.line

    val state: Discovery.State get() = discovery.state

    val line: String get() = discovery.line

    val correctionAction: CorrectionAction?
        get() = discovery.correction?.let { CorrectionAction(original = discovery.raw, corrected = it) }

    val showSuggestions: Boolean
        get() = suggestions.isNotEmpty() && phase == SearchPhase.TYPING

    val busy: Boolean get() = phase == SearchPhase.LOADING

    val deadEnd: String get() = discovery.deadEnd

    val resultCountLine: String get() = discovery.resultCountLine
}

class SearchViewModel(
    private val api: SearchApiContract,
    private val scope: CoroutineScope,
) {
    private val _state = MutableStateFlow(SearchUiState())
    val state: StateFlow<SearchUiState> = _state.asStateFlow()

    private var searchJob: Job? = null
    private var suggestJob: Job? = null

    fun setLocation(lat: Double?, lng: Double?) {
        _state.value = _state.value.copy(lat = lat, lng = lng)
    }

    /**
     * A keystroke.
     *
     * The field updates immediately — a text field that waits for the network to echo a character
     * is a text field that feels broken — and the work is debounced behind it.
     */
    fun onQueryChange(raw: String) {
        _state.value = _state.value.copy(
            query = raw,
            phase = if (raw.isBlank()) SearchPhase.IDLE else SearchPhase.TYPING,
            suggestions = if (raw.isBlank()) emptyList() else _state.value.suggestions,
        )
        scheduleSuggestions(raw)
        scheduleSearch(raw)
    }

    /** The keyboard's search key: run now, with no debounce. */
    fun submit() {
        runSearch(_state.value.query)
    }

    /** Tapping a correction or a suggestion: replace the field and run. */
    fun useSuggestion(text: String) {
        _state.value = _state.value.copy(query = text, suggestions = emptyList())
        runSearch(text)
    }

    fun dismissMessage() {
        _state.value = _state.value.copy(message = null)
    }

    private fun scheduleSuggestions(raw: String) {
        suggestJob?.cancel()
        if (!SearchRules.suggestionsWorthRunning(raw)) {
            _state.value = _state.value.copy(suggestions = emptyList())
            return
        }
        suggestJob = scope.launch {
            delay(SearchRules.DEBOUNCE_MS)
            when (val result = api.suggest(raw)) {
                is ApiResult.Ok -> _state.value = _state.value.copy(
                    // The DTO carries a `kind` the row does not show yet, and the state holds
                    // the words alone: a suggestion is tapped as text, so `TextSuggestionDto`
                    // would be a wrapper nothing reads. `distinct` because the server answers
                    // per kind and the field lists words.
                    suggestions = result.value.suggestions
                        .map { it.text }
                        .filter { it.isNotBlank() }
                        .distinct()
                        .take(SearchRules.SUGGESTIONS_MAX),
                )
                // A suggestion that failed is not worth telling anybody about: the field still
                // works, and the customer did not ask for suggestions.
                is ApiResult.Err -> _state.value = _state.value.copy(suggestions = emptyList())
            }
        }
    }

    private fun scheduleSearch(raw: String) {
        searchJob?.cancel()
        if (!SearchRules.isWorthRunning(raw)) return
        searchJob = scope.launch {
            delay(SearchRules.DEBOUNCE_MS)
            fetch(raw)
        }
    }

    private fun runSearch(raw: String) {
        searchJob?.cancel()
        if (!SearchRules.isWorthRunning(raw)) {
            _state.value = _state.value.copy(
                message = "Type at least ${SearchRules.MIN_TERM} characters, or a price like “under 300”.",
            )
            return
        }
        searchJob = scope.launch { fetch(raw) }
    }

    private suspend fun fetch(raw: String) {
        _state.value = _state.value.copy(phase = SearchPhase.LOADING, message = null)
        val current = _state.value
        when (
            val result = api.search(
                query = raw,
                lat = current.lat,
                lng = current.lng,
            )
        ) {
            is ApiResult.Ok -> {
                // The response carries the parse, so the echo is the server's understanding of
                // what was typed — not this class's guess at it.
                _state.value = _state.value.copy(
                    phase = SearchPhase.RESULTS,
                    discovery = result.value.toModel(),
                    suggestions = emptyList(),
                )
            }
            is ApiResult.Err -> _state.value = _state.value.copy(
                phase = if (_state.value.discovery.total > 0) SearchPhase.RESULTS else SearchPhase.FAILED,
                // The last good page stays; the line says it could not refresh.
                message = if (_state.value.discovery.total > 0) {
                    "Could not refresh. Showing what loaded last."
                } else {
                    result.error.searchCopy()
                },
            )
        }
    }

    /** Clear the field and the results — the `×` at the end of a search field. */
    fun clear() {
        searchJob?.cancel()
        suggestJob?.cancel()
        _state.value = SearchUiState(lat = _state.value.lat, lng = _state.value.lng)
    }
}

/**
 * The wire's answer, as the screen's model.
 *
 * Every field is converted here and nowhere else: the DTO's numbers arrive as JSON numbers and
 * its money as poisha, and a screen that did its own `Long` conversion would be the second place
 * a poisha became a taka.
 */
fun DiscoveryDto.toModel(): Discovery = Discovery(
    raw = raw,
    echo = SearchEcho(
        term = parsed.term,
        band = PriceBand(
            minPoisha = parsed.minPricePoisha?.toLong(),
            maxPoisha = parsed.maxPricePoisha?.toLong(),
        ),
        area = area ?: parsed.area,
        nearMe = parsed.nearMe,
        openNow = parsed.openNow,
        sort = parsed.sort,
    ),
    stores = stores.map { row ->
        StoreResult(
            storeId = row.storeId,
            storeName = row.storeName,
            storeType = row.storeType,
            avgRating = row.avgRating,
            ratingCount = row.ratingCount,
            prepBaseMin = row.prepBaseMin,
            distanceKm = row.distanceKm,
            cheapestPoisha = row.cheapestItemPoisha?.toLong(),
            matches = row.matches,
        )
    },
    items = items.map { row ->
        ItemResult(
            itemId = row.itemId,
            itemName = row.itemName,
            pricePoisha = row.itemPricePoisha.toLong(),
            storeId = row.storeId,
            storeName = row.storeName,
            avgRating = row.avgRating,
            distanceKm = row.distanceKm,
        )
    },
    total = total,
    correction = correction,
    suggestions = suggestions.map { Suggestion(it.itemId, it.itemName, it.storeId, it.storeName) },
    serverLine = line,
)

/**
 * A search failure, in the words the field shows.
 *
 * Passed through when the server sent a sentence — it knows whether the query was refused for a
 * bound or for a term — and given three useful defaults for transport failures.
 */
internal fun ApiError.searchCopy(): String = when (this) {
    is ApiError.Refused -> message
    is ApiError.Offline -> "You are offline. Search needs a connection."
    is ApiError.Transient -> "Search is not answering. Try again in a moment."
    is ApiError.Unauthorized -> "Search is not answering. Try again in a moment."
}
