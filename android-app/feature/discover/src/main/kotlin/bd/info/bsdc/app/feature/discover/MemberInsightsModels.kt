package bd.info.bsdc.app.feature.discover

import bd.info.bsdc.app.core.common.RelativePathGuard
import bd.info.bsdc.app.core.model.AppLanguage
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/** One localized value shared by suggestions and native Mini AI answers. */
data class MemberLocalizedText(val en: String, val bn: String) {
    fun forLanguage(language: AppLanguage): String = if (language == AppLanguage.BN) bn else en
}

data class MemberMiniAiSuggestion(
    val key: String,
    val condition: String,
    val title: MemberLocalizedText,
    val body: MemberLocalizedText,
    val url: String,
)

data class MemberInsights(
    val timezone: String,
    val timezoneSource: String,
    val currentStreak: Int,
    val longestStreak: Int,
    val activeToday: Boolean,
    val lastActiveDate: String?,
    val activeDates: List<String>,
    val reminderEnabled: Boolean,
    val reminderTime: String,
    val miniAiEnabled: Boolean,
    val suggestions: List<MemberMiniAiSuggestion>,
)

data class ReminderPreferences(
    val reminderEnabled: Boolean = true,
    val reminderTime: String = "09:00",
    val miniAiEnabled: Boolean = true,
)

/** Keep every client destination on BSDC; never render an arbitrary RPC URL. */
fun safeMemberInternalPath(value: String?, fallback: String = "/streak"): String {
    val path = value?.trim().orEmpty()
    if (path.length > 300 || !RelativePathGuard.isSafe(path)) return fallback
    return path
}

private fun JsonElement.obj(): JsonObject? = this as? JsonObject

private fun JsonObject.primitive(key: String): JsonPrimitive? = this[key] as? JsonPrimitive

private fun JsonObject.text(key: String, fallback: String = ""): String =
    primitive(key)?.contentOrNull ?: fallback

private fun JsonObject.int(key: String, fallback: Int = 0): Int =
    primitive(key)?.contentOrNull?.toIntOrNull()?.coerceAtLeast(0) ?: fallback

private fun JsonObject.bool(key: String, fallback: Boolean): Boolean =
    primitive(key)?.booleanOrNull
        ?: primitive(key)?.contentOrNull?.lowercase()?.toBooleanStrictOrNull()
        ?: fallback

private fun localized(value: JsonElement?): MemberLocalizedText {
    if (value is JsonPrimitive) {
        val text = value.contentOrNull.orEmpty()
        return MemberLocalizedText(text, text)
    }
    val obj = value?.obj() ?: return MemberLocalizedText("", "")
    val en = obj.text("en")
    val bn = obj.text("bn", en)
    return MemberLocalizedText(en.ifBlank { bn }, bn.ifBlank { en })
}

/**
 * PostgREST returns a scalar RPC as a JSON value, while some proxies wrap it in
 * a one-element array. Accept both without trusting malformed response shapes.
 */
fun parseMemberInsightsResponse(raw: String): MemberInsights? {
    val root = runCatching { kotlinx.serialization.json.Json.parseToJsonElement(raw) }.getOrNull() ?: return null
    val unwrapped = when (root) {
        is JsonArray -> root.firstOrNull() ?: return null
        else -> root
    }
    val envelope = unwrapped.obj() ?: return null
    val obj = envelope["my_member_insights"]?.obj() ?: envelope
    if (obj.isEmpty()) return null

    val miniAiEnabled = obj.bool("mini_ai_enabled", true)
    val suggestions = if (!miniAiEnabled) emptyList() else (obj["suggestions"] as? JsonArray).orEmpty().take(3).mapNotNull { entry ->
        val item = entry.obj() ?: return@mapNotNull null
        val condition = item.text("condition", "always")
        MemberMiniAiSuggestion(
            key = item.text("key", "guidance"),
            condition = condition,
            title = localized(item["title"]),
            body = localized(item["body"]),
            url = safeMemberInternalPath(item.text("url"), "/"),
        )
    }
    val source = obj.text("timezone_source", "fallback")
    val reminderTime = obj.text("reminder_time", "09:00")
    return MemberInsights(
        timezone = obj.text("timezone", "Asia/Dhaka").ifBlank { "Asia/Dhaka" },
        timezoneSource = if (source in setOf("device", "manual", "fallback")) source else "fallback",
        currentStreak = obj.int("current_streak"),
        longestStreak = obj.int("longest_streak"),
        activeToday = obj.bool("active_today", false),
        lastActiveDate = (obj["last_active_date"] as? JsonPrimitive)?.contentOrNull,
        activeDates = (obj["active_dates"] as? JsonArray).orEmpty().mapNotNull {
            (it as? JsonPrimitive)?.contentOrNull?.takeIf { date -> Regex("\\d{4}-\\d{2}-\\d{2}").matches(date) }
        }.take(30),
        reminderEnabled = obj.bool("reminder_enabled", true),
        reminderTime = if (Regex("^([01]\\d|2[0-3]):[0-5]\\d$").matches(reminderTime)) reminderTime else "09:00",
        miniAiEnabled = miniAiEnabled,
        suggestions = suggestions,
    )
}
