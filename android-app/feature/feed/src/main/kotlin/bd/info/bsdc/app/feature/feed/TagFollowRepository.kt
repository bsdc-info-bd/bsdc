package bd.info.bsdc.app.feature.feed

import bd.info.bsdc.app.core.network.SupabaseRestClient
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/**
 * Private tag-follow state for the native `/tag/:slug` screen.
 *
 * The write goes through the same security-definer RPC as the website. In
 * particular, the app never sends a uid for a write: Postgres derives it from
 * the authenticated caller, and the tag_follows RLS policy still limits reads
 * to the signed-in member's own rows.
 */
class TagFollowRepository(
    private val supabase: SupabaseRestClient,
) {
    suspend fun fetchState(uid: String, tagSlug: String): Boolean = withContext(Dispatchers.IO) {
        val cleanUid = uid.trim()
        val cleanTag = cleanSlug(tagSlug)
        if (cleanUid.isEmpty() || cleanTag.isEmpty()) return@withContext false
        val raw = supabase.getJsonText(
            table = "tag_follows",
            queryPairs = listOf(
                "select" to "tag_slug",
                "uid" to "eq.$cleanUid",
                "tag_slug" to "eq.$cleanTag",
                "limit" to "1",
            ),
            requireAuth = true,
        )
        supabase.decode<List<JsonObject>>(raw).isNotEmpty()
    }

    /** Returns the server-confirmed state after atomically following or unfollowing. */
    suspend fun toggle(tagSlug: String): Boolean {
        val cleanTag = cleanSlug(tagSlug)
        require(cleanTag.isNotEmpty()) { "Tag slug is required" }
        return withContext(Dispatchers.IO) {
            val raw = supabase.rpcText(
                "toggle_tag_follow",
                params = buildJsonObject { put("p_tag_slug", cleanTag) },
                requireAuth = true,
            )
            supabase.decode<Boolean>(raw)
        }
    }

    private fun cleanSlug(value: String): String = value.trim().removePrefix("#").trim().lowercase()
}
