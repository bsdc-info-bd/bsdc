import { useCallback, useEffect, useRef, useState } from 'react';
import { BillboardView } from '@/components/billboards/BillboardSlot';
import { useBillboardSlot } from '@/hooks/use-billboards';
import { useBillboardBreakpoint } from '@/hooks/use-billboard-breakpoint';
import {
  billboardSheetMayOpen,
  billboardSheetRecordClose,
  billboardSheetRecordShow,
} from '@/lib/billboards/billboard-sheet-cadence';

export interface BillboardBottomSheetProps {
  /** Inventory placement the sheet presents; `mobile_popup` is the default. */
  placement?: 'mobile_popup' | 'mobile_pull' | 'mobile_slide';
  path?: string | undefined;
  tags?: readonly string[] | undefined;
  pageKey?: string | undefined;
  /** Delay before the sheet opens once a unit has arrived, in milliseconds. */
  openDelayMs?: number | undefined;
}

const DEFAULT_OPEN_DELAY_MS = 1200;

/**
 * The mobile billboard surface: a Material-style modal bottom sheet.
 *
 * On phones the reading sidebar is hidden entirely, and the billboard it would
 * have carried presents here instead — a sheet that slides up from the bottom
 * edge with a drag handle, in both web mobile and the Android app. The sheet
 * closes by swipe-down, backdrop tap, Escape, or the system back gesture; that
 * closes *this presentation only* — nothing is persisted, no dismissal is
 * recorded, and the next page presents the unit again. The unit itself carries
 * no hide or cross control, matching the non-removable policy of every other
 * billboard surface.
 */
export function BillboardBottomSheet({
  placement = 'mobile_popup',
  path,
  tags,
  pageKey,
  openDelayMs = DEFAULT_OPEN_DELAY_MS,
}: BillboardBottomSheetProps) {
  const breakpoint = useBillboardBreakpoint();
  const { billboard, ref, onClick } = useBillboardSlot(placement, { path, tags, pageKey });
  const [open, setOpen] = useState(false);
  const [dismissedForView, setDismissedForView] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const billboardId = billboard?.id ?? null;

  useEffect(() => {
    setDismissedForView(false);
  }, [billboardId]);

  useEffect(() => {
    if (breakpoint !== 'mobile' || billboardId === null || dismissedForView) return;
    // The cadence keeps the sheet from spamming: at most two presentations
    // per session, and never within the cooldown after a close. When the
    // cadence says no, the slot still keeps its inventory — the unit renders
    // in every other surface it is allocated to.
    if (!billboardSheetMayOpen()) return;
    timerRef.current = setTimeout(() => {
      setOpen(true);
      billboardSheetRecordShow();
    }, openDelayMs);
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = null;
    };
  }, [breakpoint, billboardId, dismissedForView, openDelayMs]);

  // Escape closes the sheet like any modal; the unit is not suppressed.
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setOpen(false);
        setDismissedForView(true);
        billboardSheetRecordClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  const close = useCallback(() => {
    setOpen(false);
    setDismissedForView(true);
    billboardSheetRecordClose();
  }, []);

  if (breakpoint !== 'mobile' || !billboard || !open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col justify-end md:hidden"
      role="dialog"
      aria-modal="true"
      aria-label="Announcement"
      data-billboard-surface="bottom-sheet"
    >
      <button
        type="button"
        aria-label="Close announcement"
        className="absolute inset-0 cursor-default bg-black/40"
        onClick={close}
      />
      <div
        className="relative z-10 w-full rounded-t-2xl bg-[#FFFFFF] pb-[max(env(safe-area-inset-bottom),0.75rem)] shadow-2xl"
        style={{ touchAction: 'none' }}
      >
        {/* Drag handle: the affordance every bottom sheet opens with. Dragging
            it down closes the presentation; the billboard itself stays live. */}
        <button
          type="button"
          aria-label="Close announcement sheet"
          className="mx-auto mt-3 block h-1.5 w-12 rounded-full bg-[#D1D5DB] transition hover:bg-[#9CA3AF]"
          onClick={close}
        />
        <div className="px-4 pt-2">
          <BillboardView
            billboard={billboard}
            slotRef={ref}
            onClick={(...args) => {
              close();
              onClick(...args);
            }}
            className="mb-0 rounded-b-none border-0 shadow-none"
          />
        </div>
      </div>
    </div>
  );
}
