package bd.info.bsdc.app.feature.feed

import bd.info.bsdc.app.core.database.BookmarkEntity
import bd.info.bsdc.app.core.database.BsdcDatabase
import bd.info.bsdc.app.core.database.BsdcDatabaseMappers
import bd.info.bsdc.app.core.media.ImgbbUrlAllowlist
import bd.info.bsdc.app.core.model.AppLanguage
import bd.info.bsdc.app.core.model.FeedPost
import bd.info.bsdc.app.core.model.MemberProfile
import bd.info.bsdc.app.core.model.PollOptionModel
import bd.info.bsdc.app.core.model.PostAuthorSummary
import bd.info.bsdc.app.core.model.PostKind
import bd.info.bsdc.app.core.model.PostMediaModel
import bd.info.bsdc.app.core.model.ReactionKind
import bd.info.bsdc.app.core.network.BsdcHttpClientFactory
import bd.info.bsdc.app.core.network.ProfileRowCoercer
import bd.info.bsdc.app.core.network.ProfileRowDto
import bd.info.bsdc.app.core.network.SupabaseRestClient
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import java.time.Instant

/**
 * One page as the server returned it, before the offline-cache write.
 *
 * A record rather than a `Triple` because a page now carries four things, and a positional
 * `Triple` with a fourth value bolted on is how a cursor ends up in the wrong slot.
 */
private data class RemoteFeedPage(
    val posts: List<FeedPost>,
    val reasonsByPostId: Map<String, List<String>>,
    val emptyReason: FeedRankingEngine.EmptyReason,
    val nextCursor: String?,
)

@Serializable
private data class CandidateRpcRow(
    @SerialName("post_id") val postId: String = "",
    @SerialName("author_uid") val authorUid: String = "",
    @SerialName("published_at") val publishedAt: String? = null,
    @SerialName("likes_count") val likesCount: Int = 0,
    @SerialName("comments_count") val commentsCount: Int = 0,
    @SerialName("views_count") val viewsCount: Int = 0,
    val language: String = "bn",
    @SerialName("is_sensitive") val isSensitive: Boolean = false,
    val kind: String = "post",
    @SerialName("author_followed") val authorFollowed: Boolean = false,
    val affinity: Double = 0.0,
    @SerialName("already_seen") val alreadySeen: Boolean = false,
    val tags: List<String> = emptyList(),
)

@Serializable
private data class ChannelGroupIdDto(val id: String = "")

@Serializable
private data class AuthorJoinDto(
    val uid: String = "",
    val username: String? = null,
    @SerialName("display_name") val displayName: String? = null,
    @SerialName("avatar_url") val avatarUrl: String? = null,
    /**
     * When the author's paid verification ends (migration 0208). Selectable
     * without a new grant: 0037's column-limited grant on `profiles` governs
     * what a member may *insert* for themselves, not what a reader may select,
     * so the embed below only had to ask.
     */
    @SerialName("verified_until") val verifiedUntil: String? = null,
)

@Serializable
private data class TagJoinDto(@SerialName("tag_slug") val tagSlug: String = "")

@Serializable
private data class PollOptDto(
    val id: String = "",
    val label: String = "",
    val votes: Int = 0,
    val position: Int = 0,
)

@Serializable
private data class MediaSnippetDto(
    val url: String = "",
    @SerialName("thumb_url") val thumbUrl: String = "",
    val width: Int? = null,
    val height: Int? = null,
)

@Serializable
private data class PostMediaDto(
    @SerialName("media_id") val mediaId: String = "",
    val position: Int = 0,
    @SerialName("alt_text") val altText: String = "",
    @SerialName("media_assets") val mediaAssets: MediaSnippetDto? = null,
)

@Serializable
private data class PostJoinedDto(
    val id: String = "",
    val slug: String = "",
    val kind: String = "post",
    val title: String = "",
    val body: String = "",
    val excerpt: String = "",
    @SerialName("cover_url") val coverUrl: String = "",
    val code: String = "",
    @SerialName("code_language") val codeLanguage: String = "",
    val language: String = "bn",
    @SerialName("reading_time") val readingTime: Int = 1,
    @SerialName("views_count") val viewsCount: Int = 0,
    @SerialName("likes_count") val likesCount: Int = 0,
    @SerialName("comments_count") val commentsCount: Int = 0,
    @SerialName("is_sensitive") val isSensitive: Boolean = false,
    @SerialName("allow_comments") val allowComments: Boolean = true,
    @SerialName("published_at") val publishedAt: String? = null,
    @SerialName("created_at") val createdAt: String = "",
    @SerialName("pin_rank") val pinRank: Int? = null,
    val profiles: AuthorJoinDto? = null,
    @SerialName("post_tags") val postTags: List<TagJoinDto>? = null,
    @SerialName("poll_options") val pollOptions: List<PollOptDto>? = null,
    @SerialName("post_media") val postMedia: List<PostMediaDto>? = null,
    @SerialName("channels") val channels: ChannelJoinDto? = null,
)

/** The `channels` embed, and the group behind it. Either can be null when the row is hidden. */
@Serializable
private data class ChannelJoinDto(
    val slug: String = "",
    val name: String = "",
    val groups: ChannelGroupJoinDto? = null,
)

@Serializable
private data class ChannelGroupJoinDto(
    val slug: String = "",
    val name: String = "",
)

@Serializable
private data class InteractionStateDto(
    @SerialName("post_id") val postId: String = "",
    val reaction: String? = null,
    val bookmarked: Boolean = false,
)

@Serializable
private data class ToggleReactionDto(
    val reacted: Boolean = false,
    val reaction: String = "like",
    val total: Int = 0,
)

@Serializable
private data class ReactionSummaryDto(
    val total: Int,
    val counts: Map<String, Int>,
    @SerialName("viewerReactions") val viewerReactions: List<String>,
)

@Serializable
private data class SetReactionDto(
    val reacted: Boolean,
    val reaction: String,
    val total: Int,
    @SerialName("viewerReactions") val viewerReactions: List<String>,
)

@Serializable
private data class CommentJoinedDto(
    val id: String = "",
    @SerialName("post_id") val postId: String = "",
    @SerialName("parent_id") val parentId: String? = null,
    val depth: Int = 0,
    val body: String = "",
    @SerialName("likes_count") val likesCount: Int = 0,
    @SerialName("replies_count") val repliesCount: Int = 0,
    @SerialName("is_answer") val isAnswer: Boolean = false,
    @SerialName("created_at") val createdAt: String = "",
    @SerialName("edited_at") val editedAt: String? = null,
    @SerialName("image_url") val imageUrl: String = "",
    @SerialName("image_thumb_url") val imageThumbUrl: String = "",
    @SerialName("image_alt") val imageAlt: String = "",
    @SerialName("image_width") val imageWidth: Int? = null,
    @SerialName("image_height") val imageHeight: Int? = null,
    val profiles: AuthorJoinDto? = null,
) {
    /** The picture, or null when the comment is words only. */
    fun image(): CommentImage? = imageUrl.takeIf { it.isNotBlank() }?.let { url ->
        CommentImage(
            url = url,
            thumbUrl = imageThumbUrl.ifBlank { url },
            alt = imageAlt,
            width = imageWidth,
            height = imageHeight,
        )
    }
}

@Serializable
private data class CommentReactionRowDto(
    @SerialName("comment_id") val commentId: String = "",
    val reaction: String = "like",
)

@Serializable
private data class ToggleCommentReactionDto(
    val reacted: Boolean = false,
    val total: Int = 0,
)

@Serializable
private data class TrashDto(
    val kind: String = "post",
    val id: String = "",
    @SerialName("post_id") val postId: String = "",
    val title: String? = null,
    val preview: String? = null,
    @SerialName("deleted_at") val deletedAt: String = "",
    @SerialName("expires_at") val expiresAt: String = "",
    val restorable: Boolean = false,
    val moderated: Boolean = false,
)

class FeedRepository(
    private val supabase: SupabaseRestClient,
    private val database: BsdcDatabase,
) {
    val restClient: SupabaseRestClient get() = supabase
    private val json = BsdcHttpClientFactory.sharedJson

    companion object {
        /** How many ids the degraded tag path is allowed to carry into a single `in.(...)` filter. */
        private const val TAG_FALLBACK_ID_LIMIT = 100

        private const val POST_SELECT =
            "*,profiles:author_uid(uid,username,display_name,avatar_url,verified_until),post_tags(tag_slug),poll_options(id,label,votes,position),post_media(media_id,position,alt_text,media_assets(url,thumb_url,width,height))" +
                // The room the post was written in, and the group that owns it. `posts.channel_id` has
                // been a real foreign key since 0011, so PostgREST can walk both edges here — which is
                // what lets every hydration path (feed, single post, by-id) carry attribution without
                // any of them having to ask separately.
                ",channels(slug,name,groups(slug,name))"

        /**
         * The card projection (0234): every column a feed card renders, and neither `body` nor
         * `code`. [POST_SELECT] stays for the detail fetch (`fetchPostBySlugOrId`), which is the
         * only path that shows the full markdown; hydrating forty-five full bodies for twenty
         * cards was the feed's largest payload on the free tier.
         */
        private const val FEED_POST_SELECT =
            "id,author_uid,kind,status,visibility,slug,title,excerpt,cover_url,language,code_language,reading_time,views_count,likes_count,comments_count,is_sensitive,allow_comments,channel_id,published_at,edited_at,deleted_at,created_at,pin_rank," +
                "profiles:author_uid(uid,username,display_name,avatar_url,verified_until),post_tags(tag_slug),poll_options(id,label,votes,position),post_media(media_id,position,alt_text,media_assets(url,thumb_url,width,height)),channels(slug,name,groups(slug,name))"

        private const val COMMENT_SELECT =
            "id,post_id,author_uid,parent_id,root_id,depth,body,status,likes_count,replies_count,is_answer,edited_at,created_at,updated_at," +
                "image_url,image_thumb_url,image_alt,image_width,image_height," +
                "profiles:author_uid(uid,username,display_name,avatar_url,verified_until)"
    }

    /**
     * One page of the feed.
     *
     * @param before the `published_at` cursor from the previous page's [FeedLoadBundle.nextCursor],
     *   or `null` for page one. Both the ranked tabs (`feed_candidates`, migration 0050) and the
     *   kind tabs (`published_at.desc`) filter strictly below it, so pages never overlap by more
     *   than a post published mid-scroll - which [FeedPagination.append] drops.
     */
    suspend fun loadFeed(
        tab: FeedTab,
        viewerUid: String?,
        hideSeen: Boolean = false,
        before: String? = null,
    ): FeedLoadBundle = withContext(Dispatchers.IO) {
        val cacheKey = tab.name.lowercase()
        val cursor = before?.trim()?.takeIf { it.isNotEmpty() }
        val remoteAttempt = runCatching {
            when (tab) {
                FeedTab.FOR_YOU, FeedTab.FOLLOWING, FeedTab.LATEST -> {
                    val algorithm = when (tab) {
                        FeedTab.FOR_YOU -> "ranked"
                        FeedTab.FOLLOWING -> "following"
                        else -> "latest"
                    }
                    // The ranked tabs page on the composite (instant, id) cursor (0234): a bare
                    // timestamp cursor repeats or skips posts wherever a page boundary falls
                    // inside a same-instant tie. Kind tabs keep their own single-timestamp
                    // cursor below — `before` is opaque per tab by design.
                    val cursorPair = FeedPagination.parseCursorPair(cursor)
                    val candidatesRaw = supabase.rpcText(
                        "feed_candidates",
                        buildJsonObject {
                            put("p_limit", FeedPagination.PAGE_SIZE)
                            put("p_before_at", cursorPair?.first?.let { JsonPrimitive(it) } ?: JsonNull)
                            put("p_before_id", cursorPair?.second?.let { JsonPrimitive(it) } ?: JsonNull)
                        },
                        requireAuth = false,
                    )
                    val candidateRows = json.decodeFromString<List<CandidateRpcRow>>(candidatesRaw)
                    // The next page starts below the OLDEST candidate the server returned, not the
                    // oldest post the ranking kept. The engine drops and reorders rows, so a cursor
                    // taken from its output would skip every post in between - a feed that quietly
                    // loses content one page at a time.
                    val pageCursor = FeedPagination.nextCursorPair(
                        fetchedOnPage = candidateRows.size,
                        pageSize = FeedPagination.PAGE_SIZE,
                        orderedPairs = candidateRows.map { it.publishedAt.orEmpty() to it.postId },
                    )
                    val candidates = candidateRows
                        .map { row ->
                            FeedRankingEngine.Candidate(
                                row.postId,
                                row.authorUid,
                                row.publishedAt.orEmpty(),
                                row.likesCount,
                                row.commentsCount,
                                row.viewsCount,
                                row.language,
                                row.isSensitive,
                                row.kind,
                                row.authorFollowed,
                                row.affinity,
                                row.alreadySeen,
                                row.tags,
                            )
                        }
                    val prefs = FeedRankingEngine.Preferences(
                        algorithm,
                        listOf("bn", "en"),
                        emptyList(),
                        false,
                        hideSeen,
                    )
                    var outcome = FeedRankingEngine.rankFeed(
                        candidates,
                        prefs,
                        viewerUid,
                        System.currentTimeMillis(),
                    )
                    if (outcome.ranked.isEmpty() && outcome.emptyReason == FeedRankingEngine.EmptyReason.ALL_SEEN) {
                        val fallbackPrefs = FeedRankingEngine.Preferences(
                            algorithm,
                            listOf("bn", "en"),
                            emptyList(),
                            false,
                            false,
                        )
                        outcome = FeedRankingEngine.rankFeed(
                            candidates,
                            fallbackPrefs,
                            viewerUid,
                            System.currentTimeMillis(),
                        )
                    }
                    val orderedIds = outcome.ranked.map { it.candidate.postId }
                    val reasonsMap = outcome.ranked.associate { it.candidate.postId to it.reasons.toList() }
                    val hydrated = hydratePostsByIds(orderedIds)
                    RemoteFeedPage(hydrated, reasonsMap, outcome.emptyReason, pageCursor)
                }

                FeedTab.QUESTIONS, FeedTab.POLLS, FeedTab.SNIPPETS -> {
                    val kindFilter = when (tab) {
                        FeedTab.QUESTIONS -> "question"
                        FeedTab.POLLS -> "poll"
                        FeedTab.SNIPPETS -> "snippet"
                        else -> "post"
                    }
                    val raw = supabase.getJsonText(
                        table = "posts",
                        queryPairs = listOf(
                            "select" to FEED_POST_SELECT,
                            "status" to "eq.published",
                            "deleted_at" to "is.null",
                            "kind" to "eq.$kindFilter",
                            "order" to "published_at.desc.nullslast",
                            "limit" to FeedPagination.KIND_PAGE_SIZE.toString(),
                        ) + (cursor?.let { listOf("published_at" to "lt.$it") } ?: emptyList()),
                        requireAuth = false,
                    )
                    val posts = decodeJoinedPosts(raw)
                    RemoteFeedPage(
                        posts = posts,
                        reasonsByPostId = emptyMap(),
                        emptyReason = FeedRankingEngine.EmptyReason.NONE,
                        nextCursor = FeedPagination.nextCursor(
                            fetchedOnPage = posts.size,
                            pageSize = FeedPagination.KIND_PAGE_SIZE,
                            orderedTimestamps = posts.map { it.publishedAt },
                        ),
                    )
                }
            }
        }

        remoteAttempt.onSuccess { page ->
            val now = System.currentTimeMillis()
            // Page one owns the cache slot; a continuation appends below it and keeps feedOrder
            // continuous. The offline fallback is deliberately bounded to the latest 45 rows
            // (listFeed(cacheKey, 45)); a larger continuation cache is not an unlimited offline
            // promise, and the screen still marks an offline bundle as not reached-end.
            val positionOffset = if (cursor == null) {
                database.postDao().clearAlgorithm(cacheKey)
                0
            } else {
                database.postDao().countFeed(cacheKey)
            }
            val entities = page.posts.mapIndexed { idx, post ->
                BsdcDatabaseMappers.toEntity(post, cacheKey, positionOffset + idx, now)
            }
            if (entities.isNotEmpty()) {
                database.postDao().upsertAll(entities)
            }
            val interactions = if (viewerUid != null && page.posts.isNotEmpty()) {
                fetchInteractionState(page.posts.map { it.id })
            } else {
                emptyMap()
            }
            return@withContext FeedLoadBundle(
                // The full ranked page is cached above for offline depth, but the member sees
                // twenty at a time — first screenful and every append alike (0234, web parity).
                // The cursor already points below the whole candidate page, so capping the
                // display cannot skip anything.
                posts = page.posts.take(FeedPagination.DISPLAY_PAGE_SIZE),
                interactions = interactions,
                reasonsByPostId = page.reasonsByPostId,
                isFromOfflineCache = false,
                emptyReason = page.emptyReason,
                nextCursor = page.nextCursor,
            )
        }

        // A Room row has feedOrder, not the remote published_at cursor. The first 45 cached
        // rows are a page-one snapshot, never a continuation page: returning them for `before`
        // would append duplicates and could falsely terminate the remote feed.
        if (cursor != null) {
            return@withContext FeedLoadBundle(
                posts = emptyList(),
                interactions = emptyMap(),
                reasonsByPostId = emptyMap(),
                isFromOfflineCache = true,
            )
        }

        // Offline fallback from Room cache (page one only).
        val cached = database.postDao().listFeed(cacheKey, 45)
            .ifEmpty { database.postDao().listFeed("latest", 45) }
            .map { BsdcDatabaseMappers.toDomain(it) }
        val filteredCached = when (tab) {
            FeedTab.QUESTIONS -> cached.filter { it.kind == PostKind.QUESTION }
            FeedTab.POLLS -> cached.filter { it.kind == PostKind.POLL }
            FeedTab.SNIPPETS -> cached.filter { it.kind == PostKind.SNIPPET }
            else -> cached
        }
        FeedLoadBundle(
            posts = filteredCached.take(FeedPagination.DISPLAY_PAGE_SIZE),
            interactions = emptyMap(),
            reasonsByPostId = emptyMap(),
            isFromOfflineCache = true,
        )
    }

    suspend fun hydratePostsByIds(ids: List<String>): List<FeedPost> {
        if (ids.isEmpty()) return emptyList()
        val inClause = ids.joinToString(",", prefix = "(", postfix = ")")
        val raw = supabase.getJsonText(
            table = "posts",
            queryPairs = listOf(
                // Every caller of this helper renders cards (feed, channel room, tag and
                // bookmark lists); the detail screen fetches the full row itself. Lean here.
                "select" to FEED_POST_SELECT,
                "id" to "in.$inClause",
            ),
            requireAuth = false,
        )
        val posts = decodeJoinedPosts(raw)
        val order = ids.withIndex().associate { it.value to it.index }
        return posts.sortedBy { order[it.id] ?: Int.MAX_VALUE }
    }

    /**
     * Engagement-ranked public posts, for the home feed's "trending" suggestion rail.
     *
     * Deliberately a plain table read and *not* `feed_candidates`: that RPC is what [loadFeed]
     * already ranks into the member's own timeline, so a rail built on it would hand back posts the
     * member is about to scroll to anyway. Ordering the same published, undeleted rows by
     * `likes_count` / `comments_count` asks a different question - what the community is reading
     * right now - which is what a discovery rail is for.
     *
     * `visibility = public` is added *on top of* RLS, not instead of it: `posts_read_visible` (0068)
     * already enforces `bsdc.can_read_post` and `bsdc.can_read_channel`, but a suggestion is shown
     * outside its own context, so only posts public to everyone are eligible. Every column filtered
     * or ordered on here (`status`, `deleted_at`, `visibility`, `likes_count`, `comments_count`,
     * `published_at`) is a real `posts` column, and the select and decoder are the same ones every
     * other hydration path uses, so these cards are the feed's cards.
     *
     * Fails soft to an empty list: a rail is cosmetic and must never take the feed down with it.
     */
    suspend fun fetchTrendingPosts(limit: Int = 12): List<FeedPost> = withContext(Dispatchers.IO) {
        runCatching {
            val raw = supabase.getJsonText(
                table = "posts",
                queryPairs = listOf(
                    "select" to POST_SELECT,
                    "status" to "eq.published",
                    "deleted_at" to "is.null",
                    "visibility" to "eq.public",
                    "order" to "likes_count.desc,comments_count.desc,published_at.desc.nullslast",
                    "limit" to limit.coerceIn(1, 40).toString(),
                ),
                requireAuth = false,
            )
            decodeJoinedPosts(raw)
        }.getOrDefault(emptyList())
    }

    /**
     * One room's timeline, for the channel page.
     *
     * Two queries rather than one filter: `groups` for the id, then `channels` filtered by that id and
     * by the channel slug. A channel slug is unique inside a group and not across groups, so matching
     * only the slug could hand back a different group's `#general`; and the app resolves the group
     * itself rather than filtering on the embed, because that keeps the query in the shape every other
     * call here already uses.
     *
     * `channel_feed` (0129) is the part that decides visibility, and the client does not duplicate the
     * decision: the routine returns rows only for a reader `bsdc.can_read_channel` accepts. The ids then
     * go through the same hydration the feed uses, so a room's cards are the feed's cards — same select,
     * same media allowlist, same channel attribution.
     */
    suspend fun fetchChannelTimeline(
        groupSlug: String,
        channelSlug: String,
        before: String? = null,
    ): ChannelFeedPage = withContext(Dispatchers.IO) {
        runCatching {
            val groupId = json.decodeFromString<List<ChannelGroupIdDto>>(
                supabase.getJsonText(
                    table = "groups",
                    queryPairs = listOf(
                        "select" to "id",
                        "slug" to "eq.${groupSlug.trim()}",
                        "limit" to "1",
                    ),
                    requireAuth = false,
                ),
            ).firstOrNull()?.id
            if (groupId.isNullOrBlank()) return@runCatching ChannelFeedPage.Unreachable
            val row = json.decodeFromString<List<ChannelRow>>(
                supabase.getJsonText(
                    table = "channels",
                    queryPairs = listOf(
                        "select" to ChannelFeed.CHANNEL_SELECT,
                        "slug" to "eq.${channelSlug.trim()}",
                        "group_id" to "eq.$groupId",
                        "limit" to "1",
                    ),
                    requireAuth = false,
                ),
            ).firstOrNull() ?: return@runCatching ChannelFeedPage.Unreachable
            val rows = json.decodeFromString<List<ChannelFeedRow>>(
                supabase.rpcText(
                    ChannelFeed.RPC_NAME,
                    buildJsonObject {
                        put(ChannelFeed.PARAM_CHANNEL_ID, row.id)
                        put(ChannelFeed.PARAM_LIMIT, ChannelFeed.PAGE_SIZE)
                        // Absent means "from the top", which is the same three-state courtesy
                        // `save_post` shows `channel_id`: the caller says only what it means.
                        if (!before.isNullOrBlank()) put(ChannelFeed.PARAM_BEFORE, before)
                    },
                    requireAuth = false,
                ),
            ).filter { it.postId.isNotBlank() }
            val posts = hydratePostsByIds(rows.map { it.postId })
            ChannelFeedPage.Ready(
                room = ChannelFeed.roomOf(row, groupSlug),
                posts = posts,
                // The *query's* size decides, not the hydrated list's: a post whose media failed the
                // allowlist still occupied a slot in the room, and counting hydrated rows would let a
                // short page silently end a timeline that has more in it.
                nextCursor = if (ChannelFeed.canLoadMore(rows.size)) ChannelFeed.cursorFor(rows) else null,
            )
        }.getOrElse { error ->
            ChannelFeedPage.Failed(error.message?.takeIf { it.isNotBlank() } ?: "channel_feed")
        }
    }

    suspend fun fetchPostBySlugOrId(slugOrId: String): FeedPost? = withContext(Dispatchers.IO) {
        val clean = slugOrId.trim().removePrefix("/p/").trim()
        if (clean.isEmpty()) return@withContext null

        val isUuid = Regex("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")
            .matches(clean)

        val remote = runCatching {
            val raw = supabase.getJsonText(
                table = "posts",
                queryPairs = listOf(
                    "select" to POST_SELECT,
                    (if (isUuid) "id" else "slug") to "eq.$clean",
                    "deleted_at" to "is.null",
                    "limit" to "1",
                ),
                requireAuth = false,
            )
            decodeJoinedPosts(raw).firstOrNull()
        }.getOrNull()

        if (remote != null) {
            runCatching {
                supabase.rpcText("increment_post_view", buildJsonObject { put("p_post_id", remote.id) }, requireAuth = false)
            }
            return@withContext remote
        }

        database.postDao().findById(clean)?.let { BsdcDatabaseMappers.toDomain(it) }
    }

    /**
     * Sets or clears the admin pin on a post through the `admin_pin_post` RPC.
     * The server enforces the admin role, the 1..3 range, one pin per rank and
     * shifts colliding pins down; `null` unpins. Returns false on transport or
     * authorization failure so the caller can show a recovery message.
     */
    suspend fun setPostPin(postId: String, rank: Int?): Boolean = withContext(Dispatchers.IO) {
        try {
            supabase.rpcText(
                "admin_pin_post",
                buildJsonObject {
                    put("p_post_id", postId)
                    if (rank != null) put("p_rank", rank)
                },
                requireAuth = true,
            )
            true
        } catch (err: CancellationException) {
            throw err
        } catch (_: Exception) {
            false
        }
    }

    private fun reactionKind(value: String?): ReactionKind? =
        ReactionKind.entries.firstOrNull { it.wireName.equals(value, ignoreCase = true) }

    /** Unknown wire values invalidate the envelope instead of disappearing from a count. */
    private fun reactionKinds(values: List<String>): Set<ReactionKind>? {
        val result = linkedSetOf<ReactionKind>()
        for (value in values) {
            val kind = reactionKind(value) ?: return null
            // A set would otherwise hide a duplicate wire value and turn a
            // malformed mutation envelope into apparently valid state.
            if (!result.add(kind)) return null
        }
        return result
    }

    private fun validSummary(row: ReactionSummaryDto, kinds: Set<ReactionKind>): Boolean =
        row.total >= 0 && row.counts.entries.all { (kind, count) ->
            reactionKind(kind) != null && count > 0
        } && row.counts.values.sum() == row.total &&
        kinds.size == row.viewerReactions.size &&
        kinds.all { kind -> (row.counts[kind.wireName] ?: 0) > 0 }

    suspend fun fetchInteractionState(
        postIds: List<String>,
        includeReactionSummaries: Boolean = true,
    ): Map<String, PostInteractionState> {
        if (postIds.isEmpty()) return emptyMap()
        return runCatching {
            val raw = supabase.rpcText(
                "post_interaction_state",
                buildJsonObject {
                    put("p_post_ids", buildJsonArray { postIds.forEach { add(JsonPrimitive(it)) } })
                },
                requireAuth = true,
            )
            val rows = json.decodeFromString<List<InteractionStateDto>>(raw)
            val states = rows.associate { row ->
                val reaction = row.reaction?.let {
                    reactionKind(it) ?: error("invalid reaction response")
                }
                row.postId to PostInteractionState(
                    reaction = reaction,
                    bookmarked = row.bookmarked,
                )
            }.toMutableMap()

            // The legacy batch row deliberately has one primary value. Fetch the
            // complete set only for rows where the viewer actually reacted, keeping
            // the common no-reaction page to one RPC.
            for (row in rows) {
                if (!includeReactionSummaries || row.reaction == null) continue
                val summaryRaw = runCatching {
                    supabase.rpcText(
                        "post_reaction_summary",
                        buildJsonObject { put("p_post_id", row.postId) },
                        requireAuth = false,
                    )
                }.getOrNull() ?: continue
                val summary = runCatching {
                    json.decodeFromString<ReactionSummaryDto?>(summaryRaw)
                }.getOrNull()
                val parsedSummary = summary?.let(::parseReactionSummary)
                if (parsedSummary == null) {
                    // A malformed or unavailable summary must not be presented as
                    // the legacy primary value with a complete-looking viewer set.
                    states.remove(row.postId)
                    continue
                }
                states[row.postId] = PostInteractionState(bookmarked = row.bookmarked)
                    .withReactionSummary(parsedSummary)
            }
            states
        }.getOrDefault(emptyMap())
    }

    private fun parseReactionSummary(row: ReactionSummaryDto?): ReactionSummary? {
        if (row == null) return null
        val kinds = reactionKinds(row.viewerReactions) ?: return null
        if (!validSummary(row, kinds)) return null
        val counts = mutableMapOf<ReactionKind, Int>()
        for ((wireName, count) in row.counts) {
            val kind = reactionKind(wireName) ?: return null
            counts[kind] = count
        }
        return ReactionSummary(row.total, counts, kinds)
    }

    private fun parseSetReaction(row: SetReactionDto): SetReactionResult {
        val kinds = reactionKinds(row.viewerReactions) ?: error("invalid reaction response")
        val resolved = reactionKind(row.reaction) ?: error("invalid reaction response")
        if (row.total < 0 || row.reacted != (resolved in kinds)) {
            error("invalid reaction response")
        }
        if (row.reacted) supabase.wakePushDelivery("reaction")
        return SetReactionResult(row.reacted, resolved, row.total, kinds)
    }

    suspend fun fetchPostReactionSummary(postId: String): ReactionSummary? = withContext(Dispatchers.IO) {
        val raw = supabase.rpcText(
            "post_reaction_summary",
            buildJsonObject { put("p_post_id", postId) },
            requireAuth = false,
        )
        val row = json.decodeFromString<ReactionSummaryDto?>(raw)
        val summary = parseReactionSummary(row)
        if (row != null && summary == null) error("invalid reaction summary")
        return@withContext summary
    }

    suspend fun fetchCommentReactionSummary(commentId: String): ReactionSummary? = withContext(Dispatchers.IO) {
        val raw = supabase.rpcText(
            "comment_reaction_summary",
            buildJsonObject { put("p_comment_id", commentId) },
            requireAuth = false,
        )
        val row = json.decodeFromString<ReactionSummaryDto?>(raw)
        val summary = parseReactionSummary(row)
        if (row != null && summary == null) error("invalid reaction summary")
        return@withContext summary
    }

    suspend fun setPostReaction(postId: String, reaction: ReactionKind): SetReactionResult = withContext(Dispatchers.IO) {
        val raw = supabase.rpcText(
            "set_post_reaction",
            buildJsonObject {
                put("p_post_id", postId)
                put("p_reaction", reaction.wireName)
            },
            requireAuth = true,
        )
        parseSetReaction(json.decodeFromString<SetReactionDto>(raw))
    }

    suspend fun setCommentReaction(commentId: String, reaction: ReactionKind): SetReactionResult = withContext(Dispatchers.IO) {
        val raw = supabase.rpcText(
            "set_comment_reaction",
            buildJsonObject {
                put("p_comment_id", commentId)
                put("p_reaction", reaction.wireName)
            },
            requireAuth = true,
        )
        parseSetReaction(json.decodeFromString<SetReactionDto>(raw))
    }

    suspend fun toggleReaction(postId: String, reaction: ReactionKind): Triple<Boolean, ReactionKind, Int> =
        withContext(Dispatchers.IO) {
            val raw = supabase.rpcText(
                "toggle_reaction",
                buildJsonObject {
                    put("p_post_id", postId)
                    put("p_reaction", reaction.wireName)
                },
                requireAuth = true,
            )
            val row = json.decodeFromString<List<ToggleReactionDto>>(raw).firstOrNull()
            val kind = ReactionKind.entries.firstOrNull {
                it.wireName.equals(row?.reaction, ignoreCase = true)
            } ?: reaction
            if (row?.reacted == true) supabase.wakePushDelivery("reaction")
            Triple(row?.reacted == true, kind, row?.total ?: 0)
        }

    suspend fun toggleBookmark(post: FeedPost): Boolean = withContext(Dispatchers.IO) {
        val raw = supabase.rpcText(
            "toggle_bookmark",
            buildJsonObject { put("p_post_id", post.id) },
            requireAuth = true,
        )
        val bookmarked = raw.trim().equals("true", ignoreCase = true)
        if (bookmarked) {
            supabase.wakePushDelivery("bookmark")
            database.bookmarkDao().upsert(
                BookmarkEntity(
                    postId = post.id,
                    slug = post.slug,
                    title = post.title,
                    excerpt = post.excerpt,
                    bodyMarkdown = post.body,
                    coverUrl = post.coverUrl,
                    authorDisplayName = post.author?.displayName ?: "Member",
                    authorUsername = post.author?.username.orEmpty(),
                    savedAtEpochMs = System.currentTimeMillis(),
                ),
            )
        } else {
            database.bookmarkDao().remove(post.id)
        }
        bookmarked
    }

    suspend fun castPollVote(postId: String, optionId: String) = withContext(Dispatchers.IO) {
        supabase.rpcText(
            "cast_poll_vote",
            buildJsonObject {
                put("p_post_id", postId)
                put("p_option_id", optionId)
            },
            requireAuth = true,
        )
        supabase.wakePushDelivery("poll-vote")
    }

    suspend fun recordShare(postId: String, channel: String = "native") = withContext(Dispatchers.IO) {
        runCatching {
            supabase.rpcText(
                "record_share",
                buildJsonObject {
                    put("p_post_id", postId)
                    put("p_channel", channel)
                },
                requireAuth = false,
            )
            supabase.wakePushDelivery("share")
        }
    }

    /**
     * Records a feed viewport impression (`record_feed_impression` — 4-stage ranking telemetry,
     * 100% parity with Web `feed-repository.ts`). Fire-and-forget safe.
     */
    suspend fun recordFeedImpression(postId: String) = withContext(Dispatchers.IO) {
        if (postId.isBlank()) return@withContext
        runCatching {
            supabase.rpcText(
                "record_feed_impression",
                buildJsonObject { put("p_post_id", postId) },
                requireAuth = false,
            )
        }
    }

    /** Inline comment edit (sets `body` + `edited_at`, obeying author-only RLS). */
    suspend fun updateComment(commentId: String, body: String) = withContext(Dispatchers.IO) {
        val clean = body.trim()
        require(clean.isNotEmpty()) { "Comment body cannot be empty." }
        supabase.patchJson(
            table = "comments",
            body = buildJsonObject {
                put("body", clean)
                put("edited_at", Instant.now().toString())
            },
            queryPairs = listOf("id" to "eq.$commentId"),
            prefer = "return=minimal",
        )
    }

    /**
     * One page of the tag timeline behind `/tag/:slug`, newest first, cursored on `published_at`.
     *
     * Tag membership lives in the `post_tags` join (migration 0003) - `posts` has no `tags` column
     * at all, which is why an earlier version of this asked `posts?tags=cs.{slug}` and PostgREST
     * answered that it could not find the column. Every tag page in the app failed with that error
     * while the same tag worked on the website, which reads `post_tags` and always has.
     *
     * The join has to be an inner one for the filter to reach the posts: `post_tags!inner(tag_slug)`
     * narrows the rows instead of decorating them. If a server ever refuses that, [fetchTagPageByIds]
     * reproduces the website's own two-query path, so the screen still shows a first page rather
     * than an error - it just cannot cursor, because the id list is not in time order.
     *
     * @param before the `published_at` cursor from the previous page's [FeedListPage.nextCursor].
     * @param sort `LATEST` is chronological and cursored; `TOP` is likes-then-views and is a
     * single page, because a like count cannot carry a cursor the way a timestamp can.
     */
    suspend fun fetchPostsByTag(
        tagSlug: String,
        limit: Int = FeedPagination.TAG_PAGE_SIZE,
        before: String? = null,
        sort: TagSort = TagSort.LATEST,
    ): FeedListPage = withContext(Dispatchers.IO) {
        val clean = tagSlug.trim().lowercase().removePrefix("#")
        if (clean.isEmpty()) return@withContext FeedListPage(emptyList())
        val pageSize = limit.coerceIn(1, 50)
        val cursor = before?.trim()?.takeIf { it.isNotEmpty() }
        val latest = sort == TagSort.LATEST
        runCatching {
            // Two orders, two selects: the latest timeline must keep selecting
            // the column it pages by (the paging contract reads this source),
            // and the top order pages on nothing - it is a single page.
            val commonPairs = listOf(
                "post_tags.tag_slug" to "eq.$clean",
                "status" to "eq.published",
                "deleted_at" to "is.null",
                "limit" to pageSize.toString(),
            )
            val queryPairs = if (latest) {
                listOf(
                    "select" to "id,published_at,post_tags!inner(tag_slug)",
                    "order" to "published_at.desc.nullslast",
                ) + (cursor?.let { listOf("published_at" to "lt.$it") } ?: emptyList()) + commonPairs
            } else {
                listOf(
                    "select" to "id,likes_count,views_count,post_tags!inner(tag_slug)",
                    "order" to "likes_count.desc,views_count.desc",
                ) + commonPairs
            }
            val raw = supabase.getJsonText(
                table = "posts",
                queryPairs = queryPairs,
            )
            val rows = json.parseToJsonElement(raw).jsonArray
            val ids = rows.mapNotNull { el -> el.jsonObject["id"]?.jsonPrimitive?.contentOrNull }
            val hydrated = if (ids.isEmpty()) emptyList() else hydratePostsByIds(ids)
            if (latest) {
                FeedListPage(
                    posts = hydrated,
                    nextCursor = FeedPagination.nextCursor(
                        fetchedOnPage = rows.size,
                        pageSize = pageSize,
                        orderedTimestamps = rows.mapNotNull { el ->
                            el.jsonObject["published_at"]?.jsonPrimitive?.contentOrNull
                        },
                    ),
                )
            } else {
                // A like count cannot carry a cursor the way a timestamp can:
                // the top order answers one page and says so.
                FeedListPage(posts = hydrated, nextCursor = null)
            }
        }.getOrElse { error ->
            // Cancellation is not a failed query: a screen that went away must not be answered by
            // a second request it can no longer render.
            if (error is CancellationException) throw error
            fetchTagPageByIds(clean, pageSize, sort)
        }
    }

    /**
     * The tag page the website builds: the ids from `post_tags`, then those posts newest first.
     *
     * One page and no cursor, because `post_tags` carries no timestamp to page on and an id list
     * long enough to cover a busy tag would not fit in a URL. This is the degraded path, and it is
     * still better than the error the inner join replaced.
     */
    private suspend fun fetchTagPageByIds(
        cleanTag: String,
        pageSize: Int,
        sort: TagSort = TagSort.LATEST,
    ): FeedListPage {
        val links = supabase.getJsonText(
            table = "post_tags",
            queryPairs = listOf(
                "select" to "post_id",
                "tag_slug" to "eq.$cleanTag",
                // Bounded so the second query's `in.(...)` filter stays well inside a URL limit.
                "limit" to TAG_FALLBACK_ID_LIMIT.toString(),
            ),
        )
        val ids = json.parseToJsonElement(links).jsonArray.mapNotNull { el ->
            el.jsonObject["post_id"]?.jsonPrimitive?.contentOrNull
        }
        if (ids.isEmpty()) return FeedListPage(emptyList())
        val raw = supabase.getJsonText(
            table = "posts",
            queryPairs = listOf(
                "select" to POST_SELECT,
                "id" to "in.(${ids.joinToString(",")})",
                "status" to "eq.published",
                "order" to if (sort == TagSort.LATEST) {
                    "published_at.desc.nullslast"
                } else {
                    "likes_count.desc,views_count.desc"
                },
                "limit" to pageSize.toString(),
            ),
        )
        return FeedListPage(decodeJoinedPosts(raw))
    }

    /**
     * The most-liked comment of each post on a page of the feed, in one query -
     * mirrors web `fetchTopComments`. Ordered likes-first, so the first row seen
     * for a post *is* that post's best comment. Removed and deleted comments
     * never reach a card. A failure yields an empty map: a decorative preview
     * must never be the reason a feed looks broken.
     */
    suspend fun fetchTopComments(postIds: List<String>): Map<String, FeedTopComment> =
        withContext(Dispatchers.IO) {
            val ids = postIds.distinct().take(40)
            if (ids.isEmpty()) return@withContext emptyMap()
            runCatching {
                val raw = supabase.getJsonText(
                    table = "comments",
                    queryPairs = listOf(
                        "select" to "id,post_id,body,profiles:author_uid(username,display_name,avatar_url)",
                        "post_id" to "in.(${ids.joinToString(",")})",
                        "deleted_at" to "is.null",
                        // Match the web feed: only published, non-trashed rows
                        // are public previews. RLS also permits an owner to
                        // read their trashed row for recovery, so the client
                        // must not rely on RLS alone here.
                        "status" to "eq.published",
                        "order" to "likes_count.desc,created_at.desc",
                        "limit" to "100",
                    ),
                )
                val rows = json.parseToJsonElement(raw).jsonArray
                val top = LinkedHashMap<String, FeedTopComment>()
                for (element in rows) {
                    val obj = element.jsonObject
                    val postId = obj["post_id"]?.jsonPrimitive?.contentOrNull ?: continue
                    if (top.containsKey(postId)) continue
                    val profile = obj["profiles"] as? JsonObject
                    val username = profile?.get("username")?.jsonPrimitive?.contentOrNull
                    val displayName = profile?.get("display_name")?.jsonPrimitive?.contentOrNull
                    val avatarUrl = profile?.get("avatar_url")?.jsonPrimitive?.contentOrNull
                    top[postId] = FeedTopComment(
                        postId = postId,
                        id = obj["id"]?.jsonPrimitive?.contentOrNull ?: "",
                        body = obj["body"]?.jsonPrimitive?.contentOrNull ?: "",
                        authorName = displayName?.takeIf { it.isNotBlank() }
                            ?: username?.takeIf { it.isNotBlank() }
                            ?: "Member",
                        authorAvatarUrl = avatarUrl.orEmpty(),
                    )
                }
                top
            }.getOrElse { error ->
                if (error is CancellationException) throw error
                emptyMap()
            }
        }

    /**
     * The tags the explorer searches and recommends - mirrors the web rail's
     * query (`slug,label_en,label_bn,posts_count`, posts_count > 0, ordered by
     * count), so both platforms rank the same list the same way.
     */
    suspend fun fetchTagsForExplorer(limit: Int = 200): List<FeedTagRow> =
        withContext(Dispatchers.IO) {
            runCatching {
                val raw = supabase.getJsonText(
                    table = "tags",
                    queryPairs = listOf(
                        "select" to "slug,label_en,label_bn,posts_count",
                        "posts_count" to "gt.0",
                        "order" to "posts_count.desc",
                        "limit" to limit.toString(),
                    ),
                )
                json.parseToJsonElement(raw).jsonArray.map { element ->
                    val obj = element.jsonObject
                    FeedTagRow(
                        slug = obj["slug"]?.jsonPrimitive?.contentOrNull ?: "",
                        labelEn = obj["label_en"]?.jsonPrimitive?.contentOrNull ?: "",
                        labelBn = obj["label_bn"]?.jsonPrimitive?.contentOrNull ?: "",
                        postsCount = obj["posts_count"]?.jsonPrimitive?.contentOrNull?.toIntOrNull() ?: 0,
                    )
                }
            }.getOrElse { error ->
                if (error is CancellationException) throw error
                emptyList()
            }
        }

    /**
     * One page of the signed-in member's bookmark shelf, for the dedicated `/bookmarks` screen.
     *
     * The cursor is the bookmark row's own `created_at`, because that is what the shelf is ordered
     * by: when a post was saved, not when it was published. Paging a saved list by publication date
     * would reshuffle the shelf between pages and repeat rows the member has already seen.
     *
     * @param before the `bookmarks.created_at` cursor from the previous page.
     */
    suspend fun fetchMyBookmarks(
        viewerUid: String,
        limit: Int = FeedPagination.BOOKMARK_PAGE_SIZE,
        before: String? = null,
    ): FeedListPage = withContext(Dispatchers.IO) {
        if (viewerUid.isBlank()) return@withContext FeedListPage(emptyList())
        val pageSize = limit.coerceIn(1, 60)
        val cursor = before?.trim()?.takeIf { it.isNotEmpty() }
        val raw = supabase.getJsonText(
            table = "bookmarks",
            queryPairs = listOf(
                "select" to "post_id,created_at",
                "uid" to "eq.$viewerUid",
                "order" to "created_at.desc",
                "limit" to pageSize.toString(),
            ) + (cursor?.let { listOf("created_at" to "lt.$it") } ?: emptyList()),
            requireAuth = true,
        )
        val rows = json.parseToJsonElement(raw).jsonArray
        val ids = rows.mapNotNull { el -> el.jsonObject["post_id"]?.jsonPrimitive?.contentOrNull }
        val nextCursor = FeedPagination.nextCursor(
            fetchedOnPage = rows.size,
            pageSize = pageSize,
            orderedTimestamps = rows.mapNotNull { el ->
                el.jsonObject["created_at"]?.jsonPrimitive?.contentOrNull
            },
        )
        FeedListPage(
            posts = if (ids.isEmpty()) emptyList() else hydratePostsByIds(ids),
            nextCursor = nextCursor,
        )
    }

    suspend fun fetchComments(postId: String, viewerUid: String?): List<FeedComment> =
        withContext(Dispatchers.IO) {
            val raw = supabase.getJsonText(
                table = "comments",
                queryPairs = listOf(
                    "select" to COMMENT_SELECT,
                    "post_id" to "eq.$postId",
                    // Owner-only trash reads must not make a hidden comment
                    // appear in the public thread. Keep recovery in the bin.
                    "status" to "eq.published",
                    "deleted_at" to "is.null",
                    "order" to "created_at.asc",
                    "limit" to "500",
                ),
                requireAuth = false,
            )
            val rows = json.decodeFromString<List<CommentJoinedDto>>(raw)
            val viewerReactionsByComment: Map<String, Set<ReactionKind>> =
                if (viewerUid != null && rows.isNotEmpty()) {
                    val idsClause = rows.joinToString(",", prefix = "(", postfix = ")") { it.id }
                    val reactionsRaw = runCatching {
                        supabase.getJsonText(
                            table = "comment_reactions",
                            queryPairs = listOf(
                                "select" to "comment_id,reaction",
                                "uid" to "eq.$viewerUid",
                                "comment_id" to "in.$idsClause",
                            ),
                            requireAuth = true,
                        )
                    }.getOrDefault("[]")
                    val grouped = mutableMapOf<String, MutableSet<ReactionKind>>()
                    for (row in json.decodeFromString<List<CommentReactionRowDto>>(reactionsRaw)) {
                        val kind = reactionKind(row.reaction)
                            ?: error("invalid comment reaction response")
                        grouped.getOrPut(row.commentId) { mutableSetOf() } += kind
                    }
                    grouped.mapValues { it.value.toSet() }
                } else {
                    emptyMap()
                }

            rows.map { row ->
                FeedComment(
                    id = row.id,
                    postId = row.postId,
                    parentId = row.parentId,
                    depth = row.depth,
                    body = row.body,
                    image = row.image(),
                    likes = row.likesCount,
                    replies = row.repliesCount,
                    isAnswer = row.isAnswer,
                    liked = viewerReactionsByComment[row.id]?.contains(ReactionKind.LIKE) == true,
                    viewerReactions = viewerReactionsByComment[row.id].orEmpty(),
                    createdAt = row.createdAt,
                    editedAt = row.editedAt,
                    author = row.profiles?.takeIf { it.uid.isNotBlank() }?.let { prof ->
                        PostAuthorSummary(
                            uid = prof.uid,
                            username = prof.username.orEmpty(),
                            displayName = prof.displayName?.ifBlank { "Member" } ?: "Member",
                            avatarUrl = prof.avatarUrl.orEmpty(),
                        verifiedUntil = prof.verifiedUntil,
                        )
                    },
                )
            }
        }

    /**
     * Posts a comment, with or without a picture.
     *
     * [image] must be what the upload endpoint returned: the database refuses any
     * address this member did not upload, so a hand-built URL fails at the trigger
     * with the same reason it would fail on the web client.
     */
    suspend fun createComment(
        postId: String,
        authorUid: String,
        body: String,
        parentId: String? = null,
        image: CommentImage? = null,
    ): FeedComment = withContext(Dispatchers.IO) {
        val payload = CommentPayload.build(
            postId = postId,
            authorUid = authorUid,
            body = body,
            parentId = parentId,
            image = image,
        )
        val raw = supabase.postJson(
            table = "comments",
            body = payload,
            queryPairs = listOf("select" to COMMENT_SELECT),
            prefer = "return=representation",
            requireAuth = true,
        )
        val row = json.decodeFromString<List<CommentJoinedDto>>(raw).first()
        supabase.wakePushDelivery("comment")
        FeedComment(
            id = row.id,
            postId = row.postId,
            parentId = row.parentId,
            depth = row.depth,
            body = row.body,
            image = row.image(),
            likes = row.likesCount,
            replies = row.repliesCount,
            isAnswer = row.isAnswer,
            liked = false,
            createdAt = row.createdAt,
            editedAt = row.editedAt,
            author = row.profiles?.takeIf { it.uid.isNotBlank() }?.let { prof ->
                PostAuthorSummary(
                    uid = prof.uid,
                    username = prof.username.orEmpty(),
                    displayName = prof.displayName?.ifBlank { "Member" } ?: "Member",
                    avatarUrl = prof.avatarUrl.orEmpty(),
                verifiedUntil = prof.verifiedUntil,
                )
            },
        )
    }

    suspend fun toggleCommentLike(commentId: String): Pair<Boolean, Int> = withContext(Dispatchers.IO) {
        val raw = supabase.rpcText(
            "toggle_comment_reaction",
            buildJsonObject { put("p_comment_id", commentId) },
            requireAuth = true,
        )
        val row = json.decodeFromString<List<ToggleCommentReactionDto>>(raw).firstOrNull()
        if (row?.reacted == true) supabase.wakePushDelivery("comment-reaction")
        (row?.reacted == true) to (row?.total ?: 0)
    }

    suspend fun markAcceptedAnswer(commentId: String): Boolean = withContext(Dispatchers.IO) {
        val raw = supabase.rpcText(
            "mark_answer",
            buildJsonObject { put("p_comment_id", commentId) },
            requireAuth = true,
        )
        val accepted = raw.trim().equals("true", ignoreCase = true)
        if (accepted) supabase.wakePushDelivery("answer-accepted")
        accepted
    }

    suspend fun movePostToTrash(postId: String) = withContext(Dispatchers.IO) {
        supabase.patchJson(
            table = "posts",
            body = buildJsonObject { put("deleted_at", Instant.now().toString()) },
            queryPairs = listOf("id" to "eq.$postId"),
            prefer = "return=minimal",
        )
    }

    suspend fun moveCommentToTrash(commentId: String) = withContext(Dispatchers.IO) {
        supabase.patchJson(
            table = "comments",
            body = buildJsonObject { put("deleted_at", Instant.now().toString()) },
            queryPairs = listOf("id" to "eq.$commentId"),
            prefer = "return=minimal",
        )
    }

    /**
     * The 30-day recovery bin.
     *
     * This one does not page. `my_deleted_content` takes `p_limit` and no cursor (migration 0050),
     * so a second page would need a new database function and a parity change on the web side;
     * 40 rows is deeper than a bin that empties itself after 30 days. The tag timeline and the
     * bookmark shelf are plain selects, so they page on `created_at` like every other list here.
     */
    suspend fun fetchTrash(limit: Int = 40): List<FeedTrashItem> = withContext(Dispatchers.IO) {
        val raw = supabase.rpcText(
            "my_deleted_content",
            buildJsonObject { put("p_limit", limit) },
            requireAuth = true,
        )
        json.decodeFromString<List<TrashDto>>(raw).map { row ->
            FeedTrashItem(
                kind = if (row.kind == "comment") "comment" else "post",
                id = row.id,
                postId = row.postId,
                title = row.title.orEmpty(),
                preview = row.preview.orEmpty(),
                deletedAt = row.deletedAt,
                expiresAt = row.expiresAt,
                restorable = row.restorable,
                moderated = row.moderated,
            )
        }
    }

    suspend fun restoreTrashItem(item: FeedTrashItem) = withContext(Dispatchers.IO) {
        val table = if (item.kind == "comment") "comments" else "posts"
        supabase.patchJson(
            table = table,
            body = buildJsonObject { put("deleted_at", JsonNull) },
            queryPairs = listOf("id" to "eq.${item.id}"),
            prefer = "return=minimal",
        )
    }

    /** Permanently deletes a trashed post or comment immediately (author-only RLS). */
    suspend fun deleteTrashItemForever(item: FeedTrashItem) = withContext(Dispatchers.IO) {
        val table = if (item.kind == "comment") "comments" else "posts"
        supabase.deleteRows(
            table = table,
            queryPairs = listOf("id" to "eq.${item.id}"),
        )
    }

    suspend fun fetchAuthorProfile(uid: String): MemberProfile? = withContext(Dispatchers.IO) {
        if (uid.isBlank()) return@withContext null
        val raw = supabase.getJsonText(
            table = "profiles",
            queryPairs = listOf("select" to "*", "uid" to "eq.$uid", "limit" to "1"),
            requireAuth = false,
        )
        json.decodeFromString<List<ProfileRowDto>>(raw).firstOrNull()?.let(ProfileRowCoercer::coerce)
    }

    suspend fun fetchAuthorPosts(uid: String, limit: Int = 6): List<FeedPost> = withContext(Dispatchers.IO) {
        if (uid.isBlank()) return@withContext emptyList()
        val raw = supabase.getJsonText(
            table = "posts",
            queryPairs = listOf(
                "select" to POST_SELECT,
                "author_uid" to "eq.$uid",
                "status" to "eq.published",
                "deleted_at" to "is.null",
                "order" to "published_at.desc.nullslast",
                "limit" to limit.coerceIn(1, 6).toString(),
            ),
            requireAuth = false,
        )
        decodeJoinedPosts(raw)
    }

    suspend fun fetchActiveDiscussions(limit: Int = 4): List<FeedPost> = withContext(Dispatchers.IO) {
        val raw = supabase.getJsonText(
            table = "posts",
            queryPairs = listOf(
                "select" to POST_SELECT,
                "status" to "eq.published",
                "deleted_at" to "is.null",
                "comments_count" to "gt.0",
                "order" to "comments_count.desc",
                "limit" to limit.coerceIn(1, 6).toString(),
            ),
            requireAuth = false,
        )
        decodeJoinedPosts(raw)
    }

    suspend fun isFollowing(followerUid: String, followeeUid: String): Boolean = withContext(Dispatchers.IO) {
        if (followerUid.isBlank() || followeeUid.isBlank()) return@withContext false
        val raw = supabase.getJsonText(
            table = "follows",
            queryPairs = listOf(
                "select" to "follower_uid",
                "follower_uid" to "eq.$followerUid",
                "followee_uid" to "eq.$followeeUid",
                "limit" to "1",
            ),
            requireAuth = true,
        )
        json.decodeFromString<List<Map<String, String>>>(raw).isNotEmpty()
    }

    suspend fun followUser(followerUid: String, followeeUid: String) = withContext(Dispatchers.IO) {
        supabase.postJson(
            table = "follows",
            body = buildJsonObject {
                put("follower_uid", followerUid)
                put("followee_uid", followeeUid)
            },
            queryPairs = listOf("on_conflict" to "follower_uid,followee_uid"),
            prefer = "resolution=ignore-duplicates,return=minimal",
            requireAuth = true,
        )
        supabase.wakePushDelivery("follow")
    }

    suspend fun unfollowUser(followerUid: String, followeeUid: String) = withContext(Dispatchers.IO) {
        supabase.deleteRows(
            table = "follows",
            queryPairs = listOf(
                "follower_uid" to "eq.$followerUid",
                "followee_uid" to "eq.$followeeUid",
            ),
        )
    }

    suspend fun blockUser(blockerUid: String, blockedUid: String) = withContext(Dispatchers.IO) {
        supabase.postJson(
            table = "blocks",
            body = buildJsonObject {
                put("blocker_uid", blockerUid)
                put("blocked_uid", blockedUid)
            },
            queryPairs = listOf("on_conflict" to "blocker_uid,blocked_uid"),
            prefer = "resolution=ignore-duplicates,return=minimal",
            requireAuth = true,
        )
    }

    suspend fun submitReport(
        reporterUid: String,
        subjectType: String,
        subjectId: String,
        reason: ReportReason,
        details: String,
    ) = withContext(Dispatchers.IO) {
        supabase.postJson(
            table = "reports",
            body = buildJsonObject {
                put("reporter_uid", reporterUid)
                put("subject_type", subjectType)
                put("subject_id", subjectId)
                put("reason", reason.wireValue)
                put("details", details.trim().take(500))
            },
            prefer = "return=minimal",
            requireAuth = true,
        )
        supabase.wakePushDelivery("report")
    }

    private fun decodeJoinedPosts(raw: String): List<FeedPost> {
        val dtos = runCatching { json.decodeFromString<List<PostJoinedDto>>(raw) }
            .getOrDefault(emptyList())
        return dtos.filter { it.id.isNotBlank() }.map { dto ->
            val kind = PostKind.entries.firstOrNull {
                it.name.equals(dto.kind, ignoreCase = true)
            } ?: PostKind.POST
            val media = dto.postMedia.orEmpty()
                .sortedBy { it.position }
                .mapNotNull { item ->
                    val url = item.mediaAssets?.url?.trim().orEmpty()
                    if (url.isEmpty() || !ImgbbUrlAllowlist.isAllowedImageUrl(url)) return@mapNotNull null
                    val thumb = item.mediaAssets?.thumbUrl?.trim().orEmpty().ifEmpty { url }
                    PostMediaModel(
                        mediaId = item.mediaId,
                        url = url,
                        thumbUrl = thumb,
                        altText = item.altText,
                        position = item.position,
                        width = item.mediaAssets?.width,
                        height = item.mediaAssets?.height,
                    )
                }

            FeedPost(
                id = dto.id,
                slug = dto.slug,
                kind = kind,
                title = dto.title,
                body = dto.body,
                excerpt = dto.excerpt,
                coverUrl = dto.coverUrl.takeIf { ImgbbUrlAllowlist.isAllowedImageUrl(it) }.orEmpty(),
                code = dto.code,
                codeLanguage = dto.codeLanguage,
                language = if (dto.language == "en") AppLanguage.EN else AppLanguage.BN,
                readingTime = dto.readingTime.coerceAtLeast(1),
                views = dto.viewsCount.coerceAtLeast(0),
                likes = dto.likesCount.coerceAtLeast(0),
                comments = dto.commentsCount.coerceAtLeast(0),
                isSensitive = dto.isSensitive,
                allowComments = dto.allowComments,
                publishedAt = dto.publishedAt.orEmpty(),
                createdAt = dto.createdAt,
                // Admin pin rank 1..3; anything else on the wire is treated as unpinned.
                pinRank = dto.pinRank?.takeIf { it in 1..3 },
                author = dto.profiles?.takeIf { it.uid.isNotBlank() }?.let { prof ->
                    PostAuthorSummary(
                        uid = prof.uid,
                        username = prof.username.orEmpty(),
                        displayName = prof.displayName?.ifBlank { "Member" } ?: "Member",
                        avatarUrl = prof.avatarUrl.orEmpty(),
                    verifiedUntil = prof.verifiedUntil,
                    )
                },
                channelName = dto.channels?.name?.trim()?.takeIf { it.isNotEmpty() },
                channelGroupSlug = dto.channels?.groups?.slug?.trim()?.takeIf { it.isNotEmpty() },
                channelGroupName = dto.channels?.groups?.name?.trim()?.takeIf { it.isNotEmpty() },
                tags = dto.postTags.orEmpty().map { it.tagSlug }.filter { it.isNotBlank() },
                media = media,
                poll = dto.pollOptions.orEmpty().sortedBy { it.position }.map { opt ->
                    PollOptionModel(opt.id, opt.label, opt.votes.coerceAtLeast(0), opt.position)
                },
            )
        }
    }
}
