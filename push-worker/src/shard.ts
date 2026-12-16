/**
 * Consistent-hash sharding for the two load shards (`load-1`, `load-2`).
 *
 * A pending row belongs to exactly one shard: `hash(uid) % 2`. The same member
 * always lands on the same shard, so their devices are never split across two
 * Workers mid-conversation, and moving one member (a rehash) is deterministic
 * on every Worker without a coordination table.
 *
 * Alongside it, a tiny per-isolate circuit breaker: a sibling that keeps failing
 * is skipped for a cooldown instead of being called on every tick, and the
 * caller fails over to the other shard. The breaker is best effort — isolates
 * do not share memory — and that is deliberate: a stale open circuit costs at
 * most one cooldown of local fallback, never a lost notification, and the
 * breaker is only ever consulted to pick *where* to run a pass, not whether.
 */

/** How many consistent-hash shards the mesh runs. */
export const SHARD_COUNT = 2;

/**
 * FNV-1a, 32-bit. Fast, stable, no dependency, and good enough to balance
 * member ids across two shards (the risk with a weak hash is imbalance, not a
 * correctness bug: every uid still maps to exactly one shard).
 */
export function hashUid(uid: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < uid.length; index += 1) {
    hash ^= uid.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** Which shard owns a member: `0 … count - 1`. */
export function shardOf(uid: string, count: number = SHARD_COUNT): number {
  const size = Math.max(1, Math.trunc(count));
  return hashUid(uid) % size;
}

export interface BreakerOptions {
  /** Consecutive failures before the circuit opens. */
  failureThreshold?: number;
  /** How long the circuit stays open, in milliseconds. */
  cooldownMs?: number;
  /** Test seam: a fixed clock. */
  now?: () => number;
}

interface BreakerState {
  failures: number;
  openedAt: number;
}

const breakers = new Map<string, BreakerState>();

/** Clears every breaker. Tests call this between cases. */
export function resetCircuitBreakers(): void {
  breakers.clear();
}

/** Whether the named circuit is open (and its cooldown has not elapsed). */
export function circuitOpen(name: string, options: BreakerOptions = {}): boolean {
  const state = breakers.get(name);
  if (state === undefined) return false;
  const threshold = options.failureThreshold ?? 3;
  const cooldown = options.cooldownMs ?? 30_000;
  if (state.failures < threshold) return false;
  const now = options.now ?? Date.now;
  return now() - state.openedAt < cooldown;
}

/** Records a success: the circuit closes. */
export function recordSuccess(name: string): void {
  breakers.delete(name);
}

/** Records a failure: every failure past the threshold (re)opens the circuit. */
export function recordFailure(name: string, options: BreakerOptions = {}): void {
  const threshold = options.failureThreshold ?? 3;
  const now = options.now ?? Date.now;
  const state = breakers.get(name) ?? { failures: 0, openedAt: 0 };
  state.failures += 1;
  if (state.failures >= threshold) state.openedAt = now();
  breakers.set(name, state);
}
