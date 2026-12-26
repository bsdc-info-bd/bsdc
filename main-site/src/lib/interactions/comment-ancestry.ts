import type { Comment } from './interaction-types';

/**
 * The smallest discussion that makes a comment permalink intelligible.
 *
 * A permalink opens its own ancestor chain and the replies below the selected
 * comment. Sibling branches are deliberately not pulled in: they belong to a
 * different exchange, even when they live on the same post.
 */
export function selectAncestorThread(comments: readonly Comment[], focusId: string): Comment[] {
  if (focusId.trim().length === 0) return [...comments];
  const byId = new Map(comments.map((comment) => [comment.id, comment]));
  const focus = byId.get(focusId);
  // A permalink must never fall back to displaying unrelated comments when its
  // selected row is missing, deleted, or still being resolved.
  if (focus === undefined) return [];

  const branch = new Set<string>();
  const seen = new Set<string>();
  let cursor: Comment | undefined = focus;
  while (cursor !== undefined && !seen.has(cursor.id)) {
    branch.add(cursor.id);
    seen.add(cursor.id);
    cursor = cursor.parentId === null ? undefined : byId.get(cursor.parentId);
  }

  return comments.filter((comment) => {
    if (branch.has(comment.id)) return true;
    const lineage = new Set<string>();
    let parentId = comment.parentId;
    while (parentId !== null && !lineage.has(parentId)) {
      // Only the selected comment's own descendants belong to this view. An
      // ancestor of the focus is context, not permission to include its other
      // children (the siblings of the selected comment).
      if (parentId === focusId) return true;
      lineage.add(parentId);
      parentId = byId.get(parentId)?.parentId ?? null;
    }
    return false;
  });
}
