export interface AdCreativeIdentity {
  readonly creativeId: string;
}

/**
 * Coordinates paid creatives mounted in one browser page/session.
 *
 * A slot keeps its claim while it remains mounted. Other slots receive that
 * creative as an RPC exclusion and cannot select it from a cached batch. The
 * claim count is also the page-level paid-unit budget: hiding or unmounting a
 * slot releases its claim so a replacement can be selected.
 */
export class AdSlotPageSession {
  private readonly claims = new Map<string, string>();
  private readonly hidden = new Set<string>();
  private readonly listeners = new Set<() => void>();
  private revision = 0;

  constructor(private readonly maxClaims = 3) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly getSnapshot = (): number => this.revision;

  private changed(): void {
    this.revision += 1;
    for (const listener of this.listeners) listener();
  }

  touch(): void {
    this.changed();
  }

  claimFor(slotId: string): string | undefined {
    return this.claims.get(slotId);
  }

  hiddenIds(): ReadonlySet<string> {
    return this.hidden;
  }

  hide(slotId: string, creativeId: string): void {
    this.hidden.add(creativeId);
    this.claims.delete(slotId);
    this.changed();
  }

  exclusionsFor(slotId: string): ReadonlySet<string> {
    const excluded = new Set<string>();
    for (const [owner, creativeId] of this.claims) {
      if (owner !== slotId) excluded.add(creativeId);
    }
    return excluded;
  }

  canUse(slotId: string, creativeId: string): boolean {
    if (this.hidden.has(creativeId)) return false;
    const ownClaim = this.claims.get(slotId);
    if (ownClaim === creativeId) return true;
    const owner = this.ownerOf(creativeId);
    if (owner !== undefined && owner !== slotId) return false;
    // Changing an existing slot's creative does not increase the page budget.
    return ownClaim !== undefined || this.claims.size < this.maxClaims;
  }

  claim(slotId: string, creativeId: string): boolean {
    if (this.claims.get(slotId) === creativeId) return true;
    if (!this.canUse(slotId, creativeId)) {
      // Notify siblings as well: a slot which lost a race for a claim must
      // recompose and choose a different creative or remain empty at the cap.
      this.changed();
      return false;
    }
    this.claims.set(slotId, creativeId);
    this.changed();
    return true;
  }

  release(slotId: string): void {
    if (this.claims.delete(slotId)) this.changed();
  }

  private ownerOf(creativeId: string): string | undefined {
    for (const [owner, claimedId] of this.claims) {
      if (claimedId === creativeId) return owner;
    }
    return undefined;
  }
}

const sessions = new Map<string, AdSlotPageSession>();

export function adSlotPageSessionKey(pageKey: string, uid: string | null): string {
  return `${uid ?? 'guest'}::${pageKey.trim() || '/'}`;
}

export function getAdSlotPageSession(key: string): AdSlotPageSession {
  let session = sessions.get(key);
  if (!session) {
    session = new AdSlotPageSession();
    sessions.set(key, session);
  }
  return session;
}

/**
 * Select without duplicating a claim owned by a sibling slot.
 *
 * The requested index remains the preference when it is available. If that
 * row was already claimed (or hidden), the first eligible row is used instead
 * of skipping another creative unnecessarily.
 */
export function selectAdSlot<T extends AdCreativeIdentity>(
  items: readonly T[],
  slotIndex: number,
  hidden: ReadonlySet<string>,
  claimedBySiblings: ReadonlySet<string>,
  currentCreativeId?: string,
  canUse: (creativeId: string) => boolean = () => true,
): T | null {
  const available = items.filter(
    (item) =>
      !hidden.has(item.creativeId) &&
      !claimedBySiblings.has(item.creativeId) &&
      canUse(item.creativeId),
  );
  if (currentCreativeId) {
    const current = available.find((item) => item.creativeId === currentCreativeId);
    if (current) return current;
  }
  const preferred = items[Math.max(0, slotIndex)];
  if (preferred && available.some((item) => item.creativeId === preferred.creativeId)) {
    return preferred;
  }
  return available[0] ?? null;
}

/** Test-only reset; production sessions are released by their mounted slots. */
export function resetAdSlotSessionsForTests(): void {
  sessions.clear();
}
