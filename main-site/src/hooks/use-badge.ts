/**
 * The badge, as React reads it.
 *
 * The repository is imported lazily so the nine functions and their types are
 * not in the initial bundle for a visitor who never opens the offer, and every
 * member-scoped read goes through `forOwner` so one member's answer is never
 * served from another's cache key.
 *
 * The staff hooks are gated on the `badge.review` permission the migration
 * seeds and the authority matrix renders. The gate here is for the interface:
 * the functions raise 42501 regardless of what a client believes.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import { forOwner } from '@/hooks/use-ads';
import { usePermissions } from '@/hooks/use-admin';
import type * as BadgeRepository from '@/lib/badge/badge-repository';
import {
  BADGE_QUEUE_PAGE_SIZE,
  badgeNudgeVisible,
  type BadgeAdminStats,
  type BadgeAnalytics,
  type BadgeApplication,
  type BadgeApplicationInput,
  type BadgeDecision,
  type BadgeInstructions,
  type BadgePlan,
  type BadgeQueueFilter,
  type BadgeQueueItem,
  type BadgeStatus,
  type BadgeSubmission,
} from '@/lib/badge/badge-types';
import { isConfigured } from '@/lib/env';
import { useAuthStore } from '@/store/auth-store';

let repositoryModule: Promise<typeof BadgeRepository> | null = null;
const repository = () => {
  repositoryModule ??= import('@/lib/badge/badge-repository').catch((error: unknown) => {
    repositoryModule = null;
    throw error;
  });
  return repositoryModule;
};

/** The permission the review screens need, seeded by 0208 to manager and up. */
export const BADGE_REVIEW_PERMISSION = 'badge.review';

// ---------------------------------------------------------------------------
// What is on offer — readable signed out
// ---------------------------------------------------------------------------

export interface BadgePlansResult {
  plans: BadgePlan[];
  isLoading: boolean;
  isError: boolean;
  refetch: () => void;
}

/**
 * The plan ladder. Deliberately not gated on sign-in: a visitor who cannot see
 * the price cannot decide to pay it, and the function is granted to `anon`.
 */
export function useBadgePlans(): BadgePlansResult {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ['badge-plans'],
    queryFn: async () => (await repository()).fetchBadgePlans(),
    enabled: isConfigured.supabase,
    // The ladder changes when somebody edits a price, not while a member reads it.
    staleTime: 5 * 60_000,
  });

  const refetch = useCallback((): void => {
    void queryClient.invalidateQueries({ queryKey: ['badge-plans'] });
  }, [queryClient]);

  return {
    plans: query.data ?? [],
    isLoading: query.isLoading,
    isError: query.isError,
    refetch,
  };
}

// ---------------------------------------------------------------------------
// The member's own badge
// ---------------------------------------------------------------------------

export interface BadgeInstructionsResult {
  instructions: BadgeInstructions | null;
  isLoading: boolean;
  isError: boolean;
}

/** The shared bKash number and the monthly price, read before a member commits. */
export function useBadgeInstructions(): BadgeInstructionsResult {
  const uid = useAuthStore((state) => state.user?.uid ?? null);
  const query = useQuery({
    queryKey: ['badge-instructions', uid],
    queryFn: async () => forOwner(uid, async () => (await repository()).fetchBadgeInstructions()),
    enabled: isConfigured.supabase && uid !== null,
    staleTime: 60_000,
  });

  return { instructions: query.data ?? null, isLoading: query.isLoading, isError: query.isError };
}

export interface BadgeStatusResult {
  status: BadgeStatus | null;
  isLoading: boolean;
  isError: boolean;
  refetch: () => void;
}

/** How much cover is left, and what it has cost over the member's lifetime. */
export function useBadgeStatus(): BadgeStatusResult {
  const uid = useAuthStore((state) => state.user?.uid ?? null);
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ['badge-status', uid],
    queryFn: async () => forOwner(uid, async () => (await repository()).fetchBadgeStatus()),
    enabled: isConfigured.supabase && uid !== null,
    staleTime: 30_000,
  });

  const refetch = useCallback((): void => {
    void queryClient.invalidateQueries({ queryKey: ['badge-status', uid] });
  }, [queryClient, uid]);

  return {
    status: query.data ?? null,
    isLoading: query.isLoading,
    isError: query.isError,
    refetch,
  };
}

export interface BadgeApplicationsResult {
  applications: BadgeApplication[];
  isLoading: boolean;
  isError: boolean;
  refetch: () => void;
}

/** The member's own requests and receipts, newest first. */
export function useMyBadgeApplications(limit = 30): BadgeApplicationsResult {
  const uid = useAuthStore((state) => state.user?.uid ?? null);
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ['badge-applications', uid, limit],
    queryFn: async () =>
      forOwner(uid, async () => (await repository()).fetchMyBadgeApplications(limit)),
    enabled: isConfigured.supabase && uid !== null,
    staleTime: 30_000,
  });

  const refetch = useCallback((): void => {
    void queryClient.invalidateQueries({ queryKey: ['badge-applications', uid] });
  }, [queryClient, uid]);

  return {
    applications: query.data ?? [],
    isLoading: query.isLoading,
    isError: query.isError,
    refetch,
  };
}

export interface BadgeAnalyticsResult {
  analytics: BadgeAnalytics | null;
  isLoading: boolean;
  isError: boolean;
  /**
   * True when the function refused because the badge is not active, which is
   * the offer screen's cue. A network failure is not the same thing and must
   * not be dressed up as an upsell.
   */
  isBadgeRequired: boolean;
  refetch: () => void;
}

/**
 * The detailed metrics the badge pays for. Reads only when [enabled] is true,
 * so a screen can wait for the status query before asking for something the
 * member is not entitled to.
 */
export function useBadgeAnalytics(enabled = true): BadgeAnalyticsResult {
  const uid = useAuthStore((state) => state.user?.uid ?? null);
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ['badge-analytics', uid],
    queryFn: async () => forOwner(uid, async () => (await repository()).fetchBadgeAnalytics()),
    enabled: isConfigured.supabase && uid !== null && enabled,
    staleTime: 60_000,
    retry: false,
  });

  const refetch = useCallback((): void => {
    void queryClient.invalidateQueries({ queryKey: ['badge-analytics', uid] });
  }, [queryClient, uid]);

  const message = query.error instanceof Error ? query.error.message : '';

  return {
    analytics: query.data ?? null,
    isLoading: query.isLoading,
    isError: query.isError,
    isBadgeRequired: message.includes('verified badge') || message.includes('42501'),
    refetch,
  };
}

export interface BadgeSubmitResult {
  submit: (input: BadgeApplicationInput) => Promise<BadgeSubmission>;
  isSubmitting: boolean;
  submission: BadgeSubmission | null;
  error: string | null;
}

/**
 * Sends a payment proof for review. On success the status, the receipts and the
 * instructions are all stale: the member now has a pending request, which is
 * what stops them sending a second one.
 */
export function useSubmitBadgeApplication(): BadgeSubmitResult {
  const uid = useAuthStore((state) => state.user?.uid ?? null);
  const queryClient = useQueryClient();

  const mutation = useMutation({
    mutationFn: async (input: BadgeApplicationInput) =>
      forOwner(uid, async () => (await repository()).submitBadgeApplication(input)),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['badge-status', uid] });
      void queryClient.invalidateQueries({ queryKey: ['badge-applications', uid] });
      void queryClient.invalidateQueries({ queryKey: ['badge-instructions', uid] });
    },
  });

  const submit = useCallback(
    (input: BadgeApplicationInput) => mutation.mutateAsync(input),
    [mutation],
  );

  return {
    submit,
    isSubmitting: mutation.isPending,
    submission: mutation.data ?? null,
    error: mutation.error instanceof Error ? mutation.error.message : null,
  };
}

// ---------------------------------------------------------------------------
// Reviewing — needs badge.review
// ---------------------------------------------------------------------------

export interface BadgeReviewerResult {
  canReview: boolean;
  isLoading: boolean;
}

/** Whether this member may open the queue at all, for the interface's sake. */
export function useBadgeReviewer(): BadgeReviewerResult {
  const { permissions, isLoading } = usePermissions();
  return {
    canReview: permissions.includes(BADGE_REVIEW_PERMISSION) || permissions.includes('owner'),
    isLoading,
  };
}

export interface BadgeQueueResult {
  items: BadgeQueueItem[];
  isLoading: boolean;
  isError: boolean;
  refetch: () => void;
}

/** The staff queue, oldest first so review is first-in-first-out. */
export function useBadgeQueue(
  filter: BadgeQueueFilter = 'pending',
  limit = BADGE_QUEUE_PAGE_SIZE,
): BadgeQueueResult {
  const uid = useAuthStore((state) => state.user?.uid ?? null);
  const { canReview } = useBadgeReviewer();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ['badge-queue', uid, filter, limit],
    queryFn: async () =>
      forOwner(uid, async () => (await repository()).fetchBadgeQueue(filter, limit)),
    enabled: isConfigured.supabase && uid !== null && canReview,
    staleTime: 15_000,
    retry: false,
  });

  const refetch = useCallback((): void => {
    void queryClient.invalidateQueries({ queryKey: ['badge-queue', uid] });
  }, [queryClient, uid]);

  return {
    items: query.data ?? [],
    isLoading: query.isLoading,
    isError: query.isError,
    refetch,
  };
}

export interface BadgeAdminStatsResult {
  stats: BadgeAdminStats | null;
  isLoading: boolean;
  isError: boolean;
  refetch: () => void;
}

/** Demand, revenue and who is about to lapse. */
export function useBadgeAdminStats(): BadgeAdminStatsResult {
  const uid = useAuthStore((state) => state.user?.uid ?? null);
  const { canReview } = useBadgeReviewer();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ['badge-admin-stats', uid],
    queryFn: async () => forOwner(uid, async () => (await repository()).fetchBadgeAdminStats()),
    enabled: isConfigured.supabase && uid !== null && canReview,
    staleTime: 30_000,
    retry: false,
  });

  const refetch = useCallback((): void => {
    void queryClient.invalidateQueries({ queryKey: ['badge-admin-stats', uid] });
  }, [queryClient, uid]);

  return {
    stats: query.data ?? null,
    isLoading: query.isLoading,
    isError: query.isError,
    refetch,
  };
}

export interface BadgeDecisionResult {
  decide: (applicationId: string, approve: boolean, note: string) => Promise<BadgeDecision>;
  isDeciding: boolean;
  decision: BadgeDecision | null;
  error: string | null;
}

/**
 * Approves or rejects one request. Every queue and statistic is stale
 * afterwards, and so is the deciding reviewer's own view of the queue, which is
 * why the invalidation is not left to the caller.
 */
export function useBadgeDecision(): BadgeDecisionResult {
  const uid = useAuthStore((state) => state.user?.uid ?? null);
  const queryClient = useQueryClient();

  const mutation = useMutation({
    mutationFn: async (input: { applicationId: string; approve: boolean; note: string }) =>
      forOwner(uid, async () =>
        (await repository()).decideBadgeApplication(input.applicationId, input.approve, input.note),
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['badge-queue', uid] });
      void queryClient.invalidateQueries({ queryKey: ['badge-admin-stats', uid] });
    },
  });

  const decide = useCallback(
    (applicationId: string, approve: boolean, note: string) =>
      mutation.mutateAsync({ applicationId, approve, note }),
    [mutation],
  );

  return {
    decide,
    isDeciding: mutation.isPending,
    decision: mutation.data ?? null,
    error: mutation.error instanceof Error ? mutation.error.message : null,
  };
}

const NUDGE_STORAGE_KEY = 'bsdc.badgeNudge.dismissedAt';

/**
 * Local snooze state for the badge recommendation.
 *
 * Kept in localStorage rather than a table because a dismissal is a preference
 * of this browser, not a fact about the member: signing in on another device
 * rightly shows the card again, and a server column for "stopped asking" would
 * be a migration spent on a nudge.
 */
export function useBadgeNudge(verifiedUntil: string | null | undefined) {
  const [dismissedAt, setDismissedAt] = useState<string | null>(() => {
    try {
      return window.localStorage.getItem(NUDGE_STORAGE_KEY);
    } catch {
      return null;
    }
  });
  const dismiss = useCallback(() => {
    const stamp = new Date().toISOString();
    try {
      window.localStorage.setItem(NUDGE_STORAGE_KEY, stamp);
    } catch {
      // Private mode or a full quota: the snooze lasts for this render tree
      // only, which is the honest fallback rather than pretending it persisted.
    }
    setDismissedAt(stamp);
  }, []);
  return {
    // `undefined` means the profile has not arrived yet: showing a nudge before
    // knowing the cover state would flash it at members who already paid.
    visible: verifiedUntil !== undefined && badgeNudgeVisible(verifiedUntil, dismissedAt),
    dismiss,
  };
}
