package bd.info.undal.app.rider.data

import bd.info.undal.app.core.ChecklistItem
import bd.info.undal.app.core.OnboardingStateView
import bd.info.undal.app.net.ApiClient
import bd.info.undal.app.net.ApiResult
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/**
 * The optional half of onboarding, as the rider app calls it — R45, `0201`.
 *
 * `OnboardingApi` (R44f) is the paperwork: a draft, a submission, a decision. This is every
 * small fact the twenty screens collect *before* there is paperwork — the phone, the payout
 * route, the pin, the agreement — plus the two reads the app cannot start without.
 *
 * ### Why these are separate calls and not one `POST /onboarding`
 *
 * A form that posts once at the end loses everything when the battery dies on the ninth of
 * twenty screens. Each of these is one screen's worth of state and each is saved the moment
 * that screen is finished, so an abandoned application resumes with fifteen facts instead of
 * none. The *submission* is still one act (`submitFlow`), because a half-submitted application
 * is worse than an unsubmitted one.
 *
 * ### Why every DTO has defaults
 *
 * `ignoreUnknownKeys` plus a default for every field means a server that grows a field, or
 * returns a null where a string was expected, still produces a usable screen rather than an
 * `ApiError.Refused` on a response the app could have rendered.
 */
@Serializable
data class ChecklistItemDto(
    @SerialName("key") val key: String = "",
    @SerialName("label") val label: String = "",
    @SerialName("done") val done: Boolean = false,
) {
    fun toModel(): ChecklistItem = ChecklistItem(key = key, label = label, done = done)
}

@Serializable
data class OnboardingStateDto(
    @SerialName("kind") val kind: String? = null,
    @SerialName("isVendor") val isVendor: Boolean = true,
    @SerialName("steps") val steps: List<ChecklistItemDto> = emptyList(),
    @SerialName("stage") val stage: Int = 0,
    @SerialName("stageLabel") val stageLabel: String? = null,
    @SerialName("percent") val percent: Int = 0,
    @SerialName("line") val line: String = "",
    @SerialName("agreementVersion") val agreementVersion: String = "",
    @SerialName("minApi") val minApi: Int = 26,
) {
    fun toModel(): OnboardingStateView = OnboardingStateView(
        kind = kind,
        isVendor = isVendor,
        steps = steps.map { it.toModel() },
        stage = stage,
        stageLabel = stageLabel,
        percent = percent,
        line = line,
        agreementVersion = agreementVersion,
        minApi = minApi,
    )
}

@Serializable
data class ProfileRequest(
    @SerialName("kind") val kind: String,
    @SerialName("displayName") val displayName: String = "",
    @SerialName("legalName") val legalName: String = "",
    @SerialName("phone") val phone: String = "",
    @SerialName("email") val email: String = "",
    @SerialName("cuisines") val cuisines: List<String> = emptyList(),
    @SerialName("payoutMethod") val payoutMethod: String = "bkash",
    @SerialName("payoutName") val payoutName: String = "",
    @SerialName("payoutNumber") val payoutNumber: String = "",
    @SerialName("payoutBank") val payoutBank: String = "",
    @SerialName("payoutRouting") val payoutRouting: String = "",
)

@Serializable
data class ProfileSaved(
    @SerialName("kind") val kind: String = "",
    @SerialName("phone") val phone: String = "",
    @SerialName("payoutMethod") val payoutMethod: String = "bkash",
    @SerialName("cuisines") val cuisines: Int = 0,
    @SerialName("line") val line: String = "",
)

@Serializable
data class DeviceRequest(
    @SerialName("platform") val platform: String = "android",
    @SerialName("os") val os: Int = 0,
    @SerialName("hasFrontCamera") val hasFrontCamera: Boolean = false,
)

@Serializable
data class DeviceSaved(
    @SerialName("platform") val platform: String = "android",
    @SerialName("minApi") val minApi: Int = 26,
    @SerialName("line") val line: String = "",
)

@Serializable
data class PinPreviewDto(
    @SerialName("lat") val lat: Double = 0.0,
    @SerialName("lng") val lng: Double = 0.0,
    @SerialName("zoneId") val zoneId: String? = null,
    @SerialName("zoneName") val zoneName: String? = null,
    @SerialName("delivers") val delivers: Boolean = false,
    @SerialName("nearestStoreKm") val nearestStoreKm: Double? = null,
    @SerialName("nearestStoreName") val nearestStoreName: String? = null,
    @SerialName("line") val line: String = "",
    @SerialName("saved") val saved: Boolean = false,
)

/**
 * The onboarding pin save. Named `OnboardingPinRequest` because `RiderApi` already
 * owns `PinRequest` for the delivery PIN check (`{pin}`) — two shapes with one name
 * in one package is a redeclaration, and the compiler is right to refuse it.
 */
@Serializable
data class OnboardingPinRequest(
    @SerialName("lat") val lat: Double,
    @SerialName("lng") val lng: Double,
    @SerialName("address") val address: String = "",
)

@Serializable
data class AgreementRequest(@SerialName("version") val version: String)

@Serializable
data class AgreementAccepted(
    @SerialName("version") val version: String = "",
    @SerialName("accepted") val accepted: Boolean = false,
)

@Serializable
data class FlowSubmitted(
    @SerialName("applicationId") val applicationId: String? = null,
    @SerialName("submissionId") val submissionId: String? = null,
    @SerialName("kind") val kind: String = "",
    @SerialName("status") val status: String = "",
    @SerialName("documents") val documents: Int = 0,
    @SerialName("line") val line: String = "",
)

/**
 * The cash gate, as the rider's home screen reads it.
 *
 * `blocked` is the whole point: when it is true, the app may not offer a shift and shows the
 * fixed screen instead. The number, the amount and the charge are the server's, so a change to
 * the deposit bKash number is a setting rather than a release.
 */
@Serializable
data class CashGateDto(
    @SerialName("blocked") val blocked: Boolean = false,
    @SerialName("cashPoisha") val cashPoisha: Int = 0,
    @SerialName("owedPoisha") val owedPoisha: Int = 0,
    @SerialName("shortfallPoisha") val shortfallPoisha: Int = 0,
    @SerialName("lockedShifts") val lockedShifts: Int = 0,
    @SerialName("oldestDays") val oldestDays: Int = 0,
    @SerialName("depositNumber") val depositNumber: String = "",
    @SerialName("depositMethod") val depositMethod: String = "bkash",
    @SerialName("cashOutChargeOnUsPoisha") val cashOutChargeOnUsPoisha: Int = 0,
    @SerialName("line") val line: String = "",
)

/** What the twenty screens need from the network, in one contract. */
/**
 * The cuisine catalogue, for the rider app's *explanation* screen only.
 *
 * A rider does not pick a cuisine. The rider's journey does quote what a kitchen must publish,
 * and that screen reads the same catalogue so a rider who is also a cook sees one list. It is
 * here rather than omitted because the alternative — a sentence in the app that names cuisines —
 * is copy that goes stale the first time a migration adds one.
 */
@Serializable
data class CuisineDto(
    @SerialName("slug") val slug: String = "",
    @SerialName("label") val label: String = "",
    @SerialName("labelBn") val labelBn: String = "",
    @SerialName("section") val section: String = "",
    @SerialName("sectionLabel") val sectionLabel: String = "",
    @SerialName("sort") val sort: Int = 0,
)

@Serializable
data class CuisineCatalogueDto(
    @SerialName("count") val count: Int = 0,
    @SerialName("items") val items: List<CuisineDto> = emptyList(),
    @SerialName("complete") val complete: Boolean = false,
    @SerialName("line") val line: String = "",
)

interface RiderOnboardingFlowApiContract {
    suspend fun state(): ApiResult<OnboardingStateDto>

    suspend fun check(): ApiResult<ChecklistItemDto>

    suspend fun saveProfile(request: ProfileRequest): ApiResult<ProfileSaved>

    suspend fun saveDevice(request: DeviceRequest): ApiResult<DeviceSaved>

    suspend fun previewPin(lat: Double, lng: Double): ApiResult<PinPreviewDto>

    suspend fun savePin(request: OnboardingPinRequest): ApiResult<PinPreviewDto>

    suspend fun acceptAgreement(version: String): ApiResult<AgreementAccepted>

    suspend fun submitFlow(): ApiResult<FlowSubmitted>

    suspend fun cashGate(): ApiResult<CashGateDto>

    suspend fun cuisines(search: String = ""): ApiResult<CuisineCatalogueDto>
}

class RiderOnboardingFlowApi(private val core: ApiClient) : RiderOnboardingFlowApiContract {
    override suspend fun state(): ApiResult<OnboardingStateDto> =
        core.get("/v1/onboarding/state")

    override suspend fun check(): ApiResult<ChecklistItemDto> =
        core.get("/v1/onboarding/check")

    override suspend fun saveProfile(request: ProfileRequest): ApiResult<ProfileSaved> =
        core.put("/v1/onboarding/profile", request)

    override suspend fun saveDevice(request: DeviceRequest): ApiResult<DeviceSaved> =
        core.put("/v1/onboarding/device", request)

    /**
     * The map's live preview.
     *
     * A `GET` with the coordinates in the query string, because it is a read: the marker moves
     * and the screen asks what is under it. Formatting is `%.5f` — six decimals is 11 cm, and a
     * longer number only makes the URL longer.
     */
    override suspend fun previewPin(lat: Double, lng: Double): ApiResult<PinPreviewDto> =
        core.get("/v1/onboarding/pin?lat=${fmt(lat)}&lng=${fmt(lng)}")

    override suspend fun savePin(request: OnboardingPinRequest): ApiResult<PinPreviewDto> =
        core.put("/v1/onboarding/pin", request)

    override suspend fun acceptAgreement(version: String): ApiResult<AgreementAccepted> =
        core.put("/v1/onboarding/agreement", AgreementRequest(version))

    override suspend fun submitFlow(): ApiResult<FlowSubmitted> =
        core.postEmpty("/v1/onboarding/flow/submit")

    override suspend fun cashGate(): ApiResult<CashGateDto> =
        core.get("/v1/me/cash/gate")

    override suspend fun cuisines(search: String): ApiResult<CuisineCatalogueDto> =
        core.get("/v1/onboarding/cuisines?q=${enc(search)}")

    /** A term, percent-encoded; `+` for a space is right in a query and wrong at a proxy. */
    private fun enc(value: String): String =
        java.net.URLEncoder.encode(value.trim(), "UTF-8").replace("+", "%20")

    private fun fmt(value: Double): String {
        // `String.format` is locale-sensitive; a comma decimal separator in a query string is a
        // 400 with a message about latitude, and nobody would guess why.
        val rounded = Math.round(value * 100000.0) / 100000.0
        val whole = rounded.toLong()
        val frac = Math.round((rounded - whole) * 100000.0)
        return "$whole.${frac.toString().padStart(5, '0')}"
    }
}
