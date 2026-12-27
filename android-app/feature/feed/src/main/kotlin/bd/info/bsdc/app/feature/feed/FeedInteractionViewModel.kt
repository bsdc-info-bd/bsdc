package bd.info.bsdc.app.feature.feed

import androidx.lifecycle.ViewModel
import bd.info.bsdc.app.core.model.OptimisticUpdateState
import bd.info.bsdc.app.core.model.ReactionKind
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * Screen-scoped state for feed interactions.
 *
 * Reaction and bookmark mutations have independent tokens: saving a bookmark must not cancel a
 * reaction that is still in flight. Reaction and like count share one state machine because the
 * server returns both together; a stale response can correct the confirmed baseline without
 * replacing a newer optimistic tap. The public flows contain only displayed values.
 */
class FeedInteractionViewModel : ViewModel() {
    private data class ReactionValue(
        val kinds: Set<ReactionKind>,
        val likes: Int,
        val counts: Map<ReactionKind, Int> = emptyMap(),
    )

    private data class Entry(
        val reaction: OptimisticUpdateState<ReactionValue>,
        val bookmark: OptimisticUpdateState<Boolean>,
    ) {
        val displayed: PostInteractionState
            get() {
                val kinds = reaction.displayed.kinds
                return PostInteractionState(
                    reaction = primaryReactionOf(kinds),
                    bookmarked = bookmark.displayed,
                    viewerReactions = kinds,
                    reactionCounts = reaction.displayed.counts,
                )
            }

        val displayedLikes: Int get() = reaction.displayed.likes
    }

    private var entries: Map<String, Entry> = emptyMap()
    /** Per-post counters survive a reset so old responses can never reuse a new token. */
    private val tokenCounters = mutableMapOf<String, Long>()
    private val mutableUiState = MutableStateFlow<Map<String, PostInteractionState>>(emptyMap())
    private val mutableLikeCounts = MutableStateFlow<Map<String, Int>>(emptyMap())
    val uiState: StateFlow<Map<String, PostInteractionState>> = mutableUiState.asStateFlow()
    val likeCounts: StateFlow<Map<String, Int>> = mutableLikeCounts.asStateFlow()

    /** Starts a reaction mutation and returns the token required to settle it. */
    @Synchronized
    fun beginReaction(
        postId: String,
        confirmed: PostInteractionState,
        confirmedLikes: Int,
        kind: ReactionKind,
    ): Long {
        val current = entries[postId] ?: entry(postId, confirmed, confirmedLikes)
        val displayed = current.reaction.displayed
        // Toggle only this kind. Other kinds stay in the set when a member adds
        // or removes a reaction, matching set_post_reaction on the server.
        val removing = kind in displayed.kinds
        val nextKinds = if (removing) displayed.kinds - kind else displayed.kinds + kind
        val delta = if (removing) -1 else 1
        val nextLikes = (displayed.likes + delta).coerceAtLeast(0)
        val nextCounts = displayed.counts.toMutableMap()
        if (nextCounts.isNotEmpty()) {
            val nextCount = ((nextCounts[kind] ?: 0) + delta).coerceAtLeast(0)
            if (nextCount == 0) nextCounts.remove(kind) else nextCounts[kind] = nextCount
        }
        val reaction = current.reaction.begin(ReactionValue(nextKinds, nextLikes, nextCounts))
        tokenCounters[postId] = maxOf(tokenCounters[postId] ?: 0L, reaction.nextToken)
        entries = entries + (postId to current.copy(reaction = reaction))
        publish(postId)
        return requireNotNull(reaction.mutation).token
    }

    /** Starts a bookmark mutation without invalidating an in-flight reaction. */
    @Synchronized
    fun beginBookmark(
        postId: String,
        confirmed: PostInteractionState,
        confirmedLikes: Int,
    ): Long {
        val current = entries[postId] ?: entry(postId, confirmed, confirmedLikes)
        val next = !current.bookmark.displayed
        val bookmark = current.bookmark.begin(next)
        tokenCounters[postId] = maxOf(tokenCounters[postId] ?: 0L, bookmark.nextToken)
        entries = entries + (postId to current.copy(bookmark = bookmark))
        publish(postId)
        return requireNotNull(bookmark.mutation).token
    }

    /**
     * Applies a legacy single-reaction response. New clients should use
     * [completeReactionSet], which retains every kind returned by the server.
     */
    @Synchronized
    fun completeReaction(
        postId: String,
        token: Long,
        serverReaction: ReactionKind?,
        serverLikes: Int,
    ): Boolean = completeReactionValue(
        postId,
        token,
        if (serverReaction == null) emptySet() else setOf(serverReaction),
        serverLikes,
    )

    /** Applies the complete viewer set returned by set_post_reaction. */
    @Synchronized
    fun completeReactionSet(
        postId: String,
        token: Long,
        serverReactions: Set<ReactionKind>,
        serverLikes: Int,
        serverCounts: Map<ReactionKind, Int>? = null,
    ): Boolean = completeReactionValue(postId, token, serverReactions, serverLikes, serverCounts)

    private fun completeReactionValue(
        postId: String,
        token: Long,
        serverReactions: Set<ReactionKind>,
        serverLikes: Int,
        serverCounts: Map<ReactionKind, Int>? = null,
    ): Boolean {
        val current = entries[postId] ?: return false
        val previous = current.reaction
        val reaction = previous.complete(
            token,
            ReactionValue(
                serverReactions,
                serverLikes.coerceAtLeast(0),
                serverCounts ?: if (previous.mutation?.token == token) {
                    previous.displayed.counts
                } else {
                    previous.confirmed.counts
                },
            ),
        )
        if (reaction == previous) return false
        entries = entries + (postId to current.copy(reaction = reaction))
        publish(postId)
        return true
    }

    /** Restores the confirmed reaction only when the failing request is still current. */
    @Synchronized
    fun rollbackReaction(postId: String, token: Long): Boolean {
        val current = entries[postId] ?: return false
        if (current.reaction.mutation?.token != token) return false
        val previous = current.reaction
        val reaction = previous.rollback(token)
        if (reaction == previous) return false
        entries = entries + (postId to current.copy(reaction = reaction))
        publish(postId)
        return true
    }

    /** Applies a bookmark response without disturbing an independent pending reaction. */
    @Synchronized
    fun completeBookmark(postId: String, token: Long, saved: Boolean): Boolean {
        val current = entries[postId] ?: return false
        val previous = current.bookmark
        val bookmark = previous.complete(token, saved)
        if (bookmark == previous) return false
        entries = entries + (postId to current.copy(bookmark = bookmark))
        publish(postId)
        return true
    }

    /** Restores the confirmed bookmark only when the failing request is still current. */
    @Synchronized
    fun rollbackBookmark(postId: String, token: Long): Boolean {
        val current = entries[postId] ?: return false
        if (current.bookmark.mutation?.token != token) return false
        val previous = current.bookmark
        val bookmark = previous.rollback(token)
        if (bookmark == previous) return false
        entries = entries + (postId to current.copy(bookmark = bookmark))
        publish(postId)
        return true
    }

    /**
     * Merges an append-page interaction without cancelling a pending optimistic mutation.
     * Each value is independent: a pending reaction does not block a bookmark snapshot.
     */
    @Synchronized
    fun syncInteraction(
        postId: String,
        confirmed: PostInteractionState,
        confirmedLikes: Int,
    ) {
        val current = entries[postId] ?: entry(postId, confirmed, confirmedLikes)
        val reaction = current.reaction.confirm(
            ReactionValue(confirmed.reactionKinds, confirmedLikes.coerceAtLeast(0), confirmed.reactionCounts),
        )
        val bookmark = current.bookmark.confirm(confirmed.bookmarked)
        entries = entries + (postId to Entry(reaction, bookmark))
        publish(postId)
    }

    /** Drops pending work for one post after a page-one refresh or explicit reset. */
    @Synchronized
    fun resetInteraction(
        postId: String,
        confirmed: PostInteractionState,
        confirmedLikes: Int,
    ) {
        val current = entries[postId] ?: entry(postId, confirmed, confirmedLikes)
        val reaction = current.reaction.reset(
            ReactionValue(confirmed.reactionKinds, confirmedLikes.coerceAtLeast(0), confirmed.reactionCounts),
        )
        val bookmark = current.bookmark.reset(confirmed.bookmarked)
        entries = entries + (postId to Entry(reaction, bookmark))
        publish(postId)
    }

    /**
     * Invalidates all pending work after a page-one refresh or account/tab change.
     * Entries are cleared, while [tokenCounters] survive so a late response cannot collide with
     * a new mutation for the same post.
     */
    @Synchronized
    fun resetAll() {
        entries = emptyMap()
        mutableUiState.value = emptyMap()
        mutableLikeCounts.value = emptyMap()
    }

    /** The current displayed interaction, including any pending optimistic value. */
    @Synchronized
    fun displayedInteraction(postId: String): PostInteractionState? = entries[postId]?.displayed

    /** The currently displayed like count, or null when this post has not been synchronized. */
    @Synchronized
    fun displayedLikes(postId: String): Int? = entries[postId]?.displayedLikes

    private fun entry(
        postId: String,
        confirmed: PostInteractionState,
        confirmedLikes: Int,
    ): Entry {
        // A newly created entry after resetAll must start above every token issued for this post.
        val token = tokenCounters[postId] ?: 0L
        return Entry(
            reaction = OptimisticUpdateState(
                confirmed = ReactionValue(
                    confirmed.reactionKinds,
                    confirmedLikes.coerceAtLeast(0),
                    confirmed.reactionCounts,
                ),
                nextToken = token,
                confirmedToken = token,
            ),
            bookmark = OptimisticUpdateState(
                confirmed = confirmed.bookmarked,
                nextToken = token,
                confirmedToken = token,
            ),
        )
    }

    private fun publish(postId: String) {
        val entry = entries[postId] ?: return
        mutableUiState.value = mutableUiState.value + (postId to entry.displayed)
        mutableLikeCounts.value = mutableLikeCounts.value + (postId to entry.displayedLikes)
    }
}
