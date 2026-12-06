package bd.info.undal.app.core

/**
 * Why a rider declined — and why the *reason* is the second thing the server checks.
 *
 * §5.3: reject opens a reason list, and when no alternative rider exists the button is
 * disabled with the explanation "Another rider must be available before you can
 * decline". Two things follow that this file exists to hold:
 *
 *  1. **The reason is required.** A decline with no reason is a support ticket
 *     ("why was I not offered that again?") and an unusable signal for the dispatch
 *     ranker, which penalises a declined rider by 0.05 — a penalty that must be
 *     attributable to *something*.
 *  2. **The refusal is explained, never silent.** When the server answers
 *     `422 BUSINESS_RULE`, the screen shows the rule in words. A disabled button with
 *     no reason is the failure mode the brief is explicit about avoiding.
 */
enum class RejectReason(val code: String, val label: String, val labelBn: String) {
    TOO_FAR("too_far", "Too far", "অনেক দূরে"),
    VEHICLE("vehicle_issue", "Vehicle issue", "যানবাহন সমস্যা"),
    UNSAFE("unsafe_area", "Unsafe area", "অনিরাপদ এলাকা"),
    OTHER("other", "Another reason", "অন্য কারণ"),
    ;

    companion object {
        fun fromCode(code: String): RejectReason? = entries.firstOrNull { it.code == code }
    }
}

/**
 * The server's answer to a decline attempt, as the screen experiences it.
 *
 * Modelled as data rather than as an exception because the "refused" case is not an
 * error — it is a rule, and the screen has copy for it. `accepted` and `refused` are
 * both normal outcomes of tapping a button; only `transport` is a failure.
 */
sealed interface RejectOutcome {

    /** The decline was recorded. The offer is gone and the next rider is offered it. */
    data object Accepted : RejectOutcome

    /**
     * The platform refused because no other rider could take it.
     *
     * The copy is the *server's*, when it sends one, and a written fallback when it
     * does not: a rule a rider is told in the platform's words is a rule they can
     * argue with on the phone.
     */
    data class Refused(val message: String, val messageBn: String) : RejectOutcome {
        companion object {
            fun fallback(): Refused = Refused(
                message = "Another rider must be available before you can decline.",
                messageBn = "প্রত্যাখ্যান করার আগে অন্য একজন রাইডারকে পাওয়া যেতে হবে।",
            )
        }
    }

    /** The offer expired while the reason sheet was open. Not the rider's fault. */
    data object Expired : RejectOutcome

    /** The network failed. The offer may or may not still be live; re-read it. */
    data class Transport(val retryable: Boolean) : RejectOutcome
}
