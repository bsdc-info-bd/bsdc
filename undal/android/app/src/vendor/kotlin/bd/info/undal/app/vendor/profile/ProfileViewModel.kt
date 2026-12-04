package bd.info.undal.app.vendor.profile

import bd.info.undal.app.core.Hours
import bd.info.undal.app.net.ApiError
import bd.info.undal.app.net.ApiResult
import bd.info.undal.app.vendor.data.StoreDto
import bd.info.undal.app.vendor.data.VendorApiContract
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/**
 * V6 — store profile and hours, and V1's KYC status.
 *
 * The hours editor is the part with a rule: a store may not go live on fewer than four
 * open hours a day across five days. §6 is explicit that a warning is shown *while
 * typing* rather than after saving, so [ProfileState.verdict] is recomputed on every
 * keystroke from the same arithmetic the server uses (`Hours.verdict`), and the Save
 * button carries the reason it is disabled.
 *
 * Saving is deliberately allowed with an invalid week: the store is already `pending`
 * or `approved`, and refusing to save a vendor's phone number because their Friday
 * hours are short would lose the phone number too. The *verdict* is what blocks going
 * live, and it is reported on the screen.
 */
data class ProfileState(
    val loading: Boolean = true,
    val store: StoreDto? = null,
    val week: Map<String, Hours.Day> = emptyMap(),
    val kyc: KycSummary? = null,
    val saving: Boolean = false,
    val message: String? = null,
    /** True when the week on screen differs from the week the server last sent. */
    val dirty: Boolean = false,
) {
    val verdict: Hours.Verdict get() = Hours.verdict(week)

    /** The status line: what an admin has decided about this shopfront. */
    val statusLine: String
        get() = when (store?.status) {
            "approved" -> "Live on Undal"
            "pending" -> "Waiting for an admin to approve your store"
            "suspended" -> "Suspended — contact support"
            else -> "Not submitted yet"
        }

    /** A store can only be live if its hours clear the rule; the copy says which. */
    val canGoLive: Boolean get() = verdict.valid
}

/** The KYC status, in the terms a vendor cares about. */
data class KycSummary(
    val status: String,
    val reason: String,
    val submitted: Boolean,
) {
    val line: String
        get() = when (status) {
            "approved" -> "Verified"
            "rejected" -> if (reason.isBlank()) "Rejected — resubmit" else "Rejected: $reason"
            "pending" -> "Under review"
            else -> if (submitted) "Submitted" else "Not submitted yet"
        }
}

class ProfileViewModel(
    private val api: VendorApiContract,
    private val scope: CoroutineScope,
    private val storeId: () -> String?,
) {
    private val _state = MutableStateFlow(ProfileState())
    val state: StateFlow<ProfileState> = _state.asStateFlow()

    fun refresh() {
        val id = storeId()
        if (id == null) {
            _state.value = ProfileState(loading = false, message = "Choose a store first.")
            return
        }
        _state.value = _state.value.copy(loading = true, message = null)

        scope.launch {
            val store = api.store(id)
            if (store is ApiResult.Err) {
                _state.value = _state.value.copy(loading = false, message = store.error.profileCopy())
                return@launch
            }
            val dto = (store as ApiResult.Ok).value

            // KYC is a separate read and a failure there must not blank the profile: a
            // store's hours are editable whether or not the status endpoint answered.
            val kyc = when (val result = api.kyc()) {
                is ApiResult.Ok -> result.value.latest?.let {
                    KycSummary(status = it.status, reason = it.reason, submitted = true)
                } ?: result.value.history.firstOrNull()?.let {
                    KycSummary(status = it.status, reason = it.reason, submitted = true)
                }
                is ApiResult.Err -> _state.value.kyc
            }

            _state.value = ProfileState(
                loading = false,
                store = dto,
                week = dto.schedule?.toWeek()?.takeIf { it.isNotEmpty() } ?: Hours.defaultWeek(),
                kyc = kyc,
                dirty = false,
            )
        }
    }

    /** Toggle a day open or closed. Its typed hours are kept, so re-opening is one tap. */
    fun toggleDay(day: String) {
        val current = _state.value
        val hours = current.week[day] ?: return
        _state.value = current.copy(
            week = current.week + (day to hours.copy(open = !hours.open)),
            dirty = true,
        )
    }

    /** Move a day's opening or closing time, wrapping inside the day. */
    fun step(day: String, closing: Boolean, deltaMinutes: Int) {
        val current = _state.value
        val hours = current.week[day] ?: return
        val next = if (closing) {
            hours.copy(to = Hours.step(hours.to, deltaMinutes))
        } else {
            hours.copy(from = Hours.step(hours.from, deltaMinutes))
        }
        _state.value = current.copy(week = current.week + (day to next), dirty = true)
    }

    /** Copy one day's hours onto every open day — the common case, in one tap. */
    fun applyToAll(day: String) {
        val current = _state.value
        val source = current.week[day] ?: return
        val week = current.week.mapValues { (key, hours) ->
            if (key == day || !hours.open) hours else hours.copy(from = source.from, to = source.to)
        }
        _state.value = current.copy(week = week, dirty = true)
    }

    /**
     * Save the week.
     *
     * Only `schedule` is sent: a partial PATCH, so a stale screen cannot overwrite a
     * name or a coordinate changed on another device.
     */
    fun save() {
        val id = storeId() ?: return
        val current = _state.value
        if (current.saving) return

        _state.value = current.copy(saving = true, message = null)
        scope.launch {
            when (val result = api.updateSchedule(id, current.week)) {
                is ApiResult.Ok -> _state.value = _state.value.copy(
                    saving = false,
                    store = result.value,
                    week = result.value.schedule?.toWeek() ?: current.week,
                    dirty = false,
                    message = if (current.verdict.valid) {
                        "Hours saved."
                    } else {
                        // Saved, but the shopfront cannot go live yet — the reason is the
                        // verdict sentence, not a generic success message.
                        "Saved. ${current.verdict.summary}"
                    },
                )
                is ApiResult.Err -> _state.value = _state.value.copy(
                    saving = false,
                    message = result.error.profileCopy(),
                )
            }
        }
    }

    fun clearMessage() {
        _state.value = _state.value.copy(message = null)
    }
}

internal fun ApiError.profileCopy(): String = when (this) {
    is ApiError.Offline -> "You are offline. Your changes were not saved."
    is ApiError.Unauthorized -> "Your session ended. Sign in again."
    is ApiError.Transient -> "The platform did not answer. Try again."
    is ApiError.Refused -> when (code) {
        "FORBIDDEN" -> "This store is not yours to edit."
        "BUSINESS_RULE" -> message
        else -> message
    }
}
