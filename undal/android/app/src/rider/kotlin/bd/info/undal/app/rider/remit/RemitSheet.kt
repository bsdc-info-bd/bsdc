package bd.info.undal.app.rider.remit

import bd.info.undal.app.core.Money
import bd.info.undal.app.core.MoneyFormat

/**
 * The end-of-shift hand-over — R45.
 *
 * `RemitViewModel` (R33) is the *amount*: what the rider typed, and whether it balances. This
 * file is the **sheet that cannot be dismissed**: the brief is specific, and every clause of it
 * is a rule here rather than copy.
 *
 *   * **It appears at the end of a shift, and only when cash is outstanding.** No shift, no cash,
 *     no sheet. And no sheet means nothing blocks the road.
 *   * **It cannot be removed until it is submitted.** [RemitSheet.dismissable] is false in every
 *     phase but [RemitStage.SUBMITTED]; the back gesture, the swipe and the system close all
 *     consult it. A sheet somebody can swipe away is a sheet that is never filled in.
 *   * **It plays a tik-tik sound** until it is answered — [RemitSheet.shouldChime] says when, and
 *     the screen owns the tone so this model stays testable without an `AudioManager`.
 *   * **It is five facts, not one number.** The selfie, the transaction id, the screenshot(s) if
 *     the rider has them, the number they sent from, and the name on it. Each has a rule and a
 *     refusal, and each refusal is the sentence the field shows.
 *   * **Work is blocked until Undal approves.** That is the server's [cashGate] rule; this model
 *     reads it and says so on the sheet's own footer rather than in a dialog after the fact.
 *
 * Money is poisha throughout, and the sheet never does arithmetic the server has not already
 * done: [RemitSheet.amountPoisha] is what the ledger says was collected.
 */
enum class RemitStage {
    /** Nothing outstanding. The sheet is not shown at all. */
    NOT_DUE,

    /** Due, and being filled in. The sheet is on screen and cannot be dismissed. */
    COLLECTING,

    /** Sent. Waiting on the network; the sheet is still undismissable. */
    SUBMITTING,

    /** Undal has it, and a human has not looked yet. Undismissable: the shift stays blocked. */
    AWAITING_APPROVAL,

    /** Approved. The only stage in which the sheet closes. */
    SUBMITTED,
}

/** One screenshot the rider has attached. A URL once uploaded, a local path before that. */
data class RemitAttachment(val id: String, val url: String, val uploaded: Boolean)

/**
 * Everything the sheet holds.
 *
 * `depositNumber` and `cashOutChargeOnUsPoisha` come from the server's `cash_gate`, never from a
 * constant: the collection number is a GitHub Actions secret in production, and a number typed
 * into an APK is a number that is wrong on the day it changes.
 */
data class RemitSheet(
    val stage: RemitStage = RemitStage.NOT_DUE,
    /** What the ledger says was collected across every locked shift. */
    val amountPoisha: Int = 0,
    val shiftIds: List<String> = emptyList(),
    /** Where to send it, from `cash_gate`. */
    val depositNumber: String = "",
    /** Always zero, and printed: the brief says the cash-out charge is Undal's. */
    val cashOutChargeOnUsPoisha: Int = 0,
    val selfieUrl: String = "",
    val txid: String = "",
    val attachments: List<RemitAttachment> = emptyList(),
    val senderNumber: String = "",
    val senderName: String = "",
    /** What the server said when it refused. The field it belongs to is [errorField]. */
    val error: String? = null,
    val errorField: String? = null,
    /** The gate's own sentence: what the rider reads about the shift. */
    val line: String = "",
    /** True while a selfie is being uploaded, so the button cannot be pressed twice. */
    val uploadingSelfie: Boolean = false,
) {
    /** The sheet closes only when Undal has approved the money. */
    val dismissable: Boolean get() = stage == RemitStage.SUBMITTED

    /**
     * A chime is due while the sheet is open and waiting on the rider.
     *
     * Not while the network is working, and not while an operator is deciding: a sound every
     * second for four hours is a phone the rider turns off, which is how a lock screen stops
     * working. The tone repeats while the person is *the* one who has to act.
     */
    val shouldChime: Boolean get() = stage == RemitStage.COLLECTING

    /** A selfie is required: it is the only evidence that the money left this person's hands. */
    val hasSelfie: Boolean get() = selfieUrl.isNotBlank()

    /** A transaction id is required, and it is read back from a bKash statement. */
    val hasTxid: Boolean get() = txid.trim().length >= CXID_MIN

    val hasSenderNumber: Boolean get() = RemitValidation.normalisePhone(senderNumber) != null

    val hasSenderName: Boolean get() = senderName.trim().length >= NAME_MIN

    /**
     * Everything but the screenshots, which the brief makes optional.
     *
     * Optional is not "not asked for": the field is on the sheet, with a sentence explaining why
     * it is worth thirty seconds, because a rider who knows that a screenshot ends a dispute
     * before it starts takes one.
     */
    val complete: Boolean get() = hasSelfie && hasTxid && hasSenderNumber && hasSenderName

    /** The one reason the submit is refused, in the order the sheet collects them. */
    val blocker: String?
        get() = when {
            !hasSelfie -> "Take the selfie. It is how Undal knows the money left your hands."
            !hasTxid -> "Paste the bKash transaction id from the message bKash sent you."
            !hasSenderNumber -> "Type the number you sent from, like 01712345678."
            !hasSenderName -> "Type the name on that bKash account."
            depositNumber.isBlank() -> "Undal has not published its collection number. Call support."
            else -> null
        }

    /** "Send ৳1,850 to 01712345678", with the amount the ledger says. */
    val instruction: String
        get() = if (depositNumber.isBlank()) {
            "Undal has not published its number. Call support before you send anything."
        } else {
            "Send ${MoneyFormat.format(Money(amountPoisha.toLong()))} to $depositNumber by bKash Send Money. " +
                "Choose Send Money, not Payment: a Payment cannot be refunded and Undal cannot verify it."
        }

    /** The charge sentence, printed from the number rather than from copy. */
    val chargeLine: String
        get() = if (cashOutChargeOnUsPoisha == 0) {
            "The cash-out charge is on Undal. You send the amount you collected, to the taka."
        } else {
            "Undal pays ${MoneyFormat.format(Money(cashOutChargeOnUsPoisha.toLong()))} of the cash-out charge."
        }

    /** What the footer says, which is the difference between a lock and a punishment. */
    val lockLine: String
        get() = when (stage) {
            RemitStage.NOT_DUE -> "Nothing outstanding."
            RemitStage.COLLECTING -> "You cannot start another shift until Undal approves this."
            RemitStage.SUBMITTING -> "Sending. Do not close the app."
            RemitStage.AWAITING_APPROVAL ->
                "With Undal. Most are approved within the hour, and your shift unblocks itself."
            RemitStage.SUBMITTED -> "Approved. You can go back on the road."
        }

    /** What the button says: a verb, and never a spinner where a decision belongs. */
    val actionLabel: String
        get() = when (stage) {
            RemitStage.NOT_DUE -> "Close"
            RemitStage.COLLECTING -> "Send it to Undal"
            RemitStage.SUBMITTING -> "Sending…"
            RemitStage.AWAITING_APPROVAL -> "Waiting for Undal"
            RemitStage.SUBMITTED -> "Done"
        }

    companion object {
        /** A bKash transaction id is at least eight characters; the real ones are ten. */
        const val CXID_MIN: Int = 8

        /** A name is at least two characters; one character is a mis-tap. */
        const val NAME_MIN: Int = 2

        /** True when the sheet must be on screen: cash is outstanding and nobody approved it. */
        fun due(amountPoisha: Int, stage: RemitStage): Boolean =
            amountPoisha > 0 && stage != RemitStage.SUBMITTED
    }
}

/**
 * The three parsers the sheet needs, each with one rule.
 *
 * Kept out of the ViewModel so they can be exercised without a coroutine scope: a phone parser
 * that accepts `12345` puts a payout on the wrong number, and that is worth a test that runs in
 * microseconds.
 */
object RemitValidation {
    /**
     * A Bangladeshi mobile as `+8801XXXXXXXXX`, or null.
     *
     * The same five spellings the server's `normalise_phone` accepts — and the *same answer*,
     * because two normalisers that disagree about `8801712345678` are two normalisers that
     * disagree about which rider sent the money.
     */
    fun normalisePhone(raw: String): String? {
        var digits = raw.filter { it.isDigit() }
        if (digits.isEmpty()) return null
        if (digits.startsWith("0088")) digits = digits.substring(4)
        if (digits.startsWith("880")) digits = digits.substring(3)
        if (digits.startsWith("0")) digits = digits.substring(1)
        if (digits.length != 10 || digits.first() != '1') return null
        if (digits[1] !in "3456789") return null
        return "+880$digits"
    }

    /** A transaction id: letters and digits, no spaces, at least [RemitSheet.CXID_MIN]. */
    fun normaliseTxid(raw: String): String? {
        val cleaned = raw.trim().uppercase().filter { it.isLetterOrDigit() }
        return if (cleaned.length >= RemitSheet.CXID_MIN) cleaned else null
    }

    /** A name, trimmed and collapsed: `  Karim   Ahmed ` is `Karim Ahmed`. */
    fun normaliseName(raw: String): String? {
        val cleaned = raw.trim().split(Regex("\\s+")).filter { it.isNotEmpty() }.joinToString(" ")
        return if (cleaned.length >= RemitSheet.NAME_MIN) cleaned else null
    }

    /**
     * How many screenshots a rider may attach.
     *
     * Three, because bKash's confirmation is one screen and a bank app's receipt can be two; the
     * fourth is somebody attaching their gallery, which costs the upload and tells Undal nothing.
     */
    const val MAX_SCREENSHOTS: Int = 3
}
