package bd.info.bsdc.app.feature.discover

import bd.info.bsdc.app.core.network.ProfileRowDto
import bd.info.bsdc.app.core.network.SupabaseRestClient
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/**
 * PostgREST access for migration 0213's automatic achievement system.
 *
 * The catalog and grants are public reads. The only client write is the
 * authenticated lazy top-up RPC; awards themselves are made by database
 * triggers, just as they are for the web client.
 */
class AchievementRepository(
    private val supabase: SupabaseRestClient,
) {
    companion object {
        private const val CATALOG_PAGE_SIZE = 500
        private const val MAX_CATALOG_ROWS = 10_000
        private const val CATALOG_LIGHT_SELECT =
            "slug,name,tagline,category,tier,glyph,gradient,criteria,holders_count,is_active,sort_order,created_at"
        private const val CATALOG_DETAIL_SELECT =
            "$CATALOG_LIGHT_SELECT,description,how_to_earn,trivia,related,requirement_key,requirement_value,requirement_tags"
        private const val PROFILE_SELECT = "uid,username,display_name,avatar_url"
    }

    suspend fun fetchBadgeCatalog(): Result<List<AchievementBadgeDto>> = ioResult {
        val rows = mutableListOf<AchievementBadgeDto>()
        var offset = 0
        while (offset < MAX_CATALOG_ROWS) {
            val page = supabase.decode<List<AchievementBadgeDto>>(
                supabase.getJsonText(
                    table = "achievement_badges",
                    queryPairs = listOf(
                        "select" to CATALOG_LIGHT_SELECT,
                        "is_active" to "eq.true",
                        "order" to "sort_order.asc,slug.asc",
                        "limit" to CATALOG_PAGE_SIZE.toString(),
                        "offset" to offset.toString(),
                    ),
                    requireAuth = false,
                ),
            )
            rows += page
            if (page.size < CATALOG_PAGE_SIZE) break
            offset += page.size
        }
        rows
    }

    suspend fun fetchBadge(slug: String): Result<AchievementBadgeDto?> = ioResult {
        val clean = slug.trim()
        if (clean.isEmpty()) return@ioResult null
        supabase.decode<List<AchievementBadgeDto>>(
            supabase.getJsonText(
                table = "achievement_badges",
                queryPairs = listOf(
                    "select" to CATALOG_DETAIL_SELECT,
                    "slug" to "eq.$clean",
                    "limit" to "1",
                ),
                requireAuth = false,
            ),
        ).firstOrNull()
    }

    suspend fun fetchBadgesBySlugs(slugs: List<String>): Result<List<AchievementBadgeDto>> = ioResult {
        loadBadgesBySlugs(slugs)
    }

    suspend fun fetchMemberBadges(uid: String): Result<List<MemberAchievementBadge>> = ioResult {
        val clean = uid.trim()
        if (clean.isEmpty()) return@ioResult emptyList()
        val awards = supabase.decode<List<MemberBadgeDto>>(
            supabase.getJsonText(
                table = "member_badges",
                queryPairs = listOf(
                    "select" to "uid,badge_slug,awarded_at",
                    "uid" to "eq.$clean",
                    "order" to "awarded_at.desc",
                    "limit" to "300",
                ),
                requireAuth = false,
            ),
        )
        val badges = loadBadgesBySlugs(awards.map { it.badgeSlug }).associateBy { it.slug }
        awards.map { award ->
            MemberAchievementBadge(
                badgeSlug = award.badgeSlug,
                awardedAt = award.awardedAt,
                badge = badges[award.badgeSlug]
                    ?: AchievementBadgeDto(slug = award.badgeSlug, name = award.badgeSlug),
            )
        }
    }

    suspend fun fetchBadgeHolders(slug: String, limit: Int = 12): Result<List<AchievementHolder>> = ioResult {
        val clean = slug.trim()
        if (clean.isEmpty()) return@ioResult emptyList()
        val awards = supabase.decode<List<MemberBadgeDto>>(
            supabase.getJsonText(
                table = "member_badges",
                queryPairs = listOf(
                    "select" to "uid,badge_slug,awarded_at",
                    "badge_slug" to "eq.$clean",
                    "order" to "awarded_at.desc",
                    "limit" to limit.coerceIn(1, 50).toString(),
                ),
                requireAuth = false,
            ),
        )
        val profiles = loadProfiles(awards.map { it.uid })
        awards.map { award ->
            val profile = profiles[award.uid]
            AchievementHolder(
                uid = award.uid,
                awardedAt = award.awardedAt,
                username = profile?.username?.takeIf { it.isNotBlank() },
                displayName = profile?.displayName?.takeIf { it.isNotBlank() }
                    ?: profile?.username?.takeIf { it.isNotBlank() }
                    ?: "Member",
                avatarUrl = profile?.avatarUrl.orEmpty(),
            )
        }
    }

    suspend fun fetchRecentAwards(limit: Int = 12): Result<List<RecentAchievementAward>> = ioResult {
        val awards = supabase.decode<List<MemberBadgeDto>>(
            supabase.getJsonText(
                table = "member_badges",
                queryPairs = listOf(
                    "select" to "uid,badge_slug,awarded_at",
                    "order" to "awarded_at.desc",
                    "limit" to limit.coerceIn(1, 50).toString(),
                ),
                requireAuth = false,
            ),
        )
        val badges = loadBadgesBySlugs(awards.map { it.badgeSlug }).associateBy { it.slug }
        val profiles = loadProfiles(awards.map { it.uid })
        awards.map { award ->
            val profile = profiles[award.uid]
            RecentAchievementAward(
                uid = award.uid,
                badgeSlug = award.badgeSlug,
                awardedAt = award.awardedAt,
                badge = badges[award.badgeSlug]
                    ?: AchievementBadgeDto(slug = award.badgeSlug, name = award.badgeSlug),
                username = profile?.username?.takeIf { it.isNotBlank() },
                displayName = profile?.displayName?.takeIf { it.isNotBlank() }
                    ?: profile?.username?.takeIf { it.isNotBlank() }
                    ?: "Member",
                avatarUrl = profile?.avatarUrl.orEmpty(),
            )
        }
    }

    /** Ask the database to top up the signed-in member's awards. */
    suspend fun syncMyBadges(): Result<Int> = ioResult {
        supabase.decode<Int>(
            supabase.rpcText("sync_my_badges", requireAuth = true),
        )
    }

    /** The same three-argument RPC contract used by the web leaderboard. */
    suspend fun fetchLeaderboard(
        sort: AchievementSort = AchievementSort.REPUTATION,
        window: AchievementWindow = AchievementWindow.ALL,
        limit: Int = 50,
    ): Result<List<LeaderboardRowDto>> = ioResult {
        supabase.decode<List<LeaderboardRowDto>>(
            supabase.rpcText(
                "leaderboard",
                params = buildJsonObject {
                    put("p_sort", sort.wireValue)
                    put("p_window", window.wireValue)
                    put("p_limit", limit.coerceIn(1, 200))
                },
                requireAuth = false,
            ),
        )
    }

    /** Exact active-member denominator for badge rarity, not a page size. */
    suspend fun fetchMemberCount(): Result<Int> = ioResult {
        val response = supabase.getJsonTextWithCount(
            table = "profiles",
            queryPairs = listOf(
                "select" to "uid",
                "status" to "eq.active",
                "limit" to "1",
            ),
            requireAuth = false,
        )
        // The network contract rejects a missing/non-numeric Content-Range total;
        // never turn that into a plausible but incorrect denominator of zero.
        response.count
    }

    /** Trending public tags for the digest, matching the web tag query. */
    suspend fun fetchTrendingTags(limit: Int = 10): Result<List<AchievementTagDto>> = ioResult {
        supabase.decode<List<AchievementTagDto>>(
            supabase.getJsonText(
                table = "tags",
                queryPairs = listOf(
                    "select" to "slug,label_en,label_bn,posts_count",
                    "posts_count" to "gt.0",
                    "order" to "posts_count.desc",
                    "limit" to limit.coerceIn(1, 50).toString(),
                ),
                requireAuth = false,
            ),
        )
    }

    private suspend fun loadBadgesBySlugs(slugs: List<String>): List<AchievementBadgeDto> {
        val wanted = slugs.map { it.trim() }.filter { it.isNotEmpty() }.distinct().take(300)
        if (wanted.isEmpty()) return emptyList()
        return wanted.chunked(100).flatMap { chunk ->
            supabase.decode<List<AchievementBadgeDto>>(
                supabase.getJsonText(
                    table = "achievement_badges",
                    queryPairs = listOf(
                        "select" to CATALOG_LIGHT_SELECT,
                        "slug" to "in.(${chunk.joinToString(",")})",
                        "order" to "sort_order.asc",
                    ),
                    requireAuth = false,
                ),
            )
        }
    }

    private suspend fun loadProfiles(uids: List<String>): Map<String, ProfileRowDto> {
        val wanted = uids.map { it.trim() }.filter { it.isNotEmpty() }.distinct().take(100)
        if (wanted.isEmpty()) return emptyMap()
        val rows = supabase.decode<List<ProfileRowDto>>(
            supabase.getJsonText(
                table = "profiles",
                queryPairs = listOf(
                    "select" to PROFILE_SELECT,
                    "uid" to "in.(${wanted.joinToString(",")})",
                ),
                requireAuth = false,
            ),
        )
        return rows.filter { !it.uid.isNullOrBlank() }.associateBy { it.uid.orEmpty() }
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
