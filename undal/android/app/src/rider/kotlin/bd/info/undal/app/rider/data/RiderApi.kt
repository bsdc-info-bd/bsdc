package bd.info.undal.app.rider.data

import bd.info.undal.app.core.FareBreakdown
import bd.info.undal.app.core.Money
import bd.info.undal.app.net.ApiClient
import bd.info.undal.app.net.ApiResult
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/**
 * The rider's half of the platform, as the client sees it.
 *
 * Response 15's screens talk to two Workers — `dispatch` for offers and handovers and
 * `tracking` for the dot — and this file is the only place either URL appears. The
 * DTOs are `@Serializable` with explicit `@SerialName`s, because the wire format is
 * snake_case and Kotlin properties are not: a default-naming serializer would work
 * until the first field with an underscore, then fail at runtime in a release build
 * where nobody sees the log.
 */
/**
 * The assignment row, as `GET /offers/current` answers it.
 *
 * Dispatch returns `undal_rider_assignments` columns verbatim: the offer is about the
 * *assignment* (who, when, how far), and the store, the fare and the customer's area
 * come from the order it points at. Those four are nullable here because the row is a
 * join that may be incomplete — and a card that cannot name the shop is a card the
 * rider cannot decide on, so the UI treats a missing field as "not ready", never as
 * "free".
 */
@Serializable
data class OfferDto(
    @SerialName("id") val assignmentId: String,
    @SerialName("order_id") val orderId: String,
    @SerialName("status") val status: String = "offered",
    @SerialName("score") val score: Double = 0.0,
    @SerialName("offered_at") val offeredAt: String = "",
    /** Null (rather than absent) when the row predates the expiry column. */
    @SerialName("expires_at") val expiresAt: String? = null,
    /** Joined by dispatch when the offer was created; see the doc above. */
    @SerialName("store_name") val storeName: String = "",
    @SerialName("customer_area") val customerArea: String = "",
    @SerialName("distance_km") val distanceKm: Double = 0.0,
    @SerialName("eta_minutes") val etaMinutes: Int = 0,
    @SerialName("payout_poisha") val payoutPoisha: Long = 0,
    @SerialName("bonus_poisha") val bonusPoisha: Long = 0,
) {
    /** The payout the card shows, in integer poisha — never a `Double`. */
    val payout: Money get() = Money(payoutPoisha)
}

/**
 * The `GET /offers/current` envelope.
 *
 * Because this is what dispatch actually sends (`{ offer }`, with a null offer when
 * there is none), decoding the bare offer would have worked in a test against my own
 * DTO and failed against the Worker.
 */
@Serializable
data class CurrentOfferView(
    @SerialName("offer") val offer: OfferDto? = null,
)

/** What `POST /offers/:id/accept` answers: the order, whose status is now assigned. */
@Serializable
data class AcceptResponse(
    @SerialName("orderId") val orderId: String = "",
    @SerialName("deliveryAddress") val address: String = "",
)

@Serializable
data class RejectRequest(
    @SerialName("reason") val reason: String,
)

/**
 * `POST /offers/:id/reject` answers `{ ok, alternativeAvailable }`.
 *
 * `alternativeAvailable` is the guard's own answer and is *not* the same as "the
 * decline succeeded": it says whether the bag went straight to somebody else or the
 * platform now has an unassigned order to sweep. The rider is told neither — that is
 * dispatch's business — but it is what makes a support question answerable.
 */
@Serializable
data class RejectResponse(
    @SerialName("ok") val ok: Boolean = true,
    @SerialName("alternativeAvailable") val alternativeAvailable: Boolean = false,
)

/**
 * `POST /tracking/online` answers `{ ok, shiftId, state }` — the Postgres shift *and*
 * the D1 session state, because going online has to do both and the rider is told only
 * when both are done.
 */
@Serializable
data class ShiftResponse(
    @SerialName("ok") val ok: Boolean = true,
    @SerialName("shiftId") val shiftId: String = "",
    @SerialName("state") val state: String = "",
)

/**
 * What `POST /tracking/offline` answers: the purge result, spread.
 *
 * `purged` is what the client needs — the dot is gone from both stores — and it is
 * deliberately not `ok`, because the handler returns the purge payload directly.
 */
@Serializable
data class PurgeResponse(
    @SerialName("purged") val purged: Boolean = false,
)

/**
 * What `POST /tracking/end-shift` answers.
 *
 * A separate type from [PurgeResponse] because it carries three extra fields the shift
 * screen actually renders: the shift that closed, and the cash the rider still owes.
 * Response 22 collects that cash; this is the number shown at the moment of tapping.
 */
@Serializable
data class EndShiftResponse(
    @SerialName("purged") val purged: Boolean = false,
    @SerialName("shiftId") val shiftId: String = "",
    @SerialName("closedAt") val closedAt: String = "",
    @SerialName("codDuePoisha") val codDuePoisha: Long = 0,
)

/**
 * What the rider screens need from the platform.
 *
 * An interface rather than a concrete class because the ViewModels are where the
 * interesting bugs live (a countdown that expires twice, an accept that lands after
 * the window) and a screen's state machine must be testable without OkHttp. The real
 * implementation is [RiderApi]; the tests supply a two-line one.
 */
interface RiderApiContract {
    suspend fun offerOrNothing(): ApiResult<OfferDto?>
    suspend fun accept(assignmentId: String): ApiResult<AcceptResponse>
    suspend fun reject(assignmentId: String, reason: String): ApiResult<RejectResponse>
    suspend fun goOnline(): ApiResult<ShiftResponse>
    suspend fun goOffline(): ApiResult<PurgeResponse>
    suspend fun endShift(): ApiResult<EndShiftResponse>
}

/**
 * The client for those calls.
 *
 * Note which base URL each route uses: `dispatch` owns offers and handovers,
 * `tracking` owns presence and the dot, and a single "API_URL" would have been wrong
 * for half of them. The two origins come from `BuildConfig` via the app container.
 */
class RiderApi(
    private val dispatch: ApiClient,
    private val tracking: ApiClient,
) : RiderApiContract {
    /**
     * The live offer, if there is one.
     *
     * A `404` is the normal answer for a rider who has no offer, and it is *not* an
     * error — [offerOrNothing] flattens it, so the screen shows the "waiting" state
     * rather than a red banner. Every other failure is surfaced, because a rider who
     * cannot see offers must know the difference between "none" and "broken".
     */
    override suspend fun offerOrNothing(): ApiResult<OfferDto?> =
        when (val result = dispatch.get<CurrentOfferView>("/v1/offers/current")) {
            is ApiResult.Ok -> ApiResult.Ok(result.value.offer)
            is ApiResult.Err -> when (val error = result.error) {
                is bd.info.undal.app.net.ApiError.Refused ->
                    if (error.status == 404) ApiResult.Ok(null) else ApiResult.Err(error)
                else -> ApiResult.Err(error)
            }
        }

    override suspend fun accept(assignmentId: String): ApiResult<AcceptResponse> =
        dispatch.postEmpty<AcceptResponse>("/v1/offers/$assignmentId/accept")

    override suspend fun reject(assignmentId: String, reason: String): ApiResult<RejectResponse> =
        dispatch.post<RejectRequest, RejectResponse>(
            "/v1/offers/$assignmentId/reject",
            RejectRequest(reason),
        )

    override suspend fun goOnline(): ApiResult<ShiftResponse> =
        tracking.postEmpty<ShiftResponse>("/v1/tracking/online")

    override suspend fun goOffline(): ApiResult<PurgeResponse> =
        tracking.postEmpty<PurgeResponse>("/v1/tracking/offline")

    override suspend fun endShift(): ApiResult<EndShiftResponse> =
        tracking.postEmpty<EndShiftResponse>("/v1/tracking/end-shift")
}
