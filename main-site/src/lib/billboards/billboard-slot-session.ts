/**
 * Coordinates native billboard units mounted in one browser page/session.
 *
 * Claims are released on hide or disposal. Sibling slots receive those claims
 * as exclusions, and the claim count is the client-side page budget. The SQL
 * page cap remains authoritative for verified impressions across requests.
 */
export class BillboardSlotPageSession {
  private readonly claims = new Map<string, string>();
  private readonly hidden = new Set<string>();
  private readonly listeners = new Set<() => void>();
  private revision = 0;
  private lifecycle = 0;

  constructor(private readonly maxClaims = 3) {}

  /** Advances when capacity is released, including claim replacement. */
  get lifecycleRevision(): number {
    return this.lifecycle;
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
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

  hide(slotId: string, billboardId: string): void {
    this.hidden.add(billboardId);
    this.claims.delete(slotId);
    this.lifecycle += 1;
    this.changed();
  }

  exclusionsFor(slotId: string): ReadonlySet<string> {
    const excluded = new Set<string>();
    for (const [owner, billboardId] of this.claims) {
      if (owner !== slotId) excluded.add(billboardId);
    }
    return excluded;
  }

  canUse(slotId: string, billboardId: string): boolean {
    if (this.hidden.has(billboardId)) return false;
    const ownClaim = this.claims.get(slotId);
    if (ownClaim === billboardId) return true;
    const owner = this.ownerOf(billboardId);
    if (owner !== undefined && owner !== slotId) return false;
    // Replacing a unit in an existing slot does not increase the page budget.
    return ownClaim !== undefined || this.claims.size < this.maxClaims;
  }

  claim(slotId: string, billboardId: string): boolean {
    if (this.claims.get(slotId) === billboardId) return true;
    if (!this.canUse(slotId, billboardId)) {
      // Notify siblings so a slot which lost a claim race recomposes.
      this.changed();
      return false;
    }
    const previous = this.claims.get(slotId);
    this.claims.set(slotId, billboardId);
    if (previous !== undefined && previous !== billboardId) this.lifecycle += 1;
    this.changed();
    return true;
  }

  release(slotId: string): void {
    if (this.claims.delete(slotId)) {
      this.lifecycle += 1;
      this.changed();
    }
  }

  private ownerOf(billboardId: string): string | undefined {
    for (const [owner, claimedId] of this.claims) {
      if (claimedId === billboardId) return owner;
    }
    return undefined;
  }
}

const sessions = new Map<string, BillboardSlotPageSession>();

export function billboardSlotPageSessionKey(pageKey: string, uid: string | null): string {
  return JSON.stringify([uid ?? 'guest', pageKey.trim() || '/']);
}

export function getBillboardSlotPageSession(key: string): BillboardSlotPageSession {
  let session = sessions.get(key);
  if (!session) {
    session = new BillboardSlotPageSession();
    sessions.set(key, session);
  }
  return session;
}

/** Select without duplicating a claim owned by a sibling slot. */
export function selectBillboardPageSlot<T extends { id: string }>(
  items: readonly T[],
  slotIndex: number,
  hidden: ReadonlySet<string>,
  claimedBySiblings: ReadonlySet<string>,
  currentBillboardId?: string,
  canUse: (billboardId: string) => boolean = () => true,
): T | null {
  const available = items.filter((item) =>
    !hidden.has(item.id) &&
    !claimedBySiblings.has(item.id) &&
    canUse(item.id));
  if (currentBillboardId) {
    const current = available.find((item) => item.id === currentBillboardId);
    if (current) return current;
  }
  const preferred = items[Math.max(0, slotIndex)];
  if (preferred && available.some((item) => item.id === preferred.id)) return preferred;
  return available[0] ?? null;
}

/** Test-only reset; production sessions are released by their mounted slots. */
export function resetBillboardSlotSessionsForTests(): void {
  sessions.clear();
}
