package bd.info.bsdc.app.feature.feed

import bd.info.bsdc.app.core.model.FeedPost
import org.junit.Assert.assertEquals
import org.junit.Test

class FeedCoverRankingTest {
    private fun post(id: String, cover: String = "", views: Int = 0) = FeedPost(
        id = id,
        coverUrl = cover,
        views = views,
    )

    @Test
    fun `cover posts lead and high reach orders the lead group`() {
        val uncovered = post("uncovered", views = 1000)
        val low = post("low", "https://img.example/low.jpg", 1)
        val high = post("high", "https://img.example/high.jpg", 50)
        assertEquals(
            listOf("high", "low", "uncovered"),
            FeedCoverRanking.coverLed(listOf(uncovered, low, high)).map { it.id },
        )
    }

    @Test
    fun `non cover order is stable`() {
        val first = post("first")
        val second = post("second")
        assertEquals(
            listOf("first", "second"),
            FeedCoverRanking.coverLed(listOf(first, second)).map { it.id },
        )
    }
}
