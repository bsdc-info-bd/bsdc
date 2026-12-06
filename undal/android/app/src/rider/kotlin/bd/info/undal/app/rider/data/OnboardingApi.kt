package bd.info.undal.app.rider.data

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
 * Onboarding, as the rider app calls it — R44f, `0198`.
 *
 * ### Why the field names are `String` on the wire and enums in the model
 *
 * A document field the server adds next quarter (a police clearance, say) must not crash an
 * installed app: [OnboardingDto.toModel] maps an unknown key to `null` and the form simply
 * does not ask for it. The alternative — a `@Serializable` enum — refuses the whole response
 * over a field the app was never going to render.
 *
 * ### Why `submitRider` is one call and not two
 *
 * A rider's application and their documents are one decision. Two calls means a failure
 * between them leaves a submitted application with no paperwork, which is exactly the state
 * `submit_rider_application` exists to make impossible.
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
data class DraftRequest(
    @SerialName("kind") val kind: String,
    /** Only the fields uploaded so far — a partial map is the normal state. */
    @SerialName("documents") val documents: Map<String, String>,
    @SerialName("note") val note: String = "",
    @SerialName("vehicle") val vehicle: String? = null,
)

@Serializable
data class DraftSaved(
    @SerialName("kind") val kind: String = "",
    @SerialName("saved") val saved: Boolean = false,
    @SerialName("have") val have: Int = 0,
    @SerialName("next") val next: NextStepDto? = null,
)

@Serializable
data class RiderApplicationRequest(
    @SerialName("vehicle") val vehicle: String,
    @SerialName("area") val area: String = "",
    @SerialName("radiusKm") val radiusKm: Double = 8.0,
    @SerialName("hoursPerWeek") val hoursPerWeek: Int = 20,
    @SerialName("zoneId") val zoneId: String? = null,
    @SerialName("ridingElsewhere") val ridingElsewhere: Boolean = false,
)

@Serializable
data class ApplicationSaved(
    @SerialName("applicationId") val applicationId: String = "",
    @SerialName("status") val status: String = "",
    @SerialName("kind") val kind: String = "",
    @SerialName("line") val line: String = "",
)

@Serializable
data class SubmittedView(
    @SerialName("submissionId") val submissionId: String = "",
    @SerialName("applicationId") val applicationId: String = "",
    @SerialName("kind") val kind: String = "",
    @SerialName("status") val status: String = "",
    @SerialName("documents") val documents: Int = 0,
    @SerialName("line") val line: String = "",
)

@Serializable
data class OnboardRequest(@SerialName("applicationId") val applicationId: String)

@Serializable
data class OnboardedView(
    @SerialName("uid") val uid: String = "",
    @SerialName("vehicle") val vehicle: String = "",
    @SerialName("radiusKm") val radiusKm: Double = 0.0,
    @SerialName("line") val line: String = "",
)

interface OnboardingApiContract {
    suspend fun status(): ApiResult<OnboardingDto>
    suspend fun requirements(kind: ApplicationKind): ApiResult<RequirementDto>
    suspend fun saveDraft(
        kind: ApplicationKind,
        documents: Map<DocumentField, String>,
        note: String = "",
    ): ApiResult<DraftSaved>
    suspend fun saveRiderApplication(
        vehicle: String,
        area: String,
        radiusKm: Double,
        hoursPerWeek: Int,
    ): ApiResult<ApplicationSaved>
    /** The one act: application plus documents. */
    suspend fun submitRider(): ApiResult<SubmittedView>
    /** The last step, once approved. */
    suspend fun onboard(applicationId: String): ApiResult<OnboardedView>
}

class OnboardingApi(private val core: ApiClient) : OnboardingApiContract {

    override suspend fun status(): ApiResult<OnboardingDto> = core.get("/v1/onboarding")

    override suspend fun requirements(kind: ApplicationKind): ApiResult<RequirementDto> =
        core.get("/v1/onboarding/requirements?kind=${kind.wire}")

    override suspend fun saveDraft(
        kind: ApplicationKind,
        documents: Map<DocumentField, String>,
        note: String,
    ): ApiResult<DraftSaved> = core.put(
        "/v1/onboarding/draft",
        DraftRequest(
            kind = kind.wire,
            // The wire keys, not the enum names: the database stores `drivingLicenseUrl`, and
            // an enum's `DRIVING_LICENSE` would be a key nothing on the server reads.
            documents = documents.entries.associate { (field, url) -> field.wire to url }
                .filterValues { it.isNotBlank() },
            note = note,
            vehicle = when (kind) {
                ApplicationKind.RIDER_MOTORBIKE -> "motorbike"
                ApplicationKind.RIDER_BICYCLE -> "bicycle"
                else -> "none"
            },
        ),
    )

    override suspend fun saveRiderApplication(
        vehicle: String,
        area: String,
        radiusKm: Double,
        hoursPerWeek: Int,
    ): ApiResult<ApplicationSaved> = core.put(
        "/v1/onboarding/rider",
        RiderApplicationRequest(
            vehicle = vehicle,
            area = area,
            radiusKm = radiusKm,
            hoursPerWeek = hoursPerWeek,
        ),
    )

    override suspend fun submitRider(): ApiResult<SubmittedView> =
        core.postEmpty("/v1/onboarding/rider/submit")

    override suspend fun onboard(applicationId: String): ApiResult<OnboardedView> =
        core.post("/v1/onboarding/onboard", OnboardRequest(applicationId))
}
