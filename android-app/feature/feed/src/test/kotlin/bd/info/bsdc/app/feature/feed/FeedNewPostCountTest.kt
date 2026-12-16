package bd.info.bsdc.app.feature.feed

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class FeedNewPostCountTest {
    @Test
    fun acceptsNonNegativeIntegerResponsesWithWhitespace() {
        assertEquals(0, FeedNewPostCount.parse(" 0\n"))
        assertEquals(12, FeedNewPostCount.parse(" 12 "))
    }

    @Test
    fun invalidAndNegativeResponsesAreUnknownRatherThanZero() {
        assertNull(FeedNewPostCount.parse(""))
        assertNull(FeedNewPostCount.parse("not-a-count"))
        assertNull(FeedNewPostCount.parse("-1"))
        assertNull(FeedNewPostCount.parse("999999999999999999999"))
    }
}
