/**
 * Brain v1 wiring.
 *
 * `shared-math` owns the formulas and its tests pin them. What is tested here is
 * the part that has never existed: whether the ranker is fed *real evidence*, and
 * whether the two numbers a customer reads — the ETA and the explanation — are
 * derived from the same data as the list they describe.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SupabaseClient } from '@undal/shared-edge';
import { loadCategoryMedians, loadSignals } from '@undal/shared-ops/catalog';
import { etaForStore, explain, isInteractionKind, recordInteraction } from '../src/services/brain.js';
import { findStoreForRanking, scoreStoreById } from '../src/services/ranking.js';

interface Stub {
  match: RegExp;
  body: unknown;
  status?: number;
}

const requests: Array<{ url: string; body: unknown }> = [];

function stub(responses: Stub[]) {
  requests.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      requests.push({
        url: decodeURIComponent(url),
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
      });
      const match = responses.find((entry) => entry.match.test(url));
      if (!match) return new Response('[]', { status: 200 });
      return new Response(JSON.stringify(match.body), { status: match.status ?? 200 });
    }),
  );
}

const db = () =>
  new SupabaseClient(
    { url: 'https://supabase.test', serviceKey: 'k' },
    { mode: 'service', schema: 'undal' },
  );

const signalRow = (overrides: Record<string, unknown> = {}) => ({
  store_id: '00000000-0000-4000-8000-0000000000aa',
  avg_rating: '4.5',
  rating_count: 100,
  prep_base_min: 20,
  on_time_preps: '95',
  total_preps: '100',
  avg_prep_minutes: '18.0',
  avg_item_price_poisha: '12000',
  past_orders: '3',
  interaction_score: '0.5000',
  active_orders_in_zone: '2',
  active_riders_in_zone: '2',
  menu_updated_days_ago: 3,
  cancelled_orders: '2',
  disputed_orders: '0',
  total_orders: '100',
  ...overrides,
});

afterEach(() => vi.restoreAllMocks());

describe('loading the evidence', () => {
  it('asks the database once for a page of signals', async () => {
    stub([{ match: /rpc\/brain_store_signals/, body: [signalRow()] }]);
    const signals = await loadSignals(db(), { uid: 'u1', lat: 24.9, lng: 91.8 });

    expect(signals.size).toBe(1);
    const call = requests.find((entry) => entry.url.includes('brain_store_signals'));
    expect(call?.body).toMatchObject({
      p_customer_uid: 'u1',
      p_lat: 24.9,
      p_lng: 91.8,
    });
  });

  it('passes no customer when nobody is signed in, so affinity stays neutral', async () => {
    stub([{ match: /rpc\/brain_store_signals/, body: [] }]);
    await loadSignals(db(), {});
    const call = requests.find((entry) => entry.url.includes('brain_store_signals'));
    expect(call?.body).toMatchObject({ p_customer_uid: null });
  });

  it('survives the function not existing — an older database costs rank quality, not the page', async () => {
    stub([{ match: /rpc\/brain_store_signals/, body: { message: 'no such function' }, status: 404 }]);
    const signals = await loadSignals(db(), { uid: 'u1' });
    expect(signals.size).toBe(0);
  });

  it('reads both medians from one call, and reports absence as null', async () => {
    stub([
      {
        match: /rpc\/brain_category_stats/,
        body: [{ median_prep_minutes: '25.0', median_price_poisha: '20000.0' }],
      },
    ]);
    const medians = await loadCategoryMedians(db(), 'cat-1');
    expect(medians).toEqual({ prep: 25, price: 20000 });
  });

  it('answers with null medians when there is no row', async () => {
    stub([{ match: /rpc\/brain_category_stats/, body: [] }]);
    expect(await loadCategoryMedians(db(), 'cat-1')).toEqual({ prep: null, price: null });
  });
});

describe('recording a signal', () => {
  it('accepts exactly the eight kinds the brief lists', () => {
    for (const kind of ['view', 'cart_add', 'cart_remove', 'search', 'favorite', 'order_again', 'try_new', 'abandon']) {
      expect(isInteractionKind(kind)).toBe(true);
    }
    expect(isInteractionKind('purchase')).toBe(false);
    expect(isInteractionKind('')).toBe(false);
  });

  it('sends the store and the kind to the database function', async () => {
    stub([{ match: /rpc\/record_interaction/, body: null }]);
    await recordInteraction(db(), '00000000-0000-4000-8000-0000000000aa', 'favorite');
    const call = requests.find((entry) => entry.url.includes('record_interaction'));
    expect(call?.body).toEqual({
      p_store_id: '00000000-0000-4000-8000-0000000000aa',
      p_kind: 'favorite',
    });
  });

  it('refuses an unknown kind before reaching the database', async () => {
    stub([]);
    await expect(
      recordInteraction(db(), '00000000-0000-4000-8000-0000000000aa', 'purchase' as never),
    ).rejects.toThrow(/unknown interaction/i);
    expect(requests.some((entry) => entry.url.includes('record_interaction'))).toBe(false);
  });
});

describe('the ETA a store page shows', () => {
  const storeRow = { id: '00000000-0000-4000-8000-0000000000aa', lat: 24.8949, lng: 91.8687, prep_base_min: 20 };

  it('is prep plus travel, from one distance', async () => {
    stub([{ match: /undal_stores\?/, body: [storeRow] }]);
    const eta = await etaForStore(db(), {
      storeId: storeRow.id,
      lat: 24.9,
      lng: 91.89,
      itemCount: 2,
    });

    expect(eta.prepMinutes).toBe(20);
    expect(eta.travelMinutes).toBeGreaterThan(0);
    expect(eta.totalMinutes).toBe(Math.max(10, eta.prepMinutes + eta.travelMinutes));
    expect(eta.basis).toBe('estimate');
  });

  it('uses the kitchen’s promise once one exists', async () => {
    stub([{ match: /undal_stores\?/, body: [storeRow] }]);
    const eta = await etaForStore(db(), {
      storeId: storeRow.id,
      lat: 24.9,
      lng: 91.89,
      itemCount: 2,
      confirmedPrepMinutes: 45,
    });

    expect(eta.basis).toBe('vendor_promise');
    expect(eta.prepMinutes).toBe(45);
  });

  it('404s a store that is not approved', async () => {
    stub([{ match: /undal_stores\?/, body: [] }]);
    await expect(
      etaForStore(db(), { storeId: storeRow.id, lat: 24.9, lng: 91.89, itemCount: 1 }),
    ).rejects.toThrow(/no such store/i);
  });

  it('widens the band in bad weather rather than only raising the centre', async () => {
    stub([{ match: /undal_stores\?/, body: [storeRow] }]);
    const clear = await etaForStore(db(), {
      storeId: storeRow.id, lat: 24.9, lng: 91.89, itemCount: 1, weather: 'clear',
    });
    const storm = await etaForStore(db(), {
      storeId: storeRow.id, lat: 24.9, lng: 91.89, itemCount: 1, weather: 'storm',
    });
    expect(storm.prepMinutes).toBeGreaterThan(clear.prepMinutes);
    expect(storm.confidence).toBeLessThanOrEqual(clear.confidence);
  });
});

describe('the explanation', () => {
  const stages = {
    geo: 0.9, quality: 0.95, prep_reliability: 0.95, prep_speed: 0.7,
    availability: 1, price: 0.7, affinity: 0.8, demand: 0.7,
    freshness: 1, reliability: 0.98,
  };

  it('names the stages that moved the position', () => {
    const explained = explain('s1', 88.4, 0.8, stages);
    const named = explained.reasons.map((reason) => reason.stage);
    expect(named).toContain('geo');
    expect(named).toContain('quality');
    expect(named).toContain('affinity');
  });

  it('does not list a stage that is doing nothing', () => {
    // A null-op stage is not a reason for anything; listing all ten would bury
    // the two that matter.
    const explained = explain('s1', 50, 5, { ...stages, affinity: 0, price: 0.1 });
    expect(explained.reasons.map((r) => r.stage)).not.toContain('affinity');
    expect(explained.reasons.map((r) => r.stage)).not.toContain('price');
  });

  it('states a reason that lowers a position instead of hiding it', () => {
    const explained = explain('s1', 40, 3, { ...stages, reliability: 0.4 });
    const bad = explained.reasons.find((reason) => reason.stage === 'reliability');
    expect(bad?.detail).toMatch(/cancelled|disputed/i);
  });

  it('never mentions a paid placement, because there is none', () => {
    const explained = explain('s1', 90, 1, stages);
    const text = JSON.stringify(explained).toLowerCase();
    expect(text).not.toContain('sponsor');
    expect(text).not.toContain('promot');
    expect(text).not.toContain('boost');
  });
});

describe('scoring one store the way the list does', () => {
  const store = {
    id: '00000000-0000-4000-8000-0000000000aa',
    lat: 24.8949,
    lng: 91.8687,
    prep_base_min: 20,
    avg_rating: '4.5',
    rating_count: 100,
    status: 'approved',
    schedule: { sat: [{ open: '99:00', close: '99:01' }] },
  };

  it('feeds the ranker the evidence rather than zeros', async () => {
    stub([
      { match: /rpc\/brain_store_signals/, body: [signalRow()] },
      { match: /rpc\/brain_category_stats/, body: [{ median_prep_minutes: '25', median_price_poisha: '20000' }] },
    ]);

    const scored = await scoreStoreById(db(), store, { lat: 24.9, lng: 91.89, uid: 'u1' });

    // The three stages that were structurally zero before Response 9.
    expect(scored.stages.prep_reliability).toBeCloseTo(0.95, 2);
    // min(1, 3/10) × 0.6 = 0.18 for the order history, plus 0.5 interaction × 0.4
    // = 0.20. Not 0.68 — I wrote the wrong sum first, and the formula is the one
    // that is right.
    expect(scored.stages.affinity).toBeCloseTo(0.38, 2);
    expect(scored.stages.reliability).toBeCloseTo(0.98, 2);
    expect(scored.score).toBeGreaterThan(0);
  });

  it('refuses a store that was never ranked', async () => {
    stub([{ match: /undal_stores\?/, body: [{ ...store, status: 'pending' }] }]);
    await expect(findStoreForRanking(db(), store.id)).rejects.toThrow(/no such store/i);
  });

  it('answers null for a store that does not exist', async () => {
    stub([{ match: /undal_stores\?/, body: [] }]);
    expect(await findStoreForRanking(db(), store.id)).toBeNull();
  });
});

describe('explanation availability and evidence safety', () => {
  const closed = { open: false, from: '09:00', to: '22:00' };
  const store = {
    id: '00000000-0000-4000-8000-0000000000aa', lat: 24.8949, lng: 91.8687,
    prep_base_min: 20, avg_rating: '4.5', rating_count: 100, status: 'approved',
    schedule: { fri: { open: true, from: '20:00', to: '02:00' }, sat: closed },
  };
  it('scores the same overnight hours used by the list, including opening soon', async () => {
    stub([{ match: /rpc\/brain_store_signals/, body: [signalRow()] }, { match: /rpc\/brain_category_stats/, body: [] }]);
    const open = await scoreStoreById(db(), store, { now: new Date('2026-12-04T19:30:00Z') });
    const soon = await scoreStoreById(db(), store, { now: new Date('2026-12-04T13:45:00Z') });
    const shut = await scoreStoreById(db(), store, { now: new Date('2026-12-04T20:00:00Z') });
    expect(open.stages.availability).toBe(1);
    expect(soon.stages.availability).toBe(0.3);
    expect(shut.stages.availability).toBe(0);
  });
  it('does not present invented proximity or evidence-based reasons without evidence', () => {
    const stages = scoreStages();
    const result = explain('s', 80, null, stages, false);
    expect(result.distanceKm).toBeNull();
    expect(result.reasons.map((item) => item.stage)).toEqual(['quality', 'availability']);
  });
  function scoreStages() {
    return { geo: 0.9, quality: 0.9, prep_reliability: 0.9, prep_speed: 0.8, availability: 1,
      price: 0.8, affinity: 0.8, demand: 0.8, freshness: 1, reliability: 0.4 };
  }
});
