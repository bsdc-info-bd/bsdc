package bd.info.bsdc.app.feature.feed

import bd.info.bsdc.app.core.model.FeedPost
import bd.info.bsdc.app.core.model.PollOptionModel
import bd.info.bsdc.app.core.model.PostKind
import bd.info.bsdc.app.core.model.PostMediaModel
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class CommentPermalinkScrollTest {
    private val thread = listOf(
        FeedComment(id = "root", postId = "post", createdAt = "2026-10-01T10:00:00Z"),
        FeedComment(
            id = "child",
            postId = "post",
            parentId = "root",
            depth = 1,
            createdAt = "2026-10-01T11:00:00Z",
        ),
    )

    private fun post(
        body: String = "",
        coverUrl: String = "",
        kind: PostKind = PostKind.POST,
        code: String = "",
        poll: List<PollOptionModel> = emptyList(),
        media: List<PostMediaModel> = emptyList(),
    ) = FeedPost(
        id = "post",
        slug = "post",
        body = body,
        coverUrl = coverUrl,
        kind = kind,
        code = code,
        poll = poll,
        media = media,
    )

    @Test
    fun `index includes every optional item before the comments`() {
        assertEquals(5, commentPermalinkListIndex(post(), thread, false, false, "child"))
        assertEquals(6, commentPermalinkListIndex(post(), thread, false, true, "child"))
        assertEquals(6, commentPermalinkListIndex(post(coverUrl = "cover"), thread, false, false, "child"))
        assertEquals(6, commentPermalinkListIndex(post(body = "body"), thread, false, false, "child"))
        assertEquals(
            6,
            commentPermalinkListIndex(post(kind = PostKind.SNIPPET, code = "code"), thread, false, false, "child"),
        )
        assertEquals(
            6,
            commentPermalinkListIndex(
                post(kind = PostKind.POLL, poll = listOf(PollOptionModel(id = "one", label = "One"))),
                thread,
                false,
                false,
                "child",
            ),
        )
    }

    @Test
    fun `split article body reserves its two body items and inline ad`() {
        val body = "a".repeat(500) + "\n\n" + "b".repeat(500)
        assertEquals(
            8,
            commentPermalinkListIndex(post(body = body, kind = PostKind.ARTICLE), thread, false, false, "child"),
        )
    }

    @Test
    fun `missing loading or unknown rows never produce a scroll target`() {
        assertNull(commentPermalinkListIndex(post(), thread, true, false, "child"))
        assertNull(commentPermalinkListIndex(post(), thread, false, false, "missing"))
        assertNull(commentPermalinkListIndex(post(), thread, false, false, null))
        assertNull(commentPermalinkListIndex(post(), thread, false, false, " "))
    }
}
