import { useMediaQuery } from '@/hooks/use-media-query';
import type { BillboardBreakpoint } from '@/lib/billboards/billboard-policy';

/** Resolve the same four layout buckets used by the native placement policy. */
export function useBillboardBreakpoint(): BillboardBreakpoint {
  const tablet = useMediaQuery('(min-width: 768px)');
  const desktop = useMediaQuery('(min-width: 1024px)');
  const wide = useMediaQuery('(min-width: 1280px)');
  if (!tablet) return 'mobile';
  if (!desktop) return 'tablet';
  return wide ? 'wide' : 'desktop';
}
