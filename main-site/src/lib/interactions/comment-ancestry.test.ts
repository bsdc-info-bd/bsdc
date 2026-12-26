import { describe, expect, it } from 'vitest';
import { selectAncestorThread } from './comment-ancestry';
import type { Comment } from './interaction-types';

function comment(id: string, parentId: string | null = null): Comment {
  return {
    id,
    postId: 'post-1',
    parentId,
    rootId: parentId,
    depth: parentId === null ? 0 : 1,
    body: id,
    image: null,
    likes: 0,
    replies: 0,
    isAnswer: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    editedAt: null,
    deletedAt: null,
    author: null,
    liked: false,
  };
}

const thread = [
  comment('root'),
  comment('parent', 'root'),
  comment('selected', 'parent'),
  comment('reply', 'selected'),
  comment('deep-reply', 'reply'),
  comment('sibling', 'parent'),
  comment('other-root'),
  comment('other-reply', 'other-root'),
];

describe('comment permalink branch selection', () => {
  it('keeps ancestors, the selected comment, and only its descendants', () => {
    expect(selectAncestorThread(thread, 'selected').map((row) => row.id)).toEqual([
      'root',
      'parent',
      'selected',
      'reply',
      'deep-reply',
    ]);
  });

  it('does not include siblings of the selected comment', () => {
    expect(selectAncestorThread(thread, 'selected').map((row) => row.id)).not.toContain('sibling');
  });

  it('leaves a normal post thread untouched when there is no focus', () => {
    expect(selectAncestorThread(thread, '')).toHaveLength(thread.length);
  });

  it('fails closed instead of leaking unrelated comments for a missing focus', () => {
    expect(selectAncestorThread(thread, 'missing')).toEqual([]);
  });

  it('handles a cycle without looping forever', () => {
    const cyclic = [comment('a', 'b'), comment('b', 'a'), comment('c', 'a')];
    expect(selectAncestorThread(cyclic, 'a').map((row) => row.id)).toEqual(['a', 'b', 'c']);
  });
});
