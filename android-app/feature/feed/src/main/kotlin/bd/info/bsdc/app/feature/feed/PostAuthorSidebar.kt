package bd.info.bsdc.app.feature.feed

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import bd.info.bsdc.app.core.media.BillboardContentSafety
import bd.info.bsdc.app.core.media.BsdcAdSlot
import bd.info.bsdc.app.core.media.BsdcAvatar
import bd.info.bsdc.app.core.media.BsdcBillboardSlot
import bd.info.bsdc.app.core.media.postBillboardPlacements
import bd.info.bsdc.app.core.model.AdPlacement
import bd.info.bsdc.app.core.model.AppLanguage
import bd.info.bsdc.app.core.model.BillboardPlacement
import bd.info.bsdc.app.core.model.FeedPost
import bd.info.bsdc.app.core.model.MemberProfile
import coil3.ImageLoader
import coil3.compose.AsyncImage
import kotlinx.coroutines.launch

/**
 * Android's consumption-only author area. The profile summary is deliberately
 * last, immediately before the comment heading; inventory stays separate from
 * the paid-ad engine and is capped to one billboard and one campaign here.
 */
@Composable
fun PostAuthorSidebar(
    repository: FeedRepository,
    post: FeedPost,
    viewerUid: String?,
    imageLoader: ImageLoader,
    language: AppLanguage,
    onOpenExternal: (String) -> Unit,
    onOpenProfile: (String) -> Unit,
    onOpenPost: (FeedPost) -> Unit,
    onSignInRequired: () -> Unit = {},
    modifier: Modifier = Modifier,
    pageKey: String? = null,
) {
    val author = post.author
    val isCompact = LocalConfiguration.current.screenWidthDp < 600
    val billboardPlacements = postBillboardPlacements(isCompact)
    val authorUid = author?.uid.orEmpty()
    val scope = rememberCoroutineScope()
    var profile by remember(authorUid) { mutableStateOf<MemberProfile?>(null) }
    var related by remember(authorUid) { mutableStateOf<List<FeedPost>>(emptyList()) }
    var discussions by remember { mutableStateOf<List<FeedPost>>(emptyList()) }
    var following by remember(authorUid, viewerUid) { mutableStateOf(false) }
    var followBusy by remember(authorUid) { mutableStateOf(false) }

    LaunchedEffect(authorUid, viewerUid, isCompact) {
        if (authorUid.isBlank()) return@LaunchedEffect
        profile = runCatching { repository.fetchAuthorProfile(authorUid) }.getOrNull()
        if (!isCompact) {
            related = runCatching { repository.fetchAuthorPosts(authorUid) }.getOrDefault(emptyList())
            discussions = runCatching { repository.fetchActiveDiscussions() }.getOrDefault(emptyList())
        }
        following = viewerUid != null && runCatching { repository.isFollowing(viewerUid, authorUid) }.getOrDefault(false)
    }

    val name = profile?.displayName?.takeIf { it.isNotBlank() } ?: author?.displayName ?: "BSDC member"
    val username = profile?.username?.takeIf { it.isNotBlank() } ?: author?.username.orEmpty()
    val avatar = profile?.avatarUrl?.takeIf { it.isNotBlank() } ?: author?.avatarUrl.orEmpty()
    val bio = profile?.bio.orEmpty()
    val followers = profile?.followersCount ?: 0
    val relatedCoverLed = FeedCoverRanking.coverLed(related).take(5)

    Surface(
        modifier = modifier.fillMaxWidth(),
        shape = RoundedCornerShape(8.dp),
        color = Color(0xFFFFFFFF),
        border = BorderStroke(1.dp, Color(0xFFE5E5E5)),
    ) {
        Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            if (!isCompact && relatedCoverLed.isNotEmpty()) {
                Text(text = "More from $name", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                relatedCoverLed.forEachIndexed { index, item ->
                    val cover = BillboardContentSafety.safeUrl(item.coverUrl, image = true)
                        ?: item.media.mapNotNull { media ->
                            BillboardContentSafety.safeUrl(media.url, image = true)
                        }.firstOrNull()
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable { onOpenPost(item) }
                            .padding(vertical = 4.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        if (index == 0 && cover != null) {
                            AsyncImage(
                                model = cover,
                                contentDescription = item.title,
                                imageLoader = imageLoader,
                                contentScale = ContentScale.Crop,
                                modifier = Modifier.fillMaxWidth().aspectRatio(1000f / 420f),
                            )
                        }
                        Text(text = item.title.ifBlank { item.excerpt }, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, maxLines = 2, overflow = TextOverflow.Ellipsis)
                        if (item.excerpt.isNotBlank()) Text(text = item.excerpt, style = MaterialTheme.typography.bodySmall, color = Color(0xFF6B7280), maxLines = 2, overflow = TextOverflow.Ellipsis)
                    }
                }
                HorizontalDivider(color = Color(0xFFE5E5E5))
            }

            if (!isCompact) {
                if (BillboardPlacement.SIDEBAR_RIGHT_1 in billboardPlacements) {
                    BsdcBillboardSlot(
                        placement = BillboardPlacement.SIDEBAR_RIGHT_1,
                        supabase = repository.restClient,
                        imageLoader = imageLoader,
                        language = language,
                        path = "/p/${post.slug}",
                        pageKey = pageKey,
                        tags = post.tags,
                        onOpenExternal = onOpenExternal,
                    )
                }
                BsdcAdSlot(
                    placement = AdPlacement.SIDEBAR,
                    supabase = repository.restClient,
                    imageLoader = imageLoader,
                    language = language,
                    contentLanguage = post.language,
                    topics = post.tags,
                    slotIndex = 0,
                    slotContext = "android_post_author_sidebar",
                    pageKey = "post:${post.id}",
                    onOpenExternal = onOpenExternal,
                )
            }

            if (!isCompact && discussions.isNotEmpty()) {
                Text(text = "Active Discussions", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                discussions.take(4).forEach { discussion ->
                    Text(
                        text = discussion.title.ifBlank { discussion.slug },
                        style = MaterialTheme.typography.bodyMedium,
                        modifier = Modifier.clickable { onOpenPost(discussion) },
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                HorizontalDivider(color = Color(0xFFE5E5E5))
            }

            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                BsdcAvatar(
                    avatarUrl = avatar,
                    displayName = name,
                    imageLoader = imageLoader,
                    size = 56.dp,
                )
                Column(modifier = Modifier.weight(1f)) {
                    Text(text = name, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                    Text(text = "@${username.ifBlank { "member" }} · $followers followers", style = MaterialTheme.typography.bodySmall, color = Color(0xFF6B7280))
                    if (bio.isNotBlank()) Text(text = bio, style = MaterialTheme.typography.bodySmall, maxLines = 3, overflow = TextOverflow.Ellipsis)
                }
            }
            Button(
                onClick = {
                    val viewer = viewerUid
                    if (viewer == null || authorUid.isBlank()) {
                        onSignInRequired()
                        return@Button
                    }
                    followBusy = true
                    scope.launch {
                        runCatching {
                            if (following) repository.unfollowUser(viewer, authorUid)
                            else repository.followUser(viewer, authorUid)
                            following = !following
                        }.onFailure { followBusy = false }
                        followBusy = false
                    }
                },
                enabled = !followBusy && authorUid.isNotBlank() && viewerUid != authorUid,
                modifier = Modifier.fillMaxWidth().height(48.dp),
            ) {
                Text(text = if (following) "Following" else "Follow", fontWeight = FontWeight.Bold)
            }
        }
    }
}
