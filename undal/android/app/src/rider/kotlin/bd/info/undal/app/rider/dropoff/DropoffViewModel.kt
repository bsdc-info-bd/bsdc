package bd.info.undal.app.rider.dropoff

import bd.info.undal.app.core.DeliveryProof
import bd.info.undal.app.core.Money
import bd.info.undal.app.core.MoneyFormat
import bd.info.undal.app.net.ApiError
import bd.info.undal.app.net.ApiResult
import bd.info.undal.app.rider.data.DropoffDto
import bd.info.undal.app.rider.data.ProofRequest
import bd.info.undal.app.rider.data.ProofRulesDto
import bd.info.undal.app.rider.data.RiderApiContract
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/**
 * The last screen of a delivery, and the one with the most ways to go wrong.
 *
 * A rider arrives. Depending on the order, the platform may want:
 *
 *  * **four digits** the customer reads out (any order worth ৳2,000 or more);
 *  * **a photograph** of where the bag was left (a leave-at instruction);
 *  * **a signature** at a reception desk;
 *  * or simply a tap, for a cheap handover.
 *
 * The list is the *server's*, not this screen's: [load] asks
 * `GET /delivery/:id/proof-rules` and renders whatever comes back. [DeliveryProof] in
 * `:core` is the local mirror used for the first frame, so a rider with no signal sees the
 * right button immediately rather than a spinner where a decision should be.
 *
 * ### Why the PIN is a separate call from the proof
 *
 * Because a mistyped digit is the second most common thing that happens at a door. If
 * "check the PIN" and "file the proof" were one call, the first wrong digit would either
 * write a failed proof (which the guard would then refuse forever, since a proof is
 * idempotent per order) or throw away the attempt. So [submitPin] asks, and only a `true`
 * moves the screen on to [file].
 *
 * ### Why the final step is a swipe
 *
 * A tap is what a rider's thumb does when they take the phone out of a pocket while
 * holding a bag. `swipeProgress` is the gesture's own state and [commit] refuses to fire
 * below 1.0 — the accidental delivery is the one failure this platform cannot undo, because
 * the ledger has already paid everybody.
 */
enum class DropoffPhase {
    /** No delivery bound: the rider has not accepted anything yet. */
    IDLE,
    /** Reading the rules. */
    LOADING,
    /** Waiting for the customer's digits. */
    NEEDS_PIN,
    /** The PIN matched; the evidence is ready to file. */
    READY,
    /** The evidence is being filed and the ledger is being written. */
    SENDING,
    /** Done — the end-of-delivery numbers are on screen. */
    DONE,
    /** A refusal the rider can act on. */
    REFUSED,
    /** The network failed; the proof is idempotent so a retry is safe. */
    OFFLINE,
}

data class DropoffUiState(
    val phase: DropoffPhase = DropoffPhase.IDLE,
    val orderId: String = "",
    val rules: DeliveryProof.Rules? = null,
    /** What the rider has typed into the four-digit field so far. */
    val pin: String = "",
    /** The sentence under the PIN field: a wrong digit, or how many tries are left. */
    val pinMessage: String? = null,
    /** Whole attempts the *server* has counted, not this screen's guess. */
    val pinAttempts: Int = 0,
    /** Which kind the rider is filing; `null` until the rules have arrived. */
    val kind: DeliveryProof.Kind? = null,
    val photoUrl: String = "",
    val signatureUrl: String = "",
    /** True once the customer's digits matched — the only way into [DropoffPhase.READY]. */
    val pinVerified: Boolean = false,
    /** 0f..1f from the swipe gesture. [commit] refuses below 1f. */
    val swipeProgress: Float = 0f,
    /** The end-of-delivery numbers, once the ledger has been written. */
    val result: DropoffDto? = null,
    val message: String? = null,
    /** True when the sentence is a refusal rather than a network blip. */
    val retryable: Boolean = true,
) {
    /** What the button says, straight from the rules so the two cannot disagree. */
    val actionLabel: String get() = rules?.actionLabel ?: "Complete delivery"

    /** The cash the rider is now carrying for the platform on this order. */
    val codCollected: Money get() = Money(result?.codCollectedPoisha ?: 0L)

    /** What this delivery paid. */
    val earned: Money get() = Money(result?.riderPaidPoisha ?: 0L)

    /** The biggest number on the success screen, formatted once, in `:core`. */
    val earnedLabel: String get() = MoneyFormat.format(earned)

    /**
     * The kinds the *server* allows, in its order, mapped to the enum.
     *
     * An unknown token is dropped rather than mapped to a default: a server that grows a
     * fifth kind before this app ships must not be silently rendered as "no proof needed".
     */
    val allowedKinds: List<DeliveryProof.Kind>
        get() = rules?.allowed ?: emptyList()

    /**
     * True when the rider still has to do something before the swipe will fire.
     *
     * `OFFLINE` and `REFUSED` are blocked too: the rules on screen came from the local
     * mirror, not the server, and filing a proof against a rule nobody confirmed is the
     * one mistake a rider cannot undo at the door. The way forward from those two is
     * [DropoffViewModel.retry], which re-reads the rules.
     */
    val blocked: Boolean
        get() = when (phase) {
            DropoffPhase.IDLE, DropoffPhase.LOADING, DropoffPhase.SENDING,
            DropoffPhase.DONE, DropoffPhase.OFFLINE, DropoffPhase.REFUSED -> true
            DropoffPhase.NEEDS_PIN -> !pinVerified
            DropoffPhase.READY -> !evidenceSatisfiesRules()
        }

    private fun evidenceSatisfiesRules(): Boolean {
        val current = rules ?: return false
        // The rule is the platform's, not the chosen kind's: an expensive drop at a reception
        // desk needs the digits *and* the picture, and a screen that only inspected the
        // selected kind would let the rider swipe into a trigger's refusal at the door.
        return current.satisfied(pinVerified, photoUrl, signatureUrl)
    }
}

/**
 * The phase that follows from the rules and what has been proved so far.
 *
 * One function, because three call sites used to compute it independently and two of them
 * forgot the PIN: a rider who had chosen "signature" on a ৳4,000 order was shown `READY`
 * with the digits still unasked.
 */
internal fun waitingPhase(rules: DeliveryProof.Rules, pinVerified: Boolean): DropoffPhase =
    if (rules.needsPin && !pinVerified) DropoffPhase.NEEDS_PIN else DropoffPhase.READY

class DropoffViewModel(
    private val api: RiderApiContract,
    private val scope: CoroutineScope,
) {
    private val _state = MutableStateFlow(DropoffUiState())
    val state: StateFlow<DropoffUiState> = _state.asStateFlow()

    /**
     * Bind to an order and read its rules.
     *
     * `totalPoisha` and `address` are passed so the local mirror can render before the
     * network answers; the server's answer then replaces it, and the two agree by test.
     */
    fun load(orderId: String, totalPoisha: Long = 0, address: String = "", note: String = "") {
        val local = DeliveryProof.localRules(totalPoisha, address, note)
        _state.value = DropoffUiState(
            phase = DropoffPhase.LOADING,
            orderId = orderId,
            rules = local,
            // The strongest *required* proof, or nothing at all: a cheap handover is a
            // swipe, and defaulting it to "photograph the bag" is a camera at a door where
            // nobody asked for one.
            kind = local.defaultKind,
        )
        scope.launch {
            when (val result = api.proofRules(orderId)) {
                is ApiResult.Ok -> applyRules(result.value, address, note)
                is ApiResult.Err -> {
                    // The local mirror is a good enough basis to render, but not to
                    // proceed: filing a proof the server will refuse is worse than asking
                    // the rider to retry. So the failure is shown, and the button waits.
                    _state.value = _state.value.copy(
                        phase = DropoffPhase.OFFLINE,
                        // Not `describe`: "swipe again" is the wrong instruction when the
                        // swipe has not been unlocked. This one names the thing that failed.
                        message = describeRulesRead(result.error),
                        retryable = true,
                    )
                }
            }
        }
    }

    /**
     * A rules read that failed, in words that point at the retry.
     *
     * The local mirror is on screen underneath, so the rider is not looking at a blank page;
     * what they must not do is conclude the delivery is broken. "No signal" first, because
     * that is the cause nine times in ten.
     */
    private fun describeRulesRead(error: ApiError): String = when (error) {
        is ApiError.Offline -> "No signal. Step outside and retry — the steps below are unconfirmed."
        is ApiError.Refused -> error.message.ifBlank { "This order's proof rules could not be read." }
        is ApiError.Unauthorized -> "Your session expired. Sign in again."
        is ApiError.Transient -> "The platform is busy. Retry in a moment — nothing has been sent."
    }

    /** Retry the rules read after a failure, keeping what the rider has typed. */
    fun retry(totalPoisha: Long = 0, address: String = "", note: String = "") {
        load(_state.value.orderId, totalPoisha, address, note)
    }

    /**
     * One keypress in the four-digit field.
     *
     * Digits only, four at most — the field is a numeric keypad and a paste of the order
     * number is not a PIN. Five digits is not an error message: it is simply not accepted,
     * because a field that grows a fifth box is a field the customer did not describe.
     */
    fun typePin(digit: String) {
        val current = _state.value
        if (current.phase != DropoffPhase.NEEDS_PIN && current.phase != DropoffPhase.READY) return
        val next = (current.pin + digit.filter { it.isDigit() }).take(4)
        _state.value = current.copy(pin = next, pinMessage = null)
        if (next.length == 4) submitPin()
    }

    fun backspacePin() {
        val current = _state.value
        _state.value = current.copy(pin = current.pin.dropLast(1), pinMessage = null)
    }

    /**
     * Ask the server whether the digits matched.
     *
     * A `false` increments the attempts count and says how many are left. A `Refused` is
     * the five-try ceiling and names support. An `Offline` clears the field and says so,
     * because the digits are still on the customer's phone and a rider who cannot reach
     * the network has not used a try.
     */
    fun submitPin() {
        val current = _state.value
        when (val entry = DeliveryProof.pinEntry(current.pin)) {
            is DeliveryProof.PinEntry.Incomplete -> {
                _state.value = current.copy(pinMessage = "Four digits, please.")
            }
            is DeliveryProof.PinEntry.Malformed -> {
                _state.value = current.copy(pin = "", pinMessage = "Just the four digits.")
            }
            is DeliveryProof.PinEntry.Ready -> {
                _state.value = current.copy(phase = DropoffPhase.SENDING)
                scope.launch {
                    when (val result = api.checkPin(current.orderId, entry.digits)) {
                        is ApiResult.Ok -> {
                            if (result.value.ok) {
                                val before = _state.value
                                val rules = before.rules
                                // Only when the server offers it: a photo taken as extra
                                // evidence on a `pin,signature` order must not be overwritten
                                // with a kind that order does not accept.
                                val offeredPin = rules?.allowed?.contains(DeliveryProof.Kind.PIN) == true
                                _state.value = before.copy(
                                    pin = "",
                                    pinVerified = true,
                                    pinMessage = null,
                                    kind = if (offeredPin) DeliveryProof.Kind.PIN else before.kind,
                                    // `READY` only if the rest of the rule is met too: on an
                                    // expensive leave-at the digits are half the evidence, and
                                    // matched digits must not promote a screen still owing a
                                    // photo.
                                    phase = if (rules == null) {
                                        DropoffPhase.READY
                                    } else {
                                        waitingPhase(rules, true)
                                    },
                                )
                            } else {
                                val attempts = _state.value.pinAttempts + 1
                                _state.value = _state.value.copy(
                                    phase = DropoffPhase.NEEDS_PIN,
                                    pin = "",
                                    pinAttempts = attempts,
                                    pinMessage = DeliveryProof.afterWrongPin(attempts),
                                )
                            }
                        }
                        is ApiResult.Err -> _state.value = _state.value.copy(
                            phase = DropoffPhase.OFFLINE,
                            message = describe(result.error),
                            retryable = true,
                        )
                    }
                }
            }
        }
    }

    /**
     * A photo exists for this delivery.
     *
     * The phase is recomputed rather than set to `READY`: on an order that also requires the
     * PIN — a ৳5,000 leave-at — a photo is *half* the evidence, and sending the rider to the
     * swipe with the digits still unasked is a refusal at the door.
     */
    fun withPhoto(url: String) {
        attachEvidence(kind = DeliveryProof.Kind.PHOTO, photoUrl = url)
    }

    fun withSignature(url: String) {
        attachEvidence(kind = DeliveryProof.Kind.SIGNATURE, signatureUrl = url)
    }

    private fun attachEvidence(
        kind: DeliveryProof.Kind,
        photoUrl: String? = null,
        signatureUrl: String? = null,
    ) {
        val current = _state.value
        val rules = current.rules
        // Evidence is attached in every phase, but it only *unlocks* the swipe in the two
        // phases that are waiting for it. A rider who photographs the bag while the rules
        // read is failing (`OFFLINE`) has still not had the rule confirmed, and promoting the
        // screen to `READY` would authorize a proof the server never agreed to accept.
        val phase = when {
            current.phase != DropoffPhase.READY && current.phase != DropoffPhase.NEEDS_PIN -> current.phase
            rules == null -> current.phase
            else -> waitingPhase(rules, current.pinVerified)
        }
        _state.value = current.copy(
            phase = phase,
            // The evidence is attached whatever the chosen kind is. A kind the server did
            // not offer — a photo on an order whose list is `pin,signature` — stays a URL on
            // the proof and does not become the chosen kind, because `acceptable` would then
            // refuse the swipe for a picture the rider took as extra proof.
            kind = when {
                rules == null -> kind
                !rules.allowed.contains(kind) -> current.kind
                rules.needsPin && !current.pinVerified -> current.kind
                else -> kind
            },
            photoUrl = photoUrl ?: current.photoUrl,
            signatureUrl = signatureUrl ?: current.signatureUrl,
        )
    }

    /** Choose a different acceptable kind — "sign instead", "no PIN, a photo". */
    fun chooseKind(kind: DeliveryProof.Kind) {
        val rules = _state.value.rules ?: return
        if (!rules.allowed.contains(kind)) return
        // Choosing a proof does not waive a requirement: an order that needs the PIN still
        // needs it when the rider picks "signature", and the screen says so instead of
        // pretending the requirement moved.
        if (rules.needsPin && !_state.value.pinVerified) {
            _state.value = _state.value.copy(
                kind = kind,
                phase = DropoffPhase.NEEDS_PIN,
                message = "This order needs the customer's four digits first.",
            )
            return
        }
        _state.value = _state.value.copy(
            kind = kind,
            phase = waitingPhase(rules, _state.value.pinVerified),
            message = null,
        )
    }

    fun swipe(progress: Float) {
        _state.value = _state.value.copy(swipeProgress = progress.coerceIn(0f, 1f))
    }

    /**
     * The swipe completed.
     *
     * Refuses below 1f, and refuses when the evidence does not satisfy the rules — the
     * second check is what keeps a rider from filing "no proof needed" on a ৳4,000 order
     * and getting a `422` from a trigger they cannot see.
     */
    fun commit() {
        val current = _state.value
        if (current.swipeProgress < 1f) {
            _state.value = current.copy(swipeProgress = 0f)
            return
        }
        if (current.blocked) {
            _state.value = current.copy(
                swipeProgress = 0f,
                message = blockedReason(current),
            )
            return
        }
        val rules = current.rules ?: return
        if (!rules.satisfied(current.pinVerified, current.photoUrl, current.signatureUrl)) {
            _state.value = current.copy(swipeProgress = 0f, message = blockedReason(current))
            return
        }
        // The kind that is *filed* must be one the server offered and one the evidence backs.
        // The rider's selection wins when it qualifies; otherwise the first qualifying kind
        // from the server's own list is used. Refusing instead would strand a rider at a door
        // holding evidence the platform accepts, because a stale selection pointed elsewhere.
        val chosen = current.kind ?: rules.defaultKind
        val kind = if (evidenceBacks(rules, chosen, current)) {
            chosen
        } else {
            rules.allowed.firstOrNull { evidenceBacks(rules, it, current) }
        }
        if (kind == null) {
            _state.value = current.copy(swipeProgress = 0f, message = blockedReason(current))
            return
        }

        _state.value = current.copy(phase = DropoffPhase.SENDING, message = null, swipeProgress = 1f)
        scope.launch {
            val proof = ProofRequest(
                kind = wire(kind),
                photoUrl = current.photoUrl,
                signatureUrl = current.signatureUrl,
                // Not `pinVerified && kind == PIN`: the evidence is the fact, and a PIN
                // entered under a contactless order is still the PIN the guard looks for.
                pinOk = current.pinVerified,
            )
            when (val result = api.dropoff(current.orderId, proof)) {
                is ApiResult.Ok -> _state.value = _state.value.copy(
                    phase = DropoffPhase.DONE,
                    result = result.value,
                    message = null,
                )
                is ApiResult.Err -> _state.value = _state.value.copy(
                    phase = if (result.error is ApiError.Refused) DropoffPhase.REFUSED else DropoffPhase.OFFLINE,
                    message = describe(result.error),
                    // A refused proof (a stale PIN, a duplicate) is not fixed by retrying
                    // the same bytes; a network failure is.
                    retryable = result.error !is ApiError.Refused,
                    swipeProgress = 0f,
                )
            }
        }
    }

    fun dismissMessage() {
        _state.value = _state.value.copy(message = null)
    }

    private fun applyRules(dto: ProofRulesDto, address: String, note: String) {
        val local = DeliveryProof.localRules(dto.totalPoisha, address, note)
        val kinds = dto.allowed.mapNotNull { token ->
            when (token) {
                "pin" -> DeliveryProof.Kind.PIN
                "photo" -> DeliveryProof.Kind.PHOTO
                "signature" -> DeliveryProof.Kind.SIGNATURE
                "none" -> DeliveryProof.Kind.NONE
                else -> null
            }
        }.ifEmpty { local.allowed }
        val rules = DeliveryProof.Rules(
            totalPoisha = dto.totalPoisha,
            pinRequired = dto.pinRequired,
            photoRequired = dto.photoRequired,
            allowed = kinds,
        )
        val current = _state.value
        // The server's answer can require evidence the local mirror did not, and can drop an
        // option it offered. A kind that is no longer in the list, or `NONE` on an order the
        // server says needs proof, falls back to the server's own starting point.
        val kept = current.kind
            ?.takeIf { it != DeliveryProof.Kind.NONE || !rules.requiresEvidence }
            ?.takeIf { rules.allowed.contains(it) }
        val kind = kept ?: rules.defaultKind
        _state.value = current.copy(
            rules = rules,
            kind = kind,
            phase = waitingPhase(rules, current.pinVerified),
            message = null,
        )
    }

    /**
     * Why the swipe will not fire, in the order the platform checks.
     *
     * Requirement first, chosen kind second: a rider on an expensive leave-at who has taken
     * the photo but not asked for the digits needs to read about the digits, not about the
     * picture they just took.
     */
    private fun blockedReason(state: DropoffUiState): String {
        // A phase that is waiting on the *server* is answered first. Telling a rider with no
        // signal to "ask for the digits" is true and useless: the digits cannot be checked
        // until the rules read succeeds, and the retry is the only move that helps.
        if (state.phase == DropoffPhase.OFFLINE && state.retryable) {
            return "Retry first — this order's proof rules have not been confirmed, and nothing has been sent."
        }
        if (state.phase == DropoffPhase.REFUSED) {
            return "The platform refused that. Support can finish this delivery."
        }
        val rules = state.rules
        return when {
            rules?.needsPin == true && !state.pinVerified -> "Ask the customer for their four digits."
            rules?.photoRequired == true && state.photoUrl.isBlank() && state.signatureUrl.isBlank() ->
                "Take the photo first — a delivery with a leave-at note needs one."
            state.kind == DeliveryProof.Kind.SIGNATURE -> "The signature is still empty."
            else -> "Finish the delivery steps before swiping."
        }
    }

    /** Does the evidence on this screen actually back one particular proof kind? */
    private fun evidenceBacks(
        rules: DeliveryProof.Rules,
        kind: DeliveryProof.Kind,
        state: DropoffUiState,
    ): Boolean = DeliveryProof.acceptable(rules, kind, state.photoUrl, state.signatureUrl, state.pinVerified)

    /** The wire token, exactly as the server names it. */
    private fun wire(kind: DeliveryProof.Kind): String = when (kind) {
        DeliveryProof.Kind.PIN -> "pin"
        DeliveryProof.Kind.PHOTO -> "photo"
        DeliveryProof.Kind.SIGNATURE -> "signature"
        DeliveryProof.Kind.NONE -> "none"
    }

    /**
     * A sentence per failure, chosen for what the rider does next.
     *
     * `Offline` is deliberately not "error": a rider in a lift needs to know to walk
     * outside, and the retry is safe because the proof is idempotent.
     */
    private fun describe(error: ApiError): String = when (error) {
        is ApiError.Offline -> "No signal. Step outside and swipe again — nothing has been sent."
        is ApiError.Refused -> error.message.ifBlank { "The platform refused that." }
        is ApiError.Unauthorized -> "Your session expired. Sign in again."
        is ApiError.Transient -> "The platform is busy. Try again in a moment."
    }
}
