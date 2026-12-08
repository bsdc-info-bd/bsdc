import { getSupabase } from '@/lib/supabase/client';

const WISHLIST_CACHE_KEY = 'bsdc.mk.wishlist.v1';
const RECENT_CACHE_KEY = 'bsdc.mk.recent.v1';

export interface RecentlyViewedEntry {
  readonly productId: string;
  readonly viewedAt: string;
  readonly viewCount: number;
}

let wishlistMemory: Set<string> | null = null;
const wishlistListeners = new Set<() => void>();

function notifyWishlist(): void {
  wishlistListeners.forEach((fn) => fn());
}

/** Subscribes a component to optimistic wishlist updates across cards. */
export function subscribeWishlist(listener: () => void): () => void {
  wishlistListeners.add(listener);
  return () => {
    wishlistListeners.delete(listener);
  };
}

/** Reads the cached wishlist ID set synchronously (empty until hydrated). */
export function readCachedWishlistIds(): ReadonlySet<string> {
  if (wishlistMemory) return wishlistMemory;
  if (typeof sessionStorage === 'undefined') return new Set();
  try {
    const raw = sessionStorage.getItem(WISHLIST_CACHE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      wishlistMemory = new Set(parsed.filter((v): v is string => typeof v === 'string'));
      return wishlistMemory;
    }
  } catch {
    // Ignore corrupt session storage values.
  }
  return new Set();
}

function persistWishlistCache(ids: Set<string>): void {
  wishlistMemory = new Set(ids);
  if (typeof sessionStorage !== 'undefined') {
    try {
      sessionStorage.setItem(WISHLIST_CACHE_KEY, JSON.stringify([...wishlistMemory]));
    } catch {
      // Ignore storage quota errors.
    }
  }
  notifyWishlist();
}

/** Wipes local Marketplace wishlist & recently viewed caches atomically on sign-out. */
export function clearLocalMarketplaceMemory(): void {
  wishlistMemory = new Set();
  if (typeof sessionStorage !== 'undefined') {
    try {
      sessionStorage.removeItem(WISHLIST_CACHE_KEY);
      sessionStorage.removeItem(RECENT_CACHE_KEY);
    } catch {
      // Ignore storage errors.
    }
  }
  notifyWishlist();
}

/** Fetches the signed-in member's synced `mk_wishlist` product IDs (`0206`). */
export async function fetchMyWishlistIds(limit = 100): Promise<string[]> {
  const { data, error } = await getSupabase()
    .from('mk_wishlist')
    .select('product_id, created_at')
    .order('created_at', { ascending: false })
    .limit(Math.max(1, Math.min(200, limit)));
  if (error) throw error;
  const ids = (data ?? []).map((row) => row.product_id);
  persistWishlistCache(new Set(ids));
  return ids;
}

/**
 * Optimistically toggles a product in `public.mk_wishlist` (`0206`, owner-only RLS).
 * Returns `true` when the product is now wishlisted, `false` when removed.
 */
export async function toggleWishlistProduct(
  uid: string,
  productId: string,
): Promise<boolean> {
  const before = new Set(readCachedWishlistIds());
  const wasSaved = before.has(productId);
  const next = new Set(before);
  if (wasSaved) {
    next.delete(productId);
  } else {
    next.add(productId);
  }
  persistWishlistCache(next);

  try {
    if (wasSaved) {
      const { error } = await getSupabase()
        .from('mk_wishlist')
        .delete()
        .eq('uid', uid)
        .eq('product_id', productId);
      if (error) throw error;
      return false;
    }
    const { error } = await getSupabase()
      .from('mk_wishlist')
      .upsert(
        { uid, product_id: productId },
        { onConflict: 'uid,product_id', ignoreDuplicates: true },
      );
    if (error) throw error;
    return true;
  } catch (err) {
    persistWishlistCache(before);
    throw err;
  }
}

/** Records a product view in `public.mk_recently_viewed` (`0206`, owner-only RLS). */
export async function recordRecentlyViewedProduct(
  uid: string,
  productId: string,
): Promise<void> {
  const now = new Date().toISOString();
  const { data: existing } = await getSupabase()
    .from('mk_recently_viewed')
    .select('id, view_count')
    .eq('uid', uid)
    .eq('product_id', productId)
    .maybeSingle();

  if (existing) {
    await getSupabase()
      .from('mk_recently_viewed')
      .update({ viewed_at: now, view_count: (existing.view_count ?? 1) + 1 })
      .eq('id', existing.id);
    return;
  }

  await getSupabase()
    .from('mk_recently_viewed')
    .insert({ uid, product_id: productId, viewed_at: now, view_count: 1 });
}

/** Lists the signed-in shopper's most recently viewed marketplace products (`0206`). */
export async function fetchRecentlyViewedProducts(limit = 12): Promise<RecentlyViewedEntry[]> {
  const { data, error } = await getSupabase()
    .from('mk_recently_viewed')
    .select('product_id, viewed_at, view_count')
    .order('viewed_at', { ascending: false })
    .limit(Math.max(1, Math.min(40, limit)));
  if (error) throw error;
  return (data ?? []).map((row) => ({
    productId: row.product_id,
    viewedAt: row.viewed_at,
    viewCount: Number(row.view_count ?? 1),
  }));
}
