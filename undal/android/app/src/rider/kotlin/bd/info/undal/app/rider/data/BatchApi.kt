package bd.info.undal.app.rider.data

import bd.info.undal.app.net.ApiClient
import bd.info.undal.app.net.ApiError
import bd.info.undal.app.net.ApiResult

/**
 * R48 — the batch offer, which is the offer a rider actually wants.
 *
 * A single order pays one delivery fee. A batch pays the fees of every order in it plus the
 * bonuses, and saves the kilometres between kitchens: `savedKm` is the distance the rider does
 * *not* drive because the platform put three doors on one route instead of offering them one at
 * a time. That number is the whole argument for batching, so it travels with the offer rather
 * than being re-derived on the phone — a second implementation of the saving rule would be a
 * second place for it to be wrong.
 *
 * The Worker's `BatchOfferView` is the shape (`workers/dispatch/src/services/batch-offers.ts`),
 * minus `riderUid`: the phone already knows whose offer it is, and echoing a uid back to its
 * owner is a field that can only ever be used to compare a rider with themselves.
 */
data class BatchOfferDto(
    val batchId: String,
    val vehicle: String,
    val orderIds: List<String>,
    val totalKm: Double,
    val savedKm: Double,
    val payoutPoisha: Long,
    val expiresAt: String?,
)

/** `GET /batch/current` answers `{ offer: null }` for a rider with no batch. */
data class CurrentBatchView(val offer: BatchOfferDto?)

/**
 * `POST /batch/:id/accept` answers with the batch and its orders.
 *
 * The order ids are the reward for accepting, and they are the reason the accept response is not
 * the same shape as the single-order one: `AcceptResponse` carries a delivery address because one
 * order has one door, and a batch has three. The addresses arrive with the run sheet (R47), which
 * is opened by the same accept.
 */
data class BatchAcceptResponse(val batchId: String, val orderIds: List<String>)

data class BatchRejectRequest(val reason: String)

data class BatchRejectResponse(val ok: Boolean)

/**
 * What a rider is carrying the batch on.
 *
 * Capacity is a fact about the vehicle, not a preference: `0181`'s planning step will not put a
 * fourth order on a motorbike, and the phone keeps the same numbers so that an offer which cannot
 * fit the bag is refused *before* the rider is told they have three bags. The two lists have to
 * agree, and `run-sheet-parity.test.ts` is what holds the SQL side; this side is pinned by
 * [BatchVehicleTest] against the migration's own numbers.
 */
enum class BatchVehicle(val wire: String, val capacity: Int, val label: String, val labelBn: String) {
    Motorbike("motorbike", 3, "Motorbike", "মোটরবাইক"),
    Bicycle("bicycle", 2, "Bicycle", "সাইকেল"),

    /**
     * A vehicle this build has never heard of.
     *
     * Capacity 0 on purpose: an unknown vehicle must refuse the batch rather than guess how many
     * bags fit. Guessing high means a rider accepts three orders on a bicycle; guessing low means
     * the platform loses a batch it planned. Refusing, with a sentence that names dispatch as the
     * party to fix it, is the only answer that does not put the rider in the wrong.
     */
    Unknown("", 0, "Vehicle", "যানবাহন"),
    ;

    companion object {
        fun of(wire: String?): BatchVehicle = entries.firstOrNull { it.wire == wire } ?: Unknown
    }
}

/**
 * The three calls a batch needs, and nothing else.
 *
 * Its own interface rather than three more methods on [RiderApiContract] for the same reason
 * [RunSheetApiContract] has one: a test that drives a batch offer should not have to stub an
 * onboarding call to do it.
 */
interface BatchApiContract {
    /** The batch being offered to this rider, or null. A 404 is flattened to null. */
    suspend fun current(): ApiResult<BatchOfferDto?>

    /** Take the whole batch. All of it or none of it — the database decides, not the phone. */
    suspend fun accept(batchId: String): ApiResult<BatchAcceptResponse>

    /** Send it back to the board, with a reason. The reason is required by the Worker. */
    suspend fun reject(batchId: String, reason: String): ApiResult<BatchRejectResponse>
}

class BatchApi(private val dispatch: ApiClient) : BatchApiContract {

    /**
     * The live batch offer.
     *
     * A `404` is not an error: the Worker answers `{ offer: null }` for a rider with no batch,
     * but a proxy or an older deployment answers 404, and both mean the same thing. Flattening it
     * is the difference between "no batch right now" and a red banner on the tab a rider watches
     * for a living. Every other failure is surfaced, because "none" and "broken" are different
     * facts and a rider who cannot see offers has to know which one they are in.
     */
    override suspend fun current(): ApiResult<BatchOfferDto?> =
        when (val result = dispatch.get<CurrentBatchView>("/v1/batch/current")) {
            is ApiResult.Ok -> ApiResult.Ok(result.value.offer)
            is ApiResult.Err -> when (val error = result.error) {
                is ApiError.Refused ->
                    if (error.status == 404) ApiResult.Ok(null) else ApiResult.Err(error)
                else -> ApiResult.Err(error)
            }
        }

    /**
     * Accept the batch.
     *
     * `postEmpty`, because the Worker's accept body is `z.object({}).default({})` — an empty body
     * is the only valid one, and sending `{}` from the phone would be a second way of spelling
     * "nothing".
     */
    override suspend fun accept(batchId: String): ApiResult<BatchAcceptResponse> =
        dispatch.postEmpty<BatchAcceptResponse>("/v1/batch/$batchId/accept")

    override suspend fun reject(batchId: String, reason: String): ApiResult<BatchRejectResponse> =
        dispatch.post<BatchRejectRequest, BatchRejectResponse>(
            "/v1/batch/$batchId/reject",
            BatchRejectRequest(reason),
        )
}
