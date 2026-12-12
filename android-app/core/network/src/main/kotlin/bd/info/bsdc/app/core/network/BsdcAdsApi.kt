package bd.info.bsdc.app.core.network

import bd.info.bsdc.app.core.model.AdEventKind
import bd.info.bsdc.app.core.model.AdPlacement
import bd.info.bsdc.app.core.model.AppLanguage
import bd.info.bsdc.app.core.model.ServedAdModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

private val AD_UUID_REGEX = Regex(
    "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$",
)

suspend fun SupabaseRestClient.fetchServedAds(
    placement: AdPlacement,
    limit: Int = 1,
    language: AppLanguage? = null,
    topic: String? = null,
    city: String? = null,
    viewerToken: String? = null,
    topics: List<String> = emptyList(),
    excludeCreatives: List<String> = emptyList(),
    allowFallback: Boolean = false,
    contentLanguage: AppLanguage? = null,
    slotContext: String? = null,
): Result<List<ServedAdModel>> = withContext(Dispatchers.IO) {
    runCatching {
        val cleanTopics = topics.map { it.trim() }.filter { it.isNotEmpty() }.distinct().take(16)
        val cleanExclude = excludeCreatives
            .map { it.trim() }
            .filter { AD_UUID_REGEX.matches(it) }
            .distinct()
            .take(40)
        val cleanSlotContext = slotContext?.trim().orEmpty().take(48)

        val raw = rpcText(
            functionName = "serve_ads",
            params = buildJsonObject {
                put("p_placement", placement.wireValue)
                put("p_limit", limit.coerceIn(1, 12))
                put("p_platform", "android")
                if (language != null) put("p_language", language.tag)
                val cleanTopic = topic?.trim().orEmpty()
                if (cleanTopic.isNotEmpty()) put("p_topic", cleanTopic)
                val cleanCity = city?.trim().orEmpty()
                if (cleanCity.isNotEmpty()) put("p_city", cleanCity)
                if (cleanTopics.isNotEmpty()) {
                    put("p_topics", buildJsonArray { cleanTopics.forEach { add(it) } })
                }
                val cleanToken = viewerToken?.trim().orEmpty()
                if (cleanToken.length >= 8) put("p_viewer_token", cleanToken.take(80))
                if (cleanExclude.isNotEmpty()) {
                    put("p_exclude_creatives", buildJsonArray { cleanExclude.forEach { add(it) } })
                }
                if (allowFallback) put("p_allow_fallback", true)
                if (contentLanguage != null) put("p_content_language", contentLanguage.tag)
                if (cleanSlotContext.isNotEmpty()) put("p_slot_context", cleanSlotContext)
            },
            requireAuth = false,
        )
        decode<List<ServedAdModel>>(raw)
    }
}

suspend fun SupabaseRestClient.recordAdEvent(
    creativeId: String,
    kind: AdEventKind,
    viewerToken: String? = null,
    slotPlacement: AdPlacement? = null,
    dwellMs: Int? = null,
    viewable: Boolean? = null,
): Result<Boolean> = withContext(Dispatchers.IO) {
    runCatching {
        if (creativeId.isBlank()) return@runCatching false
        val raw = rpcText(
            functionName = "record_ad_event",
            params = buildJsonObject {
                put("p_creative_id", creativeId)
                put("p_kind", kind.wireValue)
                val cleanToken = viewerToken?.trim().orEmpty()
                if (cleanToken.length >= 8) put("p_viewer_token", cleanToken.take(80))
                if (slotPlacement != null) put("p_slot_placement", slotPlacement.wireValue)
                if (dwellMs != null) put("p_dwell_ms", dwellMs.coerceIn(0, 3_600_000))
                if (viewable != null) put("p_viewable", viewable)
            },
            requireAuth = false,
        )
        raw.trim().equals("true", ignoreCase = true)
    }
}

/** Submits authenticated viewer negative feedback (`ad_submit_feedback`, migration 0207). */
suspend fun SupabaseRestClient.submitAdFeedback(
    creativeId: String,
    reason: String = "hide",
): Result<Boolean> = withContext(Dispatchers.IO) {
    runCatching {
        if (creativeId.isBlank()) return@runCatching false
        val raw = rpcText(
            functionName = "ad_submit_feedback",
            params = buildJsonObject {
                put("p_creative_id", creativeId.trim())
                put("p_reason", reason.trim().ifEmpty { "hide" })
            },
            requireAuth = true,
        )
        raw.trim().equals("true", ignoreCase = true)
    }
}
