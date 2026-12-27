import { BillboardBottomSheet } from '@/components/billboards/BillboardBottomSheet';

export interface MobileBillboardBannersProps {
  path?: string | undefined;
  tags?: readonly string[] | undefined;
  /** Legacy flags from the pre-sheet surfaces; they no longer render anything. */
  includePull?: boolean | undefined;
  includePopup?: boolean | undefined;
  includeSlide?: boolean | undefined;
  pageKey?: string | undefined;
}

/**
 * Mobile-only native house surface. On phones there is no reading sidebar:
 * the billboard it would have carried presents as a modal bottom sheet, in
 * both web mobile and the Android app, through the same delivery, viewability
 * and safe-content path as every other billboard. Paid ads never use this
 * component.
 */
export function MobileBillboardBanners({ path, tags, pageKey }: MobileBillboardBannersProps) {
  return <BillboardBottomSheet path={path} tags={tags} pageKey={pageKey} />;
}
