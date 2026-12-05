package bd.info.undal.app.customer.invite

import bd.info.undal.app.core.ReferralCard
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/**
 * The invitation card, as `GET /me/referral` returns it — R44, `0193`.
 *
 * Every number on this screen is the database's. The card's job is to render them, and
 * `ReferralCard` (in `:core`) is where the sentences about them live, so the same offer reads
 * the same way here, in the share sheet and on the web.
 */
@Serializable
data class ReferralTermsDto(
    @SerialName("active") val active: Boolean = false,
    @SerialName("campaignId") val campaignId: String? = null,
    @SerialName("name") val name: String? = null,
    @SerialName("inviterCreditPoisha") val inviterCreditPoisha: Int = 0,
    @SerialName("inviteeCreditPoisha") val inviteeCreditPoisha: Int = 0,
    @SerialName("perInviterCap") val perInviterCap: Int = 0,
    @SerialName("endsAt") val endsAt: String? = null,
) {
    fun toCore(): ReferralCard.Terms = ReferralCard.Terms(
        active = active,
        inviterCreditPoisha = inviterCreditPoisha,
        inviteeCreditPoisha = inviteeCreditPoisha,
        perInviterCap = perInviterCap,
        endsAt = endsAt,
    )
}

/**
 * One invitation the customer has sent.
 *
 * The API names the code and the counters; `shareLine` is the *server's* sentence, and it is
 * used as-is when present. Building a sentence twice — once in TypeScript for the web and once
 * in Kotlin for the app — is how the two start saying ৳100 and ৳50 about the same campaign.
 */
@Serializable
data class ReferralCardDto(
    @SerialName("code") val code: String = "",
    @SerialName("terms") val terms: ReferralTermsDto = ReferralTermsDto(),
    @SerialName("cap") val cap: Int = 0,
    @SerialName("used") val used: Int = 0,
    @SerialName("paid") val paid: Int = 0,
    @SerialName("pending") val pending: Int = 0,
    @SerialName("remaining") val remaining: Int = 0,
    @SerialName("earnedPoisha") val earnedPoisha: Int = 0,
    @SerialName("line") val line: String = "",
    @SerialName("shareLine") val shareLine: String = "",
)

@Serializable
data class PendingInvitationDto(
    @SerialName("inviteeName") val inviteeName: String = "your friend",
    @SerialName("status") val status: String = "pending",
    @SerialName("createdAt") val createdAt: String = "",
    @SerialName("daysWaiting") val daysWaiting: Int = 0,
    @SerialName("reminderDue") val reminderDue: Boolean = false,
)

@Serializable
data class PendingInvitationsView(
    @SerialName("invitations") val invitations: List<PendingInvitationDto> = emptyList(),
    @SerialName("count") val count: Int = 0,
    @SerialName("remindersDue") val remindersDue: Int = 0,
    @SerialName("line") val line: String = "",
)

@Serializable
data class StreakDto(
    @SerialName("weeks") val weeks: Int = 0,
    @SerialName("longestWeeks") val longestWeeks: Int = 0,
    @SerialName("thisWeek") val thisWeek: Boolean = false,
    @SerialName("orders") val orders: Int = 0,
    @SerialName("lifetimePoisha") val lifetimePoisha: Long = 0,
    @SerialName("line") val line: String = "",
)

@Serializable
data class RedeemRequest(@SerialName("code") val code: String)

/**
 * The answer to a redemption.
 *
 * `status = "void"` with `underReview = true` is a *refusal with a reason*, not an error: the
 * screen shows the reason and offers the support thread, which is more useful than "try again"
 * for an invitation that a risk check has held.
 */
@Serializable
data class RedeemResult(
    @SerialName("status") val status: String = "pending",
    @SerialName("inviteeCreditPoisha") val inviteeCreditPoisha: Int = 0,
    @SerialName("inviterCreditPoisha") val inviterCreditPoisha: Int = 0,
    @SerialName("underReview") val underReview: Boolean = false,
    @SerialName("message") val message: String = "",
)
