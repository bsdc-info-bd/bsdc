package bd.info.bsdc.app.feature.messenger

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull

/** Pure decoding for the Phoenix v1 JSON envelope used by Supabase Realtime. */
internal object RealtimeFrameProtocol {
    /**
     * Supabase's JavaScript SDK prefixes the logical channel name with `realtime:` for Phoenix.
     * The database authorizer sees the logical name through realtime.topic(), without that prefix.
     */
    fun conversationTopic(conversationId: String): String = wireTopic("conversation:$conversationId")
    fun inboxTopic(viewerUid: String): String = wireTopic("inbox:$viewerUid")
    fun notificationsTopic(viewerUid: String): String = wireTopic("notifications:$viewerUid")

    fun authorizationTopic(wireTopic: String): String = wireTopic.removePrefix("realtime:")

    private fun wireTopic(logicalTopic: String): String = "realtime:$logicalTopic"

    data class Reply(
        val ref: String?,
        val status: String?,
        val topic: String?,
    )

    fun reply(frame: JsonObject): Reply? {
        if (string(frame, "event") != "phx_reply") return null
        val payload = frame["payload"] as? JsonObject ?: return null
        return Reply(
            // Phoenix puts ref and join_ref on the envelope, not inside payload.
            ref = string(frame, "ref") ?: string(payload, "ref"),
            status = string(payload, "status"),
            topic = string(frame, "topic"),
        )
    }

    fun isReplyFor(frame: JsonObject, topic: String, ref: String): Boolean {
        val reply = reply(frame) ?: return false
        return reply.topic == topic && reply.ref == ref
    }

    fun hasTopic(frame: JsonObject, topic: String): Boolean = string(frame, "topic") == topic

    fun string(frame: JsonObject, key: String): String? =
        (frame[key] as? JsonPrimitive)?.contentOrNull
}
