package bd.info.undal.app.vendor.data

import bd.info.undal.app.core.ChecklistItem
import bd.info.undal.app.core.OnboardingStateView
import bd.info.undal.app.net.ApiClient
import bd.info.undal.app.net.ApiResult
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/**
 * The vendor's onboarding interview, as the app calls it — R45, `0201`.
 *
 * The rider's twin (`RiderOnboardingFlowApi`) with one addition that matters: the vendor's
 * week. `OnboardingApi` (R44f) already owns the paperwork, so nothing here submits documents.
 *
 * The DTOs are separate types rather than shared ones because the two apps are separate
 * binaries with separate release trains: a field the rider app adds must not be a compile error
 * in the vendor app, and the two happen to share a wire shape only because they share a server.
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
data class OnboardingDayHoursDto(
    @SerialName("weekday") val weekday: Int,
    @SerialName("opensAt") val opensAt: String,
    @SerialName("closesAt") val closesAt: String,
    @SerialName("closed") val closed: Boolean = false,
)

@Serializable
data class HoursRequest(
    @SerialName("kind") val kind: String,
    @SerialName("days") val days: List<OnboardingDayHoursDto>,
)

@Serializable
data class HoursSummaryDto(
    @SerialName("openDays") val openDays: Int = 0,
    @SerialName("hours") val hours: Double = 0.0,
    @SerialName("shortestDayHours") val shortestDayHours: Double = 0.0,
    @SerialName("minDays") val minDays: Int = 5,
    @SerialName("minHoursPerDay") val minHoursPerDay: Double = 4.0,
    @SerialName("meetsFloor") val meetsFloor: Boolean = false,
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

@Serializable
data class PinRequest(
    @SerialName("lat") val lat: Double,
    @SerialName("lng") val lng: Double,
    @SerialName("address") val address: String = "",
)

/**
 * One cuisine leaf, as the picker renders it.
 *
 * `section` groups the list and `slug` is what the server stores; the two labels exist because
 * the picker searches and displays in both languages and a Bengali vendor should not have to
 * read English to find their own food.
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

/**
 * The catalogue with its own size.
 *
 * `complete` is the server's verdict on the brief's "over 100+": a deployment whose seed did not
 * run says so on the picker's header instead of quietly offering forty options.
 */
@Serializable
data class CuisineCatalogueDto(
    @SerialName("count") val count: Int = 0,
    @SerialName("items") val items: List<CuisineDto> = emptyList(),
    @SerialName("complete") val complete: Boolean = false,
    @SerialName("line") val line: String = "",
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
    @SerialName("submissionId") val submissionId: String? = null,
    @SerialName("kind") val kind: String = "",
    @SerialName("status") val status: String = "",
    @SerialName("documents") val documents: Int = 0,
    @SerialName("line") val line: String = "",
)

@Serializable
data class StoreOpened(
    @SerialName("storeId") val storeId: String = "",
    @SerialName("status") val status: String = "pending",
    @SerialName("line") val line: String = "",
)

interface VendorOnboardingFlowApiContract {
    suspend fun state(): ApiResult<OnboardingStateDto>

    suspend fun saveProfile(request: ProfileRequest): ApiResult<ProfileSaved>

    suspend fun saveDevice(request: DeviceRequest): ApiResult<DeviceSaved>

    suspend fun saveHours(request: HoursRequest): ApiResult<HoursSummaryDto>

    suspend fun previewPin(lat: Double, lng: Double): ApiResult<PinPreviewDto>

    suspend fun savePin(request: PinRequest): ApiResult<PinPreviewDto>

    suspend fun cuisines(search: String = ""): ApiResult<CuisineCatalogueDto>

    suspend fun acceptAgreement(version: String): ApiResult<AgreementAccepted>

    suspend fun submitFlow(): ApiResult<FlowSubmitted>

    suspend fun openStore(): ApiResult<StoreOpened>
}

class VendorOnboardingFlowApi(private val core: ApiClient) : VendorOnboardingFlowApiContract {
    override suspend fun state(): ApiResult<OnboardingStateDto> =
        core.get("/v1/onboarding/state")

    override suspend fun saveProfile(request: ProfileRequest): ApiResult<ProfileSaved> =
        core.put("/v1/onboarding/profile", request)

    override suspend fun saveDevice(request: DeviceRequest): ApiResult<DeviceSaved> =
        core.put("/v1/onboarding/device", request)

    override suspend fun saveHours(request: HoursRequest): ApiResult<HoursSummaryDto> =
        core.put("/v1/onboarding/hours", request)

    override suspend fun previewPin(lat: Double, lng: Double): ApiResult<PinPreviewDto> =
        core.get("/v1/onboarding/pin?lat=${fmt(lat)}&lng=${fmt(lng)}")

    override suspend fun savePin(request: PinRequest): ApiResult<PinPreviewDto> =
        core.put("/v1/onboarding/pin", request)

    override suspend fun cuisines(search: String): ApiResult<CuisineCatalogueDto> =
        core.get("/v1/onboarding/cuisines?q=${enc(search)}")

    override suspend fun acceptAgreement(version: String): ApiResult<AgreementAccepted> =
        core.put("/v1/onboarding/agreement", AgreementRequest(version))

    override suspend fun submitFlow(): ApiResult<FlowSubmitted> =
        core.postEmpty("/v1/onboarding/flow/submit")

    override suspend fun openStore(): ApiResult<StoreOpened> =
        core.postEmpty("/v1/onboarding/store")

    /**
     * A search term, percent-encoded.
     *
     * `URLEncoder` encodes a space as `+`, which is correct in a query string and wrong as soon
     * as somebody types a Bengali word with a space in it and a proxy treats the path as the
     * thing being encoded — so the plus is put back as `%20`.
     */
    private fun enc(value: String): String =
        java.net.URLEncoder.encode(value.trim(), "UTF-8").replace("+", "%20")

    /** Five decimals, no locale: a comma in a query string is a 400 about latitude. */
    private fun fmt(value: Double): String {
        val rounded = Math.round(value * 100000.0) / 100000.0
        val whole = rounded.toLong()
        val frac = Math.round((rounded - whole) * 100000.0)
        return "$whole.${frac.toString().padStart(5, '0')}"
    }
}
