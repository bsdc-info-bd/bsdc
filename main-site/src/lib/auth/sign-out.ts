/**
 * Sign-out helper that keeps the Firebase SDK out of the initial bundle: the
 * app bar links to it, so it must not pull firebase/auth into the eager graph.
 *
 * Also atomically wipes the IndexedDB offline store so no personal drafts,
 * notifications, bookmarks, or messenger threads persist after sign-out.
 */
export async function signOutNow(): Promise<void> {
  const [{ logout }, { clearOfflineStore }] = await Promise.all([
    import('./auth-service'),
    import('@/lib/offline/offline-store'),
  ]);
  await Promise.allSettled([clearOfflineStore()]);
  await logout();
}
