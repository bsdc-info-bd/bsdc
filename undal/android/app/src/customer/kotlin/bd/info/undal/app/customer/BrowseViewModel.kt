package bd.info.undal.app.customer

import bd.info.undal.app.customer.data.CategoryDto
import bd.info.undal.app.customer.data.CustomerApiContract
import bd.info.undal.app.customer.data.StoreCardDto
import bd.info.undal.app.customer.data.StorePageDto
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
 * Browse, search and the store page — C1, C2 and C4.
 *
 * **Search is debounced by 300 ms and cancels the previous request.** Typing "bir" would
 * otherwise be three requests, the first two of which can arrive *after* the third and
 * overwrite the right answer with the wrong one — a bug that looks like an unstable list
 * rather than a race, and one a customer reports as "the search is broken".
 */
class BrowseViewModel(
    private val api: CustomerApiContract,
    private val scope: CoroutineScope,
) {
    private val _categories = MutableStateFlow<List<CategoryDto>>(emptyList())
    val categories: StateFlow<List<CategoryDto>> = _categories.asStateFlow()

    private val _stores = MutableStateFlow<List<StoreCardDto>>(emptyList())
    val stores: StateFlow<List<StoreCardDto>> = _stores.asStateFlow()

    /** The unfiltered count, so the empty state can tell "nothing matched" from "nothing near". */
    private val _totalNearby = MutableStateFlow(0)
    val totalNearby: StateFlow<Int> = _totalNearby.asStateFlow()

    private val _query = MutableStateFlow("")
    val query: StateFlow<String> = _query.asStateFlow()

    private val _categoryId = MutableStateFlow<String?>(null)
    val categoryId: StateFlow<String?> = _categoryId.asStateFlow()

    private val _loading = MutableStateFlow(true)
    val loading: StateFlow<Boolean> = _loading.asStateFlow()

    private val _error = MutableStateFlow<String?>(null)
    val error: StateFlow<String?> = _error.asStateFlow()

    private val _page = MutableStateFlow<StorePageDto?>(null)
    val page: StateFlow<StorePageDto?> = _page.asStateFlow()

    private var searchJob: Job? = null
    private var openStoreId: String? = null

    fun load() {
        scope.launch {
            when (val result = api.categories()) {
                is ApiResult.Ok -> _categories.value = result.value
                is ApiResult.Err -> Unit // a missing category rail must not blank the shops
            }
        }
        reload()
    }

    fun onQuery(text: String) {
        _query.value = text
        // Cancel first, then wait: a stale answer must never overwrite a fresh one.
        searchJob?.cancel()
        searchJob = scope.launch {
            delay(SEARCH_DEBOUNCE_MS)
            reload()
        }
    }

    fun onCategory(categoryId: String?) {
        _categoryId.value = categoryId
        reload()
    }

    /** C3's "widen the search": clear both filters and ask again. */
    fun widenSearch() {
        _query.value = ""
        _categoryId.value = null
        reload()
    }

    private fun reload() {
        _loading.value = _stores.value.isEmpty()
        _error.value = null
        scope.launch {
            when (val result = api.stores(_categoryId.value, _query.value.ifBlank { null })) {
                is ApiResult.Ok -> {
                    _stores.value = result.value
                    // Only an unfiltered read can answer "are there shops at all here".
                    if (_query.value.isBlank() && _categoryId.value == null) {
                        _totalNearby.value = result.value.size
                    }
                    _loading.value = false
                }
                is ApiResult.Err -> {
                    _error.value = result.error.browseCopy()
                    _loading.value = false
                }
            }
        }
    }

    /* ------------------------------- store page ----------------------------- */

    fun openStore(storeId: String) {
        openStoreId = storeId
        _page.value = null
        _error.value = null
        scope.launch {
            when (val result = api.storePage(storeId)) {
                is ApiResult.Ok -> _page.value = result.value
                is ApiResult.Err -> _error.value = result.error.browseCopy()
            }
        }
    }

    fun closeStore() {
        openStoreId = null
        _page.value = null
    }

    private fun ApiError.browseCopy(): String = when (this) {
        is ApiError.Offline -> "You are offline. Shops cannot be loaded right now."
        is ApiError.Unauthorized -> "Your session ended. Sign in again."
        is ApiError.Transient -> "We could not reach Undal. Pull down to try again."
        // A refusal with a 404 on a store means it was closed or delisted: saying so is
        // more useful than "that did not work".
        is ApiError.Refused -> if (status == 404) "This shop is no longer on Undal." else message
    }

    companion object {
        const val SEARCH_DEBOUNCE_MS = 300L
    }
}
