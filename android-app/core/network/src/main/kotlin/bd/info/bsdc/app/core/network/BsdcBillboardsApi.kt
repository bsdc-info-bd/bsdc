package bd.info.bsdc.app.core.network

import bd.info.bsdc.app.core.model.BillboardEventKind
import bd.info.bsdc.app.core.model.BillboardModel
import bd.info.bsdc.app.core.model.BillboardPlacement
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.Instant
import java.time.ZoneOffset
import java.util.UUID

private val BILLBOARD_PAGE_KEY_PATTERN = Regex("^[A-Za-z0-9_-]{16,80}$")

/** Consumption-only client for the native billboard RPCs (migration 0218). */
suspend fun SupabaseRestClient.fetchBillboards(
    placement: BillboardPlacement,
    path: String = "/",
    tags: List<String> = emptyList(),
    limit: Int = 1,
    viewerToken: String? = null,
    pageKey: String? = null,
): Result<List<BillboardModel>> = withContext(Dispatchers.IO) {
    runCatching {
        val cleanPath = path.trim().ifEmpty { "/" }
        require(cleanPath.length <= 500 && cleanPath.startsWith("/") &&
            !cleanPath.startsWith("//") && cleanPath.none { it.code < 32 || it.code == 127 } &&
            !cleanPath.contains('\\'))
        val cleanTags = tags.map { it.trim() }.filter { it.isNotEmpty() }.distinct().take(16)
        val raw = rpcText(
            functionName = "serve_billboards",
            params = buildJsonObject {
                put("p_path", cleanPath)
                put("p_placement", placement.wireValue)
                put("p_limit", limit.coerceIn(1, 6))
                put("p_platform", "android")
                put("p_tags", buildJsonArray { cleanTags.forEach { add(it) } })
                val token = viewerToken?.trim().orEmpty()
                if (token.length in 16..80) put("p_viewer_token", token)
                val cleanPageKey = pageKey?.trim().orEmpty()
                if (BILLBOARD_PAGE_KEY_PATTERN.matches(cleanPageKey)) {
                    put("p_page_key", cleanPageKey)
                }
            },
            requireAuth = false,
        )
        decode<List<BillboardModel>>(raw)
    }
}

/** Stable idempotency key; impression keys rotate once per UTC day. */
fun billboardEventKey(
    billboardId: String,
    kind: BillboardEventKind,
    viewerToken: String,
    nonce: String = "",
): String {
    val bucket = nonce.ifBlank {
        if (kind == BillboardEventKind.IMPRESSION) {
            Instant.now().atZone(ZoneOffset.UTC).toLocalDate().toString()
        } else {
            "event"
        }
    }
    return UUID.nameUUIDFromBytes(
        "$billboardId:${kind.wireValue}:$viewerToken:$bucket".toByteArray(Charsets.UTF_8),
    ).toString()
}

suspend fun SupabaseRestClient.recordBillboardEvent(
    billboardId: String,
    kind: BillboardEventKind,
    viewerToken: String? = null,
    dwellMs: Int = 0,
    viewable: Boolean = true,
    eventKey: String? = null,
    pageKey: String? = null,
): Result<Boolean> = withContext(Dispatchers.IO) {
    runCatching {
        if (billboardId.isBlank()) return@runCatching false
        val token = viewerToken?.trim().orEmpty()
        val raw = rpcText(
            functionName = "record_billboard_event",
            params = buildJsonObject {
                put("p_billboard_id", billboardId)
                put("p_kind", kind.wireValue)
                if (token.length in 16..80) put("p_viewer_token", token)
                // A fresh action gets a fresh key. Impressions pass the stable
                // key retained by the viewability session for retry safety.
                put("p_event_key", eventKey ?: UUID.randomUUID().toString())
                put("p_dwell_ms", dwellMs.coerceIn(0, 3_600_000))
                put("p_viewable", viewable)
                val cleanPageKey = pageKey?.trim().orEmpty()
                if (BILLBOARD_PAGE_KEY_PATTERN.matches(cleanPageKey)) {
                    put("p_page_key", cleanPageKey)
                }
            },
            requireAuth = false,
        )
        raw.trim().equals("true", ignoreCase = true)
    }
}
