package bd.info.bsdc.app.feature.notifications

import bd.info.bsdc.app.core.model.NotificationPrefs
import bd.info.bsdc.app.core.network.BsdcHttpClientFactory
import bd.info.bsdc.app.core.network.SupabaseRestClient
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject

@Serializable
private data class MyInboxRowDto(
    @SerialName("notification_id") val notificationId: String = "",
    val kind: String = "comment",
    @SerialName("actor_uid") val actorUid: String? = null,
    @SerialName("actor_username") val actorUsername: String? = null,
    @SerialName("actor_name") val actorName: String? = null,
    @SerialName("actor_avatar") val actorAvatar: String? = null,
    val body: String = "",
    @SerialName("post_id") val postId: String? = null,
    @SerialName("comment_id") val commentId: String? = null,
    @SerialName("conversation_id") val conversationId: String? = null,
    @SerialName("target_url") val targetUrl: String = "/notifications",
    @SerialName("read_at") val readAt: String? = null,
    @SerialName("last_at") val lastAt: String = "",
    @SerialName("created_at") val createdAt: String = "",
    val occurrences: Int = 1,
    @SerialName("unread_count") val unreadCount: Int = 0,
    @SerialName("is_unread") val isUnread: Boolean = false,
)

class NotificationsRepository(
    private val supabase: SupabaseRestClient,
) {
    private val json = BsdcHttpClientFactory.sharedJson

    suspend fun fetchInbox(limit: Int = 50): List<NotificationInboxItem> = withContext(Dispatchers.IO) {
        val raw = supabase.rpcText(
            functionName = "my_inbox",
            params = buildJsonObject { put("p_limit", limit) },
            requireAuth = true,
        )
        json.decodeFromString<List<MyInboxRowDto>>(raw).map { r ->
            NotificationInboxItem(
                id = r.notificationId,
                kind = r.kind,
                body = r.body,
                postId = r.postId,
                commentId = r.commentId,
                conversationId = r.conversationId,
                targetUrl = r.targetUrl,
                readAt = r.readAt,
                lastAt = r.lastAt,
                createdAt = r.createdAt,
                occurrences = r.occurrences.coerceAtLeast(1),
                unreadCount = r.unreadCount.coerceAtLeast(0),
                isUnread = r.isUnread,
                actor = r.actorUid?.takeIf { it.isNotBlank() }?.let { uid ->
                    NotificationActorSummary(
                        uid = uid,
                        username = r.actorUsername.orEmpty(),
                        displayName = r.actorName.orEmpty(),
                        avatarUrl = r.actorAvatar.orEmpty(),
                    )
                },
            )
        }
    }

    suspend fun fetchUnreadCount(): Int = withContext(Dispatchers.IO) {
        val raw = runCatching {
            supabase.rpcText("inbox_unread_count", requireAuth = true)
        }.getOrNull() ?: return@withContext 0
        raw.trim().toIntOrNull() ?: 0
    }

    suspend fun markInboxRead(ids: List<String>? = null): Int = withContext(Dispatchers.IO) {
        val params = buildJsonObject {
            if (ids == null) {
                put("p_ids", JsonNull)
            } else {
                put("p_ids", buildJsonArray { ids.forEach { add(JsonPrimitive(it)) } })
            }
        }
        val raw = supabase.rpcText("mark_inbox_read", params, requireAuth = true)
        raw.trim().toIntOrNull() ?: 0
    }

    suspend fun clearInbox(keepDays: Int = 0): Int = withContext(Dispatchers.IO) {
        val raw = supabase.rpcText(
            functionName = "clear_inbox",
            params = buildJsonObject { put("p_keep_days", keepDays) },
            requireAuth = true,
        )
        raw.trim().toIntOrNull() ?: 0
    }

    suspend fun updateNotificationPrefs(
        uid: String,
        prefs: NotificationPrefs,
    ): Unit = withContext(Dispatchers.IO) {
        supabase.patchJson(
            table = "profiles",
            body = buildJsonObject {
                putJsonObject("notifications") {
                    put("followers", prefs.followers)
                    put("comments", prefs.comments)
                    put("mentions", prefs.mentions)
                    put("messages", prefs.messages)
                    put("digest", prefs.digest)
                }
            },
            queryPairs = listOf("uid" to "eq.$uid"),
        )
    }

    /** Loads Quiet Hours & digest schedule from migration `0205` (`my_quiet_hours`). */
    suspend fun fetchQuietHours(): QuietHoursPrefs = withContext(Dispatchers.IO) {
        val raw = runCatching {
            supabase.rpcText("my_quiet_hours", requireAuth = true)
        }.getOrNull() ?: return@withContext QuietHoursPrefs()
        val rows = runCatching {
            json.decodeFromString<List<QuietHoursRowDto>>(raw)
        }.getOrDefault(emptyList())
        rows.firstOrNull()?.toModel() ?: QuietHoursPrefs()
    }

    /** Updates Quiet Hours, urgent bypass flags & digest mode (`update_quiet_hours`). */
    suspend fun updateQuietHours(prefs: QuietHoursPrefs): QuietHoursPrefs = withContext(Dispatchers.IO) {
        val params = buildJsonObject {
            put("p_enabled", prefs.enabled)
            put("p_start", prefs.start)
            put("p_end", prefs.end)
            put("p_tz", prefs.timezone)
            put("p_bypass_order_alarm", prefs.bypassOrderAlarm)
            put("p_bypass_security", prefs.bypassSecurity)
            put("p_digest_mode", prefs.digestMode)
        }
        val raw = supabase.rpcText("update_quiet_hours", params, requireAuth = true)
        val rows = runCatching {
            json.decodeFromString<List<QuietHoursRowDto>>(raw)
        }.getOrDefault(emptyList())
        rows.firstOrNull()?.toModel() ?: prefs
    }

    /** Loads the member-owned automatic recommendation policy (`0217`). */
    suspend fun fetchSmartNotificationPreferences(): SmartNotificationPrefs = withContext(Dispatchers.IO) {
        val raw = runCatching {
            supabase.rpcText("my_smart_notification_preferences", requireAuth = true)
        }.getOrNull() ?: return@withContext SmartNotificationPrefs()
        val rows = runCatching {
            json.decodeFromString<List<SmartNotificationRowDto>>(raw)
        }.getOrDefault(emptyList())
        rows.firstOrNull()?.toModel() ?: SmartNotificationPrefs()
    }

    /** Updates only the signed-in member's recommendation policy (`0217`). */
    suspend fun updateSmartNotificationPreferences(prefs: SmartNotificationPrefs): SmartNotificationPrefs = withContext(Dispatchers.IO) {
        val params = buildJsonObject {
            put("p_enabled", prefs.enabled)
            put("p_daily_target", prefs.dailyTarget)
            put("p_fallback_enabled", prefs.fallbackEnabled)
        }
        val raw = supabase.rpcText("update_smart_notification_preferences", params, requireAuth = true)
        val rows = runCatching {
            json.decodeFromString<List<SmartNotificationRowDto>>(raw)
        }.getOrDefault(emptyList())
        rows.firstOrNull()?.toModel() ?: prefs
    }

    /** Lists the member's registered Web Push browser devices (`my_push_devices` parity). */
    suspend fun fetchWebPushDevices(): List<RegisteredWebPushDevice> = withContext(Dispatchers.IO) {
        val raw = runCatching {
            supabase.rpcText("my_push_devices", requireAuth = true)
        }.getOrNull() ?: return@withContext emptyList()
        runCatching {
            json.decodeFromString<List<WebPushDeviceDto>>(raw)
                .map { dto ->
                    RegisteredWebPushDevice(
                        endpoint = dto.endpoint,
                        userAgent = dto.userAgent,
                        language = dto.language,
                        createdAt = dto.createdAt,
                        lastUsedAt = dto.lastUsedAt,
                        state = dto.state,
                    )
                }
        }.getOrDefault(emptyList())
    }

    /** Remotely revokes a registered Web Push browser subscription (`forget_push_device`). */
    suspend fun forgetWebPushDevice(endpoint: String): Unit = withContext(Dispatchers.IO) {
        supabase.rpcText(
            functionName = "forget_push_device",
            params = buildJsonObject { put("p_endpoint", endpoint) },
            requireAuth = true,
        )
    }

    /** Remotely revokes an FCM Android/web device token (`forget_fcm_device`). */
    suspend fun forgetFcmDevice(tokenHash: String): Unit = withContext(Dispatchers.IO) {
        supabase.rpcText(
            functionName = "forget_fcm_device",
            params = buildJsonObject { put("p_token_hash", tokenHash) },
            requireAuth = true,
        )
    }
}

data class QuietHoursPrefs(
    val enabled: Boolean = false,
    val start: String = "22:00",
    val end: String = "07:00",
    val timezone: String = "Asia/Dhaka",
    val bypassOrderAlarm: Boolean = true,
    val bypassSecurity: Boolean = true,
    val digestMode: String = "instant",
)

data class SmartNotificationPrefs(
    val enabled: Boolean = true,
    val dailyTarget: Int = 5,
    val fallbackEnabled: Boolean = true,
)

@Serializable
private data class SmartNotificationRowDto(
    val enabled: Boolean? = null,
    @SerialName("daily_target") val dailyTarget: Int? = null,
    @SerialName("fallback_enabled") val fallbackEnabled: Boolean? = null,
) {
    fun toModel(): SmartNotificationPrefs = SmartNotificationPrefs(
        enabled = enabled ?: true,
        dailyTarget = dailyTarget?.takeIf { it in 5..20 } ?: 5,
        fallbackEnabled = fallbackEnabled ?: true,
    )
}

data class RegisteredWebPushDevice(
    val endpoint: String,
    val userAgent: String,
    val language: String,
    val createdAt: String,
    val lastUsedAt: String,
    val state: String,
)

@Serializable
private data class QuietHoursRowDto(
    @SerialName("quiet_hours_enabled") val enabled: Boolean = false,
    @SerialName("quiet_hours_start") val start: String = "22:00",
    @SerialName("quiet_hours_end") val end: String = "07:00",
    @SerialName("quiet_hours_tz") val timezone: String = "Asia/Dhaka",
    @SerialName("bypass_order_alarm") val bypassOrderAlarm: Boolean = true,
    @SerialName("bypass_security") val bypassSecurity: Boolean = true,
    @SerialName("notification_digest_mode") val digestMode: String = "instant",
) {
    fun toModel(): QuietHoursPrefs = QuietHoursPrefs(
        enabled = enabled,
        start = start,
        end = end,
        timezone = timezone,
        bypassOrderAlarm = bypassOrderAlarm,
        bypassSecurity = bypassSecurity,
        digestMode = digestMode,
    )
}

@Serializable
private data class WebPushDeviceDto(
    val endpoint: String = "",
    @SerialName("user_agent") val userAgent: String = "",
    val language: String = "bn",
    @SerialName("created_at") val createdAt: String = "",
    @SerialName("last_used_at") val lastUsedAt: String = "",
    val state: String = "live",
)
