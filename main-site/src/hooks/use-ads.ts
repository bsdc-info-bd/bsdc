import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type * as AdsRepository from '@/lib/ads/ads-repository';
import type * as FirebaseModule from '@/lib/firebase';
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import {
  adSlotPageSessionKey,
  getAdSlotPageSession,
  selectAdSlot,
} from '@/lib/ads/ad-slot-session';
import type {
  AdCampaignSettingsPatch,
  AdFeedbackReason,
  AdPlacement,
  AdPlatform,
  Campaign,
  CampaignCreative,
  CampaignDay,
  CreativeCopy,
  ServedAd,
} from '@/lib/ads/ads-types';
import { isConfigured } from '@/lib/env';
import { useAuthStore } from '@/store/auth-store';

let repositoryModule: Promise<typeof AdsRepository> | null = null;
const repository = () => {
  repositoryModule ??= import('@/lib/ads/ads-repository').catch((error: unknown) => {
    repositoryModule = null;
    throw error;
  });
  return repositoryModule;
};
let firebaseModule: Promise<typeof FirebaseModule> | null = null;

/** Never cache one Firebase user's answer under another user's query key. */
export async function forOwner<T>(uid: string | null, request: () => Promise<T>): Promise<T> {
  firebaseModule ??= import('@/lib/firebase').catch((error: unknown) => {
    firebaseModule = null;
    throw error;
  });
  const { getFirebaseAuth } = await firebaseModule;
  const isCurrent = () =>
    uid !== null &&
    useAuthStore.getState().user?.uid === uid &&
    getFirebaseAuth().currentUser?.uid === uid;
  if (!isCurrent()) throw new Error('auth/account-changed');
  const result = await request();
  if (!isCurrent()) throw new Error('auth/account-changed');
  return result;
}

/** How long a creative must be at least half visible before it counts. */
const VIEWABLE_MS = 1000;

export interface AdSlotResult {
  ad: ServedAd | null;
  isLoading: boolean;
  /** Attach to the rendered ad; starts the viewability timer. */
  ref: (node: HTMLElement | null) => void;
  onClick: () => void;
  /** Optional so legacy unit-test mocks remain compatible. */
  hideAd?: (reason?: AdFeedbackReason) => void;
}

export interface AdSlotOptions {
  topic?: string | undefined;
  topics?: readonly string[] | undefined;
  city?: string | undefined;
  contentLanguage?: 'bn' | 'en' | undefined;
  /** Distinct index for multiple slots of the same placement on one screen. */
  slotIndex?: number | undefined;
  slotContext?: string | undefined;
  /** Explicit page/session key; defaults to the current pathname. */
  pageKey?: string | undefined;
  /** Disable 3-tier cross-placement backfill only when a surface wants strict placement lock. */
  allowFallback?: boolean | undefined;
}

/**
 * One ad for one slot, served through the 0207 multi-tier algorithmic auction.
 *  - Fetches a diversified ranked batch once per context so multiple slots on a
 *    page display distinct creatives without N+1 RPC fanout.
 *  - Passes `p_viewer_token`, full `p_topics[]`, dual `p_content_language`, and
 *    `p_allow_fallback: true` so articles & shops stay reliably filled.
 *  - Counts IAB-standard viewable impressions (50% visible for 1,000 ms) AND
 *    flushes the impression atomically before recording a fast (< 1 s) click
 *    so genuine clicks are never dropped by the anti-fraud server guard.
 */
export function useAdSlot(placement: AdPlacement, options: AdSlotOptions = {}): AdSlotResult {
  const { i18n } = useTranslation();
  const language = i18n.language === 'bn' ? 'bn' : 'en';
  const uid = useAuthStore((state) => state.user?.uid ?? null);
  const queryClient = useQueryClient();
  const reactId = useId();
  const pageKey =
    options.pageKey?.trim() || (typeof window === 'undefined' ? '/' : window.location.pathname);
  const session = getAdSlotPageSession(adSlotPageSessionKey(pageKey, uid));
  const slotId = reactId;
  const subscribeToSession = useCallback(
    (listener: () => void) => session.subscribe(listener),
    [session],
  );
  useSyncExternalStore(subscribeToSession, session.getSnapshot, session.getSnapshot);
  const [node, setNode] = useState<HTMLElement | null>(null);
  const [localHidden, setLocalHidden] = useState<readonly string[]>([]);
  const [persistedHidden, setPersistedHidden] = useState<readonly string[]>([]);
  const reported = useRef(false);
  const impressionPromise = useRef<Promise<boolean> | null>(null);
  const visibleSince = useRef<number | null>(null);

  const topic = options.topic?.trim() ?? '';
  const city = options.city?.trim() ?? '';
  const slotIndex = Math.max(0, options.slotIndex ?? 0);
  const allowFallback = options.allowFallback ?? true;
  const contentLanguage = options.contentLanguage;
  const slotContext = options.slotContext?.trim() ?? '';
  const excludedBySiblings = session.exclusionsFor(slotId);
  const exclusionKey = [...excludedBySiblings].sort().join(',');
  const hiddenKey = [...new Set([...persistedHidden, ...localHidden, ...session.hiddenIds()])]
    .sort()
    .join(',');
  const topicsKey = (options.topics ?? [])
    .map((item) => item.trim().toLowerCase())
    .filter((item) => item.length > 0)
    .slice(0, 16)
    .join(',');
  // A single eight-creative batch is shared by every slot with the same
  // context. Slot indices select different rows instead of triggering separate
  // auctions with different limits and potentially duplicate creatives.
  const batchLimit = 8;

  const query = useQuery({
    queryKey: [
      'ad-slot',
      placement,
      uid,
      language,
      contentLanguage ?? '',
      topic,
      topicsKey,
      city,
      allowFallback,
      slotContext,
      pageKey,
      exclusionKey,
      hiddenKey,
      batchLimit,
    ],
    queryFn: async () => {
      const mod = await repository();
      const hiddenIds = mod.getHiddenCreativeIds();
      setPersistedHidden(hiddenIds);
      const excludedIds = [
        ...new Set([...hiddenIds, ...session.hiddenIds(), ...session.exclusionsFor(slotId)]),
      ];
      const parsedTopics = topicsKey.length > 0 ? topicsKey.split(',') : [];
      const rows = await mod.fetchAds(placement, batchLimit, {
        language,
        includeViewerToken: true,
        allowFallback,
        ...(contentLanguage ? { contentLanguage } : {}),
        ...(topic.length > 0 ? { topic } : {}),
        ...(parsedTopics.length > 0 ? { topics: parsedTopics } : {}),
        ...(city.length > 0 ? { city } : {}),
        ...(excludedIds.length > 0 ? { excludeCreatives: excludedIds } : {}),
        ...(slotContext.length > 0 ? { slotContext } : {}),
      });
      return rows;
    },
    enabled: isConfigured.supabase,
    staleTime: 30_000,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: 'always',
    retry: 2,
  });

  const hiddenSet = new Set([...persistedHidden, ...localHidden, ...session.hiddenIds()]);
  const ad = selectAdSlot(
    query.data ?? [],
    slotIndex,
    hiddenSet,
    excludedBySiblings,
    session.claimFor(slotId),
    (creativeId) => session.canUse(slotId, creativeId),
  );
  const adCreativeId = ad?.creativeId;

  useEffect(() => {
    if (adCreativeId) session.claim(slotId, adCreativeId);
    return () => session.release(slotId);
  }, [session, slotId, adCreativeId]);

  useEffect(() => {
    reported.current = false;
    impressionPromise.current = null;
    visibleSince.current = null;
  }, [ad?.creativeId]);

  const flushImpression = useCallback(
    (creativeId: string, viewable: boolean): Promise<boolean> => {
      if (reported.current && impressionPromise.current) return impressionPromise.current;
      reported.current = true;
      const dwellMs =
        visibleSince.current !== null ? Math.max(0, Date.now() - visibleSince.current) : 0;
      const pending = repository()
        .then(async (mod) =>
          mod.recordEvent(creativeId, 'impression', {
            slotPlacement: placement,
            dwellMs,
            viewable,
          }),
        )
        .catch(() => false);
      impressionPromise.current = pending;
      return pending;
    },
    [placement],
  );

  useEffect(() => {
    if (node === null || ad === null || typeof IntersectionObserver === 'undefined') return;

    let timer: ReturnType<typeof setTimeout> | null = null;
    const creativeId = ad.creativeId;

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry !== undefined && entry.isIntersecting) {
          visibleSince.current ??= Date.now();
          timer ??= setTimeout(() => {
            if (reported.current) return;
            void flushImpression(creativeId, true);
          }, VIEWABLE_MS);
        } else if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
      },
      { threshold: 0.35 },
    );

    observer.observe(node);
    return () => {
      if (timer !== null) clearTimeout(timer);
      observer.disconnect();
    };
  }, [node, ad, flushImpression]);

  const onClick = useCallback(() => {
    if (ad === null) return;
    const creativeId = ad.creativeId;
    const dwellMs =
      visibleSince.current !== null ? Math.max(0, Date.now() - visibleSince.current) : 0;
    void (async () => {
      const mod = await repository();
      // Guarantee server-side impression-before-click check passes even on fast taps (< 1 s).
      if (!reported.current) {
        await flushImpression(creativeId, true);
      } else if (impressionPromise.current) {
        await impressionPromise.current;
      }
      await mod.recordEvent(creativeId, 'click', {
        slotPlacement: placement,
        dwellMs,
        viewable: true,
      });
    })().catch(() => undefined);
  }, [ad, flushImpression, placement]);

  const hideAd = useCallback(
    (reason: AdFeedbackReason = 'hide') => {
      if (ad === null) return;
      const creativeId = ad.creativeId;
      session.hide(slotId, creativeId);
      setLocalHidden((prev) => (prev.includes(creativeId) ? prev : [...prev, creativeId]));
      void repository()
        .then(async (mod) => {
          mod.rememberHiddenCreative(creativeId);
          if (uid !== null) {
            await mod.submitAdFeedback(creativeId, reason);
          }
        })
        .catch(() => undefined)
        .finally(() => {
          void queryClient.invalidateQueries({ queryKey: ['ad-slot'] });
        });
    },
    [ad, queryClient, session, slotId, uid],
  );

  return { ad, isLoading: query.isLoading, ref: setNode, onClick, hideAd };
}

export interface CampaignsResult {
  campaigns: Campaign[];
  balance: number;
  isLoading: boolean;
  isError: boolean;
  setPaused: (campaignId: string, paused: boolean) => Promise<void>;
  editCopy: (creativeId: string, copy: CreativeCopy) => Promise<void>;
  isSaving: boolean;
}

/** Only the signed-in owner's reporting and permitted controls. */
export function useCampaigns(): CampaignsResult {
  const uid = useAuthStore((state) => state.user?.uid ?? null);
  const queryClient = useQueryClient();
  const campaignQuery = useQuery({
    queryKey: ['campaigns', uid],
    queryFn: async () => forOwner(uid, async () => (await repository()).fetchCampaigns()),
    enabled: uid !== null,
    staleTime: 30_000,
  });
  const balanceQuery = useQuery({
    queryKey: ['ad-wallet', uid],
    queryFn: async () => forOwner(uid, async () => (await repository()).fetchWalletBalance()),
    enabled: uid !== null,
    staleTime: 30_000,
  });

  const invalidate = (): void => {
    void queryClient.invalidateQueries({ queryKey: ['campaigns', uid] });
    void queryClient.invalidateQueries({ queryKey: ['creatives', uid] });
  };
  const pauseMutation = useMutation({
    mutationFn: async (input: { campaignId: string; paused: boolean }) =>
      forOwner(uid, async () =>
        (await repository()).setCampaignPaused(input.campaignId, input.paused),
      ),
    onSuccess: invalidate,
  });
  const copyMutation = useMutation({
    mutationFn: async (input: { creativeId: string; copy: CreativeCopy }) =>
      forOwner(uid, async () =>
        (await repository()).editCreativeCopy(input.creativeId, input.copy),
      ),
    onSuccess: invalidate,
  });

  return {
    campaigns: campaignQuery.data ?? [],
    balance: balanceQuery.data ?? 0,
    isLoading: campaignQuery.isLoading || balanceQuery.isLoading,
    isError: campaignQuery.isError || balanceQuery.isError,
    setPaused: async (campaignId, paused) => {
      await pauseMutation.mutateAsync({ campaignId, paused });
    },
    editCopy: async (creativeId, copy) => {
      await copyMutation.mutateAsync({ creativeId, copy });
    },
    isSaving: pauseMutation.isPending || copyMutation.isPending,
  };
}

export interface CampaignDetailResult {
  creatives: CampaignCreative[];
  daily: CampaignDay[];
  isLoading: boolean;
  isError: boolean;
}

export function useCampaignDetail(campaignId: string | null): CampaignDetailResult {
  const uid = useAuthStore((state) => state.user?.uid ?? null);
  const creativeQuery = useQuery({
    queryKey: ['creatives', uid, campaignId],
    queryFn: async () =>
      forOwner(uid, async () => (await repository()).fetchCreatives(campaignId ?? '')),
    enabled: uid !== null && campaignId !== null,
    staleTime: 30_000,
  });

  const dailyQuery = useQuery({
    queryKey: ['campaign-daily', uid, campaignId],
    queryFn: async () =>
      forOwner(uid, async () => (await repository()).fetchDaily(campaignId ?? '')),
    enabled: uid !== null && campaignId !== null,
    staleTime: 60_000,
  });

  return {
    creatives: creativeQuery.data ?? [],
    daily: dailyQuery.data ?? [],
    isLoading: creativeQuery.isLoading || dailyQuery.isLoading,
    isError: creativeQuery.isError || dailyQuery.isError,
  };
}

/** Real-time campaign delivery diagnostics (`ad_delivery_diagnostics`). */
export function useAdDiagnostics(campaignId: string | null) {
  const uid = useAuthStore((state) => state.user?.uid ?? null);
  return useQuery({
    queryKey: ['ad-diagnostics', uid, campaignId],
    queryFn: async () =>
      forOwner(uid, async () => (await repository()).fetchAdDiagnostics(campaignId ?? '')),
    enabled: uid !== null && campaignId !== null && isConfigured.supabase,
    staleTime: 20_000,
  });
}

/** Live optimizer mutation (`ad_update_campaign_settings`). */
export function useUpdateAdCampaignSettings() {
  const queryClient = useQueryClient();
  const uid = useAuthStore((state) => state.user?.uid ?? null);
  return useMutation({
    mutationFn: async ({
      campaignId,
      patch,
    }: {
      campaignId: string;
      patch: AdCampaignSettingsPatch;
    }) =>
      forOwner(uid, async () => (await repository()).updateAdCampaignSettings(campaignId, patch)),
    onSuccess: async (_data, vars) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['ad-diagnostics', uid, vars.campaignId] }),
        queryClient.invalidateQueries({ queryKey: ['campaigns', uid] }),
        queryClient.invalidateQueries({ queryKey: ['ad-slot'] }),
      ]);
    },
  });
}

/** Live auction reach, win-rate, and recommended bid estimator (`ad_estimate_reach`). */
export function useAdReachEstimate(params: {
  enabled: boolean;
  placement: AdPlacement;
  autoPlacements: boolean;
  platforms: readonly AdPlatform[];
  language: 'any' | 'bn' | 'en';
  cities: readonly string[];
  topics: readonly string[];
  pricing: 'cpm' | 'cpc';
  bidPoisha: number;
  dailyBudgetPoisha: number;
}) {
  const uid = useAuthStore((state) => state.user?.uid ?? null);
  const citiesKey = params.cities.join(',');
  const topicsKey = params.topics.join(',');
  const platformsKey = params.platforms.join(',');
  return useQuery({
    queryKey: [
      'ad-reach-estimate',
      uid,
      params.placement,
      params.autoPlacements,
      platformsKey,
      params.language,
      citiesKey,
      topicsKey,
      params.pricing,
      params.bidPoisha,
      params.dailyBudgetPoisha,
    ],
    queryFn: async () =>
      forOwner(uid, async () =>
        (await repository()).estimateAdReach({
          placement: params.placement,
          autoPlacements: params.autoPlacements,
          platforms: params.platforms,
          language: params.language,
          cities: params.cities,
          topics: params.topics,
          pricing: params.pricing,
          bidPoisha: params.bidPoisha,
          dailyBudgetPoisha: params.dailyBudgetPoisha,
        }),
      ),
    enabled:
      params.enabled &&
      uid !== null &&
      isConfigured.supabase &&
      params.platforms.length > 0 &&
      params.bidPoisha >= 100,
    staleTime: 30_000,
    retry: 1,
  });
}
