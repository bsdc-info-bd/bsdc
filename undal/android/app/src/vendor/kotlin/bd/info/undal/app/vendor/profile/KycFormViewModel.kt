package bd.info.undal.app.vendor.profile

import bd.info.undal.app.core.ApplicationKind
import bd.info.undal.app.core.DocumentField
import bd.info.undal.app.core.KycStatus
import bd.info.undal.app.core.Onboarding
import bd.info.undal.app.core.RejectionNotice
import bd.info.undal.app.core.Requirements
import bd.info.undal.app.core.UploadState
import bd.info.undal.app.core.VendorPath
import bd.info.undal.app.net.ApiError
import bd.info.undal.app.net.ApiResult
import bd.info.undal.app.vendor.data.VendorOnboardingApiContract
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/**
 * The vendor's verification form — R44f, `0198`.
 *
 * This is the screen that was *missing*, not broken: `POST /vendor/kyc` has existed since the
 * first schema, `submitKyc` has validated it since `0154`, and the vendor app had a card that
 * read "Not submitted yet" with nothing behind it. A restaurant that signed up through the
 * console could not send a trade licence, so it could not be approved, so it could not trade.
 *
 * ### Four decisions
 *
 *  1. **Restaurant or home kitchen is a choice with consequences, and it is asked first.**
 *     A home kitchen does not need a trade licence; a restaurant does. The app renders
 *     `kyc_requirements`' answer, which is why the two kinds produce two different forms from
 *     one screen.
 *  2. **The old submission is shown, even when approved.** A shop asked "is our verification
 *     still valid" gets an answer without calling support, and a rejected one sees the reason
 *     beside the form that will replace it.
 *  3. **A draft survives the app closing.** Each finished upload is saved to
 *     `/onboarding/draft` immediately; the alternative is a vendor taking four photos on a
 *     phone that then runs out of battery.
 *  4. **The submit is refused by the server, and the sentence is shown.** `submitKyc` will not
 *     let a second submission overwrite a pending one, and that refusal is exactly what a
 *     vendor needs to read rather than a spinner that never ends.
 */
enum class KycFormPhase { LOADING, EDITING, SAVING, SUBMITTING, PENDING, APPROVED, REJECTED, FAILED }

data class KycFormState(
    val phase: KycFormPhase = KycFormPhase.LOADING,
    val onboarding: Onboarding = Onboarding(),
    val kind: ApplicationKind = ApplicationKind.VENDOR_RESTAURANT,
    val documents: Map<DocumentField, String> = emptyMap(),
    val uploads: Map<DocumentField, UploadState> = emptyMap(),
    val note: String = "",
    val message: String? = null,
) {
    val requirements: Requirements? get() = onboarding.requirements

    /** The next required document, in the regulator's order. */
    val nextField: DocumentField?
        get() = requirements?.required?.firstOrNull { uploads[it]?.isReady != true }

    val percent: Int
        get() = requirements?.percent(uploads.filterValues { it is UploadState.Done }.keys) ?: 0

    val missing: Int
        get() = requirements?.missingCount(uploads.filterValues { it is UploadState.Done }.keys) ?: 0

    val headline: String
        get() = VendorPath.title(kind)

    val statusLine: String
        get() = when (phase) {
            KycFormPhase.APPROVED -> "Verified. Your documents are on file."
            KycFormPhase.PENDING -> "Under review. Most shops are decided within two working days."
            KycFormPhase.REJECTED -> "Not approved yet."
            else -> onboarding.nextLine
        }

    val rejection: RejectionNotice?
        get() = if (onboarding.kycStatus == KycStatus.REJECTED) {
            RejectionNotice(
                reason = onboarding.kycReason.ifBlank { "The documents could not be verified." },
                kind = kind,
            )
        } else {
            null
        }

    /** The approved shop sees its documents as a receipt rather than a form. */
    val readOnly: Boolean
        get() = phase == KycFormPhase.APPROVED || phase == KycFormPhase.PENDING

    val canSubmit: Boolean
        get() = !readOnly &&
            missing == 0 &&
            uploads.values.none { it is UploadState.Uploading } &&
            phase != KycFormPhase.SUBMITTING

    val submitLabel: String
        get() = when {
            phase == KycFormPhase.SUBMITTING -> "Sending…"
            onboarding.kycStatus == KycStatus.REJECTED -> "Send the corrected documents"
            else -> "Send for review"
        }

    val progressLine: String
        get() {
            val requirement = requirements ?: return "Choose what kind of kitchen you run."
            val done = requirement.required.count { uploads[it]?.isReady == true }
            if (done == requirement.required.size) {
                return "All ${requirement.required.size} documents are in. Send them when you are ready."
            }
            return "$done of ${requirement.required.size} documents · next: ${nextField?.label ?: "done"}"
        }

    val busy: Boolean
        get() = phase == KycFormPhase.LOADING ||
            phase == KycFormPhase.SAVING ||
            phase == KycFormPhase.SUBMITTING

    val rows: List<Row>
        get() {
            val requirement = requirements ?: return emptyList()
            return (requirement.required.map { it to true } + requirement.optional.map { it to false })
                .map { (field, required) ->
                    Row(
                        field = field,
                        required = required,
                        state = uploads[field] ?: UploadState.Empty,
                        asking = nextField == field,
                    )
                }
        }

    data class Row(
        val field: DocumentField,
        val required: Boolean,
        val state: UploadState,
        val asking: Boolean,
    ) {
        val label: String get() = this.field.label.replaceFirstChar { it.uppercase() }
        val done: Boolean get() = state is UploadState.Done
        val detail: String
            get() = when (val current = state) {
                is UploadState.Empty -> if (asking) "Tap to take a photo or choose a file" else ""
                is UploadState.Uploading -> "Uploading… ${current.progress}%"
                is UploadState.Done -> "Uploaded"
                is UploadState.Failed -> current.message
            }
    }
}

class KycFormViewModel(
    private val api: VendorOnboardingApiContract,
    private val scope: CoroutineScope,
    /** The vendor has one shop in practice; a branch with a second licence passes it in. */
    private val homeKitchen: Boolean = false,
) {
    private val _state = MutableStateFlow(
        KycFormState(kind = VendorPath.kindFor(homeKitchen)),
    )
    val state: StateFlow<KycFormState> = _state.asStateFlow()

    fun load() {
        _state.value = _state.value.copy(phase = KycFormPhase.LOADING)
        scope.launch {
            // The requirements are fetched for the kind the shop chose, and the status beside
            // them. A shop that has already submitted gets its status from the *status* call,
            // which is the one that knows about a pending or approved row.
            when (val status = api.status()) {
                is ApiResult.Ok -> {
                    val model = status.value.toModel()
                    val kind = model.requirements?.kind ?: _state.value.kind
                    _state.value = _state.value.copy(
                        onboarding = model,
                        kind = kind,
                        phase = when (model.kycStatus) {
                            KycStatus.APPROVED -> KycFormPhase.APPROVED
                            KycStatus.PENDING -> KycFormPhase.PENDING
                            KycStatus.REJECTED -> KycFormPhase.REJECTED
                            KycStatus.NONE -> KycFormPhase.EDITING
                        },
                    )
                    loadRequirements(kind)
                }
                is ApiResult.Err -> _state.value = _state.value.copy(
                    phase = KycFormPhase.FAILED,
                    message = status.error.onboardingCopy(),
                )
            }
        }
    }

    /** Switch between a restaurant and a home kitchen. Refused once a submission exists. */
    fun chooseKind(homeKitchen: Boolean) {
        if (_state.value.readOnly) {
            _state.value = _state.value.copy(
                message = "Your documents are already with support. Ask support to change the type.",
            )
            return
        }
        val kind = VendorPath.kindFor(homeKitchen)
        _state.value = _state.value.copy(kind = kind)
        loadRequirements(kind)
    }

    private fun loadRequirements(kind: ApplicationKind) {
        scope.launch {
            when (val result = api.requirements(kind)) {
                is ApiResult.Ok -> {
                    val model = result.value.toModel()
                    if (model != null) {
                        _state.value = _state.value.copy(
                            onboarding = _state.value.onboarding.copy(requirements = model),
                            phase = if (_state.value.readOnly) _state.value.phase else KycFormPhase.EDITING,
                        )
                    }
                }
                is ApiResult.Err -> _state.value = _state.value.copy(
                    message = result.error.onboardingCopy(),
                )
            }
        }
    }

    fun documentUploading(field: DocumentField, progress: Int) {
        _state.value = _state.value.copy(
            uploads = _state.value.uploads + (field to UploadState.Uploading(progress.coerceIn(0, 100))),
        )
    }

    /**
     * A finished upload.
     *
     * The URL is the upload service's; this screen never composes one. `assertOwnedUpload` in
     * the worker checks it against the signed path, so a URL from anywhere else would be
     * refused at submit — which is why the save follows the upload rather than replacing it.
     */
    fun documentUploaded(field: DocumentField, url: String) {
        if (url.isBlank()) return
        _state.value = _state.value.copy(
            documents = _state.value.documents + (field to url),
            uploads = _state.value.uploads + (field to UploadState.Done(url)),
            phase = KycFormPhase.SAVING,
        )
        persist()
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
        persist()
    }

    fun onNote(note: String) {
        _state.value = _state.value.copy(note = note.take(500))
    }

    private fun persist() {
        val current = _state.value
        scope.launch {
            val uploaded = current.documents.filterValues { it.isNotBlank() }
            when (val result = api.saveDraft(current.kind, uploaded, current.note)) {
                is ApiResult.Ok -> _state.value = _state.value.copy(
                    phase = KycFormPhase.EDITING,
                    message = result.value.next?.let { "Next: ${it.label}" }
                        ?: "Everything is in. Send it when you are ready.",
                )
                is ApiResult.Err -> _state.value = _state.value.copy(
                    phase = KycFormPhase.EDITING,
                    // Kept on the device and said so: a vendor whose connection dropped between
                    // two uploads needs to know the photo they took is still there.
                    message = "Kept on this device. ${result.error.onboardingCopy()}",
                )
            }
        }
    }

    fun submit() {
        if (!_state.value.canSubmit) {
            _state.value = _state.value.copy(message = _state.value.progressLine)
            return
        }
        _state.value = _state.value.copy(phase = KycFormPhase.SUBMITTING, message = null)
        scope.launch {
            when (val result = api.submitVendor()) {
                is ApiResult.Ok -> _state.value = _state.value.copy(
                    phase = KycFormPhase.PENDING,
                    message = result.value.line,
                    onboarding = _state.value.onboarding.copy(kycStatus = KycStatus.PENDING),
                )
                is ApiResult.Err -> _state.value = _state.value.copy(
                    phase = KycFormPhase.EDITING,
                    message = result.error.onboardingCopy(),
                )
            }
        }
    }

    fun dismissMessage() {
        _state.value = _state.value.copy(message = null)
    }
}

internal fun ApiError.onboardingCopy(): String = when (this) {
    is ApiError.Refused -> message
    is ApiError.Unauthorized -> "Your session has ended. Sign in again to continue."
    is ApiError.Offline -> "You are offline. Your form is saved on this device."
    is ApiError.Transient -> "We could not reach Undal. Try again in a moment."
}
