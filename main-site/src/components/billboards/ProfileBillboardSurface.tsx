import { BillboardSlot } from '@/components/billboards/BillboardSlot';
import { MobileBillboardBanners } from '@/components/billboards/MobileBillboardBanners';
import { useBillboardBreakpoint } from '@/hooks/use-billboard-breakpoint';
import { billboardPlacementsForSurface } from '@/lib/billboards/billboard-policy';
import { billboardPageKey } from '@/lib/billboards/billboard-repository';

export interface ProfileBillboardSurfaceProps {
  path: string;
  tags?: readonly string[] | undefined;
}

/** Profile pages use the same three-unit native budget as feed and post pages. */
export function ProfileBillboardSurface({ path, tags }: ProfileBillboardSurfaceProps) {
  const breakpoint = useBillboardBreakpoint();
  const placements = billboardPlacementsForSurface('profile', breakpoint);
  const pageKey = billboardPageKey(path);
  if (breakpoint === 'mobile') {
    return <MobileBillboardBanners path={path} tags={tags} pageKey={pageKey} />;
  }
  return (
    <div className="grid gap-3 md:grid-cols-2" aria-label="Profile announcements">
      {placements.map((placement) => (
        <BillboardSlot
          key={placement}
          placement={placement}
          path={path}
          tags={tags}
          slotIndex={0}
          pageKey={pageKey}
        />
      ))}
    </div>
  );
}
