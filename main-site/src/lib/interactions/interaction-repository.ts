import { POST_SELECT, toPost, type JoinedPostRow, type Post } from '@/lib/content/post-repository';
import { wakePushDelivery } from '@/lib/push/wake';
import { getSupabase } from '@/lib/supabase/client';
import { toDataError } from '@/lib/supabase/errors';
import type {
  CommentRow,
  InteractionStateRow,
  ToggleCommentReactionRow,
  ToggleReactionRow,
  ReactionSummary,
} from '@/lib/supabase/types';
import {
  isForemReaction,
  parseForemReactionSummary,
} from '../../../../corporate-kit/src/domain/forem';
import {
  EMPTY_INTERACTION,
  isPublicProfileCommentPost,
  primaryReaction,
  type AppNotification,
  type Comment,
  type CommentAuthor,
  type CommentImage,
  type InteractionState,
  type NotificationKind,
  type ProfileCommentPostVisibility,
  type Reaction,
  type ShareChannel,
} from './interaction-types';

interface AuthorJoin {
  uid: string;
  username: string;
  display_name: string;
  avatar_url: string;
  verified_until: string | null;
}

function toAuthor(row: AuthorJoin | null): CommentAuthor | null {
  if (row === null) return null;
  return {
    uid: row.uid,
    username: row.username,
    displayName: row.display_name,
    avatarUrl: row.avatar_url,
    verifiedUntil: row.verified_until ?? null,
  };
}

// ----------------------------- reactions -----------------------------------

/**
 * One round trip for a whole page of cards instead of one per card. Opt-in
 * summary mode adds one summary request per reacted row; the default preserves
 * the legacy row-shaped API for older callers.
 */
export async function fetchInteractionState(
  postIds: readonly string[],
  includeReactionSummaries = false,
): Promise<Map<string, InteractionState>> {
  const state = new Map<string, InteractionState>();
  if (postIds.length === 0) return state;

  const { data, error } = await getSupabase()
    .rpc('post_interaction_state', { p_post_ids: [...postIds] })
    .returns<InteractionStateRow[]>();
  if (error) throw toDataError(error);

  for (const row of data ?? []) {
    if (row.reaction !== null && !isForemReaction(row.reaction)) {
      throw new Error('invalid interaction state response');
    }
    state.set(row.post_id, { reaction: row.reaction, bookmarked: row.bookmarked });
  }
  for (const id of postIds) if (!state.has(id)) state.set(id, EMPTY_INTERACTION);
  if (includeReactionSummaries) {
    await Promise.all(
      [...state.entries()]
        .filter(([, value]) => value.reaction !== null)
        .map(async ([id, base]) => {
          const summary = await fetchPostReactionSummary(id);
          if (summary === null) {
            state.delete(id);
            return;
          }
          state.set(id, {
            ...base,
            reaction: primaryReaction(summary.viewerReactions),
            viewerReactions: [...summary.viewerReactions],
            reactionCounts: summary.counts,
          });
        }),
    );
  }
  return state;
}

export interface ReactionResult {
  reacted: boolean;
  reaction: Reaction;
  total: number;
}

export async function toggleReaction(postId: string, reaction: Reaction): Promise<ReactionResult> {
  const { data, error } = await getSupabase()
    .rpc('toggle_reaction', { p_post_id: postId, p_reaction: reaction })
    .returns<ToggleReactionRow[]>();
  if (error) throw toDataError(error);

  const row = data?.[0];
  if (row === undefined) return { reacted: false, reaction, total: 0 };
  if (row.reacted) wakePushDelivery();
  return { reacted: row.reacted, reaction: row.reaction, total: row.total };
}

export interface MultiReactionResult {
  reacted: boolean;
  reaction: Reaction;
  total: number;
  viewerReactions: Reaction[];
}

function reactionMutation(value: unknown): MultiReactionResult {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('invalid reaction response');
  }
  const row = value as Record<string, unknown>;
  const viewerValue = row['viewerReactions'];
  if (
    typeof row['reacted'] !== 'boolean' ||
    typeof row['total'] !== 'number' ||
    !Number.isInteger(row['total']) ||
    row['total'] < 0 ||
    !isForemReaction(row['reaction']) ||
    !Array.isArray(viewerValue) ||
    !viewerValue.every(isForemReaction) ||
    new Set(viewerValue).size !== viewerValue.length
  ) {
    throw new Error('invalid reaction response');
  }
  const reaction = row['reaction'];
  const viewer = [...viewerValue];
  if (row['reacted'] !== viewer.includes(reaction)) {
    throw new Error('invalid reaction response');
  }
  return { reacted: row['reacted'], reaction, total: row['total'], viewerReactions: viewer };
}

/** Toggle one kind without discarding the member's other reaction kinds. */
export async function setPostReaction(
  postId: string,
  reaction: Reaction,
): Promise<MultiReactionResult> {
  const { data, error } = await getSupabase()
    .rpc('set_post_reaction', { p_post_id: postId, p_reaction: reaction })
    .returns<unknown>();
  if (error) throw toDataError(error);
  const result = reactionMutation(data);
  if (result.reacted) wakePushDelivery();
  return result;
}

export async function setCommentReaction(
  commentId: string,
  reaction: Reaction,
): Promise<MultiReactionResult> {
  const { data, error } = await getSupabase()
    .rpc('set_comment_reaction', { p_comment_id: commentId, p_reaction: reaction })
    .returns<unknown>();
  if (error) throw toDataError(error);
  const result = reactionMutation(data);
  if (result.reacted) wakePushDelivery();
  return result;
}

export async function fetchPostReactionSummary(postId: string): Promise<ReactionSummary | null> {
  const { data, error } = await getSupabase()
    .rpc('post_reaction_summary', { p_post_id: postId })
    .returns<unknown>();
  if (error) throw toDataError(error);
  const summary = parseForemReactionSummary(data);
  if (data !== null && summary === null) throw new Error('invalid reaction summary');
  return summary === null
    ? null
    : {
        total: summary.total,
        counts: { ...summary.counts },
        viewerReactions: [...summary.viewerReactions],
      };
}

export async function fetchCommentReactionSummary(
  commentId: string,
): Promise<ReactionSummary | null> {
  const { data, error } = await getSupabase()
    .rpc('comment_reaction_summary', { p_comment_id: commentId })
    .returns<unknown>();
  if (error) throw toDataError(error);
  const summary = parseForemReactionSummary(data);
  if (data !== null && summary === null) throw new Error('invalid reaction summary');
  return summary === null
    ? null
    : {
        total: summary.total,
        counts: { ...summary.counts },
        viewerReactions: [...summary.viewerReactions],
      };
}

export async function toggleBookmark(postId: string): Promise<boolean> {
  const { data, error } = await getSupabase().rpc('toggle_bookmark', { p_post_id: postId });
  if (error) throw toDataError(error);
  if (data === true) wakePushDelivery();
  return data === true;
}

export async function recordShare(postId: string, channel: ShareChannel): Promise<void> {
  const { error } = await getSupabase().rpc('record_share', {
    p_post_id: postId,
    p_channel: channel,
  });
  if (error) throw toDataError(error);
  wakePushDelivery();
}

// ------------------------------ comments -----------------------------------

const COMMENT_SELECT = `
  id, post_id, author_uid, parent_id, root_id, depth, body, status,
  likes_count, replies_count, is_answer, edited_at, deleted_at, created_at, updated_at,
  image_url, image_thumb_url, image_alt, image_width, image_height,
  profiles:author_uid (uid, username, display_name, avatar_url, verified_until)
`;

type JoinedCommentRow = CommentRow & { profiles: AuthorJoin | null };

function toComment(row: JoinedCommentRow, liked: boolean, viewerReactions?: Reaction[]): Comment {
  return {
    id: row.id,
    postId: row.post_id,
    parentId: row.parent_id,
    rootId: row.root_id,
    depth: row.depth,
    body: row.body,
    status: row.status,
    deletedAt: row.deleted_at,
    likes: row.likes_count,
    replies: row.replies_count,
    isAnswer: row.is_answer,
    createdAt: row.created_at,
    editedAt: row.edited_at,
    author: toAuthor(row.profiles),
    image:
      row.image_url === ''
        ? null
        : {
            url: row.image_url,
            thumbUrl: row.image_thumb_url === '' ? row.image_url : row.image_thumb_url,
            alt: row.image_alt,
            width: row.image_width,
            height: row.image_height,
          },
    liked,
    ...(viewerReactions === undefined ? {} : { viewerReactions: [...viewerReactions] }),
  };
}

/** A comment on a member's profile, with the public address of its parent post. */
export interface ProfileComment extends Comment {
  postSlug: string;
  postTitle: string;
  postStatus: string;
  postVisibility: string;
}

interface ProfileCommentRow extends JoinedCommentRow {
  posts: (ProfileCommentPostVisibility & { id: string; slug: string; title: string }) | null;
}

/**
 * Public comments written by one member, newest first.
 *
 * RLS lets a private-room member read that room, so RLS alone is not enough for
 * a public profile. The nested post/channel join and the explicit predicate
 * below keep private rooms, drafts and trash out even for that member. Pages
 * continue until the requested number of public rows is found; a private row
 * at the front of a page must not hide older public activity.
 */
export async function fetchProfileComments(
  profileUid: string,
  limit = 50,
): Promise<ProfileComment[]> {
  if (profileUid.length === 0) return [];
  const target = Number.isFinite(limit) ? Math.max(1, Math.min(Math.trunc(limit), 100)) : 50;
  const pageSize = 100;
  const result: ProfileComment[] = [];
  let offset = 0;

  while (result.length < target) {
    const { data, error } = await getSupabase()
      .from('comments')
      .select(
        `${COMMENT_SELECT}, posts:post_id!inner(id, slug, title, status, visibility, deleted_at, channel_id, channels:channel_id(groups(privacy, is_archived)))`,
      )
      .eq('author_uid', profileUid)
      .eq('status', 'published')
      .is('deleted_at', null)
      .order('created_at', { ascending: false })
      .range(offset, offset + pageSize - 1)
      .returns<ProfileCommentRow[]>();
    if (error) throw toDataError(error);

    const rows = data ?? [];
    for (const row of rows) {
      const post = row.posts;
      if (!isPublicProfileCommentPost(post)) continue;
      result.push({
        ...toComment(row, false),
        postSlug: post.slug,
        postTitle: post.title,
        postStatus: post.status,
        postVisibility: post.visibility,
      });
      if (result.length === target) break;
    }
    if (rows.length < pageSize) break;
    offset += rows.length;
  }

  return result;
}

/**
 * Resolve one public permalink without depending on the thread's display window.
 * The post and comment predicates are both applied so an id from another post
 * can never become metadata for this discussion.
 */
export async function fetchCommentById(
  postId: string,
  commentId: string,
  viewerUid: string | null,
): Promise<Comment | null> {
  if (postId.length === 0 || commentId.length === 0) return null;
  const { data: row, error } = await getSupabase()
    .from('comments')
    .select(COMMENT_SELECT)
    .eq('post_id', postId)
    .eq('id', commentId)
    .eq('status', 'published')
    .is('deleted_at', null)
    .maybeSingle<JoinedCommentRow>();
  if (error) throw toDataError(error);
  if (!row) return null;

  let viewerReactions: Reaction[] | undefined;
  if (viewerUid !== null) {
    const { data: reactions, error: reactionError } = await getSupabase()
      .from('comment_reactions')
      .select('comment_id,reaction')
      .eq('uid', viewerUid)
      .eq('comment_id', commentId)
      .returns<Array<{ comment_id: string; reaction: Reaction }>>();
    if (reactionError) throw toDataError(reactionError);
    viewerReactions = (reactions ?? []).map((reaction) => reaction.reaction);
    if (
      !viewerReactions.every(isForemReaction) ||
      new Set(viewerReactions).size !== viewerReactions.length
    ) {
      throw new Error('invalid comment reaction response');
    }
  }
  return toComment(row, viewerReactions?.includes('like') ?? false, viewerReactions);
}

/**
 * The whole thread in two queries: the comments, then which of them this
 * member has already liked. Only published, non-trashed rows enter a public
 * thread; the recovery bin has its own owner-scoped query for deleted rows.
 */
export async function fetchComments(postId: string, viewerUid: string | null): Promise<Comment[]> {
  const { data, error } = await getSupabase()
    .from('comments')
    .select(COMMENT_SELECT)
    .eq('post_id', postId)
    .eq('status', 'published')
    .is('deleted_at', null)
    .order('created_at', { ascending: true })
    .limit(500)
    .returns<JoinedCommentRow[]>();
  if (error) throw toDataError(error);

  const rows = data ?? [];
  if (viewerUid === null || rows.length === 0) {
    return rows.map((row) => toComment(row, false));
  }

  const { data: reactions, error: reactionsError } = await getSupabase()
    .from('comment_reactions')
    .select('comment_id,reaction')
    .eq('uid', viewerUid)
    .in(
      'comment_id',
      rows.map((row) => row.id),
    )
    .returns<Array<{ comment_id: string; reaction: Reaction }>>();
  if (reactionsError) throw toDataError(reactionsError);

  const viewerByComment = new Map<string, Reaction[]>();
  for (const reaction of reactions ?? []) {
    if (!isForemReaction(reaction.reaction)) {
      throw new Error('invalid comment reaction response');
    }
    const kinds = viewerByComment.get(reaction.comment_id) ?? [];
    if (kinds.includes(reaction.reaction)) {
      throw new Error('invalid comment reaction response');
    }
    kinds.push(reaction.reaction);
    viewerByComment.set(reaction.comment_id, kinds);
  }
  return rows.map((row) => {
    const viewerReactions = viewerByComment.get(row.id) ?? [];
    return toComment(row, viewerReactions.includes('like'), viewerReactions);
  });
}

/** The one comment a feed card quotes: enough of it to read, never the thread. */
export interface FeedTopComment {
  id: string;
  postId: string;
  body: string;
  authorName: string;
  authorUsername: string;
  authorAvatarUrl: string;
}

/**
 * The most-liked comment of each post on a page of the feed, in one query.
 *
 * Ordered likes-first, so the first row seen for a post *is* that post's
 * best comment — no window functions, no per-card request. The batch is
 * capped at forty posts and a hundred comments: a feed page is twenty cards,
 * and the preview is a taste of the thread, not the thread itself. Removed
 * and deleted comments never reach a card.
 */
export async function fetchTopComments(
  postIds: readonly string[],
  limit = 100,
): Promise<Map<string, FeedTopComment>> {
  const ids = [...new Set(postIds)].slice(0, 40);
  const top = new Map<string, FeedTopComment>();
  if (ids.length === 0) return top;

  const { data, error } = await getSupabase()
    .from('comments')
    .select(COMMENT_SELECT)
    .in('post_id', ids)
    .eq('status', 'published')
    // Keep the trash predicate server-side as well as selecting deleted_at for
    // permalink visibility; never rely on a client-side check alone.
    .is('deleted_at', null)
    .order('likes_count', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(limit)
    .returns<JoinedCommentRow[]>();
  if (error) throw toDataError(error);

  for (const row of data ?? []) {
    if (top.has(row.post_id)) continue;
    const author = toAuthor(row.profiles);
    top.set(row.post_id, {
      id: row.id,
      postId: row.post_id,
      body: row.body,
      authorName: author?.displayName || author?.username || 'Member',
      authorUsername: author?.username ?? '',
      authorAvatarUrl: author?.avatarUrl ?? '',
    });
  }
  return top;
}

/**
 * A comment, with or without a picture.
 *
 * `image` is what the upload endpoint returned, not a URL a caller assembled: the
 * database refuses any address this member did not upload (0120), so passing one
 * through here would fail at the trigger with the same reason.
 */
export async function createComment(
  postId: string,
  authorUid: string,
  body: string,
  parentId: string | null,
  image: CommentImage | null = null,
): Promise<Comment> {
  const { data, error } = await getSupabase()
    .from('comments')
    .insert({
      post_id: postId,
      author_uid: authorUid,
      body: body.trim(),
      parent_id: parentId,
      ...(image === null
        ? {}
        : {
            image_url: image.url,
            image_thumb_url: image.thumbUrl,
            image_alt: image.alt.trim(),
            image_width: image.width,
            image_height: image.height,
          }),
    })
    .select(COMMENT_SELECT)
    .single<JoinedCommentRow>();
  if (error) throw toDataError(error);
  wakePushDelivery();
  return toComment(data, false);
}

export async function updateComment(commentId: string, body: string): Promise<void> {
  const { error } = await getSupabase()
    .from('comments')
    .update({ body: body.trim(), edited_at: new Date().toISOString() })
    .eq('id', commentId);
  if (error) throw toDataError(error);
}

/** Moves a comment (or a reply) to the trash, where it stays thirty days. */
export async function deleteComment(commentId: string): Promise<void> {
  const { error } = await getSupabase()
    .from('comments')
    .update({ deleted_at: new Date().toISOString() })
    .eq('id', commentId);
  if (error) throw toDataError(error);
}

/** Puts a comment back before its thirty days are up. */
export async function restoreComment(commentId: string): Promise<void> {
  const { error } = await getSupabase()
    .from('comments')
    .update({ deleted_at: null })
    .eq('id', commentId);
  if (error) throw toDataError(error);
}

/** Removes a comment and its replies for good, now. */
export async function deleteCommentForever(commentId: string): Promise<void> {
  const { error } = await getSupabase().from('comments').delete().eq('id', commentId);
  if (error) throw toDataError(error);
}

export async function toggleCommentReaction(
  commentId: string,
): Promise<{ reacted: boolean; total: number }> {
  const { data, error } = await getSupabase()
    .rpc('toggle_comment_reaction', { p_comment_id: commentId })
    .returns<ToggleCommentReactionRow[]>();
  if (error) throw toDataError(error);
  const res = data?.[0] ?? { reacted: false, total: 0 };
  if (res.reacted) wakePushDelivery();
  return res;
}

export async function markAnswer(commentId: string): Promise<boolean> {
  const { data, error } = await getSupabase().rpc('mark_answer', { p_comment_id: commentId });
  if (error) throw toDataError(error);
  if (data === true) wakePushDelivery();
  return data === true;
}

// ---------------------------- notifications --------------------------------
//
// The inbox is one call to `my_inbox`, which is where the shape of a line is
// decided: coalesced, the actor resolved, and the place it leads already
// answered. Assembling this from raw rows in the client is what made the
// notification screen throw while every migration passed — the row it asked
// for was not a row the database promised.

/** The row `my_inbox` returns, as PostgREST spells it. */
interface InboxRow {
  notification_id: string;
  kind: NotificationKind;
  actor_uid: string | null;
  actor_username: string | null;
  actor_name: string | null;
  actor_avatar: string | null;
  body: string;
  post_id: string | null;
  comment_id: string | null;
  conversation_id: string | null;
  target_url: string;
  read_at: string | null;
  last_at: string;
  created_at: string;
  occurrences: number;
  unread_count: number;
  is_unread: boolean;
}

export async function fetchNotifications(limit = 50): Promise<AppNotification[]> {
  const { data, error } = await getSupabase()
    .rpc('my_inbox', { p_limit: limit })
    .returns<InboxRow[]>();
  if (error) throw toDataError(error);

  return (data ?? []).map((row) => ({
    id: row.notification_id,
    kind: row.kind,
    body: row.body,
    postId: row.post_id,
    commentId: row.comment_id,
    conversationId: row.conversation_id,
    targetUrl: row.target_url,
    readAt: row.read_at,
    createdAt: row.created_at,
    lastAt: row.last_at,
    occurrences: row.occurrences,
    unreadCount: row.unread_count,
    isUnread: row.is_unread,
    // A member with no handle still has a name, and a deleted account has
    // neither: the line keeps its words rather than losing its row.
    actor:
      row.actor_uid === null
        ? null
        : {
            uid: row.actor_uid,
            username: row.actor_username ?? '',
            displayName: row.actor_name ?? '',
            avatarUrl: row.actor_avatar ?? '',
          },
  }));
}

export async function fetchUnreadCount(): Promise<number> {
  // The function the badge reads and the function the list reads agree by
  // construction; `inbox_unread_count` shares the list's predicates, so the
  // number can never describe a list that is not there.
  const { data, error } = await getSupabase().rpc('inbox_unread_count');
  if (error) throw toDataError(error);
  return typeof data === 'number' ? data : 0;
}

export async function markNotificationsRead(ids: string[] | null = null): Promise<number> {
  const { data, error } = await getSupabase().rpc('mark_inbox_read', { p_ids: ids });
  if (error) throw toDataError(error);
  return typeof data === 'number' ? data : 0;
}

/** Read rows only, so nothing a member has not seen can be swept away. */
export async function clearInbox(keepDays = 0): Promise<number> {
  const { data, error } = await getSupabase().rpc('clear_inbox', { p_keep_days: keepDays });
  if (error) throw toDataError(error);
  return typeof data === 'number' ? data : 0;
}

// ------------------------------ bookmarks ----------------------------------

/** The member's saved posts, newest first. */
export async function fetchBookmarkedPosts(uid: string, limit = 50): Promise<Post[]> {
  const { data, error } = await getSupabase()
    .from('bookmarks')
    .select('post_id')
    .eq('uid', uid)
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) throw toDataError(error);

  const ids = (data ?? []).map((row) => row.post_id);
  if (ids.length === 0) return [];

  const { data: posts, error: postsError } = await getSupabase()
    .from('posts')
    .select(POST_SELECT)
    .in('id', ids)
    .returns<JoinedPostRow[]>();
  if (postsError) throw toDataError(postsError);

  const order = new Map(ids.map((id, index) => [id, index]));
  return (posts ?? []).map(toPost).sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
}
