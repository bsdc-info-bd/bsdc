package bd.info.undal.app.core

/**
 * The 60-second offer, and the reason this is a pure function instead of a `Timer`.
 *
 * R3's offer expires in sixty seconds and the response is decided by the *server's*
 * clock — `expires_at` comes from Postgres. The handset's clock cannot be trusted:
 * a phone whose clock is two minutes fast would show an offer that has already
 * expired, and a phone whose clock is slow would let a rider tap Accept on a dead
 * offer. So the countdown is computed from a server-provided absolute time and an
 * offset measured once, and the screen renders whatever this returns.
 *
 * Everything here is testable without Android, which is why it is in `core` and not
 * in a composable.
 */
object Countdown {

    /** What a countdown should render, and whether the button is still live. */
    data class Tick(
        /** Whole seconds remaining, floored at zero. Never negative. */
        val secondsRemaining: Int,
        /** True while a rider may still accept. */
        val actionable: Boolean,
        /** True when the ring should turn amber: the last third of the window. */
        val urgent: Boolean,
        /** 0.0..1.0 of the original window, for a progress ring. */
        val fraction: Float,
    ) {
        val label: String get() = "${secondsRemaining}s"
    }

    /**
     * Seconds remaining, from two absolute times.
     *
     * `Math.ceil` and not `floor`: at 0.4 s remaining a rider should see `1s`, not
     * `0s`, because a screen that says zero is a screen a rider believes has gone.
     * Zero is reserved for genuinely expired.
     */
    fun remainingSeconds(expiresAtMillis: Long, nowMillis: Long): Int {
        val deltaMs = expiresAtMillis - nowMillis
        if (deltaMs <= 0L) return 0
        return Math.ceil(deltaMs / 1000.0).toInt()
    }

    /**
     * The tick for a `totalSeconds` window.
     *
     * `urgent` starts at one third of the window (20 s of 60): early enough that a
     * rider is warned while the offer is still worth accepting, late enough that it
     * is not crying wolf from the first second — an amber-at-55s ring is a ring
     * nobody reads.
     */
    fun tick(expiresAtMillis: Long, nowMillis: Long, totalSeconds: Int = 60): Tick {
        require(totalSeconds > 0) { "a countdown needs a positive window" }
        val seconds = remainingSeconds(expiresAtMillis, nowMillis)
        val fraction = (seconds.toFloat() / totalSeconds.toFloat()).coerceIn(0f, 1f)
        return Tick(
            secondsRemaining = seconds,
            actionable = seconds > 0,
            urgent = seconds > 0 && seconds <= totalSeconds / 3,
            fraction = fraction,
        )
    }

    /**
     * How long to wait before re-rendering.
     *
     * The client re-renders on a short interval, but the interval shrinks in the
     * last five seconds so the digit changes exactly when it should rather than up
     * to a second late — a countdown that ever shows `2s` twice is a countdown a
     * rider does not trust.
     */
    fun nextFrameMillis(secondsRemaining: Int): Long =
        if (secondsRemaining in 1..5) 250L else 1000L
}
