package bd.info.undal.app.customer.data

import bd.info.undal.app.core.Money
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/* --------------------------------- reviews -------------------------------- */

@Serializable
data class ReviewDto(
    @SerialName("id") val id: String,
    @SerialName("orderId") val orderId: String = "",
    @SerialName("storeId") val storeId: String? = null,
    @SerialName("riderId") val riderId: String? = null,
    @SerialName("stars") val stars: Int = 0,
    @SerialName("text") val text: String = "",
    @SerialName("createdAt") val createdAt: String = "",
)

@Serializable
data class ReviewableView(
    @SerialName("data") val orders: List<ReviewableOrderDto> = emptyList(),
)

@Serializable
data class ReviewableOrderDto(
    @SerialName("orderId") val orderId: String,
    @SerialName("orderNumber") val orderNumber: String = "",
    @SerialName("storeId") val storeId: String = "",
    @SerialName("storeName") val storeName: String = "",
    @SerialName("totalPoisha") val totalPoisha: Long = 0,
    @SerialName("deliveredAt") val deliveredAt: String = "",
    @SerialName("riderId") val riderId: String? = null,
    @SerialName("review") val review: ReviewDto? = null,
) {
    val total: Money get() = Money(totalPoisha)
}

@Serializable
data class ReviewRequest(
    @SerialName("orderId") val orderId: String,
    @SerialName("stars") val stars: Int,
    @SerialName("text") val text: String = "",
)

@Serializable
data class ReviewForOrderView(@SerialName("review") val review: ReviewDto? = null)
