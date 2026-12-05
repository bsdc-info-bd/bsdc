/**
 * Demand forecast, read for the pricing desk — Response 36.
 *
 * `0182` does the arithmetic. This module is what stands between it and an operator, and it
 * exists for three reasons the database cannot supply:
 *
 *   1. **The week the operator sees is always 168 slots.** Postgres returns only the slots
 *      that have history; a grid with holes in it draws as a grid with holes in it, and the
 *      missing slots are exactly the ones nobody has ever staffed. The service pads them and
 *      marks them `enoughData: false` so the screen can grey them instead of drawing zero.
 *   2. **A slot is a `Date`-free number.** `dow` is 0–6 from `extract(dow …)` with Sunday as
 *      0. That is not what a Bangladeshi work week reads as, and the calendar here starts on
 *      Saturday, so the service rotates the week while keeping the raw number.
 *   3. **The shortfall headline is computed once.** "Saturday 20:00 needs eleven and has
 *      four" is a sentence an operator acts on; the rows are data. Computing it in the Worker
 *      means the number on the badge and the number in the table cannot drift.
 */
import type { SupabaseClient } from '@undal/shared-edge';

/** One hour of the week, as the grid renders it. */
export interface DemandSlot {
  /** Postgres `extract(dow)`: 0 = Sunday. Kept, so the API matches the SQL. */
  readonly dow: number;
  /** 0–6 starting Saturday, which is the week this market runs on. */
  readonly dayIndex: number;
  readonly hourOfDay: number;
  readonly ordersPerDay: number;
  readonly riderMinutesPerDay: number;
  readonly ridersNeeded: number;
  readonly ridersOnShift: number;
  readonly shortfall: number;
  readonly avgOrderPoisha: number;
  /** False when the window holds fewer observations than the caller asked to trust. */
  readonly enoughData: boolean;
}

export interface DemandForecast {
  readonly zoneId: string | null;
  readonly days: number;
  readonly slots: readonly DemandSlot[];
  /** The worst slots, most short first — the tile above the grid. */
  readonly worst: readonly DemandSlot[];
  readonly totalOrdersPerDay: number;
  readonly slotsWithoutHistory: number;
}

interface DemandRow {
  dow: number | string;
  hour_of_day: number | string;
  orders_per_day: number | string | null;
  rider_minutes_per_day: number | string | null;
  riders_needed: number | string | null;
  riders_on_shift: number | string | null;
  shortfall: number | string | null;
  enough_data: boolean | null;
  avg_order_poisha?: number | string | null;
}

/** Saturday-first, because the weekend this platform staffs for is Friday–Saturday. */
const DAY_ORDER = [6, 0, 1, 2, 3, 4, 5] as const;

const num = (value: number | string | null | undefined): number => {
  if (value === null || value === undefined) return 0;
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

/**
 * Read the forecast, padded to a full week.
 *
 * `p_days` is clamped here as well as in SQL: an operator asking for 3,650 days would build a
 * four-decade scan from a query string, and the function's own `greatest(…, 1)` only guards
 * the small end.
 */
export async function demandForecast(
  db: SupabaseClient,
  input: { readonly zoneId?: string | null; readonly days?: number; readonly minDays?: number } = {},
): Promise<DemandForecast> {
  const days = Math.min(Math.max(Math.trunc(input.days ?? 28), 7), 180);
  const minDays = Math.min(Math.max(Math.trunc(input.minDays ?? 3), 1), 14);

  const rows = await db.rpc<DemandRow[]>('demand_vs_staffing', {
    p_zone: input.zoneId ?? null,
    p_days: days,
  });

  const bySlot = new Map<number, DemandSlot>();
  for (const row of Array.isArray(rows) ? rows : []) {
    const dow = Math.trunc(num(row.dow));
    const hour = Math.trunc(num(row.hour_of_day));
    if (dow < 0 || dow > 6 || hour < 0 || hour > 23) continue;
    bySlot.set(dow * 24 + hour, {
      dow,
      dayIndex: DAY_ORDER.indexOf(dow as (typeof DAY_ORDER)[number]),
      hourOfDay: hour,
      ordersPerDay: num(row.orders_per_day),
      riderMinutesPerDay: num(row.rider_minutes_per_day),
      ridersNeeded: num(row.riders_needed),
      ridersOnShift: num(row.riders_on_shift),
      shortfall: num(row.shortfall),
      avgOrderPoisha: num(row.avg_order_poisha),
      // The SQL decides `enough_data`; the service does not second-guess it, but it does
      // apply the caller's trust threshold, which the SQL's default may be lower than.
      enoughData: Boolean(row.enough_data) && num(row.orders_per_day) > 0 && days >= minDays,
    });
  }

  const slots: DemandSlot[] = [];
  for (const dow of DAY_ORDER) {
    for (let hour = 0; hour < 24; hour += 1) {
      const found = bySlot.get(dow * 24 + hour);
      slots.push(
        found ?? {
          dow,
          dayIndex: DAY_ORDER.indexOf(dow),
          hourOfDay: hour,
          ordersPerDay: 0,
          riderMinutesPerDay: 0,
          ridersNeeded: 0,
          ridersOnShift: 0,
          shortfall: 0,
          avgOrderPoisha: 0,
          enoughData: false,
        },
      );
    }
  }

  const worst = [...slots]
    .filter((slot) => slot.enoughData && slot.shortfall > 0)
    .sort((a, b) => b.shortfall - a.shortfall || b.ordersPerDay - a.ordersPerDay)
    .slice(0, 6);

  return {
    zoneId: input.zoneId ?? null,
    days,
    slots,
    worst,
    // Summed per day, not summed over the week: the tile says "how many orders a day", and
    // the sum of 168 hourly means is a week's worth of orders, which is a different number.
    totalOrdersPerDay: Math.round(slots.reduce((sum, slot) => sum + slot.ordersPerDay, 0)),
    slotsWithoutHistory: slots.filter((slot) => !slot.enoughData).length,
  };
}

/**
 * The one-sentence answer for the desk: which slot to staff next.
 *
 * Empty when every slot is covered, and that is a real answer — an operator who is told
 * "nothing to do" needs to be able to trust it, so the service says it rather than returning
 * the least-bad slot as though something were wrong.
 */
export function staffingAdvice(forecast: DemandForecast): string {
  const worst = forecast.worst[0];
  if (!worst) {
    return forecast.slotsWithoutHistory === forecast.slots.length
      ? 'no history yet: the forecast needs a fortnight of delivered orders before it means anything'
      : 'every slot in the window had enough riders on shift';
  }
  const day = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][worst.dow];
  const hour = `${String(worst.hourOfDay).padStart(2, '0')}:00`;
  const riders = worst.ridersNeeded.toFixed(1).replace(/\.0$/, '');
  return `${day} ${hour} needs about ${riders} rider(s) and had ${worst.ridersOnShift.toFixed(1).replace(/\.0$/, '')}`;
}
