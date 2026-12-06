package bd.info.undal.app.customer.data

import bd.info.undal.app.net.ApiClient
import bd.info.undal.app.net.ApiResult
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/**
 * Discovery, as the customer app calls it — R44g, `0199`.
 *
 * Three reads and no writes, on `core`. The split from `CustomerApi`'s shopping contract is the
 * same as the thread's and the vouchers': discovery changes when the catalogue does, and a
 * restaurant opening should not touch the cart's diff.
 *
 * ### Two things this file refuses to do
 *
 *   * **It never parses the query.** "under 300", "near me", "cheapest" — the grammar lives in
 *     `parse_search` in the database, and the response carries what was understood. A client-side
 *     tokenizer would be the second opinion that disagrees, and the disagreement would be a
 *     filter that silently did nothing.
 *   * **It never builds a URL a customer could inject into.** Every parameter is
 *     percent-encoded, including the query, because a search term is the most attacker-
 *     controlled string in the app.
 */
@Serializable
data class StoreHitDto(
    @SerialName("storeId") val storeId: String = "",
    @SerialName("storeName") val storeName: String = "",
    @SerialName("storeType") val storeType: String = "",
    @SerialName("logoUrl") val logoUrl: String = "",
    @SerialName("coverUrl") val coverUrl: String = "",
    @SerialName("avgRating") val avgRating: Double = 0.0,
    @SerialName("ratingCount") val ratingCount: Int = 0,
    @SerialName("prepBaseMin") val prepBaseMin: Int = 0,
    @SerialName("distanceKm") val distanceKm: Double? = null,
    @SerialName("cheapestItemPoisha") val cheapestItemPoisha: Long? = null,
    @SerialName("matches") val matches: Int = 0,
)

@Serializable
data class ItemHitDto(
    @SerialName("itemId") val itemId: String = "",
    @SerialName("itemName") val itemName: String = "",
    @SerialName("itemPricePoisha") val itemPricePoisha: Long = 0,
    @SerialName("storeId") val storeId: String = "",
    @SerialName("storeName") val storeName: String = "",
    @SerialName("avgRating") val avgRating: Double = 0.0,
    @SerialName("distanceKm") val distanceKm: Double? = null,
)

@Serializable
data class SuggestionHitDto(
    @SerialName("itemId") val itemId: String = "",
    @SerialName("itemName") val itemName: String = "",
    @SerialName("storeId") val storeId: String = "",
    @SerialName("storeName") val storeName: String = "",
)

/** What the server understood, so the screen can say it back. */
@Serializable
data class ParsedQueryDto(
    @SerialName("term") val term: String = "",
    @SerialName("raw") val raw: String = "",
    @SerialName("maxPricePoisha") val maxPricePoisha: Long? = null,
    @SerialName("minPricePoisha") val minPricePoisha: Long? = null,
    @SerialName("nearMe") val nearMe: Boolean = false,
    @SerialName("openNow") val openNow: Boolean = false,
    @SerialName("sort") val sort: String = "relevance",
    @SerialName("area") val area: String? = null,
)

@Serializable
data class DiscoveryDto(
    @SerialName("term") val term: String = "",
    @SerialName("raw") val raw: String = "",
    @SerialName("stores") val stores: List<StoreHitDto> = emptyList(),
    @SerialName("items") val items: List<ItemHitDto> = emptyList(),
    @SerialName("total") val total: Int = 0,
    @SerialName("correction") val correction: String? = null,
    @SerialName("suggestions") val suggestions: List<SuggestionHitDto> = emptyList(),
    @SerialName("area") val area: String? = null,
    @SerialName("parsed") val parsed: ParsedQueryDto = ParsedQueryDto(),
    @SerialName("line") val line: String = "",
    @SerialName("ran") val ran: Boolean = false,
    @SerialName("logged") val logged: Boolean = false,
)

@Serializable
data class SuggestionsDto(
    @SerialName("ran") val ran: Boolean = false,
    @SerialName("suggestions") val suggestions: List<TextSuggestionDto> = emptyList(),
) {
    /** The field only needs the text; the kind decides the icon and nothing else. */
    val texts: List<String> get() = suggestions.map { it.text }
}

@Serializable
data class TextSuggestionDto(
    @SerialName("text") val text: String = "",
    @SerialName("kind") val kind: String = "item",
)

interface SearchApiContract {
    suspend fun search(query: String, lat: Double?, lng: Double?, limit: Int = 20): ApiResult<DiscoveryDto>
    suspend fun suggest(prefix: String, limit: Int = 8): ApiResult<SuggestionsDto>
}

class SearchApi(private val core: ApiClient) : SearchApiContract {

    override suspend fun search(
        query: String,
        lat: Double?,
        lng: Double?,
        limit: Int,
    ): ApiResult<DiscoveryDto> {
        val params = buildList {
            add("q=${encode(query)}")
            add("limit=$limit")
            if (lat != null && lng != null) {
                add("lat=$lat")
                add("lng=$lng")
            }
        }.joinToString("&")
        return core.get("/v1/discover?$params")
    }

    override suspend fun suggest(prefix: String, limit: Int): ApiResult<SuggestionsDto> =
        core.get("/v1/discover/suggest?q=${encode(prefix)}&limit=$limit")

    /**
     * Percent-encode a query parameter.
     *
     * Hand-rolled because the platform's `URLEncoder` is Java and `:app` avoids it on the request
     * path: the set here is exactly RFC 3986's unreserved characters plus nothing, which is
     * stricter than the JVM's `URLEncoder` (which encodes a space as `+`, wrong outside a form
     * body) and is what a search term needs.
     */
    private fun encode(value: String): String = buildString {
        for (byte in value.toByteArray(Charsets.UTF_8)) {
            val char = byte.toInt().toChar()
            if (char in 'A'..'Z' || char in 'a'..'z' || char in '0'..'9' ||
                char == '-' || char == '_' || char == '.' || char == '~'
            ) {
                append(char)
            } else {
                append('%')
                append("%02X".format(byte.toInt() and 0xFF))
            }
        }
    }
}
