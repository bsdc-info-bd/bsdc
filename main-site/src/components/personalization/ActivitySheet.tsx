import { X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityPersonalizationCard } from '@/components/personalization/ActivityPersonalizationCard';
import { useFocusTrap } from '@/hooks/use-focus-trap';
import { useActivityPersonalization } from '@/hooks/use-activity-personalization';
import { useActivitySheetStore } from '@/store/activity-sheet-store';

/**
 * The "Your activity" bottom sheet. The home page no longer carries the static
 * card — this sheet slides up from the bottom edge instead, opened from the
 * account menu, with the same accessible-dialog contract as every other modal
 * in the app: focus is trapped inside, Escape and the backdrop close it, and
 * body scrolling is locked while it is open.
 */
export function ActivitySheet() {
  const { t } = useTranslation();
  const open = useActivitySheetStore((state) => state.open);
  const setOpen = useActivitySheetStore((state) => state.setOpen);
  const { personalization, isLoading, isError, refetch } = useActivityPersonalization();
  const panelRef = useRef<HTMLDivElement>(null);
  useFocusTrap(panelRef, open);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') setOpen(false);
    }
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, setOpen]);

  if (!open || typeof document === 'undefined') return null;

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col justify-end"
      role="dialog"
      aria-modal="true"
      aria-label={t('personalization.title', 'Your activity')}
      data-activity-surface="bottom-sheet"
    >
      <button
        type="button"
        aria-label={t('personalization.closeSheet', 'Close activity sheet')}
        className="absolute inset-0 cursor-default bg-green-900/40"
        onClick={() => setOpen(false)}
      />
      <div
        ref={panelRef}
        className="relative z-10 max-h-[86dvh] w-full overflow-y-auto rounded-t-2xl bg-[#FFFFFF] pb-[max(env(safe-area-inset-bottom),1rem)] shadow-2xl"
      >
        <div className="sticky top-0 flex items-center justify-between gap-2 border-b border-[#E5E5E5] bg-white/95 px-4 py-3">
          <button
            type="button"
            aria-label={t('personalization.dismissSheet', 'Dismiss activity sheet')}
            className="mx-auto block h-1.5 w-12 rounded-full bg-[#D1D5DB] transition hover:bg-[#9CA3AF]"
            onClick={() => setOpen(false)}
          />
          <button
            type="button"
            aria-label={t('common.close', 'Close')}
            className="rounded-full p-1.5 text-muted transition hover:bg-[#F3F4F6] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-600"
            onClick={() => setOpen(false)}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        <div className="px-4 py-4">
          <ActivityPersonalizationCard
            personalization={personalization}
            isLoading={isLoading}
            isError={isError}
            onRetry={refetch}
          />
        </div>
      </div>
    </div>
  );
}
