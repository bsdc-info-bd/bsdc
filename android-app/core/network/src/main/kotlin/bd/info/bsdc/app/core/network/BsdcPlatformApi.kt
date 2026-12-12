package bd.info.bsdc.app.core.network

import bd.info.bsdc.app.core.model.AppLanguage
import bd.info.bsdc.app.core.model.BsdcBackendConfig
import bd.info.bsdc.app.core.model.BsdcRole
import bd.info.bsdc.app.core.model.MemberProfile
import bd.info.bsdc.app.core.model.PrivacyPrefs
import bd.info.bsdc.app.core.model.ProfileDraft
import bd.info.bsdc.app.core.model.ProfileStats
import bd.info.bsdc.app.core.model.ReverseGeoResult
import io.ktor.client.HttpClient
import io.ktor.client.request.header
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.client.statement.bodyAsText
import io.ktor.http.ContentType
import io.ktor.http.contentType
import io.ktor.http.isSuccess
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

@Serializable
data class ClaimsMintResponse(
    val uid: String = "",
    val project: String = "",
)

@Serializable
private data class MyRoleRow(
    val role: String? = null,
)

@Serializable
private data class UsernameLookupRow(
    val username: String? = null,
    val uid: String? = null,
)

@Serializable
private data class ProfileStatsRow(
    @SerialName("followers_count") val followersCount: Int? = null,
    @SerialName("following_count") val followingCount: Int? = null,
    @SerialName("posts_count") val postsCount: Int? = null,
    val reputation: Int? = null,
)

class BsdcPlatformApi(
    private val config: BsdcBackendConfig,
    private val httpClient: HttpClient,
    val supabase: SupabaseRestClient,
) {
    private val json = BsdcHttpClientFactory.sharedJson
    private val siteOrigin: String
        get() = config.siteUrl.trim().trimEnd('/')

    /**
     * Calls POST /api/auth/claims on main-site Cloudflare Pages to mint `role = "authenticated"`
     * and database-derived `bsdc_role` onto the member's Firebase ID token.
     */
    suspend fun mintAuthClaims(
        idToken: String,
        uid: String,
        bootstrapRole: BsdcRole,
    ): ClaimsMintResponse {
        val payload = buildJsonObject {
            put("uid", uid)
            put("role", bootstrapRole.wireValue)
            put("vendor", false)
            put("staff", false)
        }
        val response = httpClient.post("$siteOrigin/api/auth/claims") {
            header("Authorization", "Bearer $idToken")
            contentType(ContentType.Application.Json)
            setBody(payload.toString())
        }
        val body = response.bodyAsText()
        if (!response.status.isSuccess()) {
            throw SupabaseApiException(response.status.value, null, "auth/claims-failed: $body")
        }
        return json.decodeFromString(body)
    }

    /**
     * Rounds coordinates on-device to 2 decimals (~1.1 km) before requesting city/country
     * lookup via POST /api/geo/reverse.
     */
    suspend fun reverseGeocode(
        latitude: Double,
        longitude: Double,
        language: AppLanguage,
    ): ReverseGeoResult {
        GeoCoordinatePrivacy.validateCoordinates(latitude, longitude)
        val roundedLat = GeoCoordinatePrivacy.roundTwoDecimals(latitude)
        val roundedLon = GeoCoordinatePrivacy.roundTwoDecimals(longitude)
        val payload = buildJsonObject {
            put("latitude", roundedLat)
            put("longitude", roundedLon)
            put("language", language.tag)
        }
        val response = httpClient.post("$siteOrigin/api/geo/reverse") {
            contentType(ContentType.Application.Json)
            setBody(payload.toString())
        }
        val text = response.bodyAsText()
        if (!response.status.isSuccess()) {
            throw SupabaseApiException(response.status.value, null, "geo/reverse-failed")
        }
        return json.decodeFromString(text)
    }

    suspend fun fetchMyRole(): BsdcRole? {
        val raw = runCatching { supabase.rpcText("my_role", requireAuth = true) }.getOrNull()
            ?: return null
        val trimmed = raw.trim()
        val roleString = when {
            trimmed.startsWith("[") -> {
                json.decodeFromString<List<MyRoleRow>>(trimmed).firstOrNull()?.role
            }
            trimmed.startsWith("{") -> {
                json.decodeFromString<MyRoleRow>(trimmed).role
            }
            else -> null
        }
        return roleString?.let { BsdcRole.fromWire(it) }
    }

    suspend fun fetchProfile(uid: String): MemberProfile? {
        val raw = supabase.getJsonText(
            table = "profiles",
            queryPairs = listOf("select" to "*", "uid" to "eq.$uid", "limit" to "1"),
        )
        val rows = json.decodeFromString<List<ProfileRowDto>>(raw)
        return rows.firstOrNull()?.let { ProfileRowCoercer.coerce(it) }
    }

    suspend fun fetchProfileByUsername(username: String): MemberProfile? {
        val normalized = username.trim().lowercase()
        val raw = supabase.getJsonText(
            table = "profiles",
            queryPairs = listOf("select" to "*", "username" to "eq.$normalized", "limit" to "1"),
        )
        val rows = json.decodeFromString<List<ProfileRowDto>>(raw)
        return rows.firstOrNull()?.let { ProfileRowCoercer.coerce(it) }
    }

    suspend fun isUsernameAvailable(username: String): Boolean = coroutineScope {
        val normalized = username.trim().lowercase()
        val reservedDeferred = async {
            supabase.getJsonText(
                table = "reserved_usernames",
                queryPairs = listOf("select" to "username", "username" to "eq.$normalized", "limit" to "1"),
            )
        }
        val takenDeferred = async {
            supabase.getJsonText(
                table = "profiles",
                queryPairs = listOf("select" to "uid", "username" to "eq.$normalized", "limit" to "1"),
            )
        }
        val reservedRows = json.decodeFromString<List<UsernameLookupRow>>(reservedDeferred.await())
        val takenRows = json.decodeFromString<List<UsernameLookupRow>>(takenDeferred.await())
        reservedRows.isEmpty() && takenRows.isEmpty()
    }

    /**
     * Ensures the foreign-key target row exists in `public.profiles` on first sign-in,
     * keeping `username = null` until onboarding completes.
     */
    suspend fun ensureProfile(uid: String, displayName: String, avatarUrl: String = "") {
        val safeName = displayName.trim().take(60).ifEmpty { "Member" }
        val safeAvatar = avatarUrl.trim()
        val payload = buildJsonObject {
            put("uid", uid)
            put("username", JsonNull)
            put("display_name", safeName)
            if (safeAvatar.startsWith("https://")) {
                put("avatar_url", safeAvatar)
            }
        }
        supabase.postJson(
            table = "profiles",
            body = payload,
            queryPairs = listOf("on_conflict" to "uid"),
            prefer = "resolution=ignore-duplicates,return=minimal",
            requireAuth = true,
        )
    }

    /**
     * Exact onboarding write contract matching main-site/src/lib/profile/supabase-backend.ts
     * and migration 0037 allowlist (never includes role/verified/stats columns).
     */
    suspend fun saveOnboardingProfile(uid: String, draft: ProfileDraft): MemberProfile {
        val insertPayload = buildJsonObject {
            put("uid", uid)
            put("username", JsonNull)
            put("display_name", draft.displayName.trim().take(60))
            put("bio", draft.bio.trim().take(280))
            put("avatar_url", draft.avatarUrl.trim())
            put("cover_url", draft.coverUrl.trim())
            put("location", draft.location.trim().take(80))
            put("website", draft.website.trim())
            put("skills", stringJsonArray(draft.skills))
            put("interests", stringJsonArray(draft.interests))
            put("language", draft.language.tag)
            put("onboarding_complete", draft.onboardingComplete)
            put(
                "notifications",
                buildJsonObject {
                    put("followers", true)
                    put("comments", true)
                    put("mentions", true)
                    put("messages", true)
                    put("digest", true)
                },
            )
            put(
                "privacy",
                buildJsonObject {
                    put("discoverable", true)
                    put("showActivity", true)
                    put("showEmail", false)
                    put("showFollowers", true)
                },
            )
        }

        supabase.postJson(
            table = "profiles",
            body = insertPayload,
            queryPairs = listOf("on_conflict" to "uid"),
            prefer = "resolution=ignore-duplicates,return=minimal",
            requireAuth = true,
        )

        val updatePayload = buildJsonObject {
            put("display_name", draft.displayName.trim().take(60))
            put("bio", draft.bio.trim().take(280))
            put("avatar_url", draft.avatarUrl.trim())
            put("cover_url", draft.coverUrl.trim())
            put("location", draft.location.trim().take(80))
            put("website", draft.website.trim())
            put("skills", stringJsonArray(draft.skills))
            put("interests", stringJsonArray(draft.interests))
            put("language", draft.language.tag)
            put("onboarding_complete", draft.onboardingComplete)
        }

        supabase.patchJson(
            table = "profiles",
            body = updatePayload,
            queryPairs = listOf("uid" to "eq.$uid"),
            prefer = "return=minimal",
        )

        val claimRaw = supabase.rpcText(
            functionName = "claim_username",
            params = buildJsonObject {
                put("p_username", draft.username.trim().lowercase())
            },
            requireAuth = true,
        )

        val claimedDto = if (claimRaw.trim().startsWith("[")) {
            json.decodeFromString<List<ProfileRowDto>>(claimRaw).firstOrNull()
        } else {
            json.decodeFromString<ProfileRowDto>(claimRaw)
        }
        return claimedDto?.let { ProfileRowCoercer.coerce(it) }
            ?: throw SupabaseApiException(500, null, "profile/save-failed")
    }

    /**
     * Deletes this member's account data (migration 0119).
     *
     * Only the database half: `public.delete_my_account()` removes the member's
     * content, tokens and addresses and turns the profile row into a tombstone.
     * The Firebase user is removed by [AuthRepository.deleteMyAccount] afterwards,
     * because this client is the only thing holding both sessions — and the ID
     * token that authorises this call belongs to the Firebase user, so the order
     * cannot be reversed.
     */
    suspend fun deleteMyAccount() {
        supabase.rpcText(
            functionName = "delete_my_account",
            params = buildJsonObject { },
            requireAuth = true,
        )
    }

    suspend fun updatePrivacyPrefs(uid: String, privacy: PrivacyPrefs) {
        val body = buildJsonObject {
            put(
                "privacy",
                buildJsonObject {
                    put("discoverable", privacy.discoverable)
                    put("showActivity", privacy.showActivity)
                    put("showEmail", privacy.showEmail)
                    put("showFollowers", privacy.showFollowers)
                },
            )
        }
        supabase.patchJson(
            table = "profiles",
            body = body,
            queryPairs = listOf("uid" to "eq.$uid"),
            prefer = "return=minimal",
        )
    }

    suspend fun fetchStats(uid: String): ProfileStats {
        val raw = supabase.getJsonText(
            table = "profiles",
            queryPairs = listOf(
                "select" to "followers_count,following_count,posts_count,reputation",
                "uid" to "eq.$uid",
                "limit" to "1",
            ),
        )
        val row = json.decodeFromString<List<ProfileStatsRow>>(raw).firstOrNull()
        return ProfileStats(
            followers = (row?.followersCount ?: 0).coerceAtLeast(0),
            following = (row?.followingCount ?: 0).coerceAtLeast(0),
            posts = (row?.postsCount ?: 0).coerceAtLeast(0),
            reputation = (row?.reputation ?: 0).coerceAtLeast(0),
        )
    }

    /**
     * Real "Sign out everywhere" (SEC-15, full parity with Web `revokeAllSessions()`).
     * Calls `POST /api/auth/revoke-sessions` to invalidate all Firebase refresh tokens
     * across every browser and device and wipe Web Push + FCM registrations in Postgres.
     */
    suspend fun revokeAllSessions(idToken: String): Boolean {
        val edgeRevoked = runCatching {
            val response = httpClient.post("$siteOrigin/api/auth/revoke-sessions") {
                contentType(ContentType.Application.Json)
                header("Authorization", "Bearer $idToken")
                setBody("{}")
            }
            response.status.isSuccess()
        }.getOrDefault(false)
        if (!edgeRevoked) {
            runCatching {
                supabase.rpcText("clear_my_push_devices", buildJsonObject {}, requireAuth = true)
            }
        }
        return edgeRevoked
    }

    /** Returns the ISO timestamp when the caller may next rename their `@handle`, or null if eligible now. */
    suspend fun fetchNextUsernameChange(): Result<String?> = runCatching {
        val raw = supabase.rpcText(
            functionName = "next_username_change",
            params = buildJsonObject {},
            requireAuth = true,
        ).trim()
        if (raw.isEmpty() || raw == "null") null else raw.trim('"')
    }

    /** Standalone handle rename via `claim_username(p_username)` for `HandleCard`. */
    suspend fun claimHandle(username: String): Result<String> = runCatching {
        val clean = username.trim().lowercase()
        val raw = supabase.rpcText(
            functionName = "claim_username",
            params = buildJsonObject { put("p_username", clean) },
            requireAuth = true,
        )
        val row = if (raw.trim().startsWith("[")) {
            json.decodeFromString<List<ProfileRowDto>>(raw).firstOrNull()
        } else {
            runCatching { json.decodeFromString<ProfileRowDto>(raw) }.getOrNull()
        }
        row?.username?.takeIf { it.isNotBlank() } ?: clean
    }

    /** Lists the signed-in member's moderation history (`my_moderation_history` RPC). */
    suspend fun fetchMyModerationHistory(limit: Int = 50): Result<List<MyModerationCaseDto>> = runCatching {
        val raw = supabase.rpcText(
            functionName = "my_moderation_history",
            params = buildJsonObject { put("p_limit", limit.coerceIn(1, 200)) },
            requireAuth = true,
        )
        json.decodeFromString<List<MyModerationCaseDto>>(raw)
    }

    /** Loads one moderation case receipt by report UUID and UTC date (`my_moderation_case` RPC). */
    suspend fun fetchMyModerationCase(reportId: String, utcDate: String): Result<MyModerationCaseDto?> = runCatching {
        val raw = supabase.rpcText(
            functionName = "my_moderation_case",
            params = buildJsonObject {
                put("p_report_id", reportId.trim())
                put("p_utc_date", utcDate.trim())
            },
            requireAuth = true,
        )
        json.decodeFromString<List<MyModerationCaseDto>>(raw).firstOrNull()
    }

    /** Checks live suspension/ban access standing (`my_security_access` RPC). */
    suspend fun fetchMySecurityAccess(): Result<SecurityAccessDto> = runCatching {
        val raw = supabase.rpcText(
            functionName = "my_security_access",
            params = buildJsonObject {},
            requireAuth = true,
        )
        json.decodeFromString<List<SecurityAccessDto>>(raw).firstOrNull()
            ?: SecurityAccessDto(allowed = true)
    }

    private fun stringJsonArray(values: List<String>): JsonArray = buildJsonArray {
        values.map { it.trim().take(32) }
            .filter { it.isNotEmpty() }
            .distinctBy { it.lowercase() }
            .take(20)
            .forEach { add(JsonPrimitive(it)) }
    }
}

@Serializable
data class MyModerationCaseDto(
    val id: String = "",
    @SerialName("created_at") val createdAt: String = "",
    @SerialName("subject_type") val subjectType: String = "",
    @SerialName("subject_id") val subjectId: String = "",
    @SerialName("event_type") val eventType: String = "subject",
    val reason: String = "",
    val details: String = "",
    val status: String = "open",
    val action: String? = null,
    val resolution: String = "",
    @SerialName("handled_at") val handledAt: String? = null,
)

@Serializable
data class SecurityAccessDto(
    val allowed: Boolean = true,
    val reason: String? = null,
    @SerialName("legal_notice") val legalNotice: String? = null,
)
