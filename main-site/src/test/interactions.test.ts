import { describe, expect, it } from 'vitest';
import {
  buildCommentTree,
  countComments,
  EMPTY_INTERACTION,
  isCommentVisibleForPermalink,
  isPublicProfileCommentPost,
  PICKER_REACTIONS,
  primaryReaction,
  REACTIONS,
  transitionReaction,
  type Comment,
} from '@/lib/interactions/interaction-types';

function comment(overrides: Partial<Comment> & Pick<Comment, 'id'>): Comment {
  return {
    postId: 'post-1',
    parentId: null,
    rootId: null,
    depth: 0,
    body: 'body',
    image: null,
    likes: 0,
    replies: 0,
    isAnswer: false,
    createdAt: '2026-10-01T10:00:00.000Z',
    editedAt: null,
    deletedAt: null,
    author: null,
    liked: false,
    ...overrides,
  };
}

describe('reaction vocabulary', () => {
  it('starts with like and has no duplicates', () => {
    expect(REACTIONS[0]).toBe('like');
    expect(new Set(REACTIONS).size).toBe(REACTIONS.length);
  });

  it('exposes all nine wire values while keeping the picker at five values', () => {
    expect(PICKER_REACTIONS).toEqual(['like', 'insightful', 'celebrate', 'support', 'curious']);
    expect(REACTIONS).toEqual([
      'like',
      'insightful',
      'celebrate',
      'support',
      'curious',
      'unicorn',
      'exploding_head',
      'raised_hands',
      'fire',
    ]);
    expect(REACTIONS.slice(0, 5)).toEqual(PICKER_REACTIONS);
  });

  it('treats an unknown post as neither reacted nor saved', () => {
    expect(EMPTY_INTERACTION).toEqual({ reaction: null, bookmarked: false });
  });

  it('projects like first and otherwise uses lexical wire order', () => {
    expect(primaryReaction(['support', 'fire'])).toBe('fire');
    expect(primaryReaction(['fire', 'like', 'support'])).toBe('like');
    expect(primaryReaction([])).toBeNull();
  });

  it('changes every optimistic count when one kind joins a multi-reaction set', () => {
    const transition = transitionReaction(
      {
        reaction: 'support',
        viewerReactions: ['support', 'fire'],
        reactionCounts: { support: 1, fire: 1 },
      },
      'curious',
    );

    expect(transition).toEqual({
      reaction: 'curious',
      viewerReactions: ['support', 'fire', 'curious'],
      reactionCounts: { support: 1, fire: 1, curious: 1 },
      delta: 1,
    });
  });

  it('keeps other kinds and only removes the toggled kind count', () => {
    const transition = transitionReaction(
      {
        reaction: 'fire',
        viewerReactions: ['support', 'fire'],
        reactionCounts: { support: 2, fire: 1 },
      },
      'fire',
    );

    expect(transition.reaction).toBe('support');
    expect(transition.viewerReactions).toEqual(['support']);
    expect(transition.reactionCounts).toEqual({ support: 2 });
    expect(transition.delta).toBe(-1);
  });

  it('does not fabricate per-kind counts for legacy single-reaction state', () => {
    const transition = transitionReaction({ reaction: 'like' }, 'fire');
    expect(transition.viewerReactions).toEqual(['like', 'fire']);
    expect(transition.reactionCounts).toEqual({});
    expect(transition.delta).toBe(1);
  });

  it('clears the primary reaction but decrements the global count of the removed kind', () => {
    const transition = transitionReaction(
      {
        reaction: 'like',
        viewerReactions: ['like'],
        reactionCounts: { like: 3 },
      },
      'like',
    );

    expect(transition.reaction).toBeNull();
    expect(transition.viewerReactions).toEqual([]);
    expect(transition.reactionCounts).toEqual({ like: 2 });
    expect(transition.delta).toBe(-1);
  });
});

describe('comment permalink visibility', () => {
  it('keeps published comments and rejects removed or trashed rows', () => {
    expect(isCommentVisibleForPermalink(comment({ id: 'public', status: 'published' }))).toBe(true);
    expect(isCommentVisibleForPermalink(comment({ id: 'removed', status: 'removed' }))).toBe(false);
    expect(isCommentVisibleForPermalink(comment({ id: 'draft', status: 'draft' }))).toBe(false);
    expect(
      isCommentVisibleForPermalink(
        comment({ id: 'trashed', status: 'published', deletedAt: '2026-10-02T10:00:00.000Z' }),
      ),
    ).toBe(false);
  });

  it('fails closed when lifecycle fields are missing', () => {
    expect(isCommentVisibleForPermalink(comment({ id: 'legacy' }))).toBe(false);
    expect(isCommentVisibleForPermalink(comment({ id: 'archived', status: 'archived' }))).toBe(
      false,
    );
  });
});

describe('profile comment visibility', () => {
  const publicPost = {
    status: 'published',
    visibility: 'public',
    deleted_at: null,
    channel_id: null,
  };

  it('allows public feed posts and public, unarchived channels', () => {
    expect(isPublicProfileCommentPost(publicPost)).toBe(true);
    expect(
      isPublicProfileCommentPost({
        ...publicPost,
        channel_id: 'channel-1',
        channels: { groups: { privacy: 'public', is_archived: false } },
      }),
    ).toBe(true);
  });

  it('rejects private, archived, draft and trashed parent posts', () => {
    expect(
      isPublicProfileCommentPost({
        ...publicPost,
        channel_id: 'channel-1',
        channels: { groups: { privacy: 'private', is_archived: false } },
      }),
    ).toBe(false);
    expect(
      isPublicProfileCommentPost({
        ...publicPost,
        channel_id: 'channel-1',
        channels: { groups: { privacy: 'public', is_archived: true } },
      }),
    ).toBe(false);
    expect(isPublicProfileCommentPost({ ...publicPost, status: 'draft' })).toBe(false);
    expect(
      isPublicProfileCommentPost({ ...publicPost, deleted_at: '2026-10-02T10:00:00.000Z' }),
    ).toBe(false);
    expect(isPublicProfileCommentPost({ ...publicPost, visibility: 'private' })).toBe(false);
    expect(isPublicProfileCommentPost(null)).toBe(false);
  });
});

describe('buildCommentTree', () => {
  it('nests replies under their parent', () => {
    const tree = buildCommentTree([
      comment({ id: 'root' }),
      comment({ id: 'child', parentId: 'root', depth: 1 }),
      comment({ id: 'grandchild', parentId: 'child', depth: 2 }),
    ]);

    expect(tree).toHaveLength(1);
    expect(tree[0]?.children[0]?.id).toBe('child');
    expect(tree[0]?.children[0]?.children[0]?.id).toBe('grandchild');
  });

  it('orders siblings oldest first', () => {
    const tree = buildCommentTree([
      comment({ id: 'later', createdAt: '2026-10-01T12:00:00.000Z' }),
      comment({ id: 'earlier', createdAt: '2026-10-01T09:00:00.000Z' }),
    ]);
    expect(tree.map((node) => node.id)).toEqual(['earlier', 'later']);
  });

  it('promotes an accepted answer to the top of the thread', () => {
    const tree = buildCommentTree([
      comment({ id: 'first', createdAt: '2026-10-01T09:00:00.000Z' }),
      comment({ id: 'answer', createdAt: '2026-10-01T11:00:00.000Z', isAnswer: true }),
    ]);
    expect(tree[0]?.id).toBe('answer');
  });

  it('promotes an orphan instead of dropping its subtree', () => {
    const tree = buildCommentTree([
      comment({ id: 'orphan', parentId: 'removed', depth: 1 }),
      comment({ id: 'orphan-child', parentId: 'orphan', depth: 2 }),
    ]);
    expect(tree).toHaveLength(1);
    expect(tree[0]?.id).toBe('orphan');
    expect(tree[0]?.children).toHaveLength(1);
  });

  it('never loses a comment', () => {
    const flat = [
      comment({ id: 'a' }),
      comment({ id: 'b', parentId: 'a', depth: 1 }),
      comment({ id: 'c', parentId: 'b', depth: 2 }),
      comment({ id: 'd' }),
    ];
    expect(countComments(buildCommentTree(flat))).toBe(flat.length);
  });

  it('returns nothing for an empty thread', () => {
    expect(buildCommentTree([])).toEqual([]);
    expect(countComments([])).toBe(0);
  });
});
