import { Clock, Heart } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Badge, Card } from '@/design-system';
import {
  fetchMyWishlistIds,
  fetchRecentlyViewedProducts,
  subscribeWishlist,
  readCachedWishlistIds,
  type RecentlyViewedEntry,
} from '@/lib/mk/wishlist-repository';
import { useAuthStore } from '@/store/auth-store';

/**
 * Compact synced Marketplace Wishlist & Recently Viewed shelf (`0206` tables)
 * shown to signed-in shoppers on `/marketplace`.
 */
export function RecentlyViewedStrip() {
  const { i18n } = useTranslation();
  const bn = i18n.language === 'bn';
  const uid = useAuthStore((s) => s.user?.uid ?? null);
  const [wishlistIds, setWishlistIds] = useState<string[]>([]);
  const [recent, setRecent] = useState<RecentlyViewedEntry[]>([]);

  useEffect(() => {
    if (!uid) {
      setWishlistIds([]);
      setRecent([]);
      return;
    }
    let cancelled = false;
    void Promise.all([
      fetchMyWishlistIds(12).catch(() => [] as string[]),
      fetchRecentlyViewedProducts(8).catch(() => [] as RecentlyViewedEntry[]),
    ]).then(([w, r]) => {
      if (cancelled) return;
      setWishlistIds(w);
      setRecent(r);
    });
    const unsub = subscribeWishlist(() => {
      setWishlistIds([...readCachedWishlistIds()].slice(0, 12));
    });
    return () => {
      cancelled = true;
      unsub();
    };
  }, [uid]);

  if (!uid || (wishlistIds.length === 0 && recent.length === 0)) return null;

  return (
    <Card className="mb-5 space-y-3">
      {wishlistIds.length > 0 ? (
        <div className="space-y-1.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-text">
            <Heart size={14} className="fill-current text-danger" aria-hidden="true" />
            <span>{bn ? 'আপনার সিঙ্কড উইশলিস্ট' : 'Your synced wishlist'}</span>
            <Badge tone="green">{wishlistIds.length}</Badge>
          </div>
          <div className="flex gap-2 overflow-x-auto pb-1">
            {wishlistIds.map((pid) => (
              <Link
                key={pid}
                to={`/marketplace/product/${pid}`}
                className="shrink-0 rounded-xl border border-border bg-surface-2 px-3 py-1.5 font-mono text-xs font-medium text-text transition hover:border-primary"
              >
                {bn ? 'পণ্য' : 'Item'} #{pid.slice(0, 8)}
              </Link>
            ))}
          </div>
        </div>
      ) : null}

      {recent.length > 0 ? (
        <div className="space-y-1.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-muted">
            <Clock size={14} aria-hidden="true" />
            <span>{bn ? 'সম্প্রতি দেখা পণ্য' : 'Recently viewed'}</span>
          </div>
          <div className="flex gap-2 overflow-x-auto pb-1">
            {recent.map((entry) => (
              <Link
                key={entry.productId}
                to={`/marketplace/product/${entry.productId}`}
                className="shrink-0 rounded-xl border border-border bg-surface-2 px-3 py-1.5 text-xs text-text transition hover:border-primary"
              >
                <span className="font-mono font-medium">#{entry.productId.slice(0, 8)}</span>
                <span className="ml-1.5 text-muted">· {entry.viewCount}×</span>
              </Link>
            ))}
          </div>
        </div>
      ) : null}
    </Card>
  );
}
