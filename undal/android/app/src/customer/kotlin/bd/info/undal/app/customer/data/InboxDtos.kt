package bd.info.undal.app.customer.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/* ---------------------------------- inbox --------------------------------- */

/**
 * One inbox row, as `GET /inbox` sends it.
 *
 * The server groups by order and composes the words, so this DTO carries no logic: the
 * app renders what it is given. That is deliberate — the same sentence must appear here
 * and on the tracking screen, and two implementations of one sentence is how they drift.
 */
@Serializable
data class InboxEntryDto(
    @SerialName("orderId") val orderId: String,
    @SerialName("orderNumber") val orderNumber: String = "",
    @SerialName("storeName") val storeName: String = "",
    @SerialName("status") val status: String = "placed",
    @SerialName("title") val title: String = "",
    @SerialName("body") val body: String = "",
    @SerialName("at") val at: String = "",
    @SerialName("count") val count: Int = 1,
    @SerialName("unread") val unread: Boolean = false,
)

@Serializable
data class InboxView(@SerialName("data") val entries: List<InboxEntryDto> = emptyList())
