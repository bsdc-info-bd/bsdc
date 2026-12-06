package bd.info.undal.app.core

/**
 * Proof of delivery, as the rider's phone decides it before the server does.
 *
 * Four kinds of evidence exist — a photo, the customer's four digits, a signature, and
 * nothing at all — and *which ones are acceptable is the platform's decision, not the
 * screen's*. The rule lives in `undal.delivery_proof_rules()` (0189) and the guard trigger
 * refuses `delivered` without a proof that satisfies it. This object mirrors that function
 * so the app can draw the right button *before* the rider taps it:
 *
 *  * a button that is offered and then refused at the door is a rider standing outside a
 *    flat with a bag, on a clock, and no way forward;
 *  * a PIN field shown for a ৳150 tea is friction nobody asked for.
 *
 * ### Why the threshold is a constant here
 *
 * `PIN_THRESHOLD_POISHA` is the same number as `undal.delivery_pin_threshold()`, and
 * `delivery-proof.test.ts` pins the two together by reading this file. A drift would not
 * be a crash: it would be a rider shown "no PIN needed", a server that demanded one, and a
 * delivery that could not be completed by anybody except support.
 */
object DeliveryProof {

    /**
     * ৳2,000 — roughly two days of a rider's take.
     *
     * The number is a judgement, not a law: an order worth stealing is worth four digits,
     * and a tea is not. It is in poisha to match every other money value on the platform.
     */
    const val PIN_THRESHOLD_POISHA: Long = 200_000

    /** Five wrong digits and a human finishes the delivery (0189 `check_delivery_pin`). */
    const val MAX_PIN_ATTEMPTS = 5

    /** The evidence kinds, strongest first — the same order `delivery_proof_rules` returns. */
    enum class Kind { PIN, SIGNATURE, PHOTO, NONE }

    /** What one order accepts, as the server describes it. */
    data class Rules(
        val totalPoisha: Long,
        val pinRequired: Boolean,
        val photoRequired: Boolean,
        val allowed: List<Kind>,
    ) {
        /** The kind the app should offer first, or `NONE` when the list is empty. */
        val preferred: Kind get() = allowed.firstOrNull() ?: Kind.NONE

        /** True when the rider must type four digits before anything else will work. */
        val needsPin: Boolean get() = pinRequired && allowed.contains(Kind.PIN)

        /** True when the platform demands evidence of *some* kind before the swipe fires. */
        val requiresEvidence: Boolean get() = pinRequired || photoRequired

        /**
         * The kind the screen starts on.
         *
         * The strongest *required* proof, or `NONE` when the platform requires nothing: a
         * cheap handover is a swipe, and offering "photograph it" as the default would make a
         * rider hunt for a camera at a door where nobody asked for a picture. The photo and
         * the signature stay available as optional evidence.
         */
        val defaultKind: Kind
            get() = when {
                needsPin -> Kind.PIN
                photoRequired && allowed.contains(Kind.PHOTO) -> Kind.PHOTO
                allowed.contains(Kind.NONE) -> Kind.NONE
                else -> preferred
            }

        /**
         * Does this evidence satisfy the platform's rule?
         *
         * The same two tests `guard_delivery_proof` (0189) applies to a row moving to
         * `delivered`: a high-value order must have matched its PIN, and a leave-at order must
         * carry a photo or a signature. Both can be true at once — a ৳5,000 drop at a
         * reception desk needs the digits *and* the picture — so this is not a choice between
         * the required kinds.
         */
        fun satisfied(pinOk: Boolean, photoUrl: String, signatureUrl: String): Boolean {
            if (pinRequired && !pinOk) return false
            if (photoRequired && photoUrl.isBlank() && signatureUrl.isBlank()) return false
            return true
        }

        /**
         * The button's label, in the words a rider would use.
         *
         * Deliberately not "Complete delivery" for every case: a no-contact drop is
         * "Leave at the door and photograph it", and a rider reading two different
         * sentences knows which one they are doing.
         */
        val actionLabel: String
            get() = when {
                needsPin -> "Ask for the PIN"
                photoRequired -> "Photograph the drop-off"
                preferred == Kind.SIGNATURE -> "Take a signature"
                else -> "Complete delivery"
            }
    }

    /**
     * The rules, derived the way the database derives them.
     *
     * Used only when the server's answer has not arrived yet (first frame, poor signal).
     * The server's `Rules` always wins when present — this is the local mirror, not a
     * second opinion.
     *
     * @param note the customer's order note and the address together, because a leave-at
     *   instruction is typed into whichever field the customer found first.
     */
    fun localRules(totalPoisha: Long, address: String, note: String): Rules {
        val contactless = CONTACTLESS.containsMatchIn("$address $note")
        val pin = totalPoisha >= PIN_THRESHOLD_POISHA
        val allowed = when {
            pin && contactless -> listOf(Kind.PIN, Kind.SIGNATURE, Kind.PHOTO)
            pin -> listOf(Kind.PIN, Kind.SIGNATURE)
            contactless -> listOf(Kind.PHOTO, Kind.SIGNATURE)
            else -> listOf(Kind.PHOTO, Kind.SIGNATURE, Kind.NONE)
        }
        return Rules(
            totalPoisha = totalPoisha,
            pinRequired = pin,
            photoRequired = contactless,
            allowed = allowed,
        )
    }

    /**
     * The phrases that mean "the food is not going into a hand".
     *
     * Kept deliberately narrow and mirrored in SQL: `leave it at`, `leave with`, `door`,
     * `reception`, `gate`, `drop off`. A looser pattern ("anywhere", "outside") would
     * demand a photo for an ordinary doorstep handover, and a pattern that never matched
     * would let a rider leave a bag at a gate with nothing recorded.
     */
    private val CONTACTLESS =
        Regex("""leave (it )?at|leave with|door|reception|gate|drop (it )?off""", RegexOption.IGNORE_CASE)

    /** What the rider typed into the four-digit field, and whether it can be sent. */
    sealed interface PinEntry {
        /** Fewer than four digits — the keypad is mid-entry, not wrong. */
        data class Incomplete(val digits: String) : PinEntry
        data class Ready(val digits: String) : PinEntry
        /** Anything that is not exactly four digits once trimmed: a pasted order number. */
        data class Malformed(val digits: String) : PinEntry
    }

    fun pinEntry(raw: String): PinEntry {
        val digits = raw.filter { it.isDigit() }.trim()
        return when {
            raw.trim().length > 4 || (!raw.trim().isEmpty() && raw.trim().any { !it.isDigit() }) ->
                PinEntry.Malformed(raw)
            digits.length == 4 -> PinEntry.Ready(digits)
            else -> PinEntry.Incomplete(digits)
        }
    }

    /**
     * The sentence shown after a wrong PIN, and whether the rider may try again.
     *
     * `attempts` is what the *server* counted, not what the app counted: a phone that
     * retried on a bad connection has a local count that is too low, and the only number
     * that decides when a human takes over is the one in the row.
     */
    fun afterWrongPin(attempts: Int): String =
        if (attempts >= MAX_PIN_ATTEMPTS) {
            "That is five tries. Ask support to complete this delivery."
        } else {
            val left = MAX_PIN_ATTEMPTS - attempts
            "That PIN did not match. $left ${if (left == 1) "try" else "tries"} left."
        }

    /**
     * Is this evidence acceptable?
     *
     * The last check before the network, so a rider gets the refusal in the same second
     * as the tap rather than after a round trip. The server checks again — this is a
     * courtesy, not the enforcement.
     */
    fun acceptable(rules: Rules, kind: Kind, photoUrl: String, signatureUrl: String, pinOk: Boolean): Boolean {
        if (!rules.allowed.contains(kind)) return false
        return when (kind) {
            Kind.PHOTO -> photoUrl.isNotBlank()
            Kind.SIGNATURE -> signatureUrl.isNotBlank()
            Kind.PIN -> pinOk && rules.pinRequired
            Kind.NONE -> true
        }
    }
}
