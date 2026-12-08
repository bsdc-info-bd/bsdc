/**
 * Configurable offline prefetch & background sync policy for Web, matching
 * Android `:core:sync` settings (`wifi-only` · `any-network` · `manual`).
 */

export type SyncNetworkMode = 'wifi-only' | 'any-network' | 'manual';

export interface SyncPolicy {
  readonly mode: SyncNetworkMode;
  readonly prefetchCount: number;
  readonly lastSyncedAt: string | null;
}

const STORAGE_KEY = 'bsdc:sync-policy:v1';
const MIN_PREFETCH = 10;
const MAX_PREFETCH = 100;

export const DEFAULT_SYNC_POLICY: SyncPolicy = {
  mode: 'wifi-only',
  prefetchCount: 30,
  lastSyncedAt: null,
};

interface NetworkInformationLike {
  readonly type?: string;
  readonly effectiveType?: string;
  readonly saveData?: boolean;
}

export function clampPrefetchCount(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_SYNC_POLICY.prefetchCount;
  const rounded = Math.round(value / 5) * 5;
  return Math.min(MAX_PREFETCH, Math.max(MIN_PREFETCH, rounded));
}

export function isSyncNetworkMode(value: unknown): value is SyncNetworkMode {
  return value === 'wifi-only' || value === 'any-network' || value === 'manual';
}

export function readSyncPolicy(): SyncPolicy {
  if (typeof localStorage === 'undefined') return DEFAULT_SYNC_POLICY;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_SYNC_POLICY;
    const parsed = JSON.parse(raw) as Partial<SyncPolicy>;
    return {
      mode: isSyncNetworkMode(parsed.mode) ? parsed.mode : DEFAULT_SYNC_POLICY.mode,
      prefetchCount:
        typeof parsed.prefetchCount === 'number'
          ? clampPrefetchCount(parsed.prefetchCount)
          : DEFAULT_SYNC_POLICY.prefetchCount,
      lastSyncedAt: typeof parsed.lastSyncedAt === 'string' ? parsed.lastSyncedAt : null,
    };
  } catch {
    return DEFAULT_SYNC_POLICY;
  }
}

export function saveSyncPolicy(next: Partial<SyncPolicy>): SyncPolicy {
  const current = readSyncPolicy();
  const merged: SyncPolicy = {
    mode: next.mode !== undefined && isSyncNetworkMode(next.mode) ? next.mode : current.mode,
    prefetchCount:
      next.prefetchCount !== undefined
        ? clampPrefetchCount(next.prefetchCount)
        : current.prefetchCount,
    lastSyncedAt: next.lastSyncedAt !== undefined ? next.lastSyncedAt : current.lastSyncedAt,
  };
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
    }
  } catch {
    // Safe to ignore in restricted browsing modes.
  }
  return merged;
}

export function clearSyncPolicy(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(STORAGE_KEY);
    }
  } catch {
    // Ignore.
  }
}

/**
 * Evaluates whether automatic background prefetching should run right now
 * given the member's policy, online status, and Network Information API hints.
 */
export function shouldAutoSync(
  policy: SyncPolicy,
  env: { readonly onLine?: boolean; readonly connection?: NetworkInformationLike | null } = {},
): boolean {
  const onLine =
    env.onLine !== undefined
      ? env.onLine
      : typeof navigator !== 'undefined'
        ? navigator.onLine !== false
        : true;
  if (!onLine) return false;
  if (policy.mode === 'manual') return false;
  if (policy.mode === 'any-network') return true;

  const connection =
    env.connection !== undefined
      ? env.connection
      : typeof navigator !== 'undefined'
        ? ((navigator as Navigator & { connection?: NetworkInformationLike }).connection ?? null)
        : null;
  if (!connection) return true;
  if (connection.saveData === true) return false;
  if (connection.type === 'cellular') return false;
  if (connection.type === 'wifi' || connection.type === 'ethernet') return true;
  if (connection.effectiveType === 'slow-2g' || connection.effectiveType === '2g') return false;
  return true;
}

export function formatStorageBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
