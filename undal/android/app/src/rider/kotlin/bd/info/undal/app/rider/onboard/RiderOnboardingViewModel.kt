package bd.info.undal.app.rider.onboard

import bd.info.undal.app.core.ApplicationKind
import bd.info.undal.app.core.DocumentField
import bd.info.undal.app.core.KycStatus
import bd.info.undal.app.core.Onboarding
import bd.info.undal.app.core.OnboardingStep
import bd.info.undal.app.core.RejectionNotice
import bd.info.undal.app.core.Requirements
import bd.info.undal.app.core.RiderPath
import bd.info.undal.app.core.UploadState
import bd.info.undal.app.net.ApiError
import bd.info.undal.app.net.ApiResult
import bd.info.undal.app.rider.data.OnboardingApiContract
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/**
 * The rider's onboarding — R44f, `0198`.
 *
 * Before this screen, a person who wanted to ride for Undal had no way to say so: an admin
 * created the rider row by hand, and the KYC table had a status nobody could change. This is
 * the four-step journey that replaces it.
 *
 * ### The five decisions
 *
 *  1. **The step is derived, never stored.** [OnboardingStep.of] computes where the applicant
 *     is from the server's state, so a resume after a crash or a reinstall lands on the right
 *     screen. A step held in `SavedStateHandle` is a step that survives a reinstall as a lie.
 *  2. **One document at a time.** The form asks for the field `kyc_next_step` named, not for
 *     four uploads at once, and a save happens after *each* upload. A rider who takes a photo,
 *     loses signal and comes back finds three of four already done.
 *  3. **An upload that has not finished cannot be submitted.** [UploadState.Uploading] blocks
 *     the send, because pressing it mid-upload produces a refusal that reads as a bug.
 *  4. **A rejection keeps the form.** The rejected fields stay filled and the reason is shown
 *     verbatim; only the flagged document is replaced. Resubmitting from an empty form is how
 *     a rider sends the same blurry photo again.
 *  5. **Approval and onboarding are two states on the screen, not one.** An approved applicant
 *     still has a button to press — "Start riding" — because the row in `undal_riders` does not
 *     exist until they do, and a screen that congratulated them while they were still unable
 *     to take an order would be the exact bug this database function set out to prevent.
 */
enum class OnboardPhase { LOADING, EDITING, SAVING, SUBMITTING, REVIEW, APPROVED, REJECTED, READY, FAILED }

data class RiderOnboardingState(
    val phase: OnboardPhase = OnboardPhase.LOADING,
    val onboarding: Onboarding = Onboarding(),
    /** What the form holds right now, including documents not yet uploaded. */
    val documents: Map<DocumentField, String> = emptyMap(),
    val uploads: Map<DocumentField, UploadState> = emptyMap(),
    /** The rider's own details, before they are saved. */
    val vehicle: String = "motorbike",
    val area: String = "",
    val radiusKm: Float = 8f,
    val hoursPerWeek: Int = 20,
    val note: String = "",
    val message: String? = null,
) {
    val step: OnboardingStep get() = OnboardingStep.of(onboarding)

    val requirements: Requirements? get() = onboarding.requirements

    /** The field the form is asking for: the first required one not yet uploaded. */
    val askingField: DocumentField?
        get() {
            val required = requirements?.required ?: return null
            return required.firstOrNull { field ->
                documents[field].isNullOrBlank() || uploads[field]?.isReady != true
            }
        }

    val percent: Int
        get() = requirements?.percent(uploads.filterValues { it.isReady }.keys) ?: 0

    val missing: Int
        get() = requirements?.missingCount(uploads.filterValues { it.isReady }.keys) ?: 0

    /** The progress sentence: "2 of 4 documents · next: the tax token". */
    val progressLine: String
        get() {
            val requirement = requirements ?: return ""
            val done = requirement.required.count { uploads[it]?.isReady == true }
            val next = askingField ?: return "$done of ${requirement.required.size} documents. Ready to send."
            return "$done of ${requirement.required.size} documents · next: ${next.label}"
        }

    /** Whether sending is allowed, and why not when it is not. */
    val canSubmit: Boolean
        get() = onboarding.canSubmit(uploads.filterValues { it is UploadState.Done }.keys) &&
            uploads.values.none { it is UploadState.Uploading } &&
            onboarding.application != null &&
            phase != OnboardPhase.SUBMITTING

    val submitLabel: String
        get() = when {
            phase == OnboardPhase.SUBMITTING -> "Sending…"
            phase == OnboardPhase.REJECTED -> "Send again"
            else -> "Send for review"
        }

    /** The rejection, when there is one to show. */
    val rejection: RejectionNotice?
        get() = if (onboarding.kycStatus == KycStatus.REJECTED) {
            RejectionNotice(
                reason = onboarding.kycReason.ifBlank { "The documents could not be verified." },
                kind = requirements?.kind,
            )
        } else {
            null
        }

    /** The banner in every phase: the server's own sentence, which knows the blocking fact. */
    val statusLine: String
        get() = onboarding.nextLine

    val title: String
        get() = when (step) {
            OnboardingStep.START -> "Ride with Undal"
            OnboardingStep.DETAILS -> "Your details"
            OnboardingStep.DOCUMENTS -> "Your documents"
            OnboardingStep.REVIEW -> "With us"
            OnboardingStep.DONE -> "You are ready"
        }

    val busy: Boolean
        get() = phase == OnboardPhase.LOADING ||
            phase == OnboardPhase.SAVING ||
            phase == OnboardPhase.SUBMITTING

    /** Every row the document list renders, with its state, so the screen has no logic. */
    val documentRows: List<DocumentRow>
        get() {
            val requirement = requirements ?: return emptyList()
            return (requirement.required.map { it to true } + requirement.optional.map { it to false })
                .map { (field, required) ->
                    val upload = uploads[field] ?: UploadState.Empty
                    DocumentRow(
                        field = field,
                        required = required,
                        state = upload,
                        asking = askingField == field,
                    )
                }
        }

    data class DocumentRow(
        val field: DocumentField,
        val required: Boolean,
        val state: UploadState,
        val asking: Boolean,
    ) {
        val label: String get() = this.field.label

        /** What the row's second line says, in each of the four upload states. */
        val detail: String
            get() = when (val current = state) {
                is UploadState.Empty -> if (asking) "Tap to take a photo or choose a file" else ""
                is UploadState.Uploading -> "Uploading… ${current.progress}%"
                is UploadState.Done -> "Uploaded"
                is UploadState.Failed -> current.message
            }

        val done: Boolean get() = state is UploadState.Done
    }
}

class RiderOnboardingViewModel(
    private val api: OnboardingApiContract,
    private val scope: CoroutineScope,
) {
    private val _state = MutableStateFlow(RiderOnboardingState())
    val state: StateFlow<RiderOnboardingState> = _state.asStateFlow()

    /**
     * Load, and reconcile the form with what the server holds.
     *
     * Reconciliation rather than replacement: a draft the rider has typed into a form that is
     * reloading must not be wiped by a response that predates the typing. The server's
     * documents win only for fields the form does not hold yet.
     */
    fun load() {
        _state.value = _state.value.copy(phase = OnboardPhase.LOADING)
        scope.launch {
            when (val result = api.status()) {
                is ApiResult.Ok -> {
                    val model = result.value.toModel()
                    val merged = _state.value.documents + serverDocuments(result.value)
                    _state.value = _state.value.copy(
                        phase = phaseFor(model),
                        onboarding = model,
                        documents = merged,
                        uploads = merged.mapValues { (_, url) ->
                            if (url.isBlank()) UploadState.Empty else UploadState.Done(url)
                        },
                        vehicle = model.application?.vehicle ?: _state.value.vehicle,
                        area = model.application?.area ?: _state.value.area,
                        radiusKm = (model.application?.radiusKm ?: _state.value.radiusKm.toDouble())
                            .toFloat(),
                        hoursPerWeek = model.application?.hoursPerWeek ?: _state.value.hoursPerWeek,
                    )
                }
                is ApiResult.Err -> _state.value = _state.value.copy(
                    phase = OnboardPhase.FAILED,
                    message = result.error.onboardingCopy(),
                )
            }
        }
    }

    /**
     * The questions the start screen asks, saved before the documents.
     *
     * Not a step that can be skipped: the document *kind* depends on the vehicle, and the SQL
     * refuses a bicycle document set submitted against a motorbike application. Asking here is
     * the only place the two can be kept in step.
     */
    fun saveDetails() {
        val current = _state.value
        if (current.area.isBlank()) {
            _state.value = current.copy(message = "Tell us the area you will ride in.")
            return
        }
        _state.value = current.copy(phase = OnboardPhase.SAVING, message = null)
        scope.launch {
            when (
                val result = api.saveRiderApplication(
                    vehicle = current.vehicle,
                    area = current.area.trim(),
                    radiusKm = current.radiusKm.toDouble(),
                    hoursPerWeek = current.hoursPerWeek,
                )
            ) {
                is ApiResult.Ok -> {
                    load()
                    _state.value = _state.value.copy(message = result.value.line)
                }
                is ApiResult.Err -> _state.value = _state.value.copy(
                    phase = OnboardPhase.EDITING,
                    message = result.error.onboardingCopy(),
                )
            }
        }
    }

    fun onVehicle(vehicle: String) {
        _state.value = _state.value.copy(vehicle = vehicle)
    }

    fun onArea(area: String) {
        _state.value = _state.value.copy(area = area.take(120))
    }

    fun onRadius(km: Float) {
        _state.value = _state.value.copy(radiusKm = km.coerceIn(RiderPath.RADIUS_MIN, RiderPath.RADIUS_MAX))
    }

    fun onHours(hours: Int) {
        _state.value = _state.value.copy(hoursPerWeek = hours.coerceIn(0, RiderPath.HOURS_MAX))
    }

    /**
     * Record an upload that finished.
     *
     * The URL comes from the platform's upload service, which already signed it against this
     * uid; this function never accepts a URL from a screen the rider typed into. The draft save
     * follows immediately: a document that is in the screen's memory and not in the database is
     * a document the next device will not have.
     */
    fun documentUploaded(field: DocumentField, url: String) {
        if (url.isBlank()) return
        _state.value = _state.value.copy(
            documents = _state.value.documents + (field to url),
            uploads = _state.value.uploads + (field to UploadState.Done(url)),
            phase = OnboardPhase.SAVING,
        )
        persistDraft()
    }

    fun documentUploading(field: DocumentField, progress: Int) {
        _state.value = _state.value.copy(
            uploads = _state.value.uploads + (field to UploadState.Uploading(progress.coerceIn(0, 100))),
        )
    }

    fun documentFailed(field: DocumentField, message: String) {
        _state.value = _state.value.copy(
            uploads = _state.value.uploads + (field to UploadState.Failed(message)),
        )
    }

    fun clearDocument(field: DocumentField) {
        _state.value = _state.value.copy(
            documents = _state.value.documents - field,
            uploads = _state.value.uploads - field,
        )
        persistDraft()
    }

    private fun persistDraft() {
        val current = _state.value
        val kind = current.requirements?.kind ?: kindOf(current.vehicle)
        scope.launch {
            val uploaded = current.documents.filterValues { it.isNotBlank() }
            when (val result = api.saveDraft(kind, uploaded, current.note)) {
                is ApiResult.Ok -> _state.value = _state.value.copy(
                    phase = OnboardPhase.EDITING,
                    // The server's next step wins over the form's own guess: it is the one the
                    // refusal will name if the rider presses send early.
                    message = result.value.next?.let { "Next: ${it.label}" },
                )
                is ApiResult.Err -> _state.value = _state.value.copy(
                    phase = OnboardPhase.EDITING,
                    message = "Saved on this device. ${result.error.onboardingCopy()}",
                )
            }
        }
    }

    /** The one submit. */
    fun submit() {
        val current = _state.value
        if (!current.canSubmit) {
            _state.value = current.copy(message = current.progressLine)
            return
        }
        _state.value = current.copy(phase = OnboardPhase.SUBMITTING, message = null)
        scope.launch {
            when (val result = api.submitRider()) {
                is ApiResult.Ok -> {
                    _state.value = _state.value.copy(
                        phase = OnboardPhase.REVIEW,
                        message = result.value.line,
                    )
                    load()
                }
                is ApiResult.Err -> _state.value = _state.value.copy(
                    phase = OnboardPhase.EDITING,
                    message = result.error.onboardingCopy(),
                )
            }
        }
    }

    /**
     * The last step: become a rider.
     *
     * Only after approval, and only from the applicant's own screen. The SQL checks both again;
     * this is the button, not the rule.
     */
    fun startRiding() {
        val application = _state.value.onboarding.application ?: return
        if (!application.approved) {
            _state.value = _state.value.copy(message = "You can start once support approves you.")
            return
        }
        scope.launch {
            when (val result = api.onboard(application.id)) {
                is ApiResult.Ok -> _state.value = _state.value.copy(
                    phase = OnboardPhase.READY,
                    message = result.value.line,
                )
                is ApiResult.Err -> _state.value = _state.value.copy(
                    message = result.error.onboardingCopy(),
                )
            }
        }
    }

    fun dismissMessage() {
        _state.value = _state.value.copy(message = null)
    }

    private fun phaseFor(model: Onboarding): OnboardPhase = when {
        model.canOnboard -> OnboardPhase.APPROVED
        model.kycStatus == KycStatus.PENDING -> OnboardPhase.REVIEW
        model.kycStatus == KycStatus.REJECTED -> OnboardPhase.REJECTED
        else -> OnboardPhase.EDITING
    }

    private fun kindOf(vehicle: String): ApplicationKind = RiderPath.kindFor(vehicle)

    private fun serverDocuments(dto: bd.info.undal.app.rider.data.OnboardingDto): Map<DocumentField, String> {
        // The response carries counts, not URLs, so the form keeps what it uploaded. A server
        // that sent nine signed URLs to a screen that only needs their presence would be
        // leaking a document link into a response body for no benefit.
        return emptyMap()
    }
}

/**
 * A refusal, in the words a rider reads.
 *
 * The server's sentence is passed through untouched: "we still need the tax token" is worth
 * more than "that didn't work", and it is the same sentence the SQL raised.
 */
internal fun ApiError.onboardingCopy(): String = when (this) {
    is ApiError.Refused -> message
    is ApiError.Unauthorized -> "Your session has ended. Sign in again to continue."
    is ApiError.Offline -> "You are offline. Your form is saved on this device."
    is ApiError.Transient -> "We could not reach Undal. Try again in a moment."
}
