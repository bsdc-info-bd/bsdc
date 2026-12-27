import { X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { BillboardSlot, BillboardView } from '@/components/billboards/BillboardSlot';
import { useBillboardSlot } from '@/hooks/use-billboards';
import { useBillboardBreakpoint } from '@/hooks/use-billboard-breakpoint';
import type { BillboardPlacement } from '@/lib/billboards/billboard-types';

export interface MobileBillboardBannersProps {
  path?: string | undefined;
  tags?: readonly string[] | undefined;
  includePull?: boolean | undefined;
  includePopup?: boolean | undefined;
  includeSlide?: boolean | undefined;
  pageKey?: string | undefined;
}

interface MobileSurfaceProps extends MobileBillboardBannersProps {
  placement: Extract<BillboardPlacement, 'mobile_popup' | 'mobile_slide'>;
}

function MobileSurface({ placement, path, tags, pageKey }: MobileSurfaceProps) {
  const { billboard, ref, onClick, onDismiss } = useBillboardSlot(placement, {
    path,
    tags,
    pageKey,
  });
  const [closed, setClosed] = useState(false);
  useEffect(() => setClosed(false), [billboard?.id]);

  if (!billboard || closed) return null;
  const dismiss = () => {
    if (!billboard.dismissible) return;
    setClosed(true);
    // The hook records the event and persists suppression. Backdrop and
    // explicit close controls use the same optional-dismissal policy as the
    // card's X button; non-dismissible inventory cannot be closed at all.
    onDismiss();
  };
  const view = (
    <BillboardView
      billboard={billboard}
      slotRef={ref}
      onClick={onClick}
      onDismiss={dismiss}
      className="w-full max-w-[720px] shadow-lg"
    />
  );

  if (placement === 'mobile_slide') {
    return (
      <div
        className="fixed inset-x-0 bottom-0 z-40 flex justify-center p-3 md:hidden"
        data-billboard-surface="slide"
      >
        {view}
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 md:hidden"
      role="dialog"
      aria-modal="true"
      aria-label="Billboard announcement"
      data-billboard-surface="popup"
    >
      {billboard.dismissible ? (
        <>
          <button
            type="button"
            aria-label="Close billboard popup"
            className="absolute inset-0 cursor-default bg-black/40"
            onClick={dismiss}
          />
          <div className="relative z-10 w-full max-w-[360px]">
            <button
              type="button"
              aria-label="Close billboard popup"
              className="absolute -top-2 -right-2 z-10 inline-flex size-8 items-center justify-center rounded-full bg-white text-[#4B5563] shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              onClick={dismiss}
            >
              <X size={16} aria-hidden="true" />
            </button>
            {view}
          </div>
        </>
      ) : (
        <div className="relative z-10 w-full max-w-[360px]">{view}</div>
      )}
    </div>
  );
}

/**
 * Mobile-only native house surfaces. They use the same delivery, viewability,
 * dismissal and safe-content path as every other billboard; paid ads never use
 * these components.
 */
export function MobileBillboardBanners({
  path,
  tags,
  includePull = true,
  includePopup = true,
  includeSlide = true,
  pageKey,
}: MobileBillboardBannersProps) {
  const breakpoint = useBillboardBreakpoint();
  if (breakpoint !== 'mobile') return null;
  return (
    <>
      {includePull ? (
        <div className="mb-3" data-billboard-surface="pull">
          <BillboardSlot placement="mobile_pull" path={path} tags={tags} pageKey={pageKey} />
        </div>
      ) : null}
      {includePopup ? (
        <MobileSurface placement="mobile_popup" path={path} tags={tags} pageKey={pageKey} />
      ) : null}
      {includeSlide ? (
        <MobileSurface placement="mobile_slide" path={path} tags={tags} pageKey={pageKey} />
      ) : null}
    </>
  );
}
