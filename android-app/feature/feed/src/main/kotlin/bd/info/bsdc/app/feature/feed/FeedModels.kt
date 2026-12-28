package bd.info.bsdc.app.feature.feed

import bd.info.bsdc.app.core.model.AppLanguage
import bd.info.bsdc.app.core.model.FeedPost
import bd.info.bsdc.app.core.model.PostAuthorSummary
import bd.info.bsdc.app.core.model.ReactionKind

enum class FeedTab(
    val labelEn: String,
    val labelBn: String,
) {
    FOR_YOU("For You", "আপনার জন্য"),
    FOLLOWING("Following", "অনুসরণ করা"),
    LATEST("Latest", "সাম্প্রতিক"),
    QUESTIONS("Questions", "প্রশ্ন"),
    POLLS("Polls", "পোল"),
    SNIPPETS("Snippets", "কোড স্নিপেট"),
}

data class PostInteractionState(
    /** Legacy primary value retained for existing single-reaction callers. */
    val reaction: ReactionKind? = null,
    val bookmarked: Boolean = false,
    /** Complete viewer set returned by the Forem summary RPC. */
    val viewerReactions: Set<ReactionKind> = emptySet(),
    /** Per-kind public totals when a summary has been loaded. */
    val reactionCounts: Map<ReactionKind, Int> = emptyMap(),
) {
    /** Alias for callers that use the shorter Android name. */
    val reactions: Set<ReactionKind> get() = viewerReactions

    /**
     * Older callers construct this type with only [reaction]. Treat that as a
     * one-element set until the summary RPC has supplied the complete set.
     */
    val reactionKinds: Set<ReactionKind>
        get() = if (viewerReactions.isEmpty()) reaction?.let { setOf(it) }.orEmpty() else viewerReactions

    fun withReactions(
        kinds: Set<ReactionKind>,
        counts: Map<ReactionKind, Int> = reactionCounts,
    ): PostInteractionState = copy(
        reaction = primaryReactionOf(kinds),
        viewerReactions = kinds,
        reactionCounts = counts,
    )

    fun withReactionSummary(summary: ReactionSummary): PostInteractionState =
        withReactions(summary.viewerReactions, summary.counts)
}

/**
 * Like is the stable primary icon; other kinds use lexical wire order, matching
 * the legacy SQL row and the Web interaction state rather than enum order.
 */
fun primaryReactionOf(kinds: Set<ReactionKind>): ReactionKind? =
    kinds.firstOrNull { it == ReactionKind.LIKE } ?: kinds.minByOrNull { it.wireName }

data class ReactionSummary(
    val total: Int,
    val counts: Map<ReactionKind, Int>,
    val viewerReactions: Set<ReactionKind>,
)

data class SetReactionResult(
    val reacted: Boolean,
    val reaction: ReactionKind,
    val total: Int,
    val viewerReactions: Set<ReactionKind>,
)

/**
 * The picture a comment carries (migration 0120).
 *
 * The intrinsic size travels with it because Compose needs the aspect ratio
 * before the bytes arrive: a `ContentScale`d image with no ratio reserves no
 * height, so every comment below it jumps once it loads.
 */
data class CommentImage(
    val url: String,
    val thumbUrl: String = "",
    val alt: String = "",
    val width: Int? = null,
    val height: Int? = null,
) {
    val ratio: Float?
        get() = if (width != null && height != null && width > 0 && height > 0) {
            width.toFloat() / height.toFloat()
        } else {
            null
        }
}

data class FeedComment(
    val id: String,
    val postId: String,
    val parentId: String? = null,
    val depth: Int = 0,
    val body: String = "",
    /** Present when the member attached a picture; a comment may be only a picture. */
    val image: CommentImage? = null,
    val likes: Int = 0,
    val replies: Int = 0,
    val isAnswer: Boolean = false,
    /** Legacy flag retained for callers that only understand a like. */
    val liked: Boolean = false,
    val createdAt: String = "",
    val editedAt: String? = null,
    val author: PostAuthorSummary? = null,
    /** New fields are appended to preserve positional constructor compatibility. */
    val viewerReactions: Set<ReactionKind> = emptySet(),
    val reactionCounts: Map<ReactionKind, Int> = emptyMap(),
) {
    val reactionKinds: Set<ReactionKind>
        get() = if (viewerReactions.isEmpty() && liked) setOf(ReactionKind.LIKE) else viewerReactions

    fun withReactionSummary(summary: ReactionSummary): FeedComment = copy(
        liked = ReactionKind.LIKE in summary.viewerReactions,
        viewerReactions = summary.viewerReactions,
        reactionCounts = summary.counts,
        likes = summary.total,
    )
}

data class FeedTrashItem(
    val kind: String,
    val id: String,
    val postId: String,
    val title: String,
    val preview: String,
    val deletedAt: String,
    val expiresAt: String,
    val restorable: Boolean,
    val moderated: Boolean,
)

data class FeedLoadBundle(
    val posts: List<FeedPost>,
    val interactions: Map<String, PostInteractionState>,
    val reasonsByPostId: Map<String, List<String>>,
    val isFromOfflineCache: Boolean,
    val emptyReason: FeedRankingEngine.EmptyReason = FeedRankingEngine.EmptyReason.NONE,
    /**
     * The `published_at` cursor for the page below this one, or `null` when the feed is exhausted.
     * Always `null` for a page served from the offline cache: Room holds one page, and pretending
     * otherwise would offer a load-more that cannot be answered.
     */
    val nextCursor: String? = null,
)

/**
 * One page of a simple list - a tag timeline or the bookmark shelf - and the cursor below it.
 *
 * Separate from [FeedLoadBundle] because those lists have no ranking reasons, no interaction map
 * and no offline cache: a bundle with four empty fields is a type that lies about what it carries.
 */
data class FeedListPage(
    val posts: List<FeedPost>,
    val nextCursor: String? = null,
)

/** Which end of a tag page the reader asked for - mirrors web `TagSort`. */
enum class TagSort {
    LATEST,
    TOP,
}

/**
 * The one comment a feed card quotes - mirrors web `FeedTopComment`.
 *
 * Enough of the thread to read, never the thread itself: the card links to
 * the post, exactly as `PostCard.tsx` does.
 */
data class FeedTopComment(
    val postId: String = "",
    val id: String = "",
    val body: String = "",
    val authorName: String = "",
    val authorAvatarUrl: String = "",
)

/** A tag as the explorer lists it - search results and recommendations alike. */
data class FeedTagRow(
    val slug: String = "",
    val labelEn: String = "",
    val labelBn: String = "",
    val postsCount: Int = 0,
)

enum class ReportReason(val wireValue: String, val labelEn: String, val labelBn: String) {
    SPAM("spam", "Spam or promotional abuse", "স্প্যাম বা অযাচিত প্রচারণা"),
    HARASSMENT("harassment", "Harassment or abuse", "হয়রানি বা অপব্যবহার"),
    MISINFORMATION("misinformation", "Harmful misinformation", "ক্ষতিকর ভুল তথ্য"),
    COPYRIGHT("copyright", "Plagiarism or copyright violation", "কপিরাইট বা চুরি করা কন্টেন্ট"),
    OTHER("other", "Other community guideline issue", "অন্যান্য নীতিমালা ভঙ্গ");

    fun label(language: AppLanguage): String = if (language == AppLanguage.BN) labelBn else labelEn
}

/**
 * Admin pins lead the feed in strict rank order (1 -> 2 -> 3); every other post keeps
 * its existing order. The database guarantees at most one pin per rank, so the sort is
 * total. Mirrors the web feed's `orderFeedWithPinned`.
 */
fun orderPinnedFirst(posts: List<FeedPost>): List<FeedPost> {
    val pinned = posts.filter { it.pinRank != null }.sortedBy { it.pinRank ?: 4 }
    if (pinned.isEmpty()) return posts
    val pinnedIds = pinned.mapTo(HashSet()) { it.id }
    return pinned + posts.filter { it.id !in pinnedIds }
}
