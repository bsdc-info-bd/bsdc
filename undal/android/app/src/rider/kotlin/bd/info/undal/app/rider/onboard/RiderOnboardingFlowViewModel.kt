package bd.info.undal.app.rider.onboard

import bd.info.undal.app.core.Audience
import bd.info.undal.app.core.ChecklistItem
import bd.info.undal.app.core.FlowStepKind
import bd.info.undal.app.core.OnboardingFlow
import bd.info.undal.app.core.OnboardingStateView
import bd.info.undal.app.core.PayoutCopy
import bd.info.undal.app.net.ApiError
import bd.info.undal.app.net.ApiResult
import bd.info.undal.app.rider.data.CashGateDto
import bd.info.undal.app.rider.data.DeviceRequest
import bd.info.undal.app.rider.data.OnboardingPinRequest
import bd.info.undal.app.rider.data.PinPreviewDto
import bd.info.undal.app.rider.data.ProfileRequest
import bd.info.undal.app.rider.data.RiderOnboardingFlowApiContract
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/**
 * The rider's twenty screens — R45, `0201`.
 *
 * `RiderOnboardingViewModel` (R44f) owns the four-step paperwork. This owns the *journey*
 * around it: which screen is showing, what that screen may save, and what it says when it
 * cannot.
 *
 * ### The six decisions
 *
 *   1. **The server says where to be; the app only says where the person is reading.** [load]
 *      asks for the state and opens the screen that edits the first unfinished checklist item.
 *      [forward]/[back] move through the *screens*, which is a human act, and never change what
 *      the server thinks is done.
 *   2. **A screen saves one thing, and only its own thing.** [saveProfile] is called by the
 *      profile screens; the pin screen calls [savePin]. A screen that saved the whole form would
 *      need the whole form to be valid, which on screen 7 it is not.
 *   3. **The refusal is the server's sentence.** Every `ApiError.Refused` is put on the state
 *      verbatim — "Still to do: when you are open." is what the SQL raised, and a client-side
 *      rewrite is a second copy of a rule.
 *   4. **A save that fails offline is kept on the screen.** [message] says so, the field keeps
 *      its value, and pressing save again retries the same value. Losing a typed shop name to a
 *      tunnel is the failure this exists to prevent.
 *   5. **The cash gate is *not* part of onboarding and is loaded with it anyway.** A rider who
 *      owes cash sees the fixed screen the moment the app opens, because that is the one screen
 *      the brief says cannot be dismissed.
 *   6. **`previewPin` is debounced by the screen, not here.** This view model accepts a call per
 *      marker position; throttling a map drag is the screen's business and a coroutine here
 *      would be a second, competing debounce.
 */
enum class FlowPhase { LOADING, READY, SAVING, SUBMITTING, SUBMITTED, BLOCKED, FAILED }

data class RiderFlowState(
    val phase: FlowPhase = FlowPhase.LOADING,
    val flow: OnboardingFlow? = null,
    /** The raw server state, kept so the summary screen can render the checklist. */
    val state: OnboardingStateView = OnboardingStateView(),
    /** The field values this screen is holding, before they are saved. */
    val displayName: String = "",
    val legalName: String = "",
    val phone: String = "",
    val email: String = "",
    val vehicle: String = "motorbike",
    val area: String = "",
    val radiusKm: Float = 8f,
    val hoursPerWeek: Int = 20,
    val payoutMethod: String = "bkash",
    val payoutName: String = "",
    val payoutNumber: String = "",
    val address: String = "",
    val pin: PinPreviewDto? = null,
    val agreementAccepted: Boolean = false,
    val cash: CashGateDto? = null,
    val message: String? = null,
) {
    val step get() = flow?.current

    val title: String get() = step?.title ?: "Getting ready"

    val subtitle: String get() = step?.subtitle ?: ""

    val percent: Int get() = flow?.percent ?: 0

    val screenLabel: String get() = flow?.screenLabel ?: ""

    val nextLabel: String get() = flow?.nextLabel ?: "Next"

    val backLabel: String? get() = flow?.backLabel

    val busy: Boolean
        get() = phase == FlowPhase.LOADING || phase == FlowPhase.SAVING || phase == FlowPhase.SUBMITTING

    /** True when the fixed cash screen must cover everything else. */
    val cashBlocked: Boolean get() = cash?.blocked == true

    val cashLine: String get() = cash?.line ?: ""

    /** What the "next" button may do on this screen: save, then move, or neither. */
    val canContinue: Boolean
        get() = when (step?.kind) {
            FlowStepKind.DOCUMENTS -> false // the document form owns its own submit
            FlowStepKind.MAP -> pin?.delivers == true
            FlowStepKind.REVIEW ->
                if (step?.satisfies?.contains("agreement") == true) agreementAccepted else true
            FlowStepKind.DONE -> flow?.canSubmit == true
            else -> true
        }

    /** The payday sentence the information screens quote, in the audience's terms. */
    val payday: String get() = PayoutCopy.dayLine(Audience.RIDER)

    val cashRule: String get() = PayoutCopy.CASH_RULE

    /** The checklist, with the one thing still missing named first. */
    val checklist: List<ChecklistItem> get() = state.steps

    val missing: ChecklistItem? get() = state.steps.firstOrNull { !it.done }

    val summaryLine: String
        get() = missing?.let { "Still to do: ${it.label.lowercase()}." }
            ?: "Everything is in. Send it when you are ready."
}

class RiderOnboardingFlowViewModel(
    private val api: RiderOnboardingFlowApiContract,
    private val scope: CoroutineScope,
) {
    private val _state = MutableStateFlow(RiderFlowState())
    val state: StateFlow<RiderFlowState> = _state.asStateFlow()

    /** Load the journey and the cash gate together: both decide what the home screen shows. */
    fun load() {
        _state.value = _state.value.copy(phase = FlowPhase.LOADING)
        scope.launch {
            val loaded = api.state()
            if (loaded is ApiResult.Err) {
                _state.value = _state.value.copy(
                    phase = FlowPhase.FAILED,
                    message = loaded.error.flowCopy(),
                )
                return@launch
            }
            val view = (loaded as ApiResult.Ok).value.toModel()
            _state.value = _state.value.copy(
                phase = FlowPhase.READY,
                state = view,
                flow = OnboardingFlow.of(Audience.RIDER, view),
                message = null,
            )
            loadCash()
        }
    }

    /** The lock screen's read. Separate so a failed gate does not blank the form. */
    fun loadCash() {
        scope.launch {
            when (val result = api.cashGate()) {
                is ApiResult.Ok -> _state.value = _state.value.copy(
                    cash = result.value,
                    phase = if (result.value.blocked) FlowPhase.BLOCKED else _state.value.phase,
                )
                is ApiResult.Err -> Unit // the gate is a convenience; a failed read must not block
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

    /** Jump to the screen that edits a checklist item, from the summary. */
    fun jumpTo(key: String) {
        val flow = _state.value.flow ?: return
        val screen = flow.screenFor(key) ?: return
        _state.value = _state.value.copy(flow = flow.copy(screen = screen), message = null)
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

    fun onVehicle(value: String) {
        _state.value = _state.value.copy(vehicle = if (value == "bicycle") "bicycle" else "motorbike")
    }

    fun onArea(value: String) {
        _state.value = _state.value.copy(area = value.take(120))
    }

    fun onRadius(km: Float) {
        _state.value = _state.value.copy(radiusKm = km.coerceIn(0.5f, 60f))
    }

    fun onHours(hours: Int) {
        _state.value = _state.value.copy(hoursPerWeek = hours.coerceIn(0, 90))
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

    fun onAddress(value: String) {
        _state.value = _state.value.copy(address = value.take(300))
    }

    /** The map moved: ask what is under the marker. */
    fun onPinPreview(lat: Double, lng: Double) {
        scope.launch {
            when (val result = api.previewPin(lat, lng)) {
                is ApiResult.Ok -> _state.value = _state.value.copy(pin = result.value)
                is ApiResult.Err -> _state.value = _state.value.copy(pin = null, message = result.error.flowCopy())
            }
        }
    }

    /** Save the screen's own facts, then move on if it worked. */
    fun saveProfile(kind: String) {
        val current = _state.value
        _state.value = current.copy(phase = FlowPhase.SAVING, message = null)
        scope.launch {
            val result = api.saveProfile(
                ProfileRequest(
                    kind = kind,
                    displayName = current.displayName.trim(),
                    legalName = current.legalName.trim(),
                    phone = current.phone.trim(),
                    email = current.email.trim(),
                    payoutMethod = current.payoutMethod,
                    payoutName = current.payoutName.trim(),
                    payoutNumber = current.payoutNumber.trim(),
                ),
            )
            afterSave(result.map { it.line })
        }
    }

    /**
     * The phone screen.
     *
     * The API level comes from the platform (`Build.VERSION.SDK_INT` at the call site); this
     * view model never reads it, so the screen is testable on a JVM and the refusal — an iOS
     * build or an old Android — is the server's sentence rather than a client-side branch.
     */
    fun saveDevice(os: Int, hasFrontCamera: Boolean) {
        _state.value = _state.value.copy(phase = FlowPhase.SAVING, message = null)
        scope.launch {
            val result = api.saveDevice(
                DeviceRequest(platform = "android", os = os, hasFrontCamera = hasFrontCamera),
            )
            afterSave(result.map { it.line })
        }
    }

    /** Save the pin the person is looking at. */
    fun savePin() {
        val current = _state.value
        val preview = current.pin
        if (preview == null) {
            _state.value = current.copy(message = "Drop the pin on the map first.")
            return
        }
        _state.value = current.copy(phase = FlowPhase.SAVING, message = null)
        scope.launch {
            val result = api.savePin(
                OnboardingPinRequest(lat = preview.lat, lng = preview.lng, address = current.address.trim()),
            )
            afterSave(result.map { it.line })
        }
    }

    fun acceptAgreement() {
        val current = _state.value
        val version = current.state.agreementVersion.ifBlank { "2026-12" }
        _state.value = current.copy(phase = FlowPhase.SAVING, message = null)
        scope.launch {
            when (val result = api.acceptAgreement(version)) {
                is ApiResult.Ok -> {
                    _state.value = _state.value.copy(
                        phase = FlowPhase.READY,
                        agreementAccepted = result.value.accepted,
                        message = null,
                    )
                    load()
                }
                is ApiResult.Err -> _state.value = _state.value.copy(
                    phase = FlowPhase.READY,
                    message = result.error.flowCopy(),
                )
            }
        }
    }

    /** The one submit: the application and its documents, together. */
    fun submit() {
        val current = _state.value
        if (current.flow?.canSubmit != true) {
            _state.value = current.copy(message = current.summaryLine)
            return
        }
        _state.value = current.copy(phase = FlowPhase.SUBMITTING, message = null)
        scope.launch {
            when (val result = api.submitFlow()) {
                is ApiResult.Ok -> {
                    _state.value = _state.value.copy(
                        phase = FlowPhase.SUBMITTED,
                        message = result.value.line,
                    )
                    load()
                }
                is ApiResult.Err -> _state.value = _state.value.copy(
                    phase = FlowPhase.READY,
                    message = result.error.flowCopy(),
                )
            }
        }
    }

    fun dismissMessage() {
        _state.value = _state.value.copy(message = null)
    }

    /**
     * What happens after a save: the journey is re-read from the server, and the app opens the
     * screen the *server* now says is next — not the one after the one that was just saved,
     * because the two can differ when a step was already done on another device.
     */
    private fun afterSave(saved: ApiResult<String>) {
        when (saved) {
            is ApiResult.Err -> _state.value = _state.value.copy(
                phase = FlowPhase.READY,
                message = saved.error.flowCopy(),
            )
            is ApiResult.Ok -> scope.launch {
                when (val reloaded = api.state()) {
                    is ApiResult.Ok -> {
                        val view = reloaded.value.toModel()
                        val flow = OnboardingFlow.of(Audience.RIDER, view)
                        // The server's stage wins: if this step was already done on another
                        // device, the journey opens where the work actually still is.
                        _state.value = _state.value.copy(
                            phase = FlowPhase.READY,
                            state = view,
                            flow = flow,
                            message = saved.value.takeIf { it.isNotBlank() },
                        )
                    }
                    is ApiResult.Err -> _state.value = _state.value.copy(
                        phase = FlowPhase.READY,
                        message = "Saved, but we could not refresh. ${reloaded.error.flowCopy()}",
                    )
                }
            }
        }
    }
}

/** A refusal, in the words a rider reads. The server's sentence wins where there is one. */
internal fun ApiError.flowCopy(): String = when (this) {
    is ApiError.Refused -> message
    is ApiError.Unauthorized -> "Your session has ended. Sign in again to continue."
    is ApiError.Offline -> "You are offline. What you typed is kept; try again in a moment."
    is ApiError.Transient -> "We could not reach Undal. Try again in a moment."
}
