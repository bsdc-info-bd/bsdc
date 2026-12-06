package bd.info.undal.app.core

/**
 * The loop controller: the local rule that stops a sound when no message will arrive.
 *
 * A dispatch offer starts a looping tone. The tone is stopped by a message — `delivered`,
 * `cancelled`, or an offer that someone else claimed — and **a message that was never
 * delivered cannot stop a sound**. That is the whole problem. A phone in a basement, in
 * Doze, with the app killed, receives nothing at all, and a loop that waits for a stop
 * message runs until the battery dies.
 *
 * So the ceiling is local. It is a property of the phone, not of the network, and it holds
 * in the one case that matters: total loss of connectivity.
 *
 * This class is deliberately not an Android class. It holds the logic — when to start, when
 * to stop, when to restart — and a thin service in `:app` does the actual `MediaPlayer`
 * work. That split is why this file can be tested on a plain JVM, in a second, without an
 * emulator: the loop policy is the part that was ever wrong.
 *
 * ```
 * start("offer:rider-1", now = 0)       → Ringing(key, startedAt = 0, deadline = 45_000)
 * start("offer:rider-1", now = 10_000)  → Ringing(… startedAt = 0)   // replaces, not stacks
 * stop("offer:rider-1", now = 12_000)   → Silent
 * ```
 */
object LoopController {

    /** What the tone should be doing right now. */
    sealed interface State {
        /** Nothing is sounding. */
        data object Silent : State

        /**
         * A tone is sounding for [key], started at [startedAt], and must be stopped by
         * [deadline] whatever else happens.
         */
        data class Ringing(
            val key: String,
            val startedAt: Long,
            val deadline: Long,
            val channelId: String,
        ) : State
    }

    /**
     * Begin (or continue) ringing for [key].
     *
     * Re-ringing the same key **does not restart the clock**. An offer re-sent by the
     * dispatch loop — and it is re-sent, every 20 s — would otherwise extend its own
     * ceiling indefinitely, and a rider who never touches their phone would hear the tone
     * until the offer was withdrawn. The deadline belongs to the first send.
     *
     * A different key replaces the ringing outright, which is the per-rider collapse rule
     * seen from the client side: one rider, one live offer, one tone.
     */
    fun start(
        key: String,
        channelId: String,
        now: Long,
        ceilingMs: Long = NotificationChannels.LOOP_CEILING_MS,
        current: State = State.Silent,
    ): State {
        if (current is State.Ringing && current.key == key) return current
        return State.Ringing(
            key = key,
            startedAt = now,
            deadline = now + ceilingMs,
            channelId = channelId,
        )
    }

    /**
     * What the tone should be doing at [now].
     *
     * Called from the service's own timer, so a phone that has received nothing since the
     * offer still stops on time. `>=` rather than `>`: a deadline is inclusive, and the
     * test for the boundary is the one that would have caught an off-by-one that kept a
     * tone alive for one extra tick.
     */
    fun tick(now: Long, current: State): State {
        return when {
            current !is State.Ringing -> State.Silent
            now >= current.deadline -> State.Silent
            else -> current
        }
    }

    /**
     * Stop, by key. A stop for a key that is not ringing is a no-op, not an error: the stop
     * message for an offer may arrive twice, and arriving twice is normal, not exceptional.
     */
    fun stop(key: String, current: State): State {
        return if (current is State.Ringing && current.key == key) State.Silent else current
    }

    /**
     * Whether a notification of [type] stops the tone for [key].
     *
     * This is the client half of `loopPlanFor(...).stopOn` in the Worker. `rider_assigned`
     * stops it too, and that one is easy to forget: it is the message another rider's
     * acceptance triggers on *this* phone, and without it the losing riders keep ringing
     * for an order that no longer exists.
     */
    fun stops(type: String): Boolean =
        type == "delivered" || type == "cancelled" || type == "rider_assigned"

    /** Milliseconds left before the ceiling, clamped at zero. For the UI's countdown ring. */
    fun remaining(now: Long, current: State): Long {
        if (current !is State.Ringing) return 0L
        return (current.deadline - now).coerceAtLeast(0L)
    }
}
