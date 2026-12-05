package bd.info.undal.app.customer.data

import bd.info.undal.app.customer.invite.PendingInvitationsView
import bd.info.undal.app.customer.invite.RedeemRequest
import bd.info.undal.app.customer.invite.RedeemResult
import bd.info.undal.app.customer.invite.ReferralCardDto
import bd.info.undal.app.customer.invite.StreakDto
import bd.info.undal.app.net.ApiClient
import bd.info.undal.app.net.ApiResult

/**
 * The invitation programme, as the customer app calls it — R44, `0193`.
 *
 * Three reads and one write, all on `core`:
 *
 *   * `card()` — the code, the campaign, the counters and the server's share sentence.
 *   * `pending()` — who has not ordered yet, with the one reminder that is worth sending.
 *   * `streak()` — consecutive weeks, which is the loyalty surface the profile shows beside
 *     the tier badge.
 *   * `redeem(code)` — somebody else's code, at sign-up.
 *
 * Kept apart from `CustomerApi`'s shopping contract for the same reason the thread and the
 * substitutions are: a campaign change should not touch the cart's diff.
 */
class CustomerInviteApi(private val core: ApiClient) {

    suspend fun card(): ApiResult<ReferralCardDto> = core.get("/v1/me/referral")

    suspend fun pending(): ApiResult<PendingInvitationsView> =
        core.get("/v1/me/referral/pending")

    suspend fun streak(): ApiResult<StreakDto> = core.get("/v1/me/streak")

    /**
     * Redeem a code.
     *
     * The code is normalised before the call, so a customer who pastes the share line they
     * were sent gets the code and not a 400 about twelve characters. A held invitation comes
     * back as a normal 202 at the HTTP layer and a normal `Ok` here — the *screen* decides to
     * show it as a review notice, because it is not an error the customer caused.
     */
    suspend fun redeem(rawCode: String): ApiResult<RedeemResult> {
        val code = bd.info.undal.app.core.ReferralCard.normaliseCode(rawCode)
        if (code.isBlank()) {
            return ApiResult.Err(
                // A local refusal still carries the status and code a server refusal would:
                // one shape of `Refused` means the screen has one thing to read, and the code
                // is what the retry policy and the log look at. `422`/`BUSINESS_RULE` is the
                // pair the Worker answers for the same input, so the two paths agree.
                bd.info.undal.app.net.ApiError.Refused(
                    status = 422,
                    code = "BUSINESS_RULE",
                    message = "An invitation code is 12 letters and numbers.",
                ),
            )
        }
        return core.post("/v1/me/referral", RedeemRequest(code))
    }
}
