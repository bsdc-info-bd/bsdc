package bd.info.undal.app.rider.data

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

    /** R33: today's settled orders, from which the running total is summed. */
    suspend fun earnings(): ApiResult<EarningsPage>
    /** R33: the cash the rider still owes for the open shift. */
    suspend fun cod(): ApiResult<CodPage>
    /** R33: the QR pickup handshake. Refused by the server if the token is stale. */
    suspend fun verifyPickup(orderId: String, qrToken: String): ApiResult<PickupResponse>
    /** R33: a remittance, against the shift's expected cash. */
    suspend fun remit(shiftId: String, amountPoisha: Long, note: String): ApiResult<RemitResponse>
    /**
     * R45: the same claim with its five pieces of evidence.
     *
     * Separate from [remit] because they are different answers to the same question. `remit` is a
     * declaration with a note — an amount and a reason — and it is what R33's screen filed.
     * `remitWithProof` is the brief's end-of-shift hand-over: selfie, transaction id,
     * screenshots, sender number, sender name. Keeping one method with four optional strings
     * would let a call site send a claim with no selfie and compile.
     */
    suspend fun remitWithProof(claim: RemitClaim): ApiResult<RemitResponse> =
        throw UnsupportedOperationException("remitWithProof was not stubbed")

    /* R42 — proof of delivery and the bookable week. */

    /** What this order will accept as evidence, from the database's own rules. */
    suspend fun proofRules(orderId: String): ApiResult<ProofRulesDto>
    /** Is this the customer's four digits? A `false` is a second try, not an error. */
    suspend fun checkPin(orderId: String, pin: String): ApiResult<PinCheckDto>
    /** File the photo, the signature or the confirmed PIN. Idempotent on the order. */
    suspend fun recordProof(orderId: String, proof: ProofRequest): ApiResult<ProofFiledDto>
    /** The bookable week, with places left counted by the database. */
    suspend fun shifts(days: Int = 7): ApiResult<ShiftSlotsPage>
    /** Claim a place. A full slot is a `Refused` with the database's sentence. */
    suspend fun bookShift(slotId: String): ApiResult<BookingDto>
    /**
     * Deliver: file the proof, then the ledger.
     *
     * One call rather than two, because the two must not be separable: a proof filed and
     * no delivery is a photo of a bag on somebody's doorstep with the order still open,
     * and a delivery with no proof is refused by the trigger anyway. The server does both
     * in that order, and a retry is safe — the proof is idempotent.
     */
    suspend fun dropoff(orderId: String, proof: ProofRequest?): ApiResult<DropoffDto>
}

/**
 * The client for those calls.
 *
 * Note which base URL each route uses: `dispatch` owns offers and handovers,
 * `tracking` owns presence and the dot, and a single "API_URL" would have been wrong
 * for half of them. The two origins come from `BuildConfig` via the app container.
 */
class RiderApi(
    private val core: ApiClient,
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

    /**
     * The earnings page.
     *
     * `GET /v1/me/earnings` does not exist yet — the registry lists `/me/invoices`, which
     * is the *issued* Friday statement, and the running total needs the orders since then.
     * Until R39 settles the route, this call is written against the shape the screen needs
     * and answers `Refused(404)` on the real platform, which the screen renders as "no
     * earnings yet" rather than as an error. That is a deliberate, visible gap: it is
     * listed in `18-rider-app.md` §7 rather than hidden behind a stub that always succeeds.
     */
    override suspend fun earnings(): ApiResult<EarningsPage> =
        core.get<EarningsPage>("/v1/me/earnings")

    override suspend fun cod(): ApiResult<CodPage> =
        core.get<CodPage>("/v1/me/cod")

    override suspend fun verifyPickup(orderId: String, qrToken: String): ApiResult<PickupResponse> =
        dispatch.post<PickupRequest, PickupResponse>(
            "/v1/pickup/verify",
            PickupRequest(orderId = orderId, qrToken = qrToken),
        )

    override suspend fun remit(
        shiftId: String,
        amountPoisha: Long,
        note: String,
    ): ApiResult<RemitResponse> =
        core.post<RemitRequest, RemitResponse>(
            "/v1/me/cod/shifts/$shiftId/remit",
            RemitRequest(amountPoisha = amountPoisha, note = note),
        )

    /**
     * R45: the claim with its evidence, against the same shift.
     *
     * The route is `0174`'s — a reminder that the brief's screen needed no new endpoint, only a
     * client that sends the five facts the function already demanded.
     */
    override suspend fun remitWithProof(claim: RemitClaim): ApiResult<RemitResponse> =
        core.post<RemitClaim, RemitResponse>(
            "/v1/me/cod/shifts/${claim.shiftId}/remit",
            claim,
        )

    /* R42 — all five live on dispatch, beside `/pickup/verify` and `/dropoff/verify`. */

    override suspend fun proofRules(orderId: String): ApiResult<ProofRulesDto> =
        dispatch.get("/v1/delivery/$orderId/proof-rules")

    override suspend fun checkPin(orderId: String, pin: String): ApiResult<PinCheckDto> =
        dispatch.post<PinRequest, PinCheckDto>("/v1/delivery/$orderId/pin", PinRequest(pin = pin))

    override suspend fun recordProof(orderId: String, proof: ProofRequest): ApiResult<ProofFiledDto> =
        dispatch.post<ProofRequest, ProofFiledDto>("/v1/delivery/$orderId/proof", proof)

    override suspend fun shifts(days: Int): ApiResult<ShiftSlotsPage> =
        dispatch.get("/v1/shifts?days=$days")

    override suspend fun bookShift(slotId: String): ApiResult<BookingDto> =
        dispatch.postEmpty("/v1/shifts/$slotId/book")

    override suspend fun dropoff(orderId: String, proof: ProofRequest?): ApiResult<DropoffDto> =
        dispatch.post<DropoffRequest, DropoffDto>(
            "/v1/dropoff/verify",
            DropoffRequest(orderId = orderId, proof = proof),
        )
}

/* ------------------------------------------------------------------------- */
/* R33 — earnings, cash, pickup                                             */
/* ------------------------------------------------------------------------- */

/**
 * One settled order as the earnings screen lists it.
 *
 * Deliberately the same five buckets as `Earnings.OrderEarning`: the screen converts this
 * to that, and the conversion is the only place the wire names meet the domain names. The
 * defaults are zero rather than absent so a Worker that has not yet added a field cannot
 * fail a decode on a phone that has.
 */
@Serializable
data class EarningRowDto(
    @SerialName("order_id") val orderId: String,
    @SerialName("delivery_poisha") val deliveryPoisha: Long = 0,
    @SerialName("bonus_poisha") val bonusPoisha: Long = 0,
    @SerialName("small_fee_share_poisha") val smallFeeSharePoisha: Long = 0,
    @SerialName("penalty_poisha") val penaltyPoisha: Long = 0,
    @SerialName("adjustment_poisha") val adjustmentPoisha: Long = 0,
    @SerialName("settled_at") val settledAt: String = "",
)

/** `GET /v1/me/earnings`, with the period it covers stated so the screen need not guess. */
@Serializable
data class EarningsPage(
    @SerialName("rows") val rows: List<EarningRowDto> = emptyList(),
    @SerialName("period_start") val periodStart: String = "",
    @SerialName("period_end") val periodEnd: String = "",
    @SerialName("order_count") val orderCount: Int = 0,
)

/** One COD line: what was collected, on which order, and when. */
@Serializable
data class CodRowDto(
    @SerialName("order_id") val orderId: String,
    @SerialName("collected_poisha") val collectedPoisha: Long = 0,
    @SerialName("collected_at") val collectedAt: String = "",
)

/** `GET /v1/me/cod`. `shift_id` is what a remittance is submitted against. */
@Serializable
data class CodPage(
    @SerialName("shift_id") val shiftId: String = "",
    @SerialName("rows") val rows: List<CodRowDto> = emptyList(),
    @SerialName("due_poisha") val duePoisha: Long = 0,
    @SerialName("remitted_poisha") val remittedPoisha: Long = 0,
)

@Serializable
data class PickupRequest(
    @SerialName("order_id") val orderId: String,
    @SerialName("qr_token") val qrToken: String,
)

/**
 * `POST /pickup/verify`.
 *
 * `ok` false with a `reason` is the interesting case: the token was already consumed, or
 * it expired, or it belongs to another order. The screen must tell the rider which — "the
 * vendor already scanned this" and "that QR is for a different order" need different
 * actions, and both are common at a counter with a queue behind you.
 */
@Serializable
data class PickupResponse(
    @SerialName("ok") val ok: Boolean = false,
    @SerialName("reason") val reason: String = "",
    @SerialName("orderId") val orderId: String = "",
)

@Serializable
data class RemitRequest(
    @SerialName("amount_poisha") val amountPoisha: Long,
    @SerialName("note") val note: String = "",
)

@Serializable
data class RemitResponse(
    @SerialName("ok") val ok: Boolean = false,
    @SerialName("id") val id: String = "",
    @SerialName("duePoisha") val duePoisha: Long = 0,
    /** The sentence the sheet's footer shows after a refusal or an acceptance. */
    @SerialName("line") val line: String = "",
)

/**
 * R45's end-of-shift claim: an amount and the five facts that make it evidence.
 *
 * Every field is non-nullable on purpose. The server refuses a claim with no selfie or no
 * transaction id (`0174`'s `submit_remittance` says so in its own words), so a DTO with four
 * optional strings would only move the refusal from the type checker to a Friday evening.
 * `screenshotUrls` is the one exception: the brief makes the screenshots optional, and the claim
 * is still evidence without them — one photo of a face and a transaction id bKash confirms.
 */
@Serializable
data class RemitClaim(
    @SerialName("shiftId") val shiftId: String,
    @SerialName("amountPoisha") val amountPoisha: Long,
    @SerialName("bkashTxid") val txid: String,
    @SerialName("selfieUrl") val selfieUrl: String,
    @SerialName("screenshotUrls") val screenshotUrls: List<String> = emptyList(),
    @SerialName("senderNumber") val senderNumber: String,
    @SerialName("senderName") val senderName: String,
)

/* ------------------------------------------------------------------------- */
/* R42 — proof of delivery, shifts                                          */
/* ------------------------------------------------------------------------- */

/**
 * What one order accepts as evidence, as `undal.delivery_proof_rules()` answers it.
 *
 * `allowed` is a list of wire tokens (`pin`, `photo`, `signature`, `none`) rather than an
 * enum, because the server may add a fifth kind before this app ships and an unknown token
 * must be ignored rather than fail the decode of the whole response. The screen maps the
 * tokens it knows and drops the rest.
 */
@Serializable
data class ProofRulesDto(
    @SerialName("orderId") val orderId: String = "",
    @SerialName("totalPoisha") val totalPoisha: Long = 0,
    @SerialName("pinRequired") val pinRequired: Boolean = false,
    @SerialName("photoRequired") val photoRequired: Boolean = false,
    @SerialName("allowed") val allowed: List<String> = emptyList(),
)

@Serializable
data class PinRequest(
    @SerialName("pin") val pin: String,
)

@Serializable
data class PinCheckDto(
    @SerialName("ok") val ok: Boolean = false,
)

/** The body `POST /delivery/:id/proof` takes; the same shape `POST /dropoff/verify` accepts. */
@Serializable
data class ProofRequest(
    @SerialName("kind") val kind: String,
    @SerialName("photoUrl") val photoUrl: String = "",
    @SerialName("signatureUrl") val signatureUrl: String = "",
    @SerialName("pinOk") val pinOk: Boolean = false,
    @SerialName("note") val note: String = "",
)

@Serializable
data class ProofFiledDto(
    @SerialName("ok") val ok: Boolean = false,
    @SerialName("id") val id: String = "",
)

/**
 * One bookable window.
 *
 * `placesLeft` comes from the server rather than being `capacity - booked` here: the two
 * are equal today and counting in two places is how they stop being equal. The Kotlin
 * `ShiftSlots.Slot` carries the same arithmetic for the first frame, before this arrives.
 */
@Serializable
data class ShiftSlotDto(
    @SerialName("id") val id: String,
    @SerialName("zone_name") val zoneName: String = "",
    @SerialName("starts_at") val startsAt: String = "",
    @SerialName("ends_at") val endsAt: String = "",
    @SerialName("capacity") val capacity: Int = 0,
    @SerialName("booked") val booked: Int = 0,
    @SerialName("places_left") val placesLeft: Int = 0,
    @SerialName("bonus_poisha") val bonusPoisha: Long = 0,
    @SerialName("mine") val mine: Boolean = false,
)

@Serializable
data class ShiftSlotsPage(
    @SerialName("slots") val slots: List<ShiftSlotDto> = emptyList(),
)

@Serializable
data class BookingDto(
    @SerialName("ok") val ok: Boolean = false,
    @SerialName("bookingId") val bookingId: String = "",
)

/** `POST /dropoff/verify`. `proof` is optional so a cheap handover still completes. */
@Serializable
data class DropoffRequest(
    @SerialName("orderId") val orderId: String,
    @SerialName("proof") val proof: ProofRequest? = null,
)

/**
 * The three numbers the end-of-delivery screen shows.
 *
 * `codCollectedPoisha` is the one that matters to the rider at the door: it is what they
 * are now carrying for the platform, and it is added to the cash they owe at end of shift.
 */
@Serializable
data class DropoffDto(
    @SerialName("ok") val ok: Boolean = false,
    @SerialName("orderId") val orderId: String = "",
    @SerialName("status") val status: String = "",
    @SerialName("codCollectedPoisha") val codCollectedPoisha: Long = 0,
    /** `riderPaidPoisha` on the wire — the delivery fee, the bonus and the fee share. */
    @SerialName("riderPaidPoisha") val riderPaidPoisha: Long = 0,
    @SerialName("vendorNetPoisha") val vendorNetPoisha: Long = 0,
)
