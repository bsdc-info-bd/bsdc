/**
 * Soft automatic recovery for route-level render failures.
 *
 * A minority of production screen failures are transient: a request that died
 * mid-flight, an RPC that timed out once, a render that raced a logout. The
 * route error boundary offers manual buttons, but a member should not have to
 * find them — the first failure retries itself, once, by re-navigating to the
 * same path (no full page reload, so nothing outside the route is torn down).
 *
 * The ledger makes the retry strictly once per path per cooldown, so a
 * genuinely broken screen cannot trap the visitor in a reload loop: the second
 * failure within the cooldown keeps the manual fallback on screen.
 */

const STORAGE_KEY_PREFIX = 'bsdc.softRetry.';
/** One automatic retry per path per cooldown window. */
const COOLDOWN_MS = 60_000;

type LedgerEntry = { readonly at: number };

function entryKey(path: string): string {
  return `${STORAGE_KEY_PREFIX}${path}`;
}

function readLedger(path: string): LedgerEntry | null {
  if (typeof window === 'undefined' || window.sessionStorage === undefined) return null;
  try {
    const raw = window.sessionStorage.getItem(entryKey(path));
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      typeof (parsed as LedgerEntry).at !== 'number'
    )
      return null;
    return parsed as LedgerEntry;
  } catch {
    return null;
  }
}

function writeLedger(path: string, at: number): void {
  if (typeof window === 'undefined' || window.sessionStorage === undefined) return;
  try {
    window.sessionStorage.setItem(entryKey(path), JSON.stringify({ at } satisfies LedgerEntry));
  } catch {
    // A full or blocked sessionStorage simply disables the automatic retry.
  }
}

/** True when this path has not already auto-retried inside the cooldown. */
export function shouldSoftRetry(path: string, now: number = Date.now()): boolean {
  const entry = readLedger(path);
  if (entry === null) return true;
  return now - entry.at >= COOLDOWN_MS;
}

/** Record that `path` just consumed its automatic retry. */
export function markSoftRetry(path: string, now: number = Date.now()): void {
  writeLedger(path, now);
}

/** Test helper: clear every recorded retry. */
export function resetSoftRecoveryForTests(): void {
  if (typeof window === 'undefined' || window.sessionStorage === undefined) return;
  try {
    for (let index = window.sessionStorage.length - 1; index >= 0; index -= 1) {
      const key = window.sessionStorage.key(index);
      if (key !== null && key.startsWith(STORAGE_KEY_PREFIX)) window.sessionStorage.removeItem(key);
    }
  } catch {
    // Ignore storage failures; tests then exercise the guarded path only.
  }
}
