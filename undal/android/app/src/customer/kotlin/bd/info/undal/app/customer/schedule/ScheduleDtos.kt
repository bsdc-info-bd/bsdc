package bd.info.undal.app.customer.schedule

import bd.info.undal.app.net.ApiClient
import bd.info.undal.app.net.ApiResult
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/**
 * Scheduling an order onto a delivery window — `POST /orders/:id/schedule`, `0184`.
 *
 * The endpoint has existed since R37 and the database has enforced its rules since then:
 * `undal.schedule_order` refuses a past slot (`22007`), a slot more than `max_schedule_days()`
 * out, and any slot on an order the kitchen has started. What was missing was the *asking*:
 * no customer screen could send `when`. This is the wire half of that; `ScheduleSlot` in
 * `:core` is the arithmetic, and `ScheduleViewModel` is the screen.
 *
 * Three shapes, and the third is the one that matters. [ScheduleAnswerDto] carries
 * `releasesAt` — the moment the kitchen must start for the promise to hold — alongside the
 * slot itself. A screen that only echoed back the customer's own request would be telling them
 * what they already knew; the release time is the platform's answer to "can you actually do it".
 */

/** The request body. `when = null` is a real instruction: back to as soon as possible. */
@Serializable
data class ScheduleRequest(
    @SerialName("when") val whenIso: String?,
)

/**
 * One order after a scheduling attempt, in the shape `lifecycle.ts` answers with.
 *
 * Deliberately *not* `OrderDto`: this endpoint answers `LifecycleOrder`, which has no items,
 * no timeline and no store name. Declaring the full order here would produce a DTO whose every
 * other field deserialised to its default and invited a screen to read a blank store name as
 * truth. The four fields below are what the confirmation actually uses.
 */
@Serializable
data class ScheduledOrderDto(
    @SerialName("id") val id: String = "",
    @SerialName("number") val number: String = "",
    @SerialName("status") val status: String = "",
    @SerialName("scheduledFor") val scheduledFor: String? = null,
)

/** What the server says a scheduling request did. */
@Serializable
data class ScheduleAnswerDto(
    @SerialName("order") val order: ScheduledOrderDto = ScheduledOrderDto(),
    /** When the kitchen must start. Null when the order is no longer scheduled. */
    @SerialName("releasesAt") val releasesAt: String? = null,
    /** Minutes from the server's clock to [releasesAt]; negative once the window is open. */
    @SerialName("minutesUntilRelease") val minutesUntilRelease: Int = 0,
)

/**
 * The one call, over whichever worker the caller hands in.
 *
 * Kept out of `TrackingDtos.kt`'s contract for no reason other than size: that interface is
 * already long, and a domain that owns one endpoint reads better with its own file, as
 * `SubstitutionDtos.kt` and `VoucherApi.kt` do.
 */
class ScheduleApi(private val core: ApiClient) {

    suspend fun schedule(orderId: String, whenIso: String?): ApiResult<ScheduleAnswerDto> =
        core.post("/v1/orders/$orderId/schedule", ScheduleRequest(whenIso))
}
