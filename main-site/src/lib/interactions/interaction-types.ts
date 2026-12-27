import type { DbNotificationKind, DbReaction } from '@/lib/supabase/types';
import {
  FOREM_REACTIONS,
  LEGACY_FOREM_REACTIONS,
} from '../../../../corporate-kit/src/domain/forem';

export type Reaction = DbReaction;

/** Every value accepted by the current wire contract, in SQL enum order. */
export const REACTIONS: Reaction[] = [...FOREM_REACTIONS];

/** The existing picker stays five-valued; newer wire values remain readable. */
export const PICKER_REACTIONS: Reaction[] = [...LEGACY_FOREM_REACTIONS];

/** Match the legacy SQL primary projection: like first, then lexical wire order. */
export function primaryReaction(reactions: readonly Reaction[]): Reaction | null {
  if (reactions.includes('like')) return 'like';
  return [...reactions].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))[0] ?? null;
}

export interface ReactionTransition {
  reaction: Reaction | null;
  viewerReactions: Reaction[];
  reactionCounts: Partial<Record<Reaction, number>>;
  delta: number;
}

/** Toggle one kind without discarding the member's other kinds or inventing counts. */
export function transitionReaction(
  state: {
    reaction: Reaction | null;
    viewerReactions?: Reaction[] | undefined;
    reactionCounts?: Partial<Record<Reaction, number>> | undefined;
  },
  reaction: Reaction,
): ReactionTransition {
  const currentViewer = state.viewerReactions ??
    (state.reaction === null ? [] : [state.reaction]);
  const removing = currentViewer.includes(reaction);
  const viewerReactions = removing
    ? currentViewer.filter((item) => item !== reaction)
    : [...currentViewer, reaction];
  const reactionCounts = { ...(state.reactionCounts ?? {}) };
  if (Object.keys(reactionCounts).length > 0) {
    const next = (reactionCounts[reaction] ?? 0) + (removing ? -1 : 1);
    if (next > 0) reactionCounts[reaction] = next;
    else delete reactionCounts[reaction];
  }
  return {
    reaction: primaryReaction(viewerReactions),
    viewerReactions,
    reactionCounts,
    delta: removing ? -1 : 1,
  };
}

export type ShareChannel =
  | 'copy'
  | 'facebook'
  | 'x'
  | 'linkedin'
  | 'whatsapp'
  | 'telegram'
  | 'native';

export interface InteractionState {
  /** Legacy primary reaction, retained for existing cards and Android parity. */
  reaction: Reaction | null;
  bookmarked: boolean;
  /** Complete viewer set when the multi-reaction summary is available. */
  viewerReactions?: Reaction[];
  reactionCounts?: Partial<Record<Reaction, number>>;
}

export const EMPTY_INTERACTION: InteractionState = { reaction: null, bookmarked: false };

export interface CommentAuthor {
  uid: string;
  username: string;
  displayName: string;
  avatarUrl: string;
  /** Expiry of the paid verification badge; null when the author has none. */
  verifiedUntil: string | null;
}

/**
 * Who caused a notification. Deliberately not `CommentAuthor`: an inbox row
 * carries the actor as four flat columns from `my_inbox`, and borrowing the
 * comment type dragged the badge field into a surface that neither shows nor
 * receives it - the glyph beside a name lives where the name is rendered.
 */
export interface NotificationActor {
  uid: string;
  username: string;
  displayName: string;
  avatarUrl: string;
}

/**
 * A picture attached to a comment.
 *
 * `width`/`height` are the intrinsic size of the original, kept so the thread can
 * reserve the right box before the bytes arrive — an image that appears without
 * one moves every comment below it, which is exactly the shift the performance
 * budget refuses. They are null only for rows written before the upload endpoint
 * reported a size.
 */
export interface CommentImage {
  url: string;
  thumbUrl: string;
  alt: string;
  width: number | null;
  height: number | null;
}

export interface Comment {
  id: string;
  postId: string;
  parentId: string | null;
  rootId: string | null;
  depth: number;
  body: string;
  /** Database lifecycle fields, retained for permalink visibility checks. */
  status?: string;
  deletedAt?: string | null;
  /** Present when the member attached a picture, null otherwise. */
  image: CommentImage | null;
  likes: number;
  replies: number;
  isAnswer: boolean;
  createdAt: string;
  editedAt: string | null;
  author: CommentAuthor | null;
  /** Legacy heart state is specifically the `like` kind. */
  liked: boolean;
  /** Complete viewer kinds when the thread repository loaded them. */
  viewerReactions?: Reaction[] | undefined;
  /** Optional public per-kind totals; never inferred from the legacy heart. */
  reactionCounts?: Partial<Record<Reaction, number>> | undefined;
}

/** A comment plus the comments that answer it, ready to render. */
export interface CommentNode extends Comment {
  children: CommentNode[];
}

/** A permalink must not turn an author's trash row into an indexable public page. */
export function isCommentVisibleForPermalink(
  comment: Pick<Comment, 'status' | 'deletedAt'>,
): boolean {
  // Lifecycle fields are part of every current repository row. Do not treat a
  // missing field as permission to publish: an old or malformed cache entry must
  // fail closed rather than turning a draft or trashed reply into public SEO.
  return comment.status === 'published' && comment.deletedAt === null;
}

/** The post/channel fields needed to keep a profile activity feed public-only. */
export interface ProfileCommentPostVisibility {
  status: string;
  visibility: string;
  deleted_at: string | null;
  channel_id: string | null;
  channels?: {
    groups: { privacy: string; is_archived: boolean } | null;
  } | null;
}

/** RLS can let a room member read a private post; a public profile must not. */
export function isPublicProfileCommentPost(
  post: ProfileCommentPostVisibility | null,
): post is ProfileCommentPostVisibility {
  if (
    post === null ||
    post.status !== 'published' ||
    post.visibility !== 'public' ||
    post.deleted_at !== null
  ) {
    return false;
  }
  return (
    post.channel_id === null ||
    (post.channels?.groups?.privacy === 'public' && post.channels.groups.is_archived === false)
  );
}

export type NotificationKind = DbNotificationKind;

/**
 * One line in the inbox.
 *
 * A line is not a notification: `my_inbox` coalesces, so a thread with nine
 * messages is one line that says nine. `id` is therefore the newest
 * notification the line stands for — the row that is marked read and the row a
 * push would have been about — and `occurrences` is how many are behind it.
 *
 * `targetUrl` comes from the database rather than being assembled here, because
 * the push worker decides where a notification leads from the same function.
 * Two places disagreeing about that is a bug no member can report.
 */
export interface AppNotification {
  id: string;
  kind: NotificationKind;
  body: string;
  postId: string | null;
  commentId: string | null;
  /** Set on a `message` notification: the thread it opens. */
  conversationId: string | null;
  /** Where opening the line goes. Always a path on this site. */
  targetUrl: string;
  readAt: string | null;
  createdAt: string;
  /** Newest first: the moment the line is timestamped by. */
  lastAt: string;
  /** How many notifications this one line stands for. */
  occurrences: number;
  unreadCount: number;
  isUnread: boolean;
  actor: NotificationActor | null;
}

/**
 * Builds the reply tree from a flat list. Orphans — a reply whose parent was
 * removed or filtered by a block — are promoted to the top level instead of
 * vanishing with their subtree.
 */
export function buildCommentTree(comments: readonly Comment[]): CommentNode[] {
  const nodes = new Map<string, CommentNode>();
  for (const comment of comments) nodes.set(comment.id, { ...comment, children: [] });

  const roots: CommentNode[] = [];
  for (const node of nodes.values()) {
    const parent = node.parentId === null ? undefined : nodes.get(node.parentId);
    if (parent === undefined) {
      roots.push(node);
    } else {
      parent.children.push(node);
    }
  }

  const byOldest = (a: CommentNode, b: CommentNode): number =>
    Date.parse(a.createdAt) - Date.parse(b.createdAt);

  const sortTree = (list: CommentNode[]): void => {
    list.sort(byOldest);
    for (const node of list) sortTree(node.children);
  };
  sortTree(roots);

  // An accepted answer always leads the thread.
  roots.sort((a, b) => Number(b.isAnswer) - Number(a.isAnswer));
  return roots;
}

export function countComments(nodes: readonly CommentNode[]): number {
  return nodes.reduce((total, node) => total + 1 + countComments(node.children), 0);
}
