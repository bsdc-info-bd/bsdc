package bd.info.undal.app.rider.remit

import bd.info.undal.app.net.ApiError
import bd.info.undal.app.net.ApiResult
import bd.info.undal.app.rider.data.RiderOnboardingFlowApiContract
import bd.info.undal.app.rider.data.RemitClaim
import bd.info.undal.app.rider.data.RiderApiContract
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/**
 * The sheet that cannot be dismissed — R45.
 *
 * Four decisions, all of them the brief's:
 *
 *   1. **The gate is read, never computed.** [refresh] asks `cash_gate`; whether the rider is
 *      blocked, how much is outstanding, and which number to send to are the server's answers. A
 *      sheet that added up its own shifts would be a second implementation of a money rule — and
 *      the one place a difference between two implementations costs somebody a day's pay.
 *   2. **Submitting is one act with one refusal.** The five facts are validated locally only to
 *      keep the button honest; the server validates them again, and its sentence wins. That is
 *      why [submit] overwrites [RemitSheet.error] with whatever came back rather than composing
 *      its own wording.
 *   3. **A refusal does not clear the form.** The selfie, the transaction id and the name stay
 *      where the rider put them: retyping a bKash id on a roadside is how a rider sends the same
 *      cash twice.
 *   4. **Approval is polled, not pushed.** The gate is re-read when the screen resumes and after a
 *      submit; there is no background timer, because a rider with the sheet open is a rider with
 *      the app in front of them, and a poll every ten seconds in a pocket is a battery complaint.
 */
/**
 * The refusals as a rider reads them.
 *
 * `ApiError.Refused` carries the server's own sentence, which is the one the database raised;
 * everything else gets a sentence about what the rider can do, because "status 502" is not
 * something anybody acts on at the side of a road.
 */
private fun ApiError.readable(): String? = when (this) {
    is ApiError.Refused -> message.takeIf { it.isNotBlank() }
    is ApiError.Unauthorized -> "Sign in again; your session has expired."
    is ApiError.Offline -> "No network. Nothing was sent; the sheet stays until it is."
    is ApiError.Transient -> "Undal did not answer. Nothing was sent; try again."
}

class RemitSheetViewModel(
    private val rider: RiderApiContract,
    private val flow: RiderOnboardingFlowApiContract,
    private val scope: CoroutineScope,
) {
    private val _state = MutableStateFlow(RemitSheet())
    val state: StateFlow<RemitSheet> = _state.asStateFlow()

    /** Read the gate and open the sheet if cash is outstanding. Safe to call on every resume. */
    fun refresh() {
        scope.launch {
            when (val result = flow.cashGate()) {
                is ApiResult.Ok -> {
                    val gate = result.value
                    val stage = when {
                        gate.blocked && gate.cashPoisha > 0 -> RemitStage.COLLECTING
                        gate.blocked -> RemitStage.AWAITING_APPROVAL
                        else -> RemitStage.NOT_DUE
                    }
                    _state.value = _state.value.copy(
                        stage = if (RemitSheet.due(gate.cashPoisha, stage)) stage else stage,
                        amountPoisha = gate.cashPoisha,
                        depositNumber = gate.depositNumber,
                        cashOutChargeOnUsPoisha = gate.cashOutChargeOnUsPoisha,
                        line = gate.line,
                        error = null,
                        errorField = null,
                    )
                }
                is ApiResult.Err -> {
                    // A gate that cannot be read is not a gate that opens: the sheet shows the
                    // refusal and stays where it was. The road is not unblocked by a 500.
                    _state.value = _state.value.copy(
                        error = result.error.readable()
                            ?: "Undal could not check your cash. Try again before you ride.",
                        errorField = null,
                    )
                }
            }
        }
    }

    /** The selfie, once it is on imgbb. The sheet stores only the URL, never the bytes. */
    fun onSelfie(url: String) {
        _state.value = _state.value.copy(selfieUrl = url, uploadingSelfie = false, error = null)
    }

    fun onSelfieStarted() {
        _state.value = _state.value.copy(uploadingSelfie = true, error = null, errorField = null)
    }

    fun onSelfieFailed(message: String) {
        _state.value = _state.value.copy(
            uploadingSelfie = false,
            error = message,
            errorField = "selfie",
        )
    }

    fun onTxid(raw: String) {
        _state.value = _state.value.copy(txid = raw.uppercase().take(24), error = null, errorField = null)
    }

    fun onSenderNumber(raw: String) {
        _state.value = _state.value.copy(senderNumber = raw.take(20), error = null, errorField = null)
    }

    fun onSenderName(raw: String) {
        _state.value = _state.value.copy(senderName = raw.take(60), error = null, errorField = null)
    }

    /**
     * Attach a screenshot that has already been uploaded.
     *
     * Silently ignores a fourth: the limit is a rule about what a dispute needs, and a toast that
     * scolds somebody for trying is worse than a button that simply stops adding.
     */
    fun onScreenshot(attachment: RemitAttachment) {
        val current = _state.value
        if (current.attachments.size >= RemitValidation.MAX_SCREENSHOTS) return
        if (current.attachments.any { it.id == attachment.id }) return
        _state.value = current.copy(
            attachments = current.attachments + attachment,
            error = null,
        )
    }

    fun removeScreenshot(id: String) {
        _state.value = _state.value.copy(attachments = _state.value.attachments.filterNot { it.id == id })
    }

    /**
     * Send the claim.
     *
     * The local blockers run first so the button's sentence matches the field's; the server's
     * refusal then replaces it, because the server validates the same five facts *and* knows
     * whether the shift is still locked.
     */
    fun submit() {
        val current = _state.value
        if (current.stage == RemitStage.SUBMITTING || current.stage == RemitStage.SUBMITTED) return

        val blocker = current.blocker
        if (blocker != null) {
            _state.value = current.copy(
                error = blocker,
                errorField = when {
                    !current.hasSelfie -> "selfie"
                    !current.hasTxid -> "txid"
                    !current.hasSenderNumber -> "senderNumber"
                    else -> "senderName"
                },
            )
            return
        }

        val txid = RemitValidation.normaliseTxid(current.txid) ?: return
        val number = RemitValidation.normalisePhone(current.senderNumber) ?: return
        val name = RemitValidation.normaliseName(current.senderName) ?: return
        val shift = current.shiftIds.firstOrNull() ?: ""

        _state.value = current.copy(stage = RemitStage.SUBMITTING, error = null, errorField = null)

        scope.launch {
            val result = rider.remitWithProof(
                RemitClaim(
                    shiftId = shift,
                    amountPoisha = current.amountPoisha.toLong(),
                    txid = txid,
                    selfieUrl = current.selfieUrl,
                    screenshotUrls = current.attachments.filter { it.uploaded }.map { it.url },
                    senderNumber = number,
                    senderName = name,
                ),
            )
            when (result) {
                is ApiResult.Ok -> {
                    // Submitted is *not* approved. The sheet says "with Undal" and stays put: the
                    // shift is still blocked until a human reads it, and pretending otherwise
                    // would send a rider to the road to be refused by dispatch.
                    _state.value = _state.value.copy(
                        stage = RemitStage.AWAITING_APPROVAL,
                        line = result.value.line,
                        error = null,
                        errorField = null,
                    )
                    refresh()
                }
                is ApiResult.Err -> {
                    _state.value = _state.value.copy(
                        stage = RemitStage.COLLECTING,
                        error = result.error.readable()
                            ?: "That did not reach Undal. Nothing was sent; try again.",
                        errorField = null,
                    )
                }
            }
        }
    }

    /** Called by the screen when the server has approved the money. The only dismissal. */
    fun markApproved() {
        _state.value = _state.value.copy(stage = RemitStage.SUBMITTED, error = null)
    }
}
