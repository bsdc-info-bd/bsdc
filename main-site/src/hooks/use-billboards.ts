import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import {
  createBillboardEventKey,
  fetchBillboards,
  getHiddenBillboards,
  recordBillboardEvent,
  rememberHiddenBillboard,
  resolveBillboardPageKey,
} from '@/lib/billboards/billboard-repository';
import {
  billboardSlotPageSessionKey,
  getBillboardSlotPageSession,
  selectBillboardPageSlot,
} from '@/lib/billboards/billboard-slot-session';
import {
  type BillboardEventKind,
  type BillboardPlacement,
  type ServedBillboard,
} from '@/lib/billboards/billboard-types';
import { isConfigured } from '@/lib/env';
import { useAuthStore } from '@/store/auth-store';

const VIEWABLE_MS = 1000;

export interface BillboardSlotResult {
  billboard: ServedBillboard | null;
  isLoading: boolean;
  ref: (node: HTMLElement | null) => void;
  onClick: () => void;
  onDismiss: () => void;
}

export interface BillboardSlotOptions {
  path?: string | undefined;
  tags?: readonly string[] | undefined;
  slotIndex?: number | undefined;
  /** Opaque key shared by every native slot in this page view. */
  pageKey?: string | undefined;
}

/**
 * Delivery is placement-scoped. An impression is sent only after the element
 * has been at least 50% visible for one uninterrupted second. Clicks and
 * dismissals are asynchronous and never block navigation or hiding the unit.
 */
export function useBillboardSlot(
  placement: BillboardPlacement,
  options: BillboardSlotOptions = {},
): BillboardSlotResult {
  const uid = useAuthStore((state) => state.user?.uid ?? null);
  const queryClient = useQueryClient();
  const [node, setNode] = useState<HTMLElement | null>(null);
  const [localHidden, setLocalHidden] = useState<readonly string[]>([]);
  const reported = useRef(false);
  const impressionPending = useRef(false);
  const impressionEventKey = useRef<string | null>(null);
  const visibleSince = useRef<number | null>(null);
  const visibleNow = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const path = options.path ?? (typeof window === 'undefined' ? '/' : window.location.pathname);
  const tagsKey = (options.tags ?? []).join(',');
  const slotIndex = Math.max(0, options.slotIndex ?? 0);
  const reactId = useId();
  const pageKey = resolveBillboardPageKey(options.pageKey, path);
  const session = getBillboardSlotPageSession(billboardSlotPageSessionKey(pageKey, uid));
  const slotId = reactId;
  const subscribeToSession = useCallback(
    (listener: () => void) => session.subscribe(listener),
    [session],
  );
  useSyncExternalStore(subscribeToSession, session.getSnapshot, session.getSnapshot);
  const excludedBySiblings = session.exclusionsFor(slotId);
  const lifecycleRevision = session.lifecycleRevision;
  const previousLifecycle = useRef(lifecycleRevision);
  useEffect(() => {
    if (previousLifecycle.current === lifecycleRevision) return;
    previousLifecycle.current = lifecycleRevision;
    // Keep the query key stable: refetching must not temporarily clear the
    // current billboard and release its claim a second time.
    void queryClient.invalidateQueries({ queryKey: ['billboards'] });
  }, [lifecycleRevision, queryClient, session]);

  const query = useQuery({
    // All slots in one placement/context share the same weighted batch. This
    // prevents independent random fetches from repeating a billboard and lets
    // a dismissed first item reveal the next eligible item.
    queryKey: ['billboards', placement, uid, path, tagsKey, pageKey],
    queryFn: () =>
      fetchBillboards(placement, {
        path,
        tags: tagsKey ? tagsKey.split(',') : [],
        limit: 6,
        pageKey,
      }),
    enabled: isConfigured.supabase,
    staleTime: 30_000,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  });

  const hidden = new Set([...getHiddenBillboards(), ...localHidden, ...session.hiddenIds()]);
  const billboard = selectBillboardPageSlot(
    query.data ?? [],
    slotIndex,
    hidden,
    excludedBySiblings,
    session.claimFor(slotId),
    (id) => session.canUse(slotId, id),
  );
  const billboardId = billboard?.id;

  useEffect(() => {
    if (billboardId) {
      session.claim(slotId, billboardId);
    } else {
      const hadClaim = session.claimFor(slotId) !== undefined;
      session.release(slotId);
      if (hadClaim) void queryClient.invalidateQueries({ queryKey: ['billboards'] });
    }
  }, [billboardId, queryClient, session, slotId]);

  useEffect(
    () => () => {
      session.release(slotId);
      void queryClient.invalidateQueries({ queryKey: ['billboards'] });
    },
    [queryClient, session, slotId],
  );

  useEffect(() => {
    reported.current = false;
    impressionPending.current = false;
    impressionEventKey.current = null;
    visibleSince.current = null;
    visibleNow.current = false;
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  }, [billboard?.id]);

  useEffect(() => {
    if (node === null || billboard === null || typeof IntersectionObserver === 'undefined') return;
    const id = billboard.id;
    let active = true;

    function sendWhenEligible(delayMs: number): void {
      if (
        !active ||
        timer.current !== null ||
        reported.current ||
        impressionPending.current ||
        visibleSince.current === null ||
        !visibleNow.current
      )
        return;
      timer.current = setTimeout(() => {
        timer.current = null;
        if (
          !active ||
          reported.current ||
          impressionPending.current ||
          visibleSince.current === null ||
          !visibleNow.current
        )
          return;
        impressionPending.current = true;
        const eventKey = impressionEventKey.current ?? createBillboardEventKey(id, 'impression');
        impressionEventKey.current = eventKey;
        void recordBillboardEvent(
          id,
          'impression',
          Date.now() - visibleSince.current,
          true,
          eventKey,
          pageKey,
        )
          .then((recorded) => {
            if (!active) return;
            impressionPending.current = false;
            if (recorded) {
              reported.current = true;
            } else if (visibleNow.current) {
              sendWhenEligible(2_000);
            }
          })
          .catch(() => {
            if (!active) return;
            impressionPending.current = false;
            if (visibleNow.current) sendWhenEligible(2_000);
          });
      }, delayMs);
    }

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        const visible = entry?.isIntersecting === true && (entry.intersectionRatio ?? 0) >= 0.5;
        visibleNow.current = visible;
        if (visible) {
          visibleSince.current ??= Date.now();
          sendWhenEligible(VIEWABLE_MS);
        } else {
          if (timer.current) clearTimeout(timer.current);
          timer.current = null;
          visibleSince.current = null;
        }
      },
      { threshold: [0, 0.5, 1] },
    );
    observer.observe(node);
    return () => {
      active = false;
      visibleNow.current = false;
      impressionPending.current = false;
      observer.disconnect();
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
    };
  }, [node, billboard, pageKey]);

  const onClick = useCallback(() => {
    if (!billboard) return;
    const dwell = visibleSince.current === null ? 0 : Date.now() - visibleSince.current;
    void recordBillboardEvent(
      billboard.id,
      'click',
      dwell,
      visibleNow.current,
      undefined,
      pageKey,
    ).catch(() => undefined);
  }, [billboard, pageKey]);

  const onDismiss = useCallback(() => {
    if (!billboard) return;
    // Every billboard hides on request, dismissible or not: a unit without a
    // working close control is a unit a member cannot remove, which reads as
    // "stuck". Only dismissible units record a dismissal event — the database
    // rejects dismiss events for non-dismissible rows — but the hide itself is
    // remembered locally either way.
    setLocalHidden((previous) => [...previous, billboard.id]);
    rememberHiddenBillboard(billboard.id);
    session.hide(slotId, billboard.id);
    if (billboard.dismissible) {
      void recordBillboardEvent(
        billboard.id,
        'dismiss',
        0,
        visibleNow.current,
        undefined,
        pageKey,
      ).catch(() => undefined);
    }
    void queryClient.invalidateQueries({ queryKey: ['billboards'] });
  }, [billboard, pageKey, queryClient, session, slotId]);

  return { billboard, isLoading: query.isLoading, ref: setNode, onClick, onDismiss };
}

export function useBillboardMetrics(enabled: boolean) {
  return useQuery({
    queryKey: ['billboard-metrics', enabled],
    queryFn: async () =>
      (await import('@/lib/billboards/billboard-repository')).fetchBillboardMetrics(),
    enabled: enabled && isConfigured.supabase,
    refetchInterval: 15_000,
    staleTime: 10_000,
  });
}

export type { BillboardEventKind };
