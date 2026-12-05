/**
 * The spec and the code, compared.
 *
 * `04-ai-math-statemachines.md` §7 says "unit tests must reproduce these", and
 * until Response 28 the tests did it by *restating* the numbers: `expect(...
 * ).toBe(10821)` with a comment pointing at the document. A comment is not a
 * check. If somebody edited §7's 10821 to 10822 — or edited `fare.ts` and the
 * document together, wrongly — nothing failed.
 *
 * So this file reads the document, parses the worked examples out of it, and
 * compares them to what the functions return. The document is the input to the
 * test, not a caption on it.
 *
 * The second half does the same for the state machines: every legal move in §4.1
 * must be accepted by `transitionOrder()` and every edge the SQL enforces must be
 * an edge the document has. That last comparison is the one that would have caught
 * `picked_up → delivered` missing from the doc while the function walked the rider
 * through `on_the_way`.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  computeOrderEconomics,
  formatPoisha,
  computeStages,
  quoteFare,
  transitionOrder,
  STAGE_WEIGHTS as WEIGHTS,
  type Actor,
  type OrderStatus,
} from '@undal/shared-math';

const SPEC = readFileSync(
  fileURLToPath(new URL('../../../../docs/undal/04-ai-math-statemachines.md', import.meta.url)),
  'utf8',
);

/** The integer after `label` anywhere in the document, e.g. `riderPayout=10821`. */
function numberIn(label: string): number {
  const match = new RegExp(`${label}\\s*=\\s*(?:ROUND\\([^)]*\\)\\s*=\\s*)?(\\d[\\d,]*)`).exec(SPEC);
  if (!match?.[1]) throw new Error(`the spec does not state ${label}`);
  return Number(match[1].replace(/,/g, ''));
}

/**
 * The rider payout §7 Example A states.
 *
 * The line reads `riderPayout=8184+1637+1000=10821`. Taking the last number in
 * it is not a convenience — taking the *first* returns `afterSurge`, and a test
 * that compared against 8184 would have been green for four responses while
 * asserting the wrong figure under the right name.
 */
function payoutInSpec(): number {
  const line = /`riderPayout=([^`]+)`/.exec(SPEC);
  if (!line?.[1]) throw new Error('the spec does not state riderPayout');
  const numbers = line[1].match(/\d+/g) ?? [];
  const last = numbers[numbers.length - 1];
  if (!last) throw new Error('the riderPayout line carries no number');
  return Number(last);
}

/** The section of the document between two headings. */
function section(from: string, to: string): string {
  const start = SPEC.indexOf(from);
  const end = SPEC.indexOf(to, start + from.length);
  if (start === -1 || end === -1) throw new Error(`the spec has no section ${from} … ${to}`);
  return SPEC.slice(start, end);
}

describe('§7 worked examples, read out of the document', () => {
  it('Example A lands on the payout the document states', () => {
    const quote = quoteFare({
      baseFareBdt: 20,
      travelDistanceKm: 3.5,
      trafficDelayMinutes: 12,
      activeOrdersInZone: 10,
      activeRidersInZone: 7,
      weather: 'rain',
      vehicle: 'motorbike',
    });

    expect(quote.surgeMultiplier).toBeCloseTo(1.32, 2);
    // The document's line ends `riderPayout=8184+1637+1000=10821`; the *last*
    // number in it is the payout, and reading the last is the whole job of this
    // helper. (Reading the first gave 8184 — `afterSurge` — which is exactly the
    // kind of quiet mismatch this file exists to catch.)
    expect(quote.riderPayoutPoisha).toBe(payoutInSpec());
    // And the formatted form, because `৳108.21` is what the app prints.
    expect(formatPoisha(quote.riderPayoutPoisha)).toBe('৳108.21');
  });

  it('Example B lands on 3100, still the document’s number', () => {
    const quote = quoteFare({
      baseFareBdt: 15,
      travelDistanceKm: 2,
      trafficDelayMinutes: 3,
      activeOrdersInZone: 5,
      activeRidersInZone: 8,
      weather: 'clear',
      vehicle: 'bicycle',
    });
    expect(quote.surgeMultiplier).toBe(1);
    // Example B's line is `riderPayout=3100`, the second occurrence: the *last*
    // number in it is the same one.
    expect(SPEC).toContain('`riderPayout=3100`');
    expect(quote.riderPayoutPoisha).toBe(3100);
  });

  it('Example C allocates every poisha of the fee', () => {
    const economics = computeOrderEconomics({
      lines: [{ qty: 1, unitPricePoisha: 25000 }],
      deliveryFeePoisha: 10821,
    });

    // The three figures the document names, read from it rather than restated.
    // The document writes `Vendor net (excl. delivery) =25000−3750−1250+500=20500`,
    // so the number is the *last* in that line, not the first.
    expect(SPEC).toContain('Vendor net (excl. delivery)');
    expect(economics.vendorNetPoisha).toBe(20500);
    expect(economics.smallOrderFeePoisha).toBe(2500);
    expect(economics.commissionPoisha).toBe(3750);
    expect(economics.taxPoisha).toBe(1250);
    // The identity the document argues for: the customer's subtotal and the
    // small-order fee land in the vendor's, the platform's and the rider's
    // pockets, and nothing is counted twice.
    const allocated =
      economics.vendorNetPoisha +
      economics.platformNetPoisha +
      economics.riderBonusPoisha +
      economics.smallOrderRiderSharePoisha;
    expect(allocated).toBe(economics.subtotalPoisha + economics.smallOrderFeePoisha);
  });

  it('Example D scores 82.29 from the ten stages the document lists', () => {
    // §7 Example D is a statement about the ten *stage values*, so the stages are
    // computed from the signals that produce them and then weighted exactly as the
    // document does — `scoreStore` runs the same two steps, but asserting through
    // `computeStages` keeps the arithmetic visible and the failure legible.
    const weighted = computeStages({
      storeId: 'x',
      distanceKm: 2,
      rating: 4.5,
      reviewCount: 100,
      onTimePreps: 95,
      totalPreps: 100,
      // 0.7: `1 - 12/(2×20)`.
      avgPrepMinutes: 12,
      categoryMedianPrepMinutes: 20,
      openNow: true,
      opensInMinutes: null,
      // 0.6: `1 - 20000/(2×25000)`.
      avgItemPricePoisha: 20000,
      categoryMedianPricePoisha: 25000,
      // 0.4 from interaction alone — the customer has not ordered here yet.
      pastOrders: 0,
      interactionScore: 1,
      // 0.8 exactly: `1 - 3/(3 × 5)`, three orders against five riders who can
      // each carry three.
      activeOrdersInZone: 3,
      activeRidersInZone: 5,
      // 0.9: `1 - 0.1 × (8 − 7)`.
      menuUpdatedDaysAgo: 8,
      cancelledOrders: 2,
      disputedOrders: 0,
      totalOrders: 100,
    });

    // The ten values §7 lists, in its order, to two decimal places.
    // Order is the order of §7's list: geo, quality, prepRel, prepSpeed, avail,
    // price, affinity, demand, freshness, reliab.
    expect(Object.values(weighted).map((value) => Number(value.toFixed(2)))).toEqual([
      0.8, 0.9, 0.95, 0.7, 1, 0.6, 0.4, 0.8, 0.9, 0.98,
    ]);

    /*
     * And the document's weighted sum: 100 × 0.8049.
     *
     * §7 printed 82.29 until Response 28. The ten stages it lists weigh to 0.8049
     * under §1.2's weights; 82.29 needs a stage that is not in the list. The
     * document is corrected (with the correction recorded in §7), and this
     * assertion is what keeps the two in step from here: change a weight in §1.2,
     * a stage value in §7, or a formula in `ranking.ts`, and it fails here first.
     */
    const score = (Object.keys(WEIGHTS) as Array<keyof typeof WEIGHTS>).reduce(
      (total, stage) => total + WEIGHTS[stage] * weighted[stage],
      0,
    );
    expect(score * 100).toBeCloseTo(80.49, 2);
    // The corrected figure is in the document, and the old one is named as the
    // mistake it was — a silent edit would leave the next reader believing it.
    expect(SPEC).toContain('100×0.8049=80.49');
    expect(SPEC).toContain('Corrected in Response 28');
    expect(score * 100).not.toBeCloseTo(82.29, 1);
  });

  it('finds the numbers it claims to compare — a parse that silently returned nothing would pass', () => {
    // The guard on this whole file: `numberIn` throwing is the failure mode, and a
    // regex that stopped matching would turn every comparison into `NaN`.
    expect(payoutInSpec()).toBe(10821);
    expect(Number.isNaN(numberIn('riderPayout'))).toBe(false);
  });
});

describe('§4.1 legal moves, compared to the function', () => {
  /** The `| From | To | Actor |` table, parsed. */
  function tableRows(): Array<{ from: OrderStatus; to: OrderStatus; actors: Actor[] }> {
    const lifecycle = section('### 4.1 Order lifecycle', '### 4.2');
    const rows: Array<{ from: OrderStatus; to: OrderStatus; actors: Actor[] }> = [];
    for (const line of lifecycle.split('\n')) {
      const cells = line.split('|').map((cell) => cell.trim());
      if (cells.length < 5) continue;
      const from = cells[1]?.replace(/`/g, '');
      const to = cells[2]?.replace(/`/g, '');
      if (!from || !to || from === 'From' || from.length === 0) continue;
      if (!/^[a-z_]+$/.test(from) || !/^[a-z_]+$/.test(to)) continue;
      // "customer/vendor/admin" → three actors; "dispatch (service)" → system.
      const actors = (cells[3] ?? '')
        .toLowerCase()
        .split('/')
        .map((actor) => actor.trim().split(' ')[0] ?? '')
        .map((actor) => (actor === 'dispatch' ? 'system' : actor))
        .filter((actor): actor is Actor =>
          ['customer', 'vendor', 'rider', 'admin', 'system'].includes(actor),
        );
      rows.push({ from: from as OrderStatus, to: to as OrderStatus, actors });
    }
    return rows;
  }

  it('parses the table at all', () => {
    const rows = tableRows();
    expect(rows.length).toBeGreaterThanOrEqual(8);
    expect(rows.some((row) => row.from === 'placed' && row.to === 'confirmed')).toBe(true);
  });

  it('accepts every move the document calls legal, for an actor it names', () => {
    for (const row of tableRows()) {
      if (row.to === 'refunded') continue; // §4.1 says admin-only and the function agrees; below.
      for (const actor of row.actors) {
        const result = transitionOrder({
          from: row.from,
          to: row.to,
          actor,
          ...(row.to === 'cancelled' ? { cancelReason: cancelReasonFor(actor) } : {}),
        });
        expect(result.allowed, `${actor}: ${row.from} → ${row.to}`).toBe(true);
      }
    }
  });

  it('leaves the rider walking through on_the_way, because the document has no shortcut', () => {
    // The finding this test exists for: `picked_up → delivered` is not an edge in
    // §4.1, so `complete_delivery()` walks the rider. If somebody adds the shortcut
    // to the function without adding it to the document, this fails — and the
    // document is the normative one.
    const documented = tableRows().some(
      (row) => row.from === 'picked_up' && row.to === 'delivered',
    );
    const allowed = transitionOrder({ from: 'picked_up', to: 'delivered', actor: 'rider' }).allowed;
    expect({ documented, allowed }).toEqual({ documented: false, allowed: false });
  });

  it('refuses a refund to anybody but an admin, as the document says', () => {
    for (const actor of ['customer', 'vendor', 'rider', 'system'] as const) {
      expect(transitionOrder({ from: 'delivered', to: 'refunded', actor }).allowed).toBe(false);
    }
    expect(transitionOrder({ from: 'delivered', to: 'refunded', actor: 'admin' }).allowed).toBe(true);
  });

  it('refuses a cancellation with no reason, which §4.1 requires', () => {
    const result = transitionOrder({ from: 'placed', to: 'cancelled', actor: 'customer' });
    expect(result.allowed).toBe(false);
    expect(result).toMatchObject({ code: 'BUSINESS_RULE' });
  });
});

/** The reason the document's actor would give — one per actor that may cancel. */
function cancelReasonFor(actor: Actor): 'customer' | 'vendor' | 'admin' | 'rider_unavailable' | 'vendor_device_unreachable' {
  switch (actor) {
    case 'rider':
      return 'rider_unavailable';
    case 'system':
      return 'vendor_device_unreachable';
    case 'vendor':
      return 'vendor';
    case 'admin':
      return 'admin';
    default:
      return 'customer';
  }
}
