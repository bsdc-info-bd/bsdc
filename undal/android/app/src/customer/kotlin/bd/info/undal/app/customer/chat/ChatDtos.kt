package bd.info.undal.app.customer.chat

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/**
 * The order thread's wire shapes — R44.
 *
 * Mirrors `workers/dispatch/src/services/support.ts` field for field. Three details
 * are load-bearing and are commented where they appear:
 *
 *  * `mine` is the server's, not `senderUid == myUid`: support can join a thread and the
 *    customer's own uid is not the only thing that decides the bubble's side.
 *  * `created` on a send distinguishes a first write from a retry, and both are success.
 *  * `canReply` is false on a finished order, which turns the field into a support row.
 */

@Serializable
data class ThreadMessageDto(
    @SerialName("id") val id: String,
    @SerialName("senderUid") val senderUid: String = "",
    @SerialName("fromRole") val fromRole: String = "support",
    @SerialName("body") val body: String = "",
    @SerialName("quickKey") val quickKey: String = "",
    @SerialName("createdAt") val createdAt: String = "",
    @SerialName("readAt") val readAt: String? = null,
    @SerialName("editedAt") val editedAt: String? = null,
    @SerialName("mine") val mine: Boolean = false,
)

@Serializable
data class ThreadViewDto(
    @SerialName("orderId") val orderId: String = "",
    @SerialName("messages") val messages: List<ThreadMessageDto> = emptyList(),
    @SerialName("canReply") val canReply: Boolean = false,
    @SerialName("role") val role: String = "customer",
    @SerialName("counterpart") val counterpart: String = "the shop",
    @SerialName("markedRead") val markedRead: Int = 0,
)

@Serializable
data class SendMessageRequest(
    @SerialName("body") val body: String,
    @SerialName("quickKey") val quickKey: String? = null,
    @SerialName("clientToken") val clientToken: String? = null,
)

@Serializable
data class SendMessageResult(
    @SerialName("messageId") val messageId: String = "",
    /** False means this call was a retry of one that already landed. Still success. */
    @SerialName("created") val created: Boolean = false,
    @SerialName("fromRole") val fromRole: String = "customer",
)

@Serializable
data class InboxEntry(
    @SerialName("orderId") val orderId: String,
    @SerialName("orderNumber") val orderNumber: String = "",
    @SerialName("orderStatus") val orderStatus: String = "",
    @SerialName("storeName") val storeName: String = "",
    @SerialName("lastBody") val lastBody: String = "",
    @SerialName("lastFromRole") val lastFromRole: String = "",
    @SerialName("lastAt") val lastAt: String = "",
    @SerialName("unread") val unread: Int = 0,
    @SerialName("messageCount") val messageCount: Int = 0,
)

@Serializable
data class InboxView(
    @SerialName("conversations") val conversations: List<InboxEntry> = emptyList(),
    @SerialName("count") val count: Int = 0,
)

@Serializable
data class UnreadView(
    @SerialName("unread") val unread: Int = 0,
)

@Serializable
data class QuickReply(
    @SerialName("key") val key: String,
    @SerialName("body") val body: String,
)

@Serializable
data class QuickRepliesView(
    @SerialName("lines") val lines: List<QuickReply> = emptyList(),
    @SerialName("count") val count: Int = 0,
)

@Serializable
data class ReadResult(
    @SerialName("marked") val marked: Int = 0,
)
