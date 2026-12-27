import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useRef, useState } from 'react';
// The repository pulls in the Supabase client, so it is imported lazily:
// the app bar renders on first paint and must not drag the SDK with it.
const repository = () => import('@/lib/interactions/interaction-repository');
const social = () => import('@/lib/data/follow-repository');
import type { FollowSuggestion } from '@/lib/data/follow-repository';
import {
  EMPTY_INTERACTION,
  primaryReaction,
  transitionReaction,
  type AppNotification,
  type InteractionState,
  type Reaction,
  type ShareChannel,
} from '@/lib/interactions/interaction-types';
import { useAuthStore } from '@/store/auth-store';

/** Reaction and bookmark state for a batch of posts, fetched once. */
export function useInteractionState(postIds: readonly string[]): Map<string, InteractionState> {
  const uid = useAuthStore((state) => state.user?.uid ?? null);
  const key = [...postIds].sort().join(',');

  const { data } = useQuery({
    queryKey: ['interaction-state', uid, key],
    queryFn: async () => (await repository()).fetchInteractionState(postIds, true),
    enabled: uid !== null && postIds.length > 0,
    staleTime: 30_000,
  });

  return data ?? new Map<string, InteractionState>();
}

export interface PostInteractions {
  state: InteractionState;
  likes: number;
  react: (reaction: Reaction) => void;
  bookmark: () => void;
  share: (channel: ShareChannel) => void;
  isBusy: boolean;
}

/**
 * Optimistic reactions and bookmarks for a single post. The server's count is
 * authoritative and replaces the optimistic one as soon as it arrives.
 */
export function usePostInteractions(postId: string, initialLikes: number): PostInteractions {
  const uid = useAuthStore((state) => state.user?.uid ?? null);
  const queryClient = useQueryClient();
  const reactionGeneration = useRef(0);
  const bookmarkGeneration = useRef(0);
  const queryKey = ['interaction', uid, postId];

  const { data } = useQuery({
    queryKey,
    queryFn: async () => {
      const repo = await repository();
      const [map, summary] = await Promise.all([
        repo.fetchInteractionState([postId]),
        repo.fetchPostReactionSummary(postId),
      ]);
      const base = map.get(postId) ?? EMPTY_INTERACTION;
      const viewerReactions = summary?.viewerReactions ?? base.viewerReactions ??
        (base.reaction === null ? [] : [base.reaction]);
      return {
        ...base,
        viewerReactions: [...viewerReactions],
        reactionCounts: summary?.counts ?? base.reactionCounts ?? {},
      } satisfies InteractionState;
    },
    enabled: uid !== null,
    staleTime: 30_000,
  });

  const likesKey = ['post-likes', uid, postId];
  const { data: likes = initialLikes } = useQuery({
    queryKey: likesKey,
    queryFn: () => initialLikes,
    initialData: initialLikes,
    staleTime: Infinity,
  });

  const state = data ?? EMPTY_INTERACTION;

  const reactMutation = useMutation({
    mutationFn: async (reaction: Reaction) => {
      const repo = await repository();
      const result = await repo.setPostReaction(postId, reaction);
      const summary = await repo.fetchPostReactionSummary(postId).catch(() => null);
      return { ...result, summary };
    },
    onMutate: (reaction) => {
      const generation = ++reactionGeneration.current;
      const previous = queryClient.getQueryData<InteractionState>(queryKey) ?? state;
      const previousLikes = queryClient.getQueryData<number>(likesKey) ?? initialLikes;
      const transition = transitionReaction(previous, reaction);
      queryClient.setQueryData<InteractionState>(queryKey, {
        ...previous,
        reaction: transition.reaction,
        viewerReactions: transition.viewerReactions,
        reactionCounts: transition.reactionCounts,
      });
      queryClient.setQueryData<number>(
        likesKey,
        Math.max(previousLikes + transition.delta, 0),
      );
      return { previous, previousLikes, transition, generation };
    },
    onError: async (_error, _reaction, context) => {
      if (!context || context.generation !== reactionGeneration.current) return;
      try {
        const repo = await repository();
        const [map, summary] = await Promise.all([
          repo.fetchInteractionState([postId]),
          repo.fetchPostReactionSummary(postId),
        ]);
        if (context.generation !== reactionGeneration.current) return;
        if (summary) {
          const base = map.get(postId) ?? context.previous;
          queryClient.setQueryData<InteractionState>(queryKey, (current) => ({
            ...(current ?? base),
            reaction: primaryReaction(summary.viewerReactions),
            viewerReactions: [...summary.viewerReactions],
            reactionCounts: summary.counts,
            bookmarked: current?.bookmarked ?? base.bookmarked,
          }));
          queryClient.setQueryData(likesKey, summary.total);
          return;
        }
      } catch {
        // Use the last confirmed snapshot when the recovery read is unavailable.
      }
      if (context.generation === reactionGeneration.current) {
        queryClient.setQueryData<InteractionState>(queryKey, (current) => ({
          ...context.previous,
          bookmarked: current?.bookmarked ?? context.previous.bookmarked,
        }));
        queryClient.setQueryData(likesKey, context.previousLikes);
      }
    },
    onSuccess: (result, _reaction, context) => {
      if (context && context.generation !== reactionGeneration.current) return;
      const viewerReactions = [...(result.summary?.viewerReactions ?? result.viewerReactions)];
      const reactionCounts = result.summary?.counts ??
        context?.transition.reactionCounts ??
        queryClient.getQueryData<InteractionState>(queryKey)?.reactionCounts ??
        {};
      queryClient.setQueryData<InteractionState>(queryKey, (current = EMPTY_INTERACTION) => ({
        ...current,
        reaction: primaryReaction(viewerReactions),
        viewerReactions,
        reactionCounts,
      }));
      queryClient.setQueryData(likesKey, result.summary?.total ?? result.total);
    },
  });

  const bookmarkMutation = useMutation({
    mutationFn: async () => (await repository()).toggleBookmark(postId),
    onMutate: () => {
      const generation = ++bookmarkGeneration.current;
      const previous = queryClient.getQueryData<InteractionState>(queryKey) ?? state;
      queryClient.setQueryData<InteractionState>(queryKey, {
        ...previous,
        bookmarked: !previous.bookmarked,
      });
      return { previous, generation };
    },
    onError: async (_error, _vars, context) => {
      if (!context || context.generation !== bookmarkGeneration.current) return;
      try {
        const repo = await repository();
        const map = await repo.fetchInteractionState([postId]);
        if (context.generation !== bookmarkGeneration.current) return;
        const bookmarked = map.get(postId)?.bookmarked ?? context.previous.bookmarked;
        queryClient.setQueryData<InteractionState>(queryKey, (current = EMPTY_INTERACTION) => ({
          ...current,
          bookmarked,
        }));
      } catch {
        if (context.generation === bookmarkGeneration.current) {
          queryClient.setQueryData<InteractionState>(queryKey, (current = EMPTY_INTERACTION) => ({
            ...current,
            bookmarked: context.previous.bookmarked,
          }));
        }
      }
    },
    onSuccess: (bookmarked) => {
      queryClient.setQueryData<InteractionState>(queryKey, (current = EMPTY_INTERACTION) => ({
        ...current,
        bookmarked,
      }));
      void queryClient.invalidateQueries({ queryKey: ['bookmarks'] });
    },
  });

  const share = useCallback(
    (channel: ShareChannel) => {
      void repository()
        .then(async (module) => module.recordShare(postId, channel))
        .catch(() => undefined);
    },
    [postId],
  );

  return {
    state,
    likes,
    react: (reaction) => {
      reactMutation.mutate(reaction);
    },
    bookmark: () => {
      bookmarkMutation.mutate();
    },
    share,
    isBusy: reactMutation.isPending || bookmarkMutation.isPending,
  };
}

const UNREAD_POLL_MS = 45_000;

export function useUnreadNotificationCount(): number {
  const uid = useAuthStore((state) => state.user?.uid ?? null);
  const { data = 0 } = useQuery({
    queryKey: ['notifications-unread', uid],
    queryFn: async () => (await repository()).fetchUnreadCount(),
    enabled: uid !== null,
    refetchInterval: UNREAD_POLL_MS,
    staleTime: UNREAD_POLL_MS,
  });
  return data;
}

export interface NotificationsResult {
  notifications: AppNotification[];
  isLoading: boolean;
  isError: boolean;
  markAllRead: () => void;
  /** One line, when it is opened. Reading one line must not read them all. */
  markRead: (ids: string[]) => void;
  /** Everything already read, gone. Nothing unread is swept away. */
  clearRead: () => void;
  isClearing: boolean;
}

export function useNotifications(): NotificationsResult {
  const uid = useAuthStore((state) => state.user?.uid ?? null);
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: ['notifications', uid],
    queryFn: async () => (await repository()).fetchNotifications(),
    enabled: uid !== null,
    staleTime: 30_000,
  });

  // Reading is optimistic in one direction only: the row goes read on screen
  // at once, and if the write fails the list is refetched rather than left
  // claiming something the database does not agree with.
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['notifications', uid] });
    void queryClient.invalidateQueries({ queryKey: ['notifications-unread', uid] });
  };

  const markRead = useMutation({
    mutationFn: async (ids: string[]) => (await repository()).markNotificationsRead(ids),
    onMutate: (ids) => {
      queryClient.setQueryData<AppNotification[]>(['notifications', uid], (current) =>
        current?.map((item) =>
          ids.includes(item.id)
            ? { ...item, readAt: item.readAt ?? new Date().toISOString() }
            : item,
        ),
      );
    },
    onSuccess: refresh,
    onError: refresh,
  });

  const markAll = useMutation({
    mutationFn: async () => (await repository()).markNotificationsRead(null),
    onSuccess: () => {
      refresh();
      queryClient.setQueryData(['notifications-unread', uid], 0);
    },
  });

  const clear = useMutation({
    mutationFn: async () => (await repository()).clearInbox(),
    onSuccess: refresh,
  });

  return {
    notifications: query.data ?? [],
    isLoading: query.isLoading,
    isError: query.isError,
    markAllRead: () => {
      markAll.mutate();
    },
    markRead: (ids: string[]) => {
      markRead.mutate(ids);
    },
    clearRead: () => {
      clear.mutate();
    },
    isClearing: clear.isPending,
  };
}

export interface FollowSuggestionsResult {
  suggestions: FollowSuggestion[];
  isLoading: boolean;
  isError: boolean;
  /** Not interested. The suggestion goes away and does not come back. */
  dismiss: (uid: string) => void;
  dismissed: readonly string[];
}

/**
 * Who to follow next.
 *
 * A few more are fetched than are shown so that dismissing one does not leave a
 * hole, and the dismissal is local: the database does not keep a list of members
 * somebody was not interested in, because that is a preference about a page, not
 * a fact about anybody.
 */
export function useFollowSuggestions(limit = 6): FollowSuggestionsResult {
  const uid = useAuthStore((state) => state.user?.uid ?? null);
  const [dismissed, setDismissed] = useState<string[]>([]);

  const { data, isLoading, isError } = useQuery({
    queryKey: ['follow-suggestions', uid, limit],
    queryFn: async () => (await social()).fetchFollowSuggestions(limit + 6),
    enabled: uid !== null,
    staleTime: 5 * 60_000,
  });

  const dismiss = useCallback((target: string) => {
    setDismissed((current) => (current.includes(target) ? current : [...current, target]));
  }, []);

  const suggestions = (data ?? [])
    .filter((suggestion) => !dismissed.includes(suggestion.uid))
    .slice(0, limit);

  return { suggestions, isLoading, isError, dismiss, dismissed };
}
