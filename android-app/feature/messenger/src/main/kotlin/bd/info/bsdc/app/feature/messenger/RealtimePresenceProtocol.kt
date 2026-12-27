package bd.info.bsdc.app.feature.messenger

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull

/**
 * Pure Phoenix presence-frame decoding. Realtime sends full snapshots as
 * `presence_state` and incremental changes as `presence_diff`; older peers may
 * wrap either value in a `payload` envelope.
 */
internal object RealtimePresenceProtocol {
    /** Null means malformed; an empty set is a valid snapshot with nobody present. */
    fun decodeState(payload: JsonObject?): Set<String>? {
        var current = payload ?: return null
        repeat(4) {
            if (current.isEmpty()) return emptySet()
            if (looksLikeState(current)) return current.entries.flatMap { (key, value) ->
                uidsFor(key, value)
            }.toSet()
            current = current["payload"] as? JsonObject ?: return null
        }
        return null
    }

    fun stateUids(payload: JsonObject?): Set<String> = decodeState(payload) ?: emptySet()

    /** Apply a diff without allowing unrelated or malformed frames to erase presence. */
    fun applyDiff(current: Set<String>, payload: JsonObject?): Set<String> {
        val diff = unwrapDiff(payload) ?: return current
        val joins = diff["joins"] as? JsonObject
        val leaves = diff["leaves"] as? JsonObject
        if (joins == null && leaves == null) return current

        val left = leaves.orEmpty().entries.flatMap { (key, value) ->
            uidsFor(key, value) + listOfNotNull(emptyPresenceKey(key, value))
        }.toSet()
        val joined = joins.orEmpty().entries.flatMap { (key, value) -> uidsFor(key, value) }.toSet()
        return (current - left) + joined
    }

    private fun unwrapDiff(payload: JsonObject?): JsonObject? {
        var current = payload ?: return null
        repeat(4) {
            if (current.containsKey("joins") || current.containsKey("leaves")) return current
            current = current["payload"] as? JsonObject ?: return null
        }
        return null
    }

    private fun looksLikeState(value: JsonObject): Boolean = value.values.any { element ->
        when (element) {
            is JsonArray -> true
            is JsonObject -> element.containsKey("metas") || element.containsKey("uid") ||
                element.values.any { it is JsonArray }
            else -> false
        }
    }

    private fun uidsFor(key: String, value: JsonElement): Set<String> {
        val metas: List<JsonElement> = when (value) {
            is JsonArray -> value.toList()
            is JsonObject -> {
                val nested = value["metas"] as? JsonArray
                nested?.toList() ?: if (value.containsKey("uid")) listOf(value) else emptyList()
            }
            else -> emptyList()
        }
        return metas.mapNotNull { meta ->
            val uid = ((meta as? JsonObject)?.get("uid") as? JsonPrimitive)?.contentOrNull
                ?.trim().orEmpty()
            uid.ifEmpty { key.trim() }.ifEmpty { null }
        }.toSet()
    }

    private fun emptyPresenceKey(key: String, value: JsonElement): String? {
        val empty = when (value) {
            is JsonArray -> value.isEmpty()
            is JsonObject -> (value["metas"] as? JsonArray)?.isEmpty() == true
            else -> false
        }
        return key.trim().takeIf { empty && it.isNotEmpty() }
    }
}
