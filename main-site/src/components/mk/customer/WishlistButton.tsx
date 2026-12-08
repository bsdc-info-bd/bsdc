import { Heart } from 'lucide-react';
import { useEffect, useState, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import {
  readCachedWishlistIds,
  subscribeWishlist,
  toggleWishlistProduct,
} from '@/lib/mk/wishlist-repository';
import { dataErrorKey } from '@/lib/supabase/errors';
import { useAuthStore } from '@/store/auth-store';

export interface WishlistButtonProps {
  readonly productId: string;
  /** Compact floating icon button for product cards vs labeled button for product detail. */
  readonly compact?: boolean;
  readonly className?: string;
}

/**
 * Synced Marketplace Wishlist heart toggle backed by `0206` `public.mk_wishlist`.
 * Optimistic across all mounted cards and cleared atomically on sign-out.
 */
export function WishlistButton({
  productId,
  compact = false,
  className = '',
}: WishlistButtonProps) {
  const { t, i18n } = useTranslation();
  const bn = i18n.language === 'bn';
  const uid = useAuthStore((s) => s.user?.uid ?? null);
  const [saved, setSaved] = useState<boolean>(() => readCachedWishlistIds().has(productId));
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setSaved(readCachedWishlistIds().has(productId));
    return subscribeWishlist(() => {
      setSaved(readCachedWishlistIds().has(productId));
    });
  }, [productId]);

  if (!uid) return null;

  async function handleToggle(event: MouseEvent<HTMLButtonElement>) {
    event.preventDefault();
    event.stopPropagation();
    if (!uid || busy) return;
    setBusy(true);
    try {
      const nowSaved = await toggleWishlistProduct(uid, productId);
      setSaved(nowSaved);
      toast.success(
        nowSaved
          ? bn
            ? 'উইশলিস্টে যোগ হয়েছে'
            : 'Added to wishlist'
          : bn
            ? 'উইশলিস্ট থেকে সরানো হয়েছে'
            : 'Removed from wishlist',
      );
    } catch (err) {
      toast.error(t(dataErrorKey(err)));
    } finally {
      setBusy(false);
    }
  }

  const aria = saved
    ? bn
      ? 'উইশলিস্ট থেকে সরান'
      : 'Remove from wishlist'
    : bn
      ? 'উইশলিস্টে যোগ করুন'
      : 'Save to wishlist';

  if (compact) {
    return (
      <button
        type="button"
        aria-label={aria}
        aria-pressed={saved}
        disabled={busy}
        onClick={(e) => {
          void handleToggle(e);
        }}
        className={`fab-tap inline-flex h-8 w-8 items-center justify-center rounded-full border border-border bg-surface/90 shadow-sm backdrop-blur-sm transition active:scale-90 ${
          saved ? 'text-danger' : 'text-muted hover:text-text'
        } ${className}`}
      >
        <Heart size={15} className={saved ? 'fill-current' : ''} aria-hidden="true" />
      </button>
    );
  }

  return (
    <button
      type="button"
      aria-pressed={saved}
      disabled={busy}
      onClick={(e) => {
        void handleToggle(e);
      }}
      className={`fab-tap inline-flex items-center gap-1.5 rounded-xl border border-border bg-surface px-3.5 py-2 text-sm font-semibold transition active:scale-95 hover:border-primary ${
        saved ? 'text-danger' : 'text-text'
      } ${className}`}
    >
      <Heart size={16} className={saved ? 'fill-current' : ''} aria-hidden="true" />
      <span>{saved ? (bn ? 'সংরক্ষিত' : 'Saved') : bn ? 'উইশলিস্ট' : 'Wishlist'}</span>
    </button>
  );
}
