import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useRef } from 'react';
const repository = () => import('@/lib/interactions/interaction-repository');
import { selectAncestorThread } from '@/lib/interactions/comment-ancestry';
import {
  buildCommentTree,
  primaryReaction,
  transitionReaction,
  type Comment,
  type CommentImage,
  type CommentNode,
  type Reaction,
} from '@/lib/interactions/interaction-types';
import { useAuthStore } from '@/store/auth-store';

export interface UseCommentsResult {
  /** Flat rows are kept available for permalink focus as well as tree rendering. */
  comments?: Comment[];
  tree: CommentNode[];
  total: number;
  isLoading: boolean;
  isError: boolean;
  add: (body: string, parentId: string | null, image?: CommentImage | null) => Promise<void>;
  edit: (commentId: string, body: string) => Promise<void>;
  remove: (commentId: string) => Promise<void>;
  like: (commentId: string) => void;
  /** Kind-scoped reaction action; the legacy heart calls this with `like`. */
  react: (commentId: string, reaction: Reaction) => void;
  accept: (commentId: string) => void;
  isPosting: boolean;
}

/** The comment thread for one post, kept as a flat list and shaped on read. */
export function useComments(
  postId: string,
  focusComment: Comment | null = null,
  focusCommentId?: string,
): UseCommentsResult {
  const uid = useAuthStore((state) => state.user?.uid ?? null);
  const queryClient = useQueryClient();
  const reactionVersions = useRef(new Map<string, number>());
  const queryKey = ['comments', postId, uid];

  const query = useQuery({
    queryKey,
    queryFn: async () => (await repository()).fetchComments(postId, uid),
    enabled: postId.length > 0,
    staleTime: 20_000,
  });

  const comments = useMemo(() => {
    const rows = query.data ?? [];
    const withFocus =
      focusComment !== null && !rows.some((comment) => comment.id === focusComment.id)
        ? [...rows, focusComment]
        : rows;
    // A permalink shows only its ancestor chain and the selected comment's own
    // replies. Without a focus, this is the complete post discussion.
    return focusCommentId ? selectAncestorThread(withFocus, focusCommentId) : withFocus;
  }, [focusComment, focusCommentId, query.data]);
  const tree = useMemo(() => buildCommentTree(comments), [comments]);

  const invalidate = (): void => {
    void queryClient.invalidateQueries({ queryKey });
    void queryClient.invalidateQueries({ queryKey: ['comment-permalink', postId] });
  };

  const addMutation = useMutation({
    mutationFn: async ({
      body,
      parentId,
      image,
    }: {
      body: string;
      parentId: string | null;
      image: CommentImage | null;
    }) => (await repository()).createComment(postId, uid ?? '', body, parentId, image),
    onSuccess: invalidate,
  });

  const editMutation = useMutation({
    mutationFn: async ({ commentId, body }: { commentId: string; body: string }) =>
      (await repository()).updateComment(commentId, body),
    onSuccess: invalidate,
  });

  const removeMutation = useMutation({
    mutationFn: async (commentId: string) => (await repository()).deleteComment(commentId),
    onSuccess: invalidate,
  });

  const reactionMutation = useMutation({
    mutationFn: async ({ commentId, reaction }: { commentId: string; reaction: Reaction }) => {
      const repo = await repository();
      const result = await repo.setCommentReaction(commentId, reaction);
      const summary = await repo.fetchCommentReactionSummary(commentId).catch(() => null);
      return { ...result, summary };
    },
    onMutate: ({ commentId, reaction }) => {
      const version = (reactionVersions.current.get(commentId) ?? 0) + 1;
      reactionVersions.current.set(commentId, version);
      const previous = queryClient.getQueryData<Comment[]>(queryKey);
      const previousComment = previous?.find((comment) => comment.id === commentId);
      let transition: ReturnType<typeof transitionReaction> | undefined;
      if (previousComment) {
        const currentViewer =
          previousComment.viewerReactions ??
          (previousComment.liked ? (['like'] as Reaction[]) : []);
        transition = transitionReaction(
          {
            reaction: primaryReaction(currentViewer),
            viewerReactions: currentViewer,
            reactionCounts: previousComment.reactionCounts,
          },
          reaction,
        );
        queryClient.setQueryData<Comment[]>(queryKey, (current = []) =>
          current.map((comment) =>
            comment.id === commentId
              ? {
                  ...comment,
                  liked: transition?.viewerReactions.includes('like') ?? false,
                  likes: Math.max(comment.likes + (transition?.delta ?? 0), 0),
                  viewerReactions: transition?.viewerReactions ?? comment.viewerReactions,
                  reactionCounts: transition?.reactionCounts ?? comment.reactionCounts,
                }
              : comment,
          ),
        );
      }
      return { previousComment, transition, version };
    },
    onError: async (_error, { commentId }, context) => {
      if (!context || context.version !== reactionVersions.current.get(commentId)) return;
      try {
        const summary = await (await repository()).fetchCommentReactionSummary(commentId);
        if (context.version !== reactionVersions.current.get(commentId)) return;
        if (summary) {
          queryClient.setQueryData<Comment[]>(queryKey, (current = []) =>
            current.map((comment) =>
              comment.id === commentId
                ? {
                    ...comment,
                    liked: summary.viewerReactions.includes('like'),
                    likes: summary.total,
                    viewerReactions: [...summary.viewerReactions],
                    reactionCounts: summary.counts,
                  }
                : comment,
            ),
          );
          return;
        }
      } catch {
        // Restore the last confirmed comment fields when recovery is unavailable.
      }
      if (context.version !== reactionVersions.current.get(commentId) || !context.previousComment)
        return;
      const previousComment = context.previousComment;
      queryClient.setQueryData<Comment[]>(queryKey, (current = []) =>
        current.map((comment) =>
          comment.id === commentId
            ? {
                ...comment,
                liked: previousComment.liked,
                likes: previousComment.likes,
                viewerReactions: previousComment.viewerReactions,
                reactionCounts: previousComment.reactionCounts,
              }
            : comment,
        ),
      );
    },
    onSuccess: (result, { commentId }, context) => {
      if (context && context.version !== reactionVersions.current.get(commentId)) return;
      const viewerReactions = [...(result.summary?.viewerReactions ?? result.viewerReactions)];
      queryClient.setQueryData<Comment[]>(queryKey, (current = []) =>
        current.map((comment) =>
          comment.id === commentId
            ? {
                ...comment,
                liked: viewerReactions.includes('like'),
                likes: result.summary?.total ?? result.total,
                viewerReactions,
                reactionCounts:
                  result.summary?.counts ??
                  context?.transition?.reactionCounts ??
                  comment.reactionCounts,
              }
            : comment,
        ),
      );
    },
  });

  const acceptMutation = useMutation({
    mutationFn: async (commentId: string) => (await repository()).markAnswer(commentId),
    onSuccess: invalidate,
  });

  return {
    comments,
    tree,
    total: comments.length,
    isLoading: query.isLoading,
    isError: query.isError,
    add: async (body, parentId, image = null) => {
      await addMutation.mutateAsync({ body, parentId, image });
    },
    edit: async (commentId, body) => {
      await editMutation.mutateAsync({ commentId, body });
    },
    remove: async (commentId) => {
      await removeMutation.mutateAsync(commentId);
    },
    like: (commentId) => {
      reactionMutation.mutate({ commentId, reaction: 'like' });
    },
    react: (commentId, reaction) => {
      reactionMutation.mutate({ commentId, reaction });
    },
    accept: (commentId) => {
      acceptMutation.mutate(commentId);
    },
    isPosting: addMutation.isPending,
  };
}
