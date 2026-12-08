/**
 * IndexedDB offline-first store (`bsdc_offline_v1`) with strict account scoping
 * and atomic wipe on sign-out / account switch.
 *
 * Parity partner to Android `:core:sync` Room cache. Falls back gracefully to
 * an in-memory map in private browsing modes or test environments where
 * `indexedDB` is unavailable or blocked.
 *
 * Strictly stores structured member data snapshots only — never caches opaque
 * third-party image responses or HTML shells (honouring `G-01`–`G-03`).
 */

export const OFFLINE_DB_NAME = 'bsdc_offline_v1';
export const OFFLINE_DB_VERSION = 1;

export type OfflineBucket =
  | 'feed'
  | 'bookmarks'
  | 'saved_opportunities'
  | 'saved_searches'
  | 'verify_history'
  | 'notifications'
  | 'drafts'
  | 'messenger_threads'
  | 'messenger_outbox';

export const OFFLINE_BUCKETS: readonly OfflineBucket[] = [
  'feed',
  'bookmarks',
  'saved_opportunities',
  'saved_searches',
  'verify_history',
  'notifications',
  'drafts',
  'messenger_threads',
  'messenger_outbox',
] as const;

export interface OfflineRecord<T = unknown> {
  readonly key: string;
  readonly bucket: OfflineBucket;
  readonly ownerUid: string;
  readonly value: T;
  readonly updatedAt: number;
  readonly expiresAt: number | null;
  readonly bytes: number;
}

export interface OfflineStorageSummary {
  readonly backend: 'indexeddb' | 'memory';
  readonly totalBytes: number;
  readonly totalRecords: number;
  readonly byBucket: Record<OfflineBucket, number>;
}

const DEFAULT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const OWNER_MARKER_KEY = 'bsdc:offline:owner';
const STORE_NAME = 'records';

const memoryFallback = new Map<string, OfflineRecord>();
let openPromise: Promise<IDBDatabase | null> | null = null;

function hasIndexedDb(): boolean {
  try {
    return typeof indexedDB !== 'undefined' && indexedDB !== null;
  } catch {
    return false;
  }
}

function compositeKey(bucket: OfflineBucket, ownerUid: string, id: string): string {
  return `${ownerUid}::${bucket}::${id}`;
}

function measureBytes(value: unknown): number {
  try {
    const serialized = JSON.stringify(value);
    if (typeof TextEncoder !== 'undefined') {
      return new TextEncoder().encode(serialized).byteLength;
    }
    return serialized.length * 2;
  } catch {
    return 0;
  }
}

function openDb(): Promise<IDBDatabase | null> {
  if (!hasIndexedDb()) return Promise.resolve(null);
  if (openPromise !== null) return openPromise;

  openPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const request = indexedDB.open(OFFLINE_DB_NAME, OFFLINE_DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: 'key' });
          store.createIndex('bucket', 'bucket', { unique: false });
          store.createIndex('ownerUid', 'ownerUid', { unique: false });
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          openPromise = null;
        };
        resolve(db);
      };
      request.onerror = () => {
        openPromise = null;
        resolve(null);
      };
      request.onblocked = () => {
        resolve(null);
      };
    } catch {
      openPromise = null;
      resolve(null);
    }
  });
  return openPromise;
}

function emptyBucketCounts(): Record<OfflineBucket, number> {
  return {
    feed: 0,
    bookmarks: 0,
    saved_opportunities: 0,
    saved_searches: 0,
    verify_history: 0,
    notifications: 0,
    drafts: 0,
    messenger_threads: 0,
    messenger_outbox: 0,
  };
}

/**
 * Ensures cached records always belong to the active account. If a different
 * `uid` signs in on the same browser, wipes all previous member entries first.
 */
export async function ensureOfflineOwner(ownerUid: string): Promise<void> {
  const clean = ownerUid.trim();
  if (typeof localStorage === 'undefined') return;
  try {
    const previous = localStorage.getItem(OWNER_MARKER_KEY);
    if (previous !== null && previous !== clean) {
      await clearOfflineStore();
    }
    if (clean.length > 0) {
      localStorage.setItem(OWNER_MARKER_KEY, clean);
    } else {
      localStorage.removeItem(OWNER_MARKER_KEY);
    }
  } catch {
    // Storage quota or private mode; safe to ignore.
  }
}

/** Stores or updates a single snapshot record in `bucket` scoped to `ownerUid`. */
export async function putOfflineRecord<T>(
  bucket: OfflineBucket,
  id: string,
  value: T,
  options: { readonly ownerUid?: string; readonly ttlMs?: number | null } = {},
): Promise<OfflineRecord<T>> {
  const ownerUid = (options.ownerUid ?? 'anon').trim() || 'anon';
  const now = Date.now();
  const ttl = options.ttlMs === undefined ? DEFAULT_TTL_MS : options.ttlMs;
  const record: OfflineRecord<T> = {
    key: compositeKey(bucket, ownerUid, id),
    bucket,
    ownerUid,
    value,
    updatedAt: now,
    expiresAt: ttl === null ? null : now + Math.max(0, ttl),
    bytes: measureBytes(value),
  };

  const db = await openDb();
  if (db === null) {
    memoryFallback.set(record.key, record);
    return record;
  }

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => {
        memoryFallback.set(record.key, record);
        resolve();
      };
      tx.onabort = () => resolve();
    } catch {
      memoryFallback.set(record.key, record);
      resolve();
    }
  });
  return record;
}

/** Reads a cached snapshot record, returning `null` if missing or expired. */
export async function getOfflineRecord<T>(
  bucket: OfflineBucket,
  id: string,
  ownerUid = 'anon',
): Promise<T | null> {
  const cleanOwner = ownerUid.trim() || 'anon';
  const key = compositeKey(bucket, cleanOwner, id);
  const now = Date.now();

  const db = await openDb();
  if (db === null) {
    const hit = memoryFallback.get(key);
    if (!hit) return null;
    if (hit.expiresAt !== null && hit.expiresAt <= now) {
      memoryFallback.delete(key);
      return null;
    }
    return hit.value as T;
  }

  const found = await new Promise<OfflineRecord | null>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve((req.result as OfflineRecord | undefined) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });

  if (found === null) return null;
  if (found.expiresAt !== null && found.expiresAt <= now) {
    await deleteOfflineRecord(bucket, id, cleanOwner);
    return null;
  }
  return found.value as T;
}

/** Deletes a single cached snapshot record. */
export async function deleteOfflineRecord(
  bucket: OfflineBucket,
  id: string,
  ownerUid = 'anon',
): Promise<void> {
  const key = compositeKey(bucket, ownerUid.trim() || 'anon', id);
  memoryFallback.delete(key);
  const db = await openDb();
  if (db === null) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

/** Summarizes total records, per-bucket counts, and approximate byte usage. */
export async function summarizeOfflineStorage(): Promise<OfflineStorageSummary> {
  const byBucket = emptyBucketCounts();
  const now = Date.now();
  const db = await openDb();

  if (db === null) {
    let totalBytes = 0;
    let totalRecords = 0;
    for (const [key, rec] of memoryFallback.entries()) {
      if (rec.expiresAt !== null && rec.expiresAt <= now) {
        memoryFallback.delete(key);
        continue;
      }
      totalBytes += rec.bytes;
      totalRecords += 1;
      byBucket[rec.bucket] = (byBucket[rec.bucket] ?? 0) + 1;
    }
    return { backend: 'memory', totalBytes, totalRecords, byBucket };
  }

  const rows = await new Promise<OfflineRecord[]>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve((req.result as OfflineRecord[] | undefined) ?? []);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });

  let totalBytes = 0;
  let totalRecords = 0;
  for (const rec of rows) {
    if (rec.expiresAt !== null && rec.expiresAt <= now) continue;
    totalBytes += typeof rec.bytes === 'number' ? rec.bytes : 0;
    totalRecords += 1;
    if (rec.bucket in byBucket) {
      byBucket[rec.bucket] += 1;
    }
  }
  return { backend: 'indexeddb', totalBytes, totalRecords, byBucket };
}

/**
 * Atomically clears all offline IndexedDB & memory fallback records.
 * Called automatically during sign-out and account switching so no personal
 * drafts, notifications, bookmarks, or messenger threads remain on a shared device.
 */
export async function clearOfflineStore(): Promise<void> {
  memoryFallback.clear();
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(OWNER_MARKER_KEY);
    }
  } catch {
    // Ignore storage access errors.
  }

  const db = await openDb();
  if (db === null) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}
