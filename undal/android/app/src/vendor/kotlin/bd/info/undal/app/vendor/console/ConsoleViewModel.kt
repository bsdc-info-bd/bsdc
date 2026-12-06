package bd.info.undal.app.vendor.console

import bd.info.undal.app.core.VendorConsole
import bd.info.undal.app.net.ApiError
import bd.info.undal.app.net.ApiResult
import bd.info.undal.app.vendor.data.BlackoutRequest
import bd.info.undal.app.vendor.data.ItemSaleDto
import bd.info.undal.app.vendor.data.LedgerPage
import bd.info.undal.app.vendor.data.MenuStatusDto
import bd.info.undal.app.vendor.data.PromoDto
import bd.info.undal.app.vendor.data.ReviewRowDto
import bd.info.undal.app.vendor.data.StoreStateDto
import bd.info.undal.app.vendor.data.StoreStateRequest
import bd.info.undal.app.vendor.data.VendorApiContract
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/**
 * The kitchen console — R43.
 *
 * One ViewModel over four screens because they share exactly one fact: **which store**. A
 * manager switches branch once and every tab follows; four ViewModels with four `storeId`s is
 * how a shop 86s a dish at the wrong branch, which is a real incident this design prevents.
 *
 * ### What it will not do
 *
 *  * **It will not open a shop the platform has not approved.** `mayOpen` is checked here and
 *    again in SQL, and the sentence a manager sees is the same one.
 *  * **It will not optimistically flip the switch.** A mode change is sent, then the server's
 *    resolved state is adopted — because a pause can be refused for a clock reason the phone
 *    cannot see.
 *  * **It will not hide a sold-out dish.** The row stays, says why, and offers "back" — a menu
 *    that removes the dish makes a manager think the dish was deleted.
 */
enum class ConsolePhase { LOADING, READY, FAILED }

/** Everything the console tab renders. One state, because the header depends on all of it. */
data class ConsoleUiState(
    val phase: ConsolePhase = ConsolePhase.LOADING,
    val storeId: String = "",
    val storeStatus: String = "approved",
    val state: StoreStateDto? = null,
    val menu: List<MenuStatusDto> = emptyList(),
    val soldOut: Int = 0,
    val reviews: List<ReviewRowDto> = emptyList(),
    val unansweredReviews: Int = 0,
    val lowStars: Int = 0,
    val ledger: LedgerPage? = null,
    val items: List<ItemSaleDto> = emptyList(),
    val promos: List<PromoDto> = emptyList(),
    /** The dish whose 86 sheet is open, if any. */
    val busyItemId: String? = null,
    /** A one-line confirmation or refusal, cleared by the next action. */
    val message: String? = null,
    val failed: String? = null,
) {
    val mode: VendorConsole.Mode get() = VendorConsole.modeOf(state?.mode ?: "open")

    /** The header's sentence: the mode, the rush, and the resolved pause. */
    fun headline(nowMillis: Long): String =
        VendorConsole.describe(mode, state?.rushExtraMinutes ?: 0, resumesAtMillis, nowMillis)

    /** The pause's end as epoch millis, parsed once here rather than in a composable. */
    val resumesAtMillis: Long?
        get() = state?.resumesAt?.let { parseInstantOrNull(it) }

    /** The badge on the Reviews tab. `null` when there is nothing to answer. */
    val reviewBadge: String? get() = VendorConsole.reviewBadge(unansweredReviews, lowStars)

    /** True when the switch may be used at all. */
    val openable: VendorConsole.Openability get() = VendorConsole.mayOpen(storeStatus)

    /** The promise a customer sees right now, which is what the shop is actually promising. */
    fun promiseFor(baseMinutes: Int, itemCount: Int = 1): Int =
        VendorConsole.promiseMinutes(baseMinutes, itemCount, state?.rushExtraMinutes ?: 0)
}

class ConsoleViewModel(
    private val api: VendorApiContract,
    private val scope: CoroutineScope,
    private val nowMillis: () -> Long = System::currentTimeMillis,
) {
    private val _state = MutableStateFlow(ConsoleUiState())
    val state: StateFlow<ConsoleUiState> = _state.asStateFlow()

    /**
     * Load everything for one store.
     *
     * Four reads in one `launch`, sequentially rather than in parallel: they share one OkHttp
     * pool and a kitchen's tablet is usually on a 3G shop line, where four simultaneous
     * requests are slower than four sequential ones and the header (the state) should arrive
     * first. A failed read is *not* fatal — the tab renders what it has and says what it does
     * not — because a ledger that failed to load must not blank the switch that closes the shop.
     */
    fun load(storeId: String, storeStatus: String = "approved", days: Int = 30) {
        _state.value = _state.value.copy(
            phase = ConsolePhase.LOADING,
            storeId = storeId,
            storeStatus = storeStatus,
            failed = null,
        )
        scope.launch {
            var failures = 0

            val stateResult = api.storeState(storeId)
            if (stateResult is ApiResult.Ok) {
                _state.value = _state.value.copy(state = stateResult.value)
            } else {
                failures += 1
            }

            val menuResult = api.menuStatus(storeId)
            if (menuResult is ApiResult.Ok) {
                _state.value = _state.value.copy(
                    menu = menuResult.value.data,
                    soldOut = menuResult.value.soldOut,
                )
            } else {
                failures += 1
            }

            val reviewsResult = api.reviews(storeId)
            if (reviewsResult is ApiResult.Ok) {
                _state.value = _state.value.copy(
                    reviews = reviewsResult.value.reviews,
                    unansweredReviews = reviewsResult.value.unanswered,
                    lowStars = reviewsResult.value.lowStars,
                )
            } else {
                failures += 1
            }

            val ledgerResult = api.ledger(storeId, days)
            if (ledgerResult is ApiResult.Ok) {
                _state.value = _state.value.copy(ledger = ledgerResult.value)
            } else {
                failures += 1
            }

            val promosResult = api.promos(storeId)
            if (promosResult is ApiResult.Ok) {
                _state.value = _state.value.copy(promos = promosResult.value)
            } else {
                failures += 1
            }

            _state.value = _state.value.copy(
                phase = if (failures >= 5) ConsolePhase.FAILED else ConsolePhase.READY,
                failed = when {
                    failures >= 5 -> "Could not reach the kitchen console. Check the shop's connection."
                    failures > 0 -> "$failures panel(s) could not load. Pull to retry."
                    else -> null
                },
            )
        }
    }

    /** The items panel is loaded on demand: a manager opens Earnings more rarely than the menu. */
    fun loadItems(days: Int = 30) {
        val storeId = _state.value.storeId
        if (storeId.isBlank()) return
        scope.launch {
            when (val result = api.itemSales(storeId, days)) {
                is ApiResult.Ok -> _state.value = _state.value.copy(items = result.value)
                is ApiResult.Err -> _state.value = _state.value.copy(message = describe(result.error))
            }
        }
    }

    /**
     * Change the mode.
     *
     * The local check runs first and can *ask for something* (`NeedsResume`,
     * `NeedsRushMinutes`) rather than merely refusing; the sheet uses that to open the right
     * field. When the check passes, the server's resolved state replaces ours — never an
     * optimistic `copy(mode = …)`.
     */
    fun setMode(
        mode: VendorConsole.Mode,
        rushExtraMinutes: Int = 0,
        resumesAtMillis: Long? = null,
        note: String = "",
    ) {
        val current = _state.value
        when (
            val check = VendorConsole.checkChange(
                mode = mode,
                rushExtraMinutes = rushExtraMinutes,
                resumesAtMillis = resumesAtMillis,
                nowMillis = nowMillis(),
                storeStatus = current.storeStatus,
            )
        ) {
            VendorConsole.ChangeCheck.Ready -> Unit
            VendorConsole.ChangeCheck.NeedsResume -> {
                _state.value = current.copy(message = "Choose when the shop comes back.")
                return
            }
            VendorConsole.ChangeCheck.NeedsRushMinutes -> {
                _state.value = current.copy(
                    message = "Rush mode needs at least ${VendorConsole.MIN_RUSH_MINUTES} extra minutes.",
                )
                return
            }
            is VendorConsole.ChangeCheck.Refused -> {
                _state.value = current.copy(message = check.message)
                return
            }
        }

        if (current.storeId.isBlank()) return
        scope.launch {
            val body = StoreStateRequest(
                mode = mode.wire,
                rushExtraMinutes = if (mode == VendorConsole.Mode.BUSY) rushExtraMinutes else null,
                resumesAt = if (mode == VendorConsole.Mode.PAUSED) isoOf(resumesAtMillis) else null,
                note = note.ifBlank { null },
            )
            when (val result = api.setStoreState(current.storeId, body)) {
                is ApiResult.Ok -> _state.value = _state.value.copy(
                    state = result.value,
                    message = when (mode) {
                        VendorConsole.Mode.OPEN -> "Open. You are taking orders."
                        VendorConsole.Mode.BUSY -> "Rush mode: promising $rushExtraMinutes minutes longer."
                        VendorConsole.Mode.PAUSED -> "Paused. It reopens on its own."
                        VendorConsole.Mode.CLOSED -> "Closed until you open it."
                    },
                )
                is ApiResult.Err -> _state.value = _state.value.copy(message = describe(result.error))
            }
        }
    }

    /**
     * 86 a dish.
     *
     * `endsAt` is optional: a kitchen that does not know when the delivery arrives says so, and
     * the row reads "until you say otherwise" — which is honest, unlike a guessed time.
     */
    fun blackout(itemId: String, reason: String = "", endsAtMillis: Long? = null) {
        val current = _state.value
        if (current.storeId.isBlank()) return
        _state.value = current.copy(busyItemId = itemId, message = null)
        scope.launch {
            val body = BlackoutRequest(
                reason = reason.ifBlank { null },
                endsAt = isoOf(endsAtMillis),
            )
            when (val result = api.blackout(itemId, current.storeId, body)) {
                is ApiResult.Ok -> {
                    // Re-read rather than patch locally: `sellable` depends on the store's
                    // accepting state as well, and a local patch would be right until it wasn't.
                    val refreshed = api.menuStatus(current.storeId)
                    _state.value = _state.value.copy(
                        busyItemId = null,
                        menu = if (refreshed is ApiResult.Ok) refreshed.value.data else _state.value.menu,
                        soldOut = if (refreshed is ApiResult.Ok) refreshed.value.soldOut else _state.value.soldOut,
                        message = "Marked sold out.",
                    )
                }
                is ApiResult.Err -> _state.value = _state.value.copy(
                    busyItemId = null,
                    message = describe(result.error),
                )
            }
        }
    }

    /** The delivery arrived. */
    fun unblackout(itemId: String) {
        val current = _state.value
        if (current.storeId.isBlank()) return
        _state.value = current.copy(busyItemId = itemId, message = null)
        scope.launch {
            when (val result = api.unblackout(itemId, current.storeId)) {
                is ApiResult.Ok -> {
                    val refreshed = api.menuStatus(current.storeId)
                    _state.value = _state.value.copy(
                        busyItemId = null,
                        menu = if (refreshed is ApiResult.Ok) refreshed.value.data else _state.value.menu,
                        soldOut = if (refreshed is ApiResult.Ok) refreshed.value.soldOut else _state.value.soldOut,
                        message = if (result.value.cleared) "Back on the menu." else "It was not marked sold out.",
                    )
                }
                is ApiResult.Err -> _state.value = _state.value.copy(
                    busyItemId = null,
                    message = describe(result.error),
                )
            }
        }
    }

    /**
     * Answer a review.
     *
     * The four-character floor is checked locally because the server's refusal arrives under a
     * button the manager has already tapped twice, and "ok" is not an answer anybody accepts.
     */
    fun reply(reviewId: String, body: String) {
        val current = _state.value
        if (current.storeId.isBlank()) return
        if (body.trim().length < 4) {
            _state.value = current.copy(message = "Write an answer the customer can read.")
            return
        }
        scope.launch {
            when (val result = api.replyToReview(reviewId, current.storeId, body.trim())) {
                is ApiResult.Ok -> {
                    val reviews = current.reviews.map { review ->
                        if (review.reviewId == reviewId) {
                            review.copy(
                                replyBody = result.value.body,
                                answered = true,
                                replyAt = result.value.reviewId,
                            )
                        } else {
                            review
                        }
                    }
                    val unanswered = reviews.count { !it.answered }
                    _state.value = _state.value.copy(
                        reviews = reviews,
                        unansweredReviews = unanswered,
                        message = "Answered.",
                    )
                }
                is ApiResult.Err -> _state.value = _state.value.copy(message = describe(result.error))
            }
        }
    }

    /** Name a voucher, after the local shape check the database would otherwise deliver. */
    fun renamePromo(promoId: String, rawCode: String) {
        val problem = VendorConsole.codeProblem(rawCode)
        if (problem != null) {
            _state.value = _state.value.copy(message = problem)
            return
        }
        val current = _state.value
        if (current.storeId.isBlank()) return
        scope.launch {
            when (val result = api.setPromoCode(promoId, current.storeId, VendorConsole.normaliseCode(rawCode))) {
                is ApiResult.Ok -> _state.value = _state.value.copy(
                    promos = current.promos.map { promo ->
                        if (promo.id == promoId) promo.copy(code = result.value.code) else promo
                    },
                    message = "Code saved: ${result.value.code}",
                )
                is ApiResult.Err -> _state.value = _state.value.copy(message = describe(result.error))
            }
        }
    }

    fun dismissMessage() {
        _state.value = _state.value.copy(message = null, failed = null)
    }

    /** A sentence per failure, chosen for what the manager does next. */
    private fun describe(error: ApiError): String = when (error) {
        is ApiError.Offline -> "No connection. Nothing was changed."
        is ApiError.Refused -> error.message.ifBlank { "The platform refused that." }
        is ApiError.Unauthorized -> "Your session expired. Sign in again."
        is ApiError.Transient -> "The platform is busy. Try again in a moment."
    }
}

/**
 * ISO-8601 for a millis value, or null.
 *
 * `java.time` is on API 26, which is the app's `minSdk`; the null case is "no time chosen",
 * which the sheet uses to mean "ask me again" rather than to send an epoch of zero.
 */
internal fun isoOf(millis: Long?): String? =
    millis?.let { java.time.Instant.ofEpochMilli(it).toString() }

/** A server timestamp to millis, or null when it is absent or unparseable (never a crash). */
internal fun parseInstantOrNull(value: String): Long? = try {
    java.time.Instant.parse(value).toEpochMilli()
} catch (_: java.time.format.DateTimeParseException) {
    null
}
