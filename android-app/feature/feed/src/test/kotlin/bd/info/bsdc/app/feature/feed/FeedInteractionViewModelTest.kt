package bd.info.bsdc.app.feature.feed

import bd.info.bsdc.app.core.model.ReactionKind
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class FeedInteractionViewModelTest {
    private val initial = PostInteractionState()

    @Test
    fun `late reaction failure cannot roll back a newer tap`() {
        val viewModel = FeedInteractionViewModel()
        viewModel.syncInteraction("post", initial, confirmedLikes = 10)
        val first = viewModel.beginReaction("post", initial, 10, ReactionKind.SUPPORT)
        // Deliberately pass the old snapshot: the ViewModel must use its current pending value.
        val second = viewModel.beginReaction("post", initial, 11, ReactionKind.SUPPORT)

        assertFalse(viewModel.rollbackReaction("post", first))
        assertNull(viewModel.uiState.value.getValue("post").reaction)
        assertEquals(10, viewModel.likeCounts.value.getValue("post"))

        assertTrue(viewModel.completeReaction("post", second, null, 10))
        assertNull(viewModel.uiState.value.getValue("post").reaction)
        assertEquals(10, viewModel.likeCounts.value.getValue("post"))
    }

    @Test
    fun `late success updates rollback baseline without replacing newer optimistic value`() {
        val viewModel = FeedInteractionViewModel()
        viewModel.syncInteraction("post", initial, confirmedLikes = 10)
        val first = viewModel.beginReaction("post", initial, 10, ReactionKind.SUPPORT)
        // Deliberately pass the old snapshot: the ViewModel must use its current pending value.
        val second = viewModel.beginReaction("post", initial, 11, ReactionKind.SUPPORT)

        assertTrue(viewModel.completeReaction("post", first, ReactionKind.SUPPORT, 11))
        assertNull(viewModel.uiState.value.getValue("post").reaction)
        assertEquals(10, viewModel.likeCounts.value.getValue("post"))

        assertTrue(viewModel.rollbackReaction("post", second))
        assertEquals(ReactionKind.SUPPORT, viewModel.uiState.value.getValue("post").reaction)
        assertEquals(11, viewModel.likeCounts.value.getValue("post"))
    }

    @Test
    fun `late success cannot overwrite a newer confirmed result`() {
        val viewModel = FeedInteractionViewModel()
        viewModel.syncInteraction("post", initial, confirmedLikes = 10)
        val first = viewModel.beginReaction("post", initial, 10, ReactionKind.SUPPORT)
        // Deliberately pass the old snapshot: the ViewModel must use its current pending value.
        val second = viewModel.beginReaction("post", initial, 11, ReactionKind.SUPPORT)

        viewModel.completeReaction("post", second, null, 10)
        assertFalse(viewModel.completeReaction("post", first, ReactionKind.SUPPORT, 11))
        assertNull(viewModel.uiState.value.getValue("post").reaction)
        assertEquals(10, viewModel.likeCounts.value.getValue("post"))
    }

    @Test
    fun `reset invalidates old responses and never reuses their token`() {
        val viewModel = FeedInteractionViewModel()
        viewModel.syncInteraction("post", initial, confirmedLikes = 10)
        val first = viewModel.beginReaction("post", initial, 10, ReactionKind.SUPPORT)

        viewModel.resetAll()
        viewModel.syncInteraction("post", initial, confirmedLikes = 20)
        val second = viewModel.beginReaction("post", initial, 20, ReactionKind.SUPPORT)

        assertTrue(second > first)
        assertFalse(viewModel.completeReaction("post", first, null, 999))
        assertEquals(ReactionKind.SUPPORT, viewModel.uiState.value.getValue("post").reaction)
        assertEquals(21, viewModel.likeCounts.value.getValue("post"))
    }

    @Test
    fun `bookmark completion does not cancel an independent reaction`() {
        val viewModel = FeedInteractionViewModel()
        viewModel.syncInteraction("post", initial, confirmedLikes = 10)
        val reaction = viewModel.beginReaction("post", initial, 10, ReactionKind.SUPPORT)
        val displayed = viewModel.uiState.value.getValue("post")
        val bookmark = viewModel.beginBookmark("post", displayed, 11)

        assertTrue(viewModel.completeBookmark("post", bookmark, saved = true))
        assertEquals(ReactionKind.SUPPORT, viewModel.uiState.value.getValue("post").reaction)
        assertTrue(viewModel.uiState.value.getValue("post").bookmarked)
        assertEquals(11, viewModel.likeCounts.value.getValue("post"))

        assertTrue(viewModel.rollbackReaction("post", reaction))
        assertNull(viewModel.uiState.value.getValue("post").reaction)
        assertTrue(viewModel.uiState.value.getValue("post").bookmarked)
        assertEquals(10, viewModel.likeCounts.value.getValue("post"))
    }

    @Test
    fun `rapid bookmark taps use the current pending value`() {
        val viewModel = FeedInteractionViewModel()
        viewModel.syncInteraction("post", initial, confirmedLikes = 10)
        val first = viewModel.beginBookmark("post", initial, confirmedLikes = 10)
        // The second callback still sees the old snapshot; the ViewModel must toggle again.
        val second = viewModel.beginBookmark("post", initial, confirmedLikes = 10)

        assertFalse(viewModel.uiState.value.getValue("post").bookmarked)
        assertFalse(viewModel.rollbackBookmark("post", first))
        assertFalse(viewModel.uiState.value.getValue("post").bookmarked)
        assertTrue(viewModel.rollbackBookmark("post", second))
        assertFalse(viewModel.uiState.value.getValue("post").bookmarked)
    }

    @Test
    fun `adding one kind preserves the other viewer reactions and counts`() {
        val viewModel = FeedInteractionViewModel()
        val initial = PostInteractionState().withReactions(
            setOf(ReactionKind.LIKE, ReactionKind.SUPPORT),
            mapOf(ReactionKind.LIKE to 2, ReactionKind.SUPPORT to 1),
        )
        viewModel.syncInteraction("post", initial, confirmedLikes = 3)

        val token = viewModel.beginReaction("post", initial, 3, ReactionKind.FIRE)
        val optimistic = viewModel.uiState.value.getValue("post")
        assertEquals(setOf(ReactionKind.LIKE, ReactionKind.SUPPORT, ReactionKind.FIRE), optimistic.viewerReactions)
        assertEquals(4, viewModel.likeCounts.value.getValue("post"))
        assertEquals(1, optimistic.reactionCounts.getValue(ReactionKind.FIRE))

        assertTrue(viewModel.completeReactionSet(
            "post",
            token,
            setOf(ReactionKind.LIKE, ReactionKind.SUPPORT, ReactionKind.FIRE),
            4,
            mapOf(ReactionKind.LIKE to 2, ReactionKind.SUPPORT to 1, ReactionKind.FIRE to 1),
        ))
        val confirmed = viewModel.uiState.value.getValue("post")
        assertEquals(setOf(ReactionKind.LIKE, ReactionKind.SUPPORT, ReactionKind.FIRE), confirmed.reactionKinds)
        assertEquals(1, confirmed.reactionCounts.getValue(ReactionKind.SUPPORT))
    }

    @Test
    fun `removing one kind does not remove a different selected kind`() {
        val viewModel = FeedInteractionViewModel()
        val initial = PostInteractionState().withReactions(
            setOf(ReactionKind.LIKE, ReactionKind.SUPPORT),
            mapOf(ReactionKind.LIKE to 2, ReactionKind.SUPPORT to 1),
        )
        viewModel.syncInteraction("post", initial, confirmedLikes = 3)

        val token = viewModel.beginReaction("post", initial, 3, ReactionKind.SUPPORT)
        val optimistic = viewModel.uiState.value.getValue("post")
        assertEquals(setOf(ReactionKind.LIKE), optimistic.viewerReactions)
        assertEquals(ReactionKind.LIKE, optimistic.reaction)
        assertEquals(2, viewModel.likeCounts.value.getValue("post"))
        assertFalse(optimistic.reactionCounts.containsKey(ReactionKind.SUPPORT))

        assertTrue(viewModel.completeReactionSet(
            "post",
            token,
            setOf(ReactionKind.LIKE),
            2,
            mapOf(ReactionKind.LIKE to 2),
        ))
        assertEquals(setOf(ReactionKind.LIKE), viewModel.uiState.value.getValue("post").reactionKinds)
    }

    @Test
    fun `removing the final viewer kind decrements its global count`() {
        val viewModel = FeedInteractionViewModel()
        val initial = PostInteractionState().withReactions(
            setOf(ReactionKind.LIKE),
            mapOf(ReactionKind.LIKE to 3),
        )
        viewModel.syncInteraction("post", initial, confirmedLikes = 3)

        viewModel.beginReaction("post", initial, 3, ReactionKind.LIKE)

        assertEquals(2, viewModel.likeCounts.value.getValue("post"))
        assertEquals(2, viewModel.uiState.value.getValue("post").reactionCounts.getValue(ReactionKind.LIKE))
        assertTrue(viewModel.uiState.value.getValue("post").reactionKinds.isEmpty())
    }

    @Test
    fun `legacy comment liked flag means the like kind`() {
        val comment = FeedComment(id = "comment", postId = "post").withReactionSummary(
            ReactionSummary(
                total = 2,
                counts = mapOf(ReactionKind.FIRE to 2),
                viewerReactions = setOf(ReactionKind.FIRE),
            ),
        )
        assertFalse(comment.liked)
        assertEquals(setOf(ReactionKind.FIRE), comment.reactionKinds)
    }

    @Test
    fun `primary reaction follows legacy lexical wire order`() {
        val state = PostInteractionState().withReactions(
            setOf(ReactionKind.SUPPORT, ReactionKind.FIRE),
        )
        assertEquals(ReactionKind.FIRE, state.reaction)
    }
}
