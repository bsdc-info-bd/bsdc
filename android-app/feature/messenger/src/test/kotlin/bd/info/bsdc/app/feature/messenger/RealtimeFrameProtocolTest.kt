package bd.info.bsdc.app.feature.messenger

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class RealtimeFrameProtocolTest {
    private val json = Json

    @Test
    fun `wire topics preserve backend authorized logical names`() {
        val conversation = RealtimeFrameProtocol.conversationTopic("thread-1")
        val inbox = RealtimeFrameProtocol.inboxTopic("member-1")
        val notifications = RealtimeFrameProtocol.notificationsTopic("member-1")
        assertEquals("realtime:conversation:thread-1", conversation)
        assertEquals("realtime:inbox:member-1", inbox)
        assertEquals("realtime:notifications:member-1", notifications)
        assertEquals("conversation:thread-1", RealtimeFrameProtocol.authorizationTopic(conversation))
        assertEquals("inbox:member-1", RealtimeFrameProtocol.authorizationTopic(inbox))
        assertEquals("notifications:member-1", RealtimeFrameProtocol.authorizationTopic(notifications))
    }

    @Test
    fun `join reply uses envelope ref and topic`() {
        val frame = obj(
            """{
              "topic":"realtime:conversation:one",
              "event":"phx_reply",
              "payload":{"status":"ok","response":{}},
              "ref":"42",
              "join_ref":"42"
            }""",
        )

        assertTrue(RealtimeFrameProtocol.isReplyFor(frame, "realtime:conversation:one", "42"))
        assertEquals("ok", RealtimeFrameProtocol.reply(frame)?.status)
    }

    @Test
    fun `payload ref fallback does not accept another topic or request`() {
        val frame = obj(
            """{
              "topic":"realtime:conversation:two",
              "event":"phx_reply",
              "payload":{"status":"ok","ref":"42"},
              "ref":"41"
            }""",
        )

        assertFalse(RealtimeFrameProtocol.isReplyFor(frame, "realtime:conversation:one", "42"))
        assertFalse(RealtimeFrameProtocol.isReplyFor(frame, "realtime:conversation:two", "42"))
    }

    @Test
    fun `null and malformed primitive fields are ignored safely`() {
        val frame = obj("""{"topic":null,"event":null,"payload":null,"ref":null}""")

        assertFalse(RealtimeFrameProtocol.hasTopic(frame, "realtime:conversation:one"))
        assertEquals(null, RealtimeFrameProtocol.reply(frame))
    }

    private fun obj(value: String) = json.parseToJsonElement(value).jsonObject
}
