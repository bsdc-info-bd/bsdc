/**
 * The demand forecast, as the pricing desk reads it — Response 36.
 *
 * `0182` does the arithmetic against real history. What is tested here is everything the
 * database is the wrong place for:
 *
 *   * a week is **168 slots**, padded, because a grid with holes draws the slots nobody has
 *     ever staffed as though they were free;
 *   * a padded slot is **`enoughData: false`**, never a confident zero;
 *   * the week starts **Saturday**, which is the week this market works;
 *   * the shortfall headline is computed **once**, so the badge and the table agree;
 *   * a window that would scan four decades is **clamped**, because `p_days` arrives from a
 *     query string.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SupabaseClient } from '@undal/shared-edge';
import { demandForecast, staffingAdvice } from '../src/services/demand.js';

const db = () =>
  new SupabaseClient({ url: 'https://supabase.test', serviceKey: 'k' }, { mode: 'service', schema: 'undal' });

const slot = (overrides: Record<string, unknown> = {}) => ({
  dow: 6,
  hour_of_day: 20,
  orders_per_day: '11.00',
  rider_minutes_per_day: '660.00',
  riders_needed: '11.00',
  riders_on_shift: '4.00',
  shortfall: '7.00',
  enough_data: true,
  ...overrides,
});

interface RpcCall {
  fn: string;
  body: unknown;
}

function stub(rows: unknown[]) {
  const calls: RpcCall[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({
      fn: url.split('/rpc/')[1]?.split('?')[0] ?? '',
      body: init?.body ? JSON.parse(String(init.body)) : null,
    });
    return new Response(JSON.stringify(rows), { status: 200 });
  });
  return calls;
}

afterEach(() => vi.restoreAllMocks());

describe('reading the forecast', () => {
  it('always returns 168 slots, even when history covers one', async () => {
    stub([slot()]);
    const forecast = await demandForecast(db());
    expect(forecast.slots).toHaveLength(168);
    expect(forecast.slotsWithoutHistory).toBe(167);
  });

  it('starts the week on Saturday, and keeps the postgres day number', async () => {
    stub([]);
    const forecast = await demandForecast(db());
    // `extract(dow)` calls Sunday 0; the market calls Saturday the start of the week.
    expect(forecast.slots[0]).toMatchObject({ dow: 6, dayIndex: 0, hourOfDay: 0 });
    expect(forecast.slots[24]).toMatchObject({ dow: 0, dayIndex: 1, hourOfDay: 0 });
  });

  it('never reports a padded slot as confident', async () => {
    stub([slot()]);
    const forecast = await demandForecast(db());
    const saturdayNight = forecast.slots.find((s) => s.dow === 6 && s.hourOfDay === 20)!;
    expect(saturdayNight.enoughData).toBe(true);
    const empty = forecast.slots.find((s) => s.dow === 3 && s.hourOfDay === 4)!;
    expect(empty).toMatchObject({ ordersPerDay: 0, ridersNeeded: 0, enoughData: false });
  });

  it('turns the string numerics postgrest returns into numbers', async () => {
    stub([slot()]);
    const forecast = await demandForecast(db());
    const night = forecast.slots.find((s) => s.dow === 6 && s.hourOfDay === 20)!;
    expect(night.ordersPerDay).toBe(11);
    expect(night.shortfall).toBe(7);
    expect(night.ridersOnShift).toBe(4);
  });

  it('ignores a row the function should not have produced', async () => {
    // A `dow` of 7 or an hour of 24 is not a slot; accepting it would push the grid by one
    // and silently mislabel every cell after it.
    stub([slot({ dow: 7 }), slot({ hour_of_day: 24 }), slot({ dow: 1, hour_of_day: 9 })]);
    const forecast = await demandForecast(db());
    const mondayNine = forecast.slots.find((s) => s.dow === 1 && s.hourOfDay === 9)!;
    expect(mondayNine.ordersPerDay).toBe(11);
    expect(forecast.slotsWithoutHistory).toBe(167);
  });

  it('clamps the window and passes the zone through', async () => {
    const calls = stub([]);
    const zone = '00000000-0000-4000-8000-0000000000a1';
    await demandForecast(db(), { zoneId: zone, days: 3650 });
    expect(calls[0]!.body).toMatchObject({ p_zone: zone, p_days: 180 });

    await demandForecast(db(), { days: 1 });
    expect(calls[1]!.body).toMatchObject({ p_days: 7 });
  });

  it('sums the day, not the week', async () => {
    // Two slots at 1.5 orders a day each is 3 orders a day, not 168 x 3 for the week.
    stub([
      slot({ dow: 6, hour_of_day: 20, orders_per_day: '1.50' }),
      slot({ dow: 6, hour_of_day: 21, orders_per_day: '1.50' }),
    ]);
    const forecast = await demandForecast(db());
    expect(forecast.totalOrdersPerDay).toBe(3);
  });
});

describe('the shortfall headline', () => {
  it('ranks the worst gaps, most short first', async () => {
    stub([
      slot({ dow: 6, hour_of_day: 20, shortfall: '7.00' }),
      slot({ dow: 5, hour_of_day: 13, shortfall: '9.00' }),
      slot({ dow: 1, hour_of_day: 8, shortfall: '2.00' }),
    ]);
    const forecast = await demandForecast(db());
    expect(forecast.worst.map((s) => [s.dow, s.hourOfDay])).toEqual([
      [5, 13],
      [6, 20],
      [1, 8],
    ]);
  });

  it('does not rank a gap it does not believe', async () => {
    stub([slot({ shortfall: '7.00', enough_data: false })]);
    const forecast = await demandForecast(db());
    expect(forecast.worst).toEqual([]);
  });

  it('names the slot in words an operator can act on', async () => {
    stub([slot()]);
    expect(staffingAdvice(await demandForecast(db()))).toBe(
      'Saturday 20:00 needs about 11 rider(s) and had 4',
    );
  });

  it('says "nothing to do" when there is nothing to do', async () => {
    // A marketplace whose slots are all covered must be able to say so; returning the
    // least-bad slot would invent work.
    stub([slot({ shortfall: '0.00', riders_on_shift: '11.00' })]);
    expect(staffingAdvice(await demandForecast(db()))).toMatch(/enough riders on shift/);
  });

  it('says the forecast is empty, rather than calm, when there is no history', async () => {
    // The difference matters: "every slot is covered" on an empty database would let an
    // operator conclude the city is staffed.
    stub([]);
    expect(staffingAdvice(await demandForecast(db()))).toMatch(/no history yet/);
  });
});
