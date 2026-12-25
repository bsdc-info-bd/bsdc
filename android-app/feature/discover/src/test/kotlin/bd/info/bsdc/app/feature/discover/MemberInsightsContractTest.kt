package bd.info.bsdc.app.feature.discover

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class MemberInsightsContractTest {
    private val payload = """
        {
          "timezone":"Asia/Dhaka","timezone_source":"device",
          "current_streak":4,"longest_streak":7,"active_today":false,
          "last_active_date":"2026-12-24","active_dates":["2026-12-24"],
          "reminder_enabled":true,"reminder_time":"09:00","mini_ai_enabled":true,
          "suggestions":[{"key":"learning","condition":"learning_idle",
            "title":{"en":"Continue learning","bn":"শেখা চালিয়ে যান"},
            "body":{"en":"Pick up your next lesson.","bn":"পরবর্তী পাঠ শুরু করুন।"},
            "url":"/learn"}]
        }
    """.trimIndent()

    @Test
    fun `parses scalar and wrapped RPC responses with bilingual suggestions`() {
        val direct = parseMemberInsightsResponse(payload)
        val wrapped = parseMemberInsightsResponse("[$payload]")
        assertEquals(4, direct?.currentStreak)
        assertEquals(direct, wrapped)
        assertEquals("শেখা চালিয়ে যান", direct?.suggestions?.single()?.title?.bn)
        assertEquals("/learn", direct?.suggestions?.single()?.url)
    }

    @Test
    fun `rejects malformed envelopes and external suggestion destinations`() {
        assertNull(parseMemberInsightsResponse("not json"))
        assertNull(parseMemberInsightsResponse("{}"))
        val unsafe = payload.replace("/learn", "https://example.com/phish")
        assertEquals("/", parseMemberInsightsResponse(unsafe)?.suggestions?.single()?.url)
        assertEquals("/streak", safeMemberInternalPath("//example.com"))
        assertEquals("/streak", safeMemberInternalPath("/%2e%2e/admin"))
        assertEquals("/streak", safeMemberInternalPath("/p/foo%2Fbar"))
    }

    @Test
    fun `disabled Mini AI suppresses cached suggestions and answers`() {
        val disabled = parseMemberInsightsResponse(
            payload.replace("\"mini_ai_enabled\":true", "\"mini_ai_enabled\":false"),
        )!!
        assertTrue(disabled.suggestions.isEmpty())
        val answer = answerMiniAi("help me continue learning", disabled)
        assertNull(answer.url)
        assertTrue(answer.text.en.contains("turned off"))
    }

    @Test
    fun `deterministic engine handles the Mini AI explanation before jobs`() {
        val answer = answerMiniAi("How does Mini AI work?", null)
        assertTrue(answer.text.en.contains("does not send"))
        assertNull(answer.url)
        val bangla = answerMiniAi("শেখা চালিয়ে যেতে সাহায্য করুন", null)
        assertTrue(bangla.text.bn.contains("পরবর্তী পাঠ"))
        assertEquals("/learn", bangla.url)
        val fallback = answerMiniAi(" ", null)
        assertEquals("/", fallback.url)
        assertTrue(fallback.text.en.contains("Try a quick prompt"))
    }
}
