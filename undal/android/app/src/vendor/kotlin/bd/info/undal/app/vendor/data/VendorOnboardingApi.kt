package bd.info.undal.app.vendor.data

import bd.info.undal.app.core.ApplicationKind
import bd.info.undal.app.core.DocumentField
import bd.info.undal.app.core.KycStatus
import bd.info.undal.app.core.Onboarding
import bd.info.undal.app.core.Requirements
import bd.info.undal.app.core.RiderApplication
import bd.info.undal.app.net.ApiClient
import bd.info.undal.app.net.ApiResult
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/**
 * The vendor half of onboarding — R44f, `0198`.
 *
 * Two of the ten routes, because a shop has no vehicle and no shift plan: it needs to save a
 * draft and to send it. The status read is the same shape as the rider's client — `GET /onboarding`
 * answers for whoever is signed in — declared in this flavour's package because `vendor` and
 * `rider` are separate product flavours that do not share each other's source sets.
 *
 * The reason this file exists at all: the vendor app's KYC card has said "Not submitted yet"
 * since R12 with nothing behind it, because `POST /vendor/kyc` was never called by anything.
 * A `submitVendor` that is actually wired is the whole fix.
 */
@Serializable
data class NextStepDto(
    @SerialName("field") val field: String = "",
    @SerialName("label") val label: String = "",
    @SerialName("missing") val missing: Int = 0,
)

@Serializable
data class RequirementDto(
    @SerialName("kind") val kind: String = "",
    @SerialName("label") val label: String = "",
    @SerialName("required") val required: List<String> = emptyList(),
    @SerialName("optional") val optional: List<String> = emptyList(),
    @SerialName("note") val note: String = "",
) {
    fun toModel(): Requirements? {
        val kind = ApplicationKind.fromWire(this.kind) ?: return null
        return Requirements(
            kind = kind,
            label = label,
            required = required.mapNotNull(DocumentField::fromWire),
            optional = optional.mapNotNull(DocumentField::fromWire),
            note = note,
        )
    }
}

@Serializable
data class RiderApplicationDto(
    @SerialName("id") val id: String = "",
    @SerialName("vehicle") val vehicle: String = "",
    @SerialName("area") val area: String = "",
    @SerialName("radiusKm") val radiusKm: Double = 8.0,
    @SerialName("hoursPerWeek") val hoursPerWeek: Int = 20,
    @SerialName("status") val status: String = "draft",
    @SerialName("reason") val reason: String = "",
)

@Serializable
data class SubmissionDto(
    @SerialName("id") val id: String = "",
    @SerialName("kind") val kind: String = "",
    @SerialName("status") val status: String = "",
    @SerialName("reason") val reason: String = "",
    @SerialName("documents") val documents: Int = 0,
    @SerialName("submittedAt") val submittedAt: String = "",
)

@Serializable
data class DraftDto(
    @SerialName("kind") val kind: String = "",
    @SerialName("next") val next: NextStepDto? = null,
    @SerialName("have") val have: Int = 0,
    @SerialName("updatedAt") val updatedAt: String = "",
)

@Serializable
data class OnboardingDto(
    @SerialName("role") val role: String = "",
    @SerialName("canStart") val canStart: Boolean = true,
    @SerialName("canOnboard") val canOnboard: Boolean = false,
    @SerialName("line") val line: String = "",
    @SerialName("application") val application: RiderApplicationDto? = null,
    @SerialName("draft") val draft: DraftDto? = null,
    @SerialName("requirements") val requirements: RequirementDto? = null,
    @SerialName("submission") val submission: SubmissionDto? = null,
) {
    fun toModel(): Onboarding = Onboarding(
        role = role,
        application = application?.let {
            RiderApplication(
                id = it.id,
                vehicle = it.vehicle,
                area = it.area,
                radiusKm = it.radiusKm,
                hoursPerWeek = it.hoursPerWeek,
                status = it.status,
                reason = it.reason,
            )
        },
        requirements = requirements?.toModel(),
        kycStatus = KycStatus.fromWire(submission?.status),
        kycReason = submission?.reason.orEmpty(),
        documentsSubmitted = submission?.documents ?: 0,
        serverLine = line,
        canStart = canStart,
        canOnboard = canOnboard,
    )
}

@Serializable
data class DraftSaved(
    @SerialName("kind") val kind: String = "",
    @SerialName("saved") val saved: Boolean = false,
    @SerialName("have") val have: Int = 0,
    @SerialName("next") val next: NextStepDto? = null,
)

@Serializable
data class VendorDraftRequest(
    @SerialName("kind") val kind: String,
    @SerialName("documents") val documents: Map<String, String>,
    @SerialName("note") val note: String = "",
    /** `none`: a shop has no vehicle, and the column is nullable for exactly this reason. */
    @SerialName("vehicle") val vehicle: String = "none",
)

@Serializable
data class VendorSubmitted(
    @SerialName("submissionId") val submissionId: String = "",
    @SerialName("kind") val kind: String = "",
    @SerialName("status") val status: String = "",
    @SerialName("documents") val documents: Int = 0,
    @SerialName("line") val line: String = "",
)

interface VendorOnboardingApiContract {
    suspend fun status(): ApiResult<OnboardingDto>
    suspend fun requirements(kind: ApplicationKind): ApiResult<RequirementDto>
    suspend fun saveDraft(
        kind: ApplicationKind,
        documents: Map<DocumentField, String>,
        note: String = "",
    ): ApiResult<DraftSaved>
    /** The vendor's one write: send the paperwork. */
    suspend fun submitVendor(): ApiResult<VendorSubmitted>
}

class VendorOnboardingApi(private val core: ApiClient) : VendorOnboardingApiContract {

    override suspend fun status(): ApiResult<OnboardingDto> =
        core.get("/v1/onboarding")

    override suspend fun requirements(
        kind: ApplicationKind,
    ): ApiResult<RequirementDto> =
        core.get("/v1/onboarding/requirements?kind=${kind.wire}")

    override suspend fun saveDraft(
        kind: ApplicationKind,
        documents: Map<DocumentField, String>,
        note: String,
    ): ApiResult<DraftSaved> = core.put(
        "/v1/onboarding/draft",
        VendorDraftRequest(
            kind = kind.wire,
            // The wire keys, not the enum names: the column stores the field name the SQL's
            // requirement list uses, and support compares two submissions by those keys.
            documents = documents.entries.associate { (field, url) -> field.wire to url }
                .filterValues { it.isNotBlank() },
            note = note,
        ),
    )

    override suspend fun submitVendor(): ApiResult<VendorSubmitted> =
        core.postEmpty("/v1/onboarding/submit")
}
