package bd.info.bsdc.app.feature.discover

import bd.info.bsdc.app.core.network.SupabaseRestClient
import java.util.TimeZone
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/** Android transport for the same member-owned RPCs used by the Web client. */
class MemberInsightsRepository(
    private val supabase: SupabaseRestClient,
) {
    suspend fun fetchMemberInsights(timezone: String? = null): Result<MemberInsights> = ioResult {
        val raw = supabase.rpcText(
            "my_member_insights",
            params = buildJsonObject {
                if (timezone.isNullOrBlank()) put("p_timezone", JsonNull)
                else put("p_timezone", timezone)
            },
            requireAuth = true,
        )
        parseMemberInsightsResponse(raw)
            ?: throw IllegalStateException("member-insights/invalid-response")
    }

    /** Uses the Android IANA zone only; this never requests location permission. */
    suspend fun syncDeviceTimezone(timezone: String = TimeZone.getDefault().id): Result<String> = ioResult {
        supabase.rpcText(
            "sync_member_timezone",
            params = buildJsonObject { put("p_timezone", timezone) },
            requireAuth = true,
        )
        timezone
    }

    suspend fun saveReminderPreferences(patch: ReminderPreferences): Result<Unit> = ioResult {
        supabase.rpcText(
            "update_member_reminder_preferences",
            params = buildJsonObject {
                put("p_streak_reminders_enabled", patch.reminderEnabled)
                put("p_reminder_time", patch.reminderTime)
                put("p_mini_ai_enabled", patch.miniAiEnabled)
            },
            requireAuth = true,
        )
        Unit
    }

    private suspend fun <T> ioResult(block: suspend () -> T): Result<T> = withContext(Dispatchers.IO) {
        try {
            Result.success(block())
        } catch (cancellation: CancellationException) {
            throw cancellation
        } catch (error: Throwable) {
            Result.failure(error)
        }
    }
}
