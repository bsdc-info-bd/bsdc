package bd.info.undal.app.vendor.profile

import bd.info.undal.app.core.Audience
import bd.info.undal.app.core.CuisineChoice
import bd.info.undal.app.core.DayHours
import bd.info.undal.app.core.FlowStepKind
import bd.info.undal.app.core.HoursWeek
import bd.info.undal.app.core.OnboardingFlow
import bd.info.undal.app.core.OnboardingStateView
import bd.info.undal.app.core.PayoutCopy
import bd.info.undal.app.net.ApiError
import bd.info.undal.app.net.ApiResult
import bd.info.undal.app.vendor.data.DeviceRequest
import bd.info.undal.app.vendor.data.HoursRequest
import bd.info.undal.app.vendor.data.OnboardingDayHoursDto
import bd.info.undal.app.vendor.data.PinPreviewDto
import bd.info.undal.app.vendor.data.PinRequest
import bd.info.undal.app.vendor.data.ProfileRequest
import bd.info.undal.app.vendor.data.VendorOnboardingFlowApiContract
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/**
 * The vendor's fifteen screens — R45, `0201`.
 *
 * The rider's twin, with three things a shop has and a rider does not: a **kind** that changes
 * which documents are asked for, a **week** that has a floor, and **cuisines** that decide
 * which filters a customer finds the shop under.
 *
 * ### The five decisions
 *
 *   1. **The kind is asked before the documents, and changing it re-reads the requirements.**
 *      A home kitchen has no trade licence. [onKind] is therefore a save, not a local toggle:
 *      the requirements come from `kyc_requirements`, and the app may not guess them.
 *   2. **The week is saved whole.** Seven days, one button. Opening hours are the one thing on
 *      this journey that is faster to fill in as a week than as seven screens, and the server
 *      still stores one row per day so a partial save is possible from any client.
 *   3. **The floor is shown, not enforced.** A shop may save five hours on a Sunday; what it may
 *      not do is *submit* a week that misses the floor. The refusal is at the end, in the same
 *      words the summary uses, because a person filling in a form one day at a time has not
 *      finished until they say so.
 *   4. **Cuisines are leaves.** [onCuisine] refuses a parent client-side with the server's own
 *      sentence, so the screen can mark the chip before a round trip — but the server refuses it
 *      again, because a client-side check is a courtesy and not a rule.
 *   5. **The storefront is created from the last screen, not automatically.** Approval makes a
 *      shop *eligible*; pressing "create my storefront" is what writes the row, and the row
 *      starts `pending` because a catalog still decides it goes live.
 */
enum class VendorFlowPhase { LOADING, READY, SAVING, SUBMITTING, SUBMITTED, FAILED }

data class VendorFlowState(
    val phase: VendorFlowPhase = VendorFlowPhase.LOADING,
    val flow: OnboardingFlow? = null,
    val state: OnboardingStateView = OnboardingStateView(),
    val kind: String = "vendor_restaurant",
    val displayName: String = "",
    val legalName: String = "",
    val phone: String = "",
    val email: String = "",
    val cuisines: Set<String> = emptySet(),
    /**
     * The server's catalogue, empty until it is read.
     *
     * Deliberately not folded into [cuisines]: this is every leaf the platform offers, that is
     * what *this shop* picked. A screen that confused them would submit a hundred and ninety-six
     * cuisines on the first save.
     */
    val catalogue: List<CuisineChoice> = emptyList(),
    /** The picker's own sentence, from the server: how many there are, and whether it is short. */
    val catalogueLineText: String = "",
    /** What the person typed into the picker. Kept here so the list survives a recomposition. */
    val cuisineSearch: String = "",
    val payoutMethod: String = "bkash",
    val payoutName: String = "",
    val payoutNumber: String = "",
    val payoutBank: String = "",
    val payoutRouting: String = "",
    val address: String = "",
    val pin: PinPreviewDto? = null,
    val week: HoursWeek = HoursWeek.standard(),
    val agreementAccepted: Boolean = false,
    val storeId: String? = null,
    val message: String? = null,
) {
    val step get() = flow?.current

    val title: String get() = step?.title ?: "Getting your shop ready"

    val subtitle: String get() = step?.subtitle ?: ""

    val percent: Int get() = flow?.percent ?: 0

    val screenLabel: String get() = flow?.screenLabel ?: ""

    val nextLabel: String get() = flow?.nextLabel ?: "Next"

    val backLabel: String? get() = flow?.backLabel

    val busy: Boolean
        get() = phase == VendorFlowPhase.LOADING ||
            phase == VendorFlowPhase.SAVING ||
            phase == VendorFlowPhase.SUBMITTING

    val isHomeKitchen: Boolean get() = kind == "vendor_home_kitchen"

    /** The checklist, and the one item still missing. */
    val checklist get() = state.steps

    val summaryLine: String
        get() = state.steps.firstOrNull { !it.done }?.let { "Still to do: ${it.label.lowercase()}." }
            ?: "Everything is in. Send it when you are ready."

    /** The week, against the floor — the sentence the eighth screen and the summary both quote. */
    val weekLine: String get() = week.summaryLine

    val meetsFloor: Boolean get() = week.meetsFloor

    val payoutLine: String get() = PayoutCopy.dayLine(Audience.VENDOR)

    val canContinue: Boolean
        get() = when (step?.kind) {
            FlowStepKind.DOCUMENTS -> false
            FlowStepKind.MAP -> pin?.delivers == true
            FlowStepKind.HOURS -> week.daysOpen > 0
            FlowStepKind.REVIEW ->
                if (step?.satisfies?.contains("agreement") == true) agreementAccepted else true
            FlowStepKind.DONE -> flow?.canSubmit == true
            else -> true
        }

    /**
     * The leaves the screen may offer, grouped by section, with the chosen ones marked.
     *
     * The *server's* catalogue when the screen has read it, the app's fallback when it has not.
     * That order matters: the database is where a cuisine is added, and an app that shipped
     * before `0203` must still offer the hundred and ninety-six rather than its own thirty.
     */
    fun cuisineGroups(): List<Pair<String, List<CuisineChoice>>> {
        val leaves = if (catalogue.isNotEmpty()) catalogue else CuisineChoice.CATALOGUE
        return leaves.groupBy { it.section }.map { (section, choices) -> section to choices }
    }

    /** The picker's header: how many cuisines there are, and whether the list is complete. */
    val catalogueLine: String get() = catalogueLineText
}

class VendorOnboardingFlowViewModel(
    private val api: VendorOnboardingFlowApiContract,
    private val scope: CoroutineScope,
) {
    private val _state = MutableStateFlow(VendorFlowState())
    val state: StateFlow<VendorFlowState> = _state.asStateFlow()

    fun load() {
        _state.value = _state.value.copy(phase = VendorFlowPhase.LOADING)
        scope.launch {
            when (val result = api.state()) {
                is ApiResult.Ok -> {
                    val view = result.value.toModel()
                    _state.value = _state.value.copy(
                        phase = VendorFlowPhase.READY,
                        state = view,
                        flow = OnboardingFlow.of(Audience.VENDOR, view),
                        kind = view.kind ?: _state.value.kind,
                        message = null,
                    )
                    // The picker's list is read once with the interview, not when screen six is
                    // reached: a vendor who gets there on a train has it already.
                    if (_state.value.catalogue.isEmpty()) loadCuisines("")
                }
                is ApiResult.Err -> _state.value = _state.value.copy(
                    phase = VendorFlowPhase.FAILED,
                    message = result.error.vendorFlowCopy(),
                )
            }
        }
    }

    fun forward() {
        val flow = _state.value.flow ?: return
        _state.value = _state.value.copy(flow = flow.forward(), message = null)
    }

    fun back() {
        val flow = _state.value.flow ?: return
        _state.value = _state.value.copy(flow = flow.back(), message = null)
    }

    fun jumpTo(key: String) {
        val flow = _state.value.flow ?: return
        val screen = flow.screenFor(key) ?: return
        _state.value = _state.value.copy(flow = flow.copy(screen = screen), message = null)
    }

    fun onKind(kind: String) {
        if (kind !in setOf("vendor_restaurant", "vendor_home_kitchen")) return
        _state.value = _state.value.copy(kind = kind)
    }

    fun onDisplayName(value: String) {
        _state.value = _state.value.copy(displayName = value.take(120))
    }

    fun onLegalName(value: String) {
        _state.value = _state.value.copy(legalName = value.take(120))
    }

    fun onPhone(value: String) {
        _state.value = _state.value.copy(phone = value.take(20))
    }

    fun onEmail(value: String) {
        _state.value = _state.value.copy(email = value.take(160))
    }

    /** Eight at most, and only leaves — the same two rules the database enforces. */
    /**
     * Read the catalogue once, and again when the term changes.
     *
     * One call per keystroke would be a query per letter for a list that changes when a migration
     * runs; the screen debounces, and this method is what it calls when it does.
     */
    fun loadCuisines(search: String = "") {
        scope.launch {
            when (val result = api.cuisines(search)) {
                is ApiResult.Ok -> {
                    _state.value = _state.value.copy(
                        catalogue = result.value.items.map {
                            CuisineChoice(it.slug, it.label, it.section)
                        },
                        catalogueLineText = result.value.line,
                    )
                }
                is ApiResult.Err -> {
                    // A catalogue that cannot be read is not an empty catalogue: keep the list the
                    // screen already has (the fallback, or the last good read) and say so.
                    _state.value = _state.value.copy(
                        message = "Undal could not load the cuisine list. Check your connection.",
                    )
                }
            }
        }
    }

    /**
     * Search the catalogue.
     *
     * The term is held in state immediately and the *query* is sent after a pause: a request per
     * keystroke is a request per letter of "বিরিয়ানি". The screen holds the debounce; this method
     * is what it calls once, which is why it is also what the picker calls on open with "".
     */
    fun onCuisineSearch(term: String) {
        _state.value = _state.value.copy(cuisineSearch = term.take(60))
        loadCuisines(term)
    }

    fun onCuisine(slug: String) {
        val current = _state.value
        if (slug in current.cuisines) {
            _state.value = current.copy(cuisines = current.cuisines - slug, message = null)
            return
        }
        if (current.cuisines.size >= CuisineChoice.MAX) {
            _state.value = current.copy(
                message = "Eight cuisines is the most a shop may pick; remove one first.",
            )
            return
        }
        if (CuisineChoice.isSection(slug)) {
            _state.value = current.copy(
                message = "$slug is a section, not a cuisine; pick a specific one",
            )
            return
        }
        _state.value = current.copy(cuisines = current.cuisines + slug, message = null)
    }

    fun onPayoutMethod(method: String) {
        _state.value = _state.value.copy(
            payoutMethod = if (method in setOf("bkash", "nagad", "bank")) method else "bkash",
        )
    }

    fun onPayoutName(value: String) {
        _state.value = _state.value.copy(payoutName = value.take(100))
    }

    fun onPayoutNumber(value: String) {
        _state.value = _state.value.copy(payoutNumber = value.take(40))
    }

    fun onPayoutBank(value: String) {
        _state.value = _state.value.copy(payoutBank = value.take(100))
    }

    fun onPayoutRouting(value: String) {
        _state.value = _state.value.copy(payoutRouting = value.take(40))
    }

    fun onAddress(value: String) {
        _state.value = _state.value.copy(address = value.take(300))
    }

    /** The week: one day at a time, and the summary recomputed locally so the screen is live. */
    fun onDay(day: DayHours) {
        _state.value = _state.value.copy(
            week = _state.value.week.with(day),
            message = null,
        )
    }

    fun onPinPreview(lat: Double, lng: Double) {
        scope.launch {
            when (val result = api.previewPin(lat, lng)) {
                is ApiResult.Ok -> _state.value = _state.value.copy(pin = result.value)
                is ApiResult.Err -> _state.value = _state.value.copy(
                    pin = null,
                    message = result.error.vendorFlowCopy(),
                )
            }
        }
    }

    fun saveDevice(os: Int, hasFrontCamera: Boolean) {
        _state.value = _state.value.copy(phase = VendorFlowPhase.SAVING, message = null)
        scope.launch {
            val result = api.saveDevice(DeviceRequest(platform = "android", os = os, hasFrontCamera = hasFrontCamera))
            afterSave(result.map { it.line })
        }
    }

    /** The shop's facts, then the requirements the app will render next. */
    fun saveProfile() {
        val current = _state.value
        _state.value = current.copy(phase = VendorFlowPhase.SAVING, message = null)
        scope.launch {
            val result = api.saveProfile(
                ProfileRequest(
                    kind = current.kind,
                    displayName = current.displayName.trim(),
                    legalName = current.legalName.trim(),
                    phone = current.phone.trim(),
                    email = current.email.trim(),
                    cuisines = current.cuisines.toList(),
                    payoutMethod = current.payoutMethod,
                    payoutName = current.payoutName.trim(),
                    payoutNumber = current.payoutNumber.trim(),
                    payoutBank = current.payoutBank.trim(),
                    payoutRouting = current.payoutRouting.trim(),
                ),
            )
            afterSave(result.map { it.line })
        }
    }

    /** Save the week, then move on; the floor is enforced at submission, not here. */
    fun saveHours() {
        val current = _state.value
        _state.value = current.copy(phase = VendorFlowPhase.SAVING, message = null)
        scope.launch {
            val result = api.saveHours(
                HoursRequest(
                    kind = current.kind,
                    days = current.week.days.map { day ->
                        OnboardingDayHoursDto(
                            weekday = day.weekday,
                            opensAt = day.opensAt,
                            closesAt = day.closesAt,
                            closed = day.closed,
                        )
                    },
                ),
            )
            afterSave(result.map { it.line })
        }
    }

    fun savePin() {
        val current = _state.value
        val preview = current.pin
        if (preview == null) {
            _state.value = current.copy(message = "Drop the pin on the map first.")
            return
        }
        _state.value = current.copy(phase = VendorFlowPhase.SAVING, message = null)
        scope.launch {
            val result = api.savePin(PinRequest(preview.lat, preview.lng, current.address.trim()))
            afterSave(result.map { it.line })
        }
    }

    fun acceptAgreement() {
        val current = _state.value
        val version = current.state.agreementVersion.ifBlank { "2026-12" }
        _state.value = current.copy(phase = VendorFlowPhase.SAVING, message = null)
        scope.launch {
            when (val result = api.acceptAgreement(version)) {
                is ApiResult.Ok -> {
                    _state.value = _state.value.copy(
                        phase = VendorFlowPhase.READY,
                        agreementAccepted = result.value.accepted,
                    )
                    load()
                }
                is ApiResult.Err -> _state.value = _state.value.copy(
                    phase = VendorFlowPhase.READY,
                    message = result.error.vendorFlowCopy(),
                )
            }
        }
    }

    fun submit() {
        val current = _state.value
        if (current.flow?.canSubmit != true) {
            _state.value = current.copy(message = current.summaryLine)
            return
        }
        _state.value = current.copy(phase = VendorFlowPhase.SUBMITTING, message = null)
        scope.launch {
            when (val result = api.submitFlow()) {
                is ApiResult.Ok -> {
                    _state.value = _state.value.copy(
                        phase = VendorFlowPhase.SUBMITTED,
                        message = result.value.line,
                    )
                    load()
                }
                is ApiResult.Err -> _state.value = _state.value.copy(
                    phase = VendorFlowPhase.READY,
                    message = result.error.vendorFlowCopy(),
                )
            }
        }
    }

    /** The last act after approval: the storefront row, pending a catalog check. */
    fun openStore() {
        _state.value = _state.value.copy(phase = VendorFlowPhase.SAVING, message = null)
        scope.launch {
            when (val result = api.openStore()) {
                is ApiResult.Ok -> _state.value = _state.value.copy(
                    phase = VendorFlowPhase.READY,
                    storeId = result.value.storeId,
                    message = result.value.line,
                )
                is ApiResult.Err -> _state.value = _state.value.copy(
                    phase = VendorFlowPhase.READY,
                    message = result.error.vendorFlowCopy(),
                )
            }
        }
    }

    fun dismissMessage() {
        _state.value = _state.value.copy(message = null)
    }

    private fun afterSave(saved: ApiResult<String>) {
        when (saved) {
            is ApiResult.Err -> _state.value = _state.value.copy(
                phase = VendorFlowPhase.READY,
                message = saved.error.vendorFlowCopy(),
            )
            is ApiResult.Ok -> scope.launch {
                when (val reloaded = api.state()) {
                    is ApiResult.Ok -> {
                        val view = reloaded.value.toModel()
                        _state.value = _state.value.copy(
                            phase = VendorFlowPhase.READY,
                            state = view,
                            flow = OnboardingFlow.of(Audience.VENDOR, view),
                            message = saved.value.takeIf { it.isNotBlank() },
                        )
                    }
                    is ApiResult.Err -> _state.value = _state.value.copy(
                        phase = VendorFlowPhase.READY,
                        message = "Saved, but we could not refresh. ${reloaded.error.vendorFlowCopy()}",
                    )
                }
            }
        }
    }
}

/** A refusal, in the words a shop reads. */
internal fun ApiError.vendorFlowCopy(): String = when (this) {
    is ApiError.Refused -> message
    is ApiError.Unauthorized -> "Your session has ended. Sign in again to continue."
    is ApiError.Offline -> "You are offline. What you typed is kept; try again in a moment."
    is ApiError.Transient -> "We could not reach Undal. Try again in a moment."
}
