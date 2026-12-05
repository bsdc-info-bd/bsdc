package bd.info.undal.app.customer

import bd.info.undal.app.customer.data.CustomerApiContract
import bd.info.undal.app.customer.data.InboxEntryDto
import bd.info.undal.app.customer.data.OrderDto
import bd.info.undal.app.customer.data.ReviewDto
import bd.info.undal.app.customer.orders.HistoryGroups
import bd.info.undal.app.customer.orders.HistoryRules
import bd.info.undal.app.customer.orders.ReviewState
import bd.info.undal.app.customer.orders.TrackState
import bd.info.undal.app.customer.orders.pollIntervalMillis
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
 * History, tracking and reviews — C8, C9 and C10.
 *
 * One view model for the three because they are one journey: a card in the history opens
 * the tracking screen, and the tracking screen opens the review form on a delivered
 * order. Splitting them would mean three copies of the same refresh and three places for
 * a review to be filed twice.
 *
 * **The tracking ticker is not a poll loop with no end.** `pollIntervalMillis` returns 0
 * for a finished order and for a hidden app, so a customer who leaves the screen open on
 * the table overnight wakes up to a phone that has not been polling a delivered order for
 * eight hours.
 */
class OrdersViewModel(
    private val api: CustomerApiContract,
    private val scope: CoroutineScope,
) {
    private val _orders = MutableStateFlow<List<OrderDto>>(emptyList())
    val orders: StateFlow<List<OrderDto>> = _orders.asStateFlow()

    private val _groups = MutableStateFlow(HistoryGroups(emptyList(), emptyList()))
    val groups: StateFlow<HistoryGroups> = _groups.asStateFlow()

    private val _track = MutableStateFlow(TrackState())
    val track: StateFlow<TrackState> = _track.asStateFlow()

    private val _review = MutableStateFlow(ReviewState())
    val review: StateFlow<ReviewState> = _review.asStateFlow()

    private val _reviewedIds = MutableStateFlow<Set<String>>(emptySet())
    val reviewedIds: StateFlow<Set<String>> = _reviewedIds.asStateFlow()

    private var tracker: Job? = null
    private var openOrderId: String? = null

    /* --------------------------------- inbox -------------------------------- */

    private val _inbox = MutableStateFlow<List<InboxEntryDto>>(emptyList())
    val inbox: StateFlow<List<InboxEntryDto>> = _inbox.asStateFlow()

    private val _inboxError = MutableStateFlow<String?>(null)
    val inboxError: StateFlow<String?> = _inboxError.asStateFlow()

    fun loadInbox() {
        scope.launch {
            when (val result = api.inbox()) {
                is ApiResult.Ok -> {
                    _inbox.value = result.value
                    _inboxError.value = null
                }
                // A failed inbox read leaves the last list on screen: an empty state
                // that is really an error is a customer told "nothing has happened"
                // when something has.
                is ApiResult.Err -> _inboxError.value = result.error.customerCopy()
            }
        }
    }

    /* -------------------------------- history ------------------------------- */

    fun loadHistory() {
        scope.launch {
            when (val result = api.orders()) {
                is ApiResult.Ok -> {
                    _orders.value = result.value
                    _groups.value = HistoryRules.group(result.value)
                }
                is ApiResult.Err -> _track.value = _track.value.copy(error = result.error.customerCopy())
            }
            // Which of these can still be reviewed — one read of the reviewable list,
            // so a card does not offer "Rate your order" for an order already rated.
            when (val reviewable = api.reviewable()) {
                is ApiResult.Ok -> _reviewedIds.value = reviewable.value
                    .filter { it.review != null }
                    .map { it.orderId }
                    .toSet()
                is ApiResult.Err -> Unit
            }
        }
    }

    /* -------------------------------- tracking ------------------------------ */

    /**
     * Open the tracking screen for an order.
     *
     * The detail and the tracking fix are read together: the detail carries the items,
     * the total and the cancellation reason; the tracking Worker carries the rider. One
     * screen, two services, both needed before it can render anything honest.
     */
    fun openOrder(orderId: String, appVisible: Boolean = true) {
        openOrderId = orderId
        _track.value = TrackState(loading = true)
        tracker?.cancel()

        scope.launch {
            loadDetail(orderId)
            poll(orderId, appVisible)
        }
    }

    private suspend fun loadDetail(orderId: String) {
        when (val result = api.order(orderId)) {
            is ApiResult.Ok -> _track.value = _track.value.copy(order = result.value, loading = false)
            is ApiResult.Err -> _track.value = _track.value.copy(
                loading = false,
                error = result.error.customerCopy(),
            )
        }
        when (val review = api.reviewFor(orderId)) {
            is ApiResult.Ok -> _track.value = _track.value.copy(review = review.value)
            is ApiResult.Err -> Unit
        }
    }

    /**
     * The ticker.
     *
     * Recursive with a `delay` that the *interval function* decides, so the one place
     * that knows "a delivered order needs no polling" is the same place that computes
     * every other interval.
     */
    fun poll(orderId: String, appVisible: Boolean) {
        tracker?.cancel()
        tracker = scope.launch {
            var stale = 0L
            while (true) {
                val status = _track.value.status
                val interval = pollIntervalMillis(status, appVisible)
                if (interval == 0L) return@launch

                when (val result = api.track(orderId)) {
                    is ApiResult.Ok -> {
                        _track.value = _track.value.copy(
                            track = result.value,
                            staleForMillis = 0,
                            error = null,
                            // The tracking endpoint's status is the authority while a
                            // rider is moving; the detail's is a snapshot.
                            order = _track.value.order?.copy(status = result.value.status)
                                ?: _track.value.order,
                        )
                        stale = 0
                    }
                    is ApiResult.Err -> {
                        stale += interval
                        _track.value = _track.value.copy(
                            staleForMillis = stale,
                            error = if (stale >= TrackState.VENDOR_SILENCE_MS) {
                                result.error.customerCopy()
                            } else {
                                _track.value.error
                            },
                        )
                    }
                }
                delay(interval)
            }
        }
    }

    /** The activity calls this when it goes to the background and comes back. */
    fun setVisible(visible: Boolean) {
        val orderId = openOrderId ?: return
        if (visible) poll(orderId, appVisible = true) else tracker?.cancel()
    }

    fun refreshTrack() {
        val orderId = openOrderId ?: return
        _track.value = _track.value.copy(error = null)
        openOrder(orderId, appVisible = true)
    }

    fun onCleared() {
        tracker?.cancel()
    }

    /* --------------------------------- review ------------------------------- */

    fun startReview(orderId: String, existing: ReviewDto?) {
        _review.value = ReviewState(orderId = orderId, existing = existing)
    }

    fun setStars(stars: Int) {
        _review.value = _review.value.copy(stars = stars, error = null)
    }

    fun setReviewText(text: String) {
        _review.value = _review.value.copy(text = text.take(1000))
    }

    fun submitReview() {
        val state = _review.value
        val orderId = state.orderId ?: return
        if (!state.canSubmit) return

        _review.value = state.copy(submitting = true, error = null)
        scope.launch {
            when (val result = api.review(orderId, state.stars, state.text)) {
                is ApiResult.Ok -> {
                    _review.value = _review.value.copy(submitting = false, submitted = result.value)
                    _track.value = _track.value.copy(review = result.value)
                    _reviewedIds.value = _reviewedIds.value + orderId
                }
                is ApiResult.Err -> _review.value = _review.value.copy(
                    submitting = false,
                    error = result.error.reviewCopy(),
                )
            }
        }
    }

    fun dismissReview() {
        _review.value = ReviewState()
    }

    /**
     * A refused review, in the customer's terms.
     *
     * The database's guard is the authority and its refusals are already specific — a
     * conflict means they already reviewed it, which is not an error so much as a
     * reminder, and the form is replaced by what they said.
     */
    private fun ApiError.reviewCopy(): String = when {
        this is ApiError.Refused && code == "CONFLICT" -> "You have already reviewed this order."
        else -> customerCopy()
    }
}
