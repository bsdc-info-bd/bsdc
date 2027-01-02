package bd.info.bsdc.app.feature.discover

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/**
 * AI tech tips (migration 0233) — the Android twin of the web
 * `AiTipSummary`/`AiTip` rows in `main-site/src/lib/tips/tips-repository.ts`.
 * Published entities only; the RPCs never return drafts.
 */
@Serializable
data class AiTipSummaryDto(
    val id: String = "",
    val slug: String = "",
    val title: String = "",
    val summary: String = "",
    @SerialName("category_tags") val categoryTags: List<String> = emptyList(),
    val difficulty: String = "beginner",
    @SerialName("published_at") val publishedAt: String? = null,
)

@Serializable
data class AiTipDetailDto(
    val id: String = "",
    val slug: String = "",
    val title: String = "",
    val summary: String = "",
    @SerialName("markdown_body") val markdownBody: String = "",
    @SerialName("category_tags") val categoryTags: List<String> = emptyList(),
    val difficulty: String = "beginner",
    @SerialName("published_at") val publishedAt: String? = null,
    @SerialName("updated_at") val updatedAt: String = "",
    @SerialName("created_at") val createdAt: String = "",
)

@Serializable
data class AiTipTagDto(
    val tag: String = "",
    @SerialName("tips_count") val tipsCount: Long = 0,
)
