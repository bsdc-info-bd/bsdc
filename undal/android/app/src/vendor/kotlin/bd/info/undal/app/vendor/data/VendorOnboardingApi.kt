package bd.info.undal.app.vendor.data

import bd.info.undal.app.core.ApplicationKind
import bd.info.undal.app.core.DocumentField
import bd.info.undal.app.net.ApiClient
import bd.info.undal.app.net.ApiResult
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/**
 * The vendor half of onboarding — R44f, `0198`.
 *
 * Two of the ten routes, because a shop has no vehicle and no shift plan: it needs to save a
 * draft and to send it. The status read is shared with the rider's client — `GET /onboarding`
 * answers for whoever is signed in — so this class composes rather than duplicates.
 *
 * The reason this file exists at all: the vendor app's KYC card has said "Not submitted yet"
 * since R12 with nothing behind it, because `POST /vendor/kyc` was never called by anything.
 * A `submitVendor` that is actually wired is the whole fix.
 */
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
    suspend fun status(): ApiResult<bd.info.undal.app.rider.data.OnboardingDto>
    suspend fun requirements(kind: ApplicationKind): ApiResult<bd.info.undal.app.rider.data.RequirementDto>
    suspend fun saveDraft(
        kind: ApplicationKind,
        documents: Map<DocumentField, String>,
        note: String = "",
    ): ApiResult<bd.info.undal.app.rider.data.DraftSaved>
    /** The vendor's one write: send the paperwork. */
    suspend fun submitVendor(): ApiResult<VendorSubmitted>
}

class VendorOnboardingApi(private val core: ApiClient) : VendorOnboardingApiContract {

    override suspend fun status(): ApiResult<bd.info.undal.app.rider.data.OnboardingDto> =
        core.get("/v1/onboarding")

    override suspend fun requirements(
        kind: ApplicationKind,
    ): ApiResult<bd.info.undal.app.rider.data.RequirementDto> =
        core.get("/v1/onboarding/requirements?kind=${kind.wire}")

    override suspend fun saveDraft(
        kind: ApplicationKind,
        documents: Map<DocumentField, String>,
        note: String,
    ): ApiResult<bd.info.undal.app.rider.data.DraftSaved> = core.put(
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
