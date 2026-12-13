package bd.info.undal.app.rider.data

import bd.info.undal.app.net.ApiClient
import bd.info.undal.app.net.ApiError
import bd.info.undal.app.net.ApiResult
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/**
 * R47 — the run sheet: a batch turned into the stops a rider actually drives.
 *
 * Accepting a batch used to be the end of what the app knew. `accept_batch` returned the order
 * ids and the rider had three orders in a list with no sequence, no distance per leg and no
 * arrival time — and the platform had no answer to "where is the second leg?", which is a
 * question the customer's tracking screen and the operator's tower both ask.
 *
 * These are the six routes `0210` put behind the dispatch Worker. Three facts about them shape
 * this file:
 *
 *  1. **Opening the sheet is a POST that is safe to retry.** `open_run_sheet` returns the sheet
 *     that is already there on a second call, so the app calls it on accept and on every resume
 *     and never keeps a "did I already open it?" flag. A flag on a phone is a second copy of a
 *     fact, and a reinstall sets it back to false.
 *  2. **The server decides what may be completed.** The app renders a refusal; it does not
 *     predict one. A local guess about whether a stop can be closed is a guess that is wrong
 *     exactly when the rider is standing at the door with no signal and a cold bag.
 *  3. **A refusal carries a reason name, not just a sentence.** [ApiError.Refused.reason] is
 *     `RUN_SHEET_OUT_OF_SEQUENCE` and friends, and [RunSheetRefusal] is the switch over it. The
 *     sentence beside it is for the banner; the name is for the retry policy.
 */

/** One stop, as the Worker returns it. Field names are the Worker's camelCase, not columns. */
@Serializable
data class RunSheetLegDto(
    /** Null once the door is cancelled: a cancelled order is not a stop, so it has no number. */
    val seq: Int? = null,
    @SerialName("plannedSeq") val plannedSeq: Int = 0,
    @SerialName("orderId") val orderId: String,
    /** `pickup` is the kitchen, once for the whole batch; `dropoff` is a door. */
    val kind: String = "dropoff",
    val position: Int = 0,
    /** `pending`, `done` or `skipped`. */
    val state: String = "pending",
    @SerialName("legKm") val legKm: Double = 0.0,
    @SerialName("legMinutes") val legMinutes: Double = 0.0,
    @SerialName("arriveByMinutes") val arriveByMinutes: Double = 0.0,
    val lat: Double = 0.0,
    val lng: Double = 0.0,
    @SerialName("completedAt") val completedAt: String? = null,
    @SerialName("isNext") val isNext: Boolean = false,
) {
    val isPickup: Boolean get() = kind == "pickup"
    val isDone: Boolean get() = state == "done"
    val isSkipped: Boolean get() = state == "skipped"
}

@Serializable
data class RunSheetOpenResponse(
    val legs: List<RunSheetLegDto> = emptyList(),
    val count: Int = 0,
    val line: String = "",
)

@Serializable
data class RunSheetViewDto(
    @SerialName("batchId") val batchId: String,
    val legs: List<RunSheetLegDto> = emptyList(),
    @SerialName("stopsDone") val stopsDone: Int = 0,
    @SerialName("stopsTotal") val stopsTotal: Int = 0,
    @SerialName("stopsSkipped") val stopsSkipped: Int = 0,
    @SerialName("nextSeq") val nextSeq: Int? = null,
    val finished: Boolean = false,
    @SerialName("payoutPoisha") val payoutPoisha: Long = 0,
)

@Serializable
data class MyRunSheetResponse(
    val sheet: RunSheetViewDto? = null,
    val line: String = "",
)

@Serializable
data class LegDoneResponse(
    val seq: Int = 0,
    @SerialName("orderId") val orderId: String = "",
    val kind: String = "dropoff",
    @SerialName("completedAt") val completedAt: String = "",
    @SerialName("nextSeq") val nextSeq: Int? = null,
    val finished: Boolean = false,
    val line: String = "",
)

@Serializable
data class BatchProgressResponse(
    val progress: BatchProgressDto? = null,
    val line: String = "",
)

@Serializable
data class BatchProgressDto(
    @SerialName("stopsTotal") val stopsTotal: Int = 0,
    @SerialName("stopsDone") val stopsDone: Int = 0,
    @SerialName("stopsSkipped") val stopsSkipped: Int = 0,
    @SerialName("nextSeq") val nextSeq: Int? = null,
    val finished: Boolean = false,
    @SerialName("payoutPoisha") val payoutPoisha: Long = 0,
)

/**
 * The refusals `0210` can raise, named exactly as the database names them.
 *
 * Kept as a Kotlin enum with the wire names as [wire] rather than as string constants, so a
 * `when` over it is checked for exhaustiveness by the compiler. A refusal the server adds and
 * this enum does not know lands in [Unknown] and is rendered as the server's own sentence —
 * which is why [Unknown] carries the message rather than being an error case.
 */
enum class RunSheetRefusal(val wire: String) {
    /** That sequence is not on this sheet. */
    NoLeg("RUN_SHEET_NO_LEG"),

    /** A double tap, or a retry after a timeout. Not a failure: the stop is closed. */
    AlreadyDone("RUN_SHEET_ALREADY_DONE"),

    /** The sheet is an order, not a set. */
    OutOfSequence("RUN_SHEET_OUT_OF_SEQUENCE"),

    /** Nothing has been collected from the kitchen yet. */
    BeforePickup("RUN_SHEET_BEFORE_PICKUP"),

    /** The order is not `delivered`, so the door cannot be closed. */
    OrderNotDelivered("RUN_SHEET_ORDER_NOT_DELIVERED"),

    /** That order was cancelled; its door is not a stop any more. */
    Skipped("RUN_SHEET_SKIPPED"),

    /** The batch was never accepted, so there is no sheet. */
    NotAccepted("RUN_SHEET_NOT_ACCEPTED"),

    /** A refusal the server can raise and this build does not know by name. */
    Unknown("");

    companion object {
        fun of(reason: String?): RunSheetRefusal =
            entries.firstOrNull { it.wire == reason } ?: Unknown
    }
}

/**
 * What the run sheet needs from the network.
 *
 * Its own interface rather than six more methods on [RiderApiContract]: that one has twenty,
 * and a test that wants to drive the sheet should not have to stub an onboarding call to do it.
 */
interface RunSheetApiContract {
    /** Open the sheet for a batch this rider accepted, and return it. Safe to call again. */
    suspend fun open(batchId: String): ApiResult<RunSheetOpenResponse>

    /** The sheet this rider is driving, or null when they are not driving a batch. */
    suspend fun mine(): ApiResult<MyRunSheetResponse>

    /** Close one stop. The server decides whether it may be closed. */
    suspend fun complete(batchId: String, seq: Int): ApiResult<LegDoneResponse>

    /** How far along one batch is — what the rider's own header shows. */
    suspend fun progress(batchId: String): ApiResult<BatchProgressResponse>
}

class RunSheetApi(private val dispatch: ApiClient) : RunSheetApiContract {

    override suspend fun open(batchId: String): ApiResult<RunSheetOpenResponse> =
        dispatch.postEmpty<RunSheetOpenResponse>("/v1/batch/$batchId/sheet")

    /**
     * The rider's live sheet.
     *
     * A 404 is not an error here: the Worker answers with `{ sheet: null }` for a rider with no
     * batch, but a proxy or an older deployment answers 404, and both mean "no sheet". Flattening
     * it is the difference between an empty state that explains itself and a red banner on the
     * screen a rider looks at most.
     */
    override suspend fun mine(): ApiResult<MyRunSheetResponse> =
        when (val result = dispatch.get<MyRunSheetResponse>("/v1/me/sheet")) {
            is ApiResult.Ok -> result
            is ApiResult.Err -> when (val error = result.error) {
                is ApiError.Refused ->
                    if (error.status == 404) {
                        ApiResult.Ok(MyRunSheetResponse(sheet = null, line = error.message))
                    } else {
                        ApiResult.Err(error)
                    }
                else -> ApiResult.Err(error)
            }
        }

    override suspend fun complete(batchId: String, seq: Int): ApiResult<LegDoneResponse> =
        dispatch.postEmpty<LegDoneResponse>("/v1/batch/$batchId/sheet/$seq/done")

    override suspend fun progress(batchId: String): ApiResult<BatchProgressResponse> =
        dispatch.get<BatchProgressResponse>("/v1/batch/$batchId/progress")
}
