package bd.info.undal.app.core

/**
 * The order thread's arithmetic and vocabulary, with no Android and no network.
 *
 * Four rules the chat screen cannot get right on its own, each one a support ticket
 * this file exists to prevent:
 *
 *  1. **A day separator belongs to the conversation, not to the clock.** "Today" and
 *     "Yesterday" must be computed against the *same* instant for every bubble in one
 *     render, or a thread rendered at midnight can have one bubble say "Yesterday" and
 *     the next say "Today" about messages twelve seconds apart.
 *  2. **A retry key must be stable across a retry and unique across a tap.** A token
 *     minted inside the retry loop is a token that dedupes nothing; a token reused for
 *     the next message swallows it. `newToken` takes the clock and a counter and
 *     produces both properties, and the counter is the caller's because this file has
 *     no mutable state — a `:core` object that hid a counter would be a hard-to-test
 *     singleton.
 *  3. **Grouping decides the bubble's tail.** Consecutive messages from the same sender
 *     within three minutes are one thought and share a tail; a new sender, or a gap,
 *     starts a new group. The rule is here because two screens (customer and rider)
 *     draw the same thread and must group it the same way.
 *  4. **An optimistic bubble is not a message.** It has no id from the server, it can
 *     fail, and it must be reconcilable — by token — with the real one when it lands.
 *     `merge` is that reconciliation, and it is the only place the two lists meet.
 */
object ChatThread {

    /** A day separator, or a message, in the order the thread is drawn. */
    sealed interface Row {
        val key: String

        /** "Today", "Yesterday", or a date. */
        data class Day(val label: String, override val key: String) : Row

        data class Message(
            /** The server's id, or the local token for a message still in flight. */
            val id: String,
            /** The retry token, present on every message this app sent. */
            val token: String,
            val senderKey: String,
            val body: String,
            val atMillis: Long,
            val mine: Boolean,
            /** A quick reply's key, or empty. */
            val quickKey: String,
            val state: State,
            /** True when this bubble is the last of a run from the same sender. */
            val tail: Boolean,
            override val key: String,
        ) : Row {
            enum class State {
                /** On the server; nothing to do. */
                SENT,

                /** Tapped, not yet acknowledged. */
                SENDING,

                /** Refused. The bubble stays, with a retry beside it — deleting it silently
                 *  is how a customer believes they complained and nobody ever saw it. */
                FAILED,
            }
        }
    }

    /** Three minutes: the same thought, still being typed. */
    const val GROUP_WINDOW_MILLIS = 3 * 60_000L

    /** The server's cap, restated so the field stops before the round trip does. */
    const val MAX_BODY = 500

    /** The smallest body the server accepts. */
    const val MIN_BODY = 1

    /**
     * Group a thread into day separators and bubbles.
     *
     * `before` is the input order and is not re-sorted: the server returns oldest-first
     * and a client-side sort would put an optimistic bubble (whose clock is the phone's)
     * in the wrong place on a phone whose clock is wrong.
     */
    fun rows(
        messages: List<Row.Message>,
        nowMillis: Long,
        dayLabel: (Long, Long) -> String = { at, now -> dayLabelDefault(at, now) },
    ): List<Row> {
        val out = ArrayList<Row>(messages.size + 4)
        var lastDay = ""
        var previousSender = ""
        var previousAt = 0L

        for ((index, message) in messages.withIndex()) {
            val day = dayKey(message.atMillis)
            if (day != lastDay) {
                out += Row.Day(label = dayLabel(message.atMillis, nowMillis), key = "day-$day")
                lastDay = day
                // A separator always starts a new group: a run of bubbles above a date
                // line reads as if it belonged to the day below it.
                previousSender = ""
            }

            val sameRun = message.senderKey == previousSender &&
                message.atMillis - previousAt <= GROUP_WINDOW_MILLIS
            if (!sameRun && out.isNotEmpty()) {
                // The previous message ends its run; flip its tail on.
                val last = out.last()
                if (last is Row.Message) out[out.lastIndex] = last.copy(tail = true)
            }

            out += Row.Message(
                id = message.id,
                token = message.token,
                senderKey = message.senderKey,
                body = message.body,
                atMillis = message.atMillis,
                mine = message.mine,
                quickKey = message.quickKey,
                state = message.state,
                tail = index == messages.lastIndex,
                key = if (message.id.isNotBlank()) message.id else "local-${message.token}",
            )
            previousSender = message.senderKey
            previousAt = message.atMillis
        }
        return out
    }

    private fun dayKey(atMillis: Long): String {
        // Dhaka's day, because a message at 23:50 UTC is 05:50 tomorrow in Dhaka and the
        // separator must match the clock the customer is living in.
        val at = java.time.Instant.ofEpochMilli(atMillis)
            .atZone(java.time.ZoneId.of("Asia/Dhaka"))
            .toLocalDate()
        return at.toString()
    }

    /** "Today" / "Yesterday" / "4 December" — never a raw ISO date on a phone. */
    fun dayLabelDefault(atMillis: Long, nowMillis: Long): String {
        val zone = java.time.ZoneId.of("Asia/Dhaka")
        val at = java.time.Instant.ofEpochMilli(atMillis).atZone(zone).toLocalDate()
        val today = java.time.Instant.ofEpochMilli(nowMillis).atZone(zone).toLocalDate()
        return when {
            at == today -> "Today"
            at == today.minusDays(1) -> "Yesterday"
            at.year == today.year -> "${at.dayOfMonth} ${monthName(at.monthValue)}"
            else -> "${at.dayOfMonth} ${monthName(at.monthValue)} ${at.year}"
        }
    }

    private fun monthName(month: Int): String = when (month) {
        1 -> "January"; 2 -> "February"; 3 -> "March"; 4 -> "April"
        5 -> "May"; 6 -> "June"; 7 -> "July"; 8 -> "August"
        9 -> "September"; 10 -> "October"; 11 -> "November"; else -> "December"
    }

    /** The clock beside a bubble: 24-hour, because that is what a Dhaka receipt reads. */
    fun timeOf(atMillis: Long): String {
        val at = java.time.Instant.ofEpochMilli(atMillis)
            .atZone(java.time.ZoneId.of("Asia/Dhaka"))
        return "%02d:%02d".format(at.hour, at.minute)
    }

    /**
     * A retry token: stable if the caller keeps it, unique if the caller increments.
     *
     * `<uid-hash>-<millis in base 36>-<counter>`; no dashes beyond the separators so it
     * survives a URL if it is ever logged into one. The uid is hashed rather than
     * included because the token goes to a server that already knows who is calling.
     */
    fun newToken(uid: String, atMillis: Long, counter: Int): String {
        val hash = uid.hashCode().toUInt().toString(36)
        return "$hash-${atMillis.toString(36)}-${counter.toString(36)}"
    }

    /**
     * Whether a draft can be sent.
     *
     * Returns null or the sentence. A whitespace-only body is not a message; a body over
     * the cap says so before the field loses focus.
     */
    fun draftProblem(draft: String): String? {
        val trimmed = draft.trim()
        if (trimmed.isEmpty()) return "Write something first."
        if (trimmed.length > MAX_BODY) {
            return "${trimmed.length} characters — the limit is $MAX_BODY."
        }
        return null
    }

    /**
     * Reconcile the server's thread with the bubbles still in flight.
     *
     * A local bubble is dropped when a server message carries its token, and kept (as
     * `SENDING`) when it does not. This is the whole of the "did my message send?" logic,
     * and it is a pure function so it can be tested without a clock race.
     */
    fun merge(
        server: List<Row.Message>,
        local: List<Row.Message>,
    ): List<Row.Message> {
        val settled = server.map { it.token }.filter { it.isNotBlank() }.toSet()
        val pending = local.filter { it.token.isBlank() || it.token !in settled }
        return server + pending
    }

    /**
     * The line beside a bubble, or null.
     *
     * Only two things are worth saying: still sending, and failed. A "seen" line is the
     * *other* person's reading, and it belongs on the last message of the run rather than
     * under every bubble.
     */
    fun bubbleNote(state: Row.Message.State, mine: Boolean, tail: Boolean, seen: Boolean): String? =
        when {
            !mine -> null
            state == Row.Message.State.FAILED -> "Not sent — tap to retry"
            state == Row.Message.State.SENDING -> "Sending…"
            tail && seen -> "Seen"
            else -> null
        }

    /**
     * What the header says about who the customer is writing to.
     *
     * `counterpart` arrives from the server as a phrase ("the rider", "the shop"); this
     * only supplies the lead-in, so the two clients cannot word it differently.
     */
    fun header(counterpart: String, orderNumber: String): String =
        if (orderNumber.isBlank()) "With $counterpart" else "${orderNumber} · with $counterpart"
}
