import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
const repository = () => import('@/lib/interactions/interaction-repository');
import { selectAncestorThread } from '@/lib/interactions/comment-ancestry';
import {
  buildCommentTree,
  type Comment,
  type CommentImage,
  type CommentNode,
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

  const likeMutation = useMutation({
    mutationFn: async (commentId: string) => (await repository()).toggleCommentReaction(commentId),
    onMutate: (commentId) => {
      const previous = queryClient.getQueryData<Comment[]>(queryKey);
      queryClient.setQueryData<Comment[]>(queryKey, (current = []) =>
        current.map((comment) =>
          comment.id === commentId
            ? {
                ...comment,
                liked: !comment.liked,
                likes: comment.liked ? Math.max(comment.likes - 1, 0) : comment.likes + 1,
              }
            : comment,
        ),
      );
      return { previous };
    },
    onError: (_error, _commentId, context) => {
      if (context?.previous) queryClient.setQueryData(queryKey, context.previous);
    },
    onSuccess: (result, commentId) => {
      queryClient.setQueryData<Comment[]>(queryKey, (current = []) =>
        current.map((comment) =>
          comment.id === commentId
            ? { ...comment, liked: result.reacted, likes: result.total }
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
      likeMutation.mutate(commentId);
    },
    accept: (commentId) => {
      acceptMutation.mutate(commentId);
    },
    isPosting: addMutation.isPending,
  };
}
