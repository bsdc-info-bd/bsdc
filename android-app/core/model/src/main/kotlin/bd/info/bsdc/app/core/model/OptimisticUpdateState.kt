package bd.info.bsdc.app.core.model

/** One optimistic mutation and the token used to acknowledge or reject it. */
data class OptimisticMutation<T>(val token: Long, val value: T)

/**
 * Immutable confirmed/pending state for one screen value.
 *
 * Starting a newer mutation invalidates older completions. A late success may advance the
 * confirmed baseline while a newer mutation is still pending, but it can never replace that
 * newer optimistic value or a newer confirmed result. This matters for rapid reactions and
 * bookmarks: a late failure must not roll back a newer tap.
 */
data class OptimisticUpdateState<T>(
    val confirmed: T,
    val mutation: OptimisticMutation<T>? = null,
    val nextToken: Long = 0L,
    /** Token of the mutation/refresh that last established [confirmed]. */
    val confirmedToken: Long = 0L,
) {
    val displayed: T get() = mutation?.value ?: confirmed
    val isPending: Boolean get() = mutation != null

    fun begin(next: T): OptimisticUpdateState<T> {
        val token = nextToken + 1L
        return copy(
            mutation = OptimisticMutation(token, next),
            nextToken = token,
        )
    }

    /**
     * Applies a server result without allowing an older response to overwrite newer state.
     *
     * A response for the current mutation clears the pending value. A response for an older
     * mutation can advance [confirmed] only when it is newer than the last confirmed baseline;
     * the still-pending optimistic value remains displayed. Unknown/future tokens are ignored.
     */
    fun complete(token: Long, serverValue: T): OptimisticUpdateState<T> {
        if (token > nextToken || token <= confirmedToken) return this
        val currentMutation = mutation?.token == token
        val olderThanPending = mutation != null && token < mutation.token
        if (!currentMutation && !olderThanPending && mutation != null) return this

        // With no pending mutation, a late response can still be the newest confirmed result.
        // With a newer pending mutation, update only the baseline; [displayed] stays optimistic.
        return copy(
            confirmed = serverValue,
            mutation = if (currentMutation) null else mutation,
            confirmedToken = token,
        )
    }

    /**
     * Advances the confirmed baseline after an append-page snapshot when no mutation is pending.
     * A pending mutation keeps its own baseline and remains displayed; a page-one refresh must
     * use [reset] instead when it needs to invalidate that request.
     */
    fun confirm(serverValue: T): OptimisticUpdateState<T> {
        if (mutation != null) return this
        return copy(confirmed = serverValue, confirmedToken = nextToken)
    }

    /** Rolls back only the matching mutation; stale failures are ignored. */
    fun rollback(token: Long): OptimisticUpdateState<T> {
        if (mutation?.token != token) return this
        return copy(mutation = null)
    }

    /**
     * Replaces confirmed state after a refresh without retaining stale pending work.
     * Keep [nextToken] monotonic: a late completion from before a refresh must not
     * become valid again when a new mutation happens to receive the same number.
     */
    fun reset(confirmedValue: T): OptimisticUpdateState<T> = copy(
        confirmed = confirmedValue,
        mutation = null,
        confirmedToken = nextToken,
    )
}
