package bd.info.undal.app.vendor.data

import bd.info.undal.app.net.ApiClient
import bd.info.undal.app.net.ApiError
import bd.info.undal.app.net.ApiResult
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/* --------------------------- the clock's shapes --------------------------- */

@Serializable
data class LateOrderDto(
    @SerialName("orderId") val orderId: String = "",
    @SerialName("status") val status: String = "",
    @SerialName("prepMinutes") val prepMinutes: Int = 0,
    @SerialName("minutesElapsed") val minutesElapsed: Int = 0,
    /** Positive when the promise is already broken. */
    @SerialName("minutesLate") val minutesLate: Int = 0,
    @SerialName("bumps") val bumps: Int = 0,
)

@Serializable
data class ClockLimitsDto(
    @SerialName("maxBumps") val maxBumps: Int = 3,
    @SerialName("notifyFromMinutes") val notifyFromMinutes: Int = 10,
    @SerialName("minMinutes") val minMinutes: Int = 1,
    @SerialName("maxMinutes") val maxMinutes: Int = 200,
)

/**
 * `GET /vendor/stores/:id/clock`.
 *
 * `limits` travels with the numbers on purpose: the sheet shows the cap beside the button,
 * and a cap hard-coded in Kotlin would disagree with `0194` the first time it changed.
 */
@Serializable
data class ClockView(
    @SerialName("late") val late: Int = 0,
    @SerialName("orders") val orders: List<LateOrderDto> = emptyList(),
    @SerialName("line") val line: String = "",
    @SerialName("limits") val limits: ClockLimitsDto = ClockLimitsDto(),
)

@Serializable
data class PrepBumpRequest(
    @SerialName("minutes") val minutes: Int,
    @SerialName("reason") val reason: String,
)

/**
 * What a bump answers.
 *
 * `customerNotified` is the field the sheet shows: a shop that changed the promise wants to
 * know whether the customer was told, and the threshold (`0194`'s ten minutes) is the
 * database's, not the app's.
 */
@Serializable
data class PrepBumpResult(
    @SerialName("fromMinutes") val fromMinutes: Int = 0,
    @SerialName("minutes") val minutes: Int = 0,
    @SerialName("deltaMinutes") val deltaMinutes: Int = 0,
    @SerialName("customerNotified") val customerNotified: Boolean = false,
    @SerialName("changesToday") val changesToday: Int = 0,
    @SerialName("line") val line: String = "",
)

@Serializable
data class RiderNoteView(
    @SerialName("note") val note: String = "",
    @SerialName("editable") val editable: Boolean = false,
    @SerialName("line") val line: String = "",
)

@Serializable
data class RiderNoteRequest(@SerialName("note") val note: String)

@Serializable
data class RiderNoteResult(
    @SerialName("note") val note: String = "",
    @SerialName("length") val length: Int = 0,
)

/**
 * The kitchen's clock and the rider note, as the vendor app calls them — R44, `0194`.
 *
 * A separate class from `VendorApi` because it is a separate *concern*: the console decides
 * what a shop sells, this decides what a shop has promised about time. They share an origin
 * and a session and nothing else, and putting the bump next to the menu editor is how the
 * menu editor's diff grows a time machine.
 *
 * ### The three refusals worth mapping
 *
 *   * **409 with the cap's sentence** — the kitchen has changed this time three times. The
 *     sheet shows the sentence and disables the button; a retry would be refused again.
 *   * **409 "already picked up"** — the bag left. Nothing to promise.
 *   * **400 with a reason about five characters** — refused before the round trip by
 *     `PrepClock.validate`, so seeing it here means a caller bypassed the sheet.
 *
 * Everything else — offline, expired session — comes back as `ApiResult.Err` and the
 * ViewModel decides what a shop is told.
 */
class VendorClockApi(private val core: ApiClient) {

    suspend fun clock(storeId: String): ApiResult<ClockView> =
        core.get("/v1/vendor/stores/$storeId/clock")

    /**
     * Move the promise.
     *
     * Sends the whole request body even when only the reason changed, because the route is a
     * `PATCH` over a value (`{minutes, reason}`) rather than a delta: a delta would be a
     * second way to reach the same number, and two ways to reach a number is two ways to
     * disagree about it.
     */
    suspend fun bumpPrep(orderId: String, minutes: Int, reason: String): ApiResult<PrepBumpResult> =
        core.patch("/v1/vendor/orders/$orderId/prep", PrepBumpRequest(minutes = minutes, reason = reason))

    suspend fun riderNote(orderId: String): ApiResult<RiderNoteView> =
        core.get("/v1/orders/$orderId/rider-note")

    suspend fun setRiderNote(orderId: String, note: String): ApiResult<RiderNoteResult> =
        core.put("/v1/orders/$orderId/rider-note", RiderNoteRequest(note = note))
}

/**
 * The one sentence a failed bump produces.
 *
 * Kept here rather than in the ViewModel so the board and the sheet agree: a cook who taps
 * *+10 minutes* from the board and from the order card must be told the same thing about the
 * same refusal.
 */
fun describeBumpFailure(error: ApiError): String = when (error) {
    is ApiError.Offline -> "No connection. The customer still has the old time."
    is ApiError.Refused -> error.message.ifBlank { "That change was refused." }
    is ApiError.Unauthorized -> "Your session expired. Sign in again."
    is ApiError.Transient -> "The server is busy. The time has not changed."
}

/**
 * The bump's confirmation, when the server sent no sentence of its own.
 *
 * `PrepBumpResult.line` is authoritative — it is built by the same function that wrote the
 * change. This fallback exists for the rollout case where an older Worker answered without
 * one, and it says the two facts a shop needs: the new promise, and whether anyone was told.
 */
fun bumpConfirmationFor(result: PrepBumpResult): String {
    if (result.line.isNotBlank()) return result.line
    val direction = if (result.deltaMinutes >= 0) "more" else "fewer"
    val told = if (result.customerNotified) " The customer has been told." else ""
    return "The kitchen needs ${kotlin.math.abs(result.deltaMinutes)} $direction minutes — " +
        "${result.minutes} in total.$told"
}
