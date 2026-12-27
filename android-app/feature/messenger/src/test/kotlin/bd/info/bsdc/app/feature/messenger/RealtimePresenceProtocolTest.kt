package bd.info.bsdc.app.feature.messenger

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Test

class RealtimePresenceProtocolTest {
    private val json = Json

    @Test
    fun `full state accepts metas and already transformed arrays`() {
        val state = obj(
            """{
              "uid-a":{"metas":[{"uid":"uid-a","at":1}]},
              "uid-b":[{"uid":"uid-b"}]
            }""",
        )

        assertEquals(setOf("uid-a", "uid-b"), RealtimePresenceProtocol.stateUids(state))
    }

    @Test
    fun `payload envelopes are unwrapped without treating event names as users`() {
        val state = obj(
            """{"event":"state","payload":{"uid-a":{"metas":[{"uid":"uid-a"}]}}}""",
        )

        assertEquals(setOf("uid-a"), RealtimePresenceProtocol.stateUids(state))
    }

    @Test
    fun `diff adds joins and removes leaves including empty metas`() {
        val current = setOf("uid-a", "uid-b", "uid-c")
        val diff = obj(
            """{
              "joins":{"uid-d":{"metas":[{"uid":"uid-d"}]}},
              "leaves":{
                "uid-b":{"metas":[{"uid":"uid-b"}]},
                "uid-c":{"metas":[]}
              }
            }""",
        )

        assertEquals(
            setOf("uid-a", "uid-d"),
            RealtimePresenceProtocol.applyDiff(current, diff),
        )
    }

    @Test
    fun `malformed diff leaves the last known state intact`() {
        val current = setOf("uid-a")
        assertEquals(current, RealtimePresenceProtocol.applyDiff(current, obj("{\"event\":\"sync\"}")))
        assertEquals(emptySet<String>(), RealtimePresenceProtocol.stateUids(obj("{\"event\":\"sync\"}")))
        assertEquals(null, RealtimePresenceProtocol.decodeState(obj("{\"event\":\"sync\"}")))
        assertEquals(emptySet<String>(), RealtimePresenceProtocol.decodeState(obj("{}")))
    }

    @Test
    fun `empty leave arrays remove the presence key`() {
        val diff = obj("""{"leaves":{"uid-a":[]}}""")
        assertEquals(emptySet<String>(), RealtimePresenceProtocol.applyDiff(setOf("uid-a"), diff))
    }

    private fun obj(value: String) = json.parseToJsonElement(value).jsonObject
}
