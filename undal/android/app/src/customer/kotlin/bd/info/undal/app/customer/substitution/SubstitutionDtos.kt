package bd.info.undal.app.customer.substitution

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/**
 * The substitution offer's wire shapes — R44.
 *
 * Mirrors `workers/core/src/services/substitutions.ts`. `totalDeltaPoisha` is computed by
 * the service, not here, because the whole-line figure is the one the customer reads and
 * two multiplications is two chances to disagree about the quantity.
 */

@Serializable
data class SubstitutionOfferDto(
    @SerialName("id") val id: String,
    @SerialName("lineId") val lineId: String = "",
    @SerialName("originalName") val originalName: String = "",
    @SerialName("originalPricePoisha") val originalPricePoisha: Long = 0,
    @SerialName("replacementItemId") val replacementItemId: String = "",
    @SerialName("replacementName") val replacementName: String = "",
    @SerialName("replacementPricePoisha") val replacementPricePoisha: Long = 0,
    @SerialName("qty") val qty: Int = 1,
    @SerialName("deltaPoisha") val deltaPoisha: Long = 0,
    @SerialName("totalDeltaPoisha") val totalDeltaPoisha: Long = 0,
    @SerialName("reason") val reason: String = "",
    @SerialName("status") val status: String = "offered",
    @SerialName("expiresAt") val expiresAt: String = "",
    @SerialName("respondedAt") val respondedAt: String? = null,
    @SerialName("customerNote") val customerNote: String = "",
    @SerialName("canRespond") val canRespond: Boolean = false,
    @SerialName("expiresInMillis") val expiresInMillis: Long = 0,
    @SerialName("line") val line: String = "",
)

@Serializable
data class SubstitutionsView(
    @SerialName("offers") val offers: List<SubstitutionOfferDto> = emptyList(),
    @SerialName("count") val count: Int = 0,
    @SerialName("live") val live: String? = null,
)

@Serializable
data class SubstitutionAnswerRequest(
    @SerialName("note") val note: String? = null,
)

@Serializable
data class SubstitutionAnswerDto(
    @SerialName("status") val status: String = "accepted",
    @SerialName("newLine") val newLine: String? = null,
    @SerialName("priceDeltaPoisha") val priceDeltaPoisha: Long = 0,
    @SerialName("newTotalPoisha") val newTotalPoisha: Long = 0,
)
