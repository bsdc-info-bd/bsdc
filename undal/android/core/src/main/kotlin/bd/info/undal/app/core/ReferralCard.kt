package bd.info.undal.app.core

/**
 * The invitation card, and the kitchen's clock — the two numbers this response adds to a
 * customer's screen and a vendor's, decided once with no Android and no network.
 *
 * They share a file because they share a failure: **a promise made to a person and then
 * changed without telling them.** A referral promises ৳100 when a friend's first order
 * lands; a kitchen promises "35 minutes"; in both cases the app's job is to state the
 * promise plainly, and — when it moves — to say so before the person has to ask.
 *
 * ### What is deliberately arithmetic, not copy
 *
 * The sentences live here, but the *numbers* they contain are always passed in from the
 * server. Nothing in this file decides what a referral pays or what a promised time is; it
 * decides what to say about the numbers the database already froze. That split is what lets
 * the campaign change without an app release, and it is why `ReferralCard` takes a
 * `Terms` rather than reading a constant.
 */
object ReferralCard {

    /**
     * The campaign as the server stated it, frozen at the moment the card was read.
     *
     * `active = false` is a real state — between campaigns — and must render as "invitations
     * are paused" rather than as a card promising ৳0. A zero is a number a person will read as
     * an insult; a paused offer is a fact.
     */
    data class Terms(
        val active: Boolean,
        val inviterCreditPoisha: Int,
        val inviteeCreditPoisha: Int,
        val perInviterCap: Int,
        /** ISO instant, or null for a campaign with no stated end. */
        val endsAt: String?,
    ) {
        companion object {
            val NONE = Terms(
                active = false,
                inviterCreditPoisha = 0,
                inviteeCreditPoisha = 0,
                perInviterCap = 0,
                endsAt = null,
            )
        }
    }

    fun termsOf(
        active: Boolean,
        inviterCreditPoisha: Int,
        inviteeCreditPoisha: Int,
        perInviterCap: Int,
        endsAt: String?,
    ): Terms = Terms(
        active = active,
        inviterCreditPoisha = inviterCreditPoisha.coerceAtLeast(0),
        inviteeCreditPoisha = inviteeCreditPoisha.coerceAtLeast(0),
        perInviterCap = perInviterCap.coerceIn(0, 100),
        endsAt = endsAt?.takeIf { it.isNotBlank() },
    )

    /**
     * The card's headline, which is about the *friend*, not the customer.
     *
     * A card that leads with "you get ৳100" reads as an advert and gets closed. The customer
     * already trusts the app enough to open the screen; the sentence worth reading is what
     * their friend gets, because that is what they will say out loud.
     */
    fun headline(terms: Terms): String = when {
        !terms.active -> "Invitations are paused right now."
        terms.inviteeCreditPoisha <= 0 -> "Invite a friend to try Undal."
        else -> "Your friend gets ৳${taka(terms.inviteeCreditPoisha)} off their first order."
    }

    /**
     * The line under the code: what the *customer* earns, and when.
     *
     * "Once it is delivered" is not decoration. `0187` pays on delivery rather than on sign-up
     * precisely so that twenty accounts with no food cost nothing, and a customer who expects
     * the credit at sign-up will open a support thread on the first day.
     */
    fun rewardLine(terms: Terms): String = when {
        !terms.active -> "We will tell you when the next invitation offer starts."
        terms.inviterCreditPoisha <= 0 -> "You earn credit when your friend's first order is delivered."
        else -> "You earn ৳${taka(terms.inviterCreditPoisha)} when their first order is delivered."
    }

    /**
     * How many invitations are left, and what happens at zero.
     *
     * The cap exists to make a farm of accounts cost more than it earns, and its human cost is
     * a customer discovering a silent limit. Saying "2 of 5 left" on every visit is the whole
     * mitigation.
     */
    fun capLine(remaining: Int, cap: Int): String = when {
        cap <= 0 -> "Invitations are paused right now."
        remaining <= 0 -> "You have used every invitation this offer allows."
        remaining == 1 -> "One invitation left."
        else -> "$remaining of $cap invitations left."
    }

    /** True when the share sheet should be offered at all. */
    fun canShare(terms: Terms, remaining: Int): Boolean = terms.active && remaining > 0

    /**
     * The text put in the share sheet.
     *
     * Both halves of the offer, the code, and the condition — in that order, because the
     * condition is the part that stops the friend feeling tricked. `Money`'s taka formatter is
     * reused so a ৳100 credit never renders as "৳100.00" beside an in-app "৳100".
     */
    fun shareText(code: String, terms: Terms): String {
        val friend = taka(terms.inviteeCreditPoisha)
        val you = taka(terms.inviterCreditPoisha)
        return when {
            !terms.active || terms.inviteeCreditPoisha <= 0 ->
                "Order on Undal with my code $code."
            terms.inviterCreditPoisha <= 0 ->
                "Order on Undal with my code $code and ৳$friend comes off your first order " +
                    "once it is delivered."
            you == friend ->
                "Order on Undal with my code $code — we both get ৳$friend once your first " +
                    "order is delivered."
            else ->
                "Order on Undal with my code $code and ৳$friend comes off your first order " +
                    "once it is delivered. I get ৳$you for sending you."
        }
    }

    /**
     * A code as the share sheet and the paste field see it.
     *
     * Twelve uppercase hex characters, labels stripped, and the same rules as the worker's
     * `normalise` — this is the copy that runs before the round trip, so a customer pasting
     * their own share line back in gets the code and not a refusal.
     */
    fun normaliseCode(raw: String): String {
        val upper = raw.uppercase().replace("UNDAL", "")
        // A whole token that is exactly twelve hex characters wins: that is the code quoted
        // inside a sentence, and the words around it must not contaminate it.
        upper.split(Regex("[^0-9A-Z]+"))
            .lastOrNull { it.length == 12 && it.all { ch -> ch in "0123456789ABCDEF" } }
            ?.let { return it }
        val joined = upper.filter { it in "0123456789ABCDEF" }
        return if (joined.length == 12) joined else ""
    }

    /** True when the paste field has something worth sending. */
    fun codeLooksComplete(code: String): Boolean = code.length == 12

    /**
     * Whole taka, because every credit in this programme is granted in whole taka and "৳100.00"
     * beside a button reading "৳100" is the kind of inconsistency a customer notices.
     */
    private fun taka(poisha: Int): String {
        val whole = poisha / 100
        val fraction = poisha % 100
        return if (fraction == 0) whole.toString() else "$whole.${fraction.toString().padStart(2, '0')}"
    }
}

/**
 * The kitchen's clock, from the vendor's side.
 *
 * `VendorConsole` already answers "what promise does a customer see". This answers the two
 * questions that follow from it, and both are about honesty rather than arithmetic:
 *
 *  1. **Am I late?** — measured from acceptance, because that is when the promise started.
 *  2. **How do I say I am late?** — a bump needs a reason, has a cap, and above ten minutes
 *     the customer is told. The wording is here so the sheet and the thread agree.
 */
object PrepClock {

    /** The bump cap in two hours, mirroring `0194`'s `v_changes >= 3`. */
    const val MAX_BUMPS = 3

    /** At or above this, the customer is written to. Mirrors `0194`'s threshold. */
    const val NOTIFY_FROM_MINUTES = 10

    /** The window the database accepts. */
    val ALLOWED_MINUTES = 1..200

    /** The shortest reason `0194` accepts. */
    const val REASON_MIN = 5

    enum class Level {
        /** Inside the promise, with a comfortable margin. */
        CALM,

        /** Within five minutes of the promise: worth a glance, not yet a problem. */
        TIGHT,

        /** Past the promise. */
        LATE,
    }

    /** How the board colours one order. `minutesLate` is positive when the promise is broken. */
    fun level(minutesLate: Int): Level = when {
        minutesLate > 0 -> Level.LATE
        minutesLate >= -5 -> Level.TIGHT
        else -> Level.CALM
    }

    /**
     * The header of the board.
     *
     * Three states, and the empty one is a sentence rather than a zero — a kitchen with
     * nothing cooking should be told so, not shown "0 late orders" beside an empty list.
     */
    fun boardLine(liveOrders: Int, lateOrders: Int): String = when {
        liveOrders <= 0 -> "Nothing is cooking right now."
        lateOrders <= 0 -> "All $liveOrders live orders are inside the promise."
        lateOrders == 1 -> "1 order is past the promised time — tell the customer before they ask."
        else -> "$lateOrders orders are past the promised time — tell the customer before they ask."
    }

    /** One order's chip on the board. */
    fun chip(minutesLate: Int): String = when (level(minutesLate)) {
        Level.LATE -> "${minutesLate}m late"
        Level.TIGHT -> "${-minutesLate}m left"
        Level.CALM -> "on time"
    }

    /**
     * Whether the bump button should be drawn at all.
     *
     * `bumpsUsed >= MAX_BUMPS` is not the only refusal: an order past pickup has no promise
     * left to change, and an order that is not accepted can still be refused outright, which
     * is a better answer than a longer wait.
     */
    fun canBump(status: String, bumpsUsed: Int, editable: Boolean = true): Boolean =
        editable &&
            bumpsUsed < MAX_BUMPS &&
            status in setOf("accepted", "preparing")

    /**
     * Why the button is disabled, in the kitchen's words. Empty when it is enabled.
     *
     * A disabled button with no reason is the commonest way an app wastes a shop's time; these
     * four sentences are the four actual causes.
     */
    fun bumpBlockedReason(status: String, bumpsUsed: Int, editable: Boolean = true): String = when {
        !editable -> "The rider already has this order."
        bumpsUsed >= MAX_BUMPS -> "You have changed this order's time $MAX_BUMPS times already."
        status == "ready" -> "The food is ready — there is nothing left to delay."
        status in setOf("picked_up", "on_the_way", "delivered") -> "The rider already has this order."
        status !in setOf("accepted", "preparing") ->
            "You can only change the time once you have accepted the order."
        else -> ""
    }

    /**
     * Whether a proposed change is worth sending, and why not.
     *
     * Returning the *reason* rather than a boolean is the difference between a form that
     * refuses and a form that teaches: the sheet shows this under the field as the person
     * types.
     */
    fun validate(minutes: Int, current: Int, reason: String): String = when {
        minutes !in ALLOWED_MINUTES -> "A promised time is between 1 and 200 minutes."
        minutes == current -> "That is the time it already has."
        reason.trim().length < REASON_MIN -> "Explain the change in five characters or more."
        reason.trim().length > 300 -> "Keep the reason under 300 characters."
        else -> ""
    }

    /**
     * The sheet's confirmation, after a successful bump.
     *
     * It states the delta *and* whether the customer was told, because "we told them" is the
     * fact a shop actually cares about — and the shop should not have to guess whether a
     * fifteen-minute change crossed the threshold.
     */
    fun bumpConfirmation(fromMinutes: Int, toMinutes: Int, notified: Boolean, changesToday: Int): String {
        val delta = toMinutes - fromMinutes
        val change = when {
            delta > 0 -> "The kitchen needs $delta more minutes — $toMinutes in total."
            delta < 0 -> "The kitchen is ahead: $toMinutes minutes, ${-delta} fewer."
            else -> "That is the time it already had."
        }
        val told = if (notified) " The customer has been told." else ""
        val left = MAX_BUMPS - changesToday
        val remaining = when {
            left <= 0 -> " That was the last change you can make to this order."
            left == 1 -> " One more change is allowed."
            else -> " $left changes left."
        }
        return change + told + remaining
    }

    /**
     * The rider's note, as the kitchen and the rider see it.
     *
     * Never shown on an invoice: `0194` keeps it in its own column precisely so the receipt
     * prints the address and the rider gets the gate. The empty state is a sentence rather
     * than a blank, so a shop can tell "the customer wrote nothing" from "the note failed to
     * load".
     */
    fun noteLine(note: String, editable: Boolean): String = when {
        note.isBlank() && editable -> "No note. Add the gate or the floor if the address is hard to find."
        note.isBlank() -> "No note from the customer."
        editable -> note.trim()
        else -> "${note.trim()} (the rider already has this order)"
    }

    /** The note's remaining characters, for the counter under the field. */
    fun noteRemaining(note: String): Int = (240 - note.length).coerceAtLeast(0)
}
