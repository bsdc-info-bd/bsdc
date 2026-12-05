package bd.info.undal.app.customer.invite

import bd.info.undal.app.core.ReferralCard
import bd.info.undal.app.customer.data.CustomerApiContract
import bd.info.undal.app.net.ApiError
import bd.info.undal.app.net.ApiResult
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/**
 * The invitation screen — R44, `0193`.
 *
 * ### Three decisions
 *
 *  1. **The card, the pending list and the streak load together but fail apart.** A customer
 *     with no network still sees the code they were last shown, because the code does not
 *     change; only the campaign does. Losing the card because the *streak* request timed out
 *     would be the app failing at the one thing the screen is for.
 *  2. **A held invitation is not an error.** `underReview` renders as a notice with the
 *     server's own sentence, and the redeem field stays filled so the customer can show
 *     support what they typed.
 *  3. **The share text is the server's, when the server sent one.** The `:core` fallback
 *     exists for the offline case and for tests; it must not win over a live campaign,
 *     because a share line that promises ৳100 after the campaign moved to ৳75 is a promise the
 *     platform then breaks in front of the customer's friend.
 */
enum class InvitePhase { IDLE, LOADING, READY, REDEEMING, REDEEMED, FAILED }

data class InviteUiState(
    val phase: InvitePhase = InvitePhase.IDLE,
    val code: String = "",
    val terms: ReferralCard.Terms = ReferralCard.Terms.NONE,
    val cap: Int = 0,
    val used: Int = 0,
    val paid: Int = 0,
    val pending: Int = 0,
    val remaining: Int = 0,
    val earnedPoisha: Int = 0,
    /** The server's cap line, falling back to `:core`'s wording. */
    val serverLine: String = "",
    /** The server's share sentence, or empty to use the `:core` one. */
    val serverShareLine: String = "",
    val invitations: List<PendingInvitationDto> = emptyList(),
    val remindersDue: Int = 0,
    val streakWeeks: Int = 0,
    val longestWeeks: Int = 0,
    val orderedThisWeek: Boolean = false,
    val streakLine: String = "",
    /** The field the customer types somebody else's code into. */
    val codeInput: String = "",
    val message: String? = null,
    /** True once the redemption came back held for review: a notice, not a failure. */
    val underReview: Boolean = false,
) {
    val headline: String get() = ReferralCard.headline(terms)

    val rewardLine: String get() = ReferralCard.rewardLine(terms)

    val capLine: String get() = serverLine.ifBlank { ReferralCard.capLine(remaining, cap) }

    val canShare: Boolean get() = ReferralCard.canShare(terms, remaining)

    val shareText: String
        get() = serverShareLine.ifBlank { ReferralCard.shareText(code, terms) }

    /** The pending list's own sentence, built from the count when the server sent none. */
    val pendingLine: String
        get() = when {
            invitations.isEmpty() -> "Nobody is waiting on your invitation right now."
            remindersDue > 0 -> "$remindersDue friend${if (remindersDue == 1) "" else "s"} have not ordered yet — a nudge helps."
            else -> "${invitations.size} invitation${if (invitations.size == 1) "" else "s"} waiting on a first order."
        }

    val streakBadge: String
        get() = when {
            streakWeeks <= 0 -> "no streak"
            streakWeeks == 1 -> "1 week"
            else -> "$streakWeeks weeks"
        }

    val codeInputComplete: Boolean get() = ReferralCard.codeLooksComplete(codeInput)

    val busy: Boolean get() = phase == InvitePhase.LOADING || phase == InvitePhase.REDEEMING
}

class InviteViewModel(
    private val api: CustomerApiContract,
    private val scope: CoroutineScope,
) {
    private val _state = MutableStateFlow(InviteUiState())
    val state: StateFlow<InviteUiState> = _state.asStateFlow()

    /**
     * Load everything the screen shows.
     *
     * One `refresh()` per screen open is the whole polling model: a campaign changes weekly,
     * a pending invitation changes when a friend orders, and neither needs a socket.
     */
    fun refresh() {
        _state.value = _state.value.copy(phase = InvitePhase.LOADING, message = null)
        scope.launch {
            val card = api.referralCard()
            if (card is ApiResult.Ok) {
                val value = card.value
                _state.value = _state.value.copy(
                    phase = InvitePhase.READY,
                    code = value.code,
                    terms = value.terms.toCore(),
                    cap = value.cap,
                    used = value.used,
                    paid = value.paid,
                    pending = value.pending,
                    remaining = value.remaining,
                    earnedPoisha = value.earnedPoisha,
                    serverLine = value.line,
                    serverShareLine = value.shareLine,
                )
            } else if (card is ApiResult.Err) {
                _state.value = _state.value.copy(
                    phase = InvitePhase.FAILED,
                    message = describe(card.error),
                )
            }

            // The other two are best-effort: the card above is the screen.
            when (val pendingView = api.pendingInvitations()) {
                is ApiResult.Ok -> _state.value = _state.value.copy(
                    invitations = pendingView.value.invitations,
                    remindersDue = pendingView.value.remindersDue,
                )
                is ApiResult.Err -> Unit
            }

            when (val streak = api.streak()) {
                is ApiResult.Ok -> _state.value = _state.value.copy(
                    streakWeeks = streak.value.weeks,
                    longestWeeks = streak.value.longestWeeks,
                    orderedThisWeek = streak.value.thisWeek,
                    streakLine = streak.value.line,
                )
                is ApiResult.Err -> Unit
            }
        }
    }

    fun onCodeInput(raw: String) {
        _state.value = _state.value.copy(codeInput = raw, message = null, underReview = false)
    }

    /** Redeem the typed code. Refuses locally when it is not twelve characters. */
    fun redeem() {
        val current = _state.value
        if (current.busy) return
        val code = ReferralCard.normaliseCode(current.codeInput)
        if (code.isBlank()) {
            _state.value = current.copy(
                message = "An invitation code is 12 letters and numbers.",
            )
            return
        }
        _state.value = current.copy(phase = InvitePhase.REDEEMING, message = null)
        scope.launch {
            when (val result = api.redeemInvitation(code)) {
                is ApiResult.Ok -> _state.value = _state.value.copy(
                    phase = InvitePhase.REDEEMED,
                    underReview = result.value.underReview,
                    // The server's sentence is the one to show: it is written by the same
                    // function that decided the outcome, so it cannot disagree with it.
                    message = result.value.message.ifBlank {
                        if (result.value.underReview) {
                            "This invitation is under review. We will tell you either way."
                        } else {
                            "Invitation saved. The credit applies when your first order is delivered."
                        }
                    },
                )
                is ApiResult.Err -> _state.value = _state.value.copy(
                    phase = InvitePhase.READY,
                    message = describe(result.error),
                )
            }
        }
    }

    /** Copy the share text; the caller owns the clipboard because `:core` has no Android. */
    fun shareText(): String = _state.value.shareText

    fun dismissMessage() {
        _state.value = _state.value.copy(message = null)
    }

    private fun describe(error: ApiError): String = when (error) {
        is ApiError.Offline -> "No connection. Your code has not changed — try again when you have signal."
        is ApiError.Refused -> error.message.ifBlank { "That code was refused." }
        is ApiError.Unauthorized -> "Your session expired. Sign in again."
        is ApiError.Transient -> "The server is busy. Try again in a moment."
    }
}
