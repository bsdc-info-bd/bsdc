/**
 * Brain v2 from the Worker's side: the zone's supply, the zone's weather, and the
 * customer's nudges.
 *
 * `shared-math/brain-v2.ts` owns the arithmetic and `0173` owns the queries; this
 * file is the seam between them and the outside world, and it exists because two
 * things must be true that neither can enforce alone:
 *
 *   * **A quote uses the live picture, not the caller's.** Before this file,
 *     `POST /checkout/quote` priced whatever zone counts the client happened to
 *     send. A client that sent zero orders got no surge, which meant the surge was
 *     optional for anyone who read the source. `zoneSupply` is queried here, from
 *     the store's own coordinates, and the client has no say.
 *   * **A degraded picture is a stated one.** If Postgres is slow or the RPC
 *     fails, the quote must still be priced — a customer cannot be left without a
 *     total because a fleet query timed out — but the response says `degraded:
 *     true` so a support engineer reading a ticket knows which numbers were read
 *     and which were assumed.
 *
 * The third thing here is the weather: `0173`'s `weather_now` already resolves
 * zone → citywide → clear, and this file maps its columns onto the four conditions
 * the fare engine accepts, refusing to invent a fifth.
 */
import { SupabaseClient } from '@undal/shared-edge';
import {
  MAX_NUDGES,
  classifySky,
  planNudges,
  supplyFor,
  weatherFromReading,
  type FleetRider,
  type Nudge,
  type NudgeKind,
  type WeatherReading,
  type ZoneSupply,
} from '@undal/shared-math';
import type { WeatherCondition } from '@undal/shared-math';

/** What a quote needs to know about the zone it is priced in. */
export interface LiveZone {
  readonly zoneId: string | null;
  readonly zoneName: string | null;
  readonly supply: ZoneSupply;
  readonly weather: WeatherCondition;
  /** True when any number here is a fallback rather than a reading. */
  readonly degraded: boolean;
  /** Why, in one sentence, for the log and the admin's quote inspector. */
  readonly note: string;
}

const asNumber = (value: unknown, fallback: number): number => {
  // PostgREST returns every `numeric` as a string. An uncoerced read puts a quoted
  // number into arithmetic and the fare becomes NaN, which `quoteFare` rejects —
  // and a rejection here means a customer cannot check out.
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const asBool = (value: unknown): boolean => value === true || value === 'true';

/** The four conditions `quoteFare` accepts. An unknown string is `clear`. */
function toCondition(value: unknown): WeatherCondition {
  return value === 'rain' || value === 'storm' || value === 'extreme_heat' ? value : 'clear';
}

/**
 * The zone a store is in, and what is happening in it.
 *
 * Coordinates are the **store's**, not the customer's. Surge is a property of the
 * kitchen's neighbourhood — the rider has to reach the shop before the customer —
 * and pricing on the customer's location would surge a quiet area because a busy
 * one is across the river.
 *
 * `degraded` is deliberately a single flag rather than a per-field one: a caller
 * either has the live picture or does not, and a partially-degraded quote is one a
 * support engineer should look at rather than one a screen should explain.
 */
export async function liveZone(
  db: SupabaseClient,
  storeLat: number,
  storeLng: number,
): Promise<LiveZone> {
  const empty: ZoneSupply = {
    zoneId: null,
    activeOrders: 0,
    activeRiders: 0,
    ridersPresent: 0,
    ridersBusy: 0,
    nearestRiderKm: null,
  };

  if (!Number.isFinite(storeLat) || !Number.isFinite(storeLng)) {
    return {
      zoneId: null,
      zoneName: null,
      supply: empty,
      weather: 'clear',
      degraded: true,
      note: 'the store has no coordinates, so the zone could not be resolved',
    };
  }

  let row: Record<string, unknown> | undefined;
  try {
    const rows = await db.rpc<Array<Record<string, unknown>>>('zone_supply_for_point', {
      p_lat: storeLat, p_lng: storeLng,
    });
    row = Array.isArray(rows) ? rows[0] : undefined;
  } catch {
    return { zoneId: null, zoneName: null, supply: empty, weather: 'clear', degraded: true,
      note: 'the zone could not be read, so the fare is priced as quiet' };
  }
  if (!row) return { zoneId: null, zoneName: null, supply: empty, weather: 'clear', degraded: true,
    note: 'the zone query returned nothing, so the fare is priced as quiet' };

  const zoneId = (row.zone_id as string | null | undefined) ?? null;
  const supplyValid = ['active_orders', 'active_riders', 'riders_present', 'riders_busy'].every((key) => {
    const value = row?.[key];
    if ((typeof value !== 'number' && typeof value !== 'string') || value === '') return false;
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed >= 0 && (key === 'active_riders' || Number.isInteger(parsed));
  });
  const supply: ZoneSupply = {
    zoneId,
    activeOrders: Math.max(0, Math.round(asNumber(row.active_orders, 0))),
    activeRiders: Math.max(0, asNumber(row.active_riders, 0)),
    ridersPresent: Math.max(0, Math.round(asNumber(row.riders_present, 0))),
    ridersBusy: Math.max(0, Math.round(asNumber(row.riders_busy, 0))),
    nearestRiderKm: null,
  };
  // A weather outage must not erase a successfully resolved zone or its live
  // supply. The price still falls back to clear, with a visible degradation.
  let weatherRow: Record<string, unknown> | undefined;
  try {
    const rows = await db.rpc<Array<Record<string, unknown>>>('weather_now', { p_zone_id: zoneId });
    weatherRow = Array.isArray(rows) ? rows[0] : undefined;
  } catch { /* No fresh weather; preserve the independently resolved zone. */ }
  const validCondition = weatherRow?.condition === 'clear' || weatherRow?.condition === 'rain' ||
    weatherRow?.condition === 'storm' || weatherRow?.condition === 'extreme_heat';
  const stale = !weatherRow || asBool(weatherRow.stale) || !validCondition;
  return {
    zoneId, zoneName: (row.zone_name as string | null | undefined) ?? null, supply,
    weather: stale ? 'clear' : toCondition(weatherRow?.condition), degraded: stale || !supplyValid,
    note: !supplyValid ? 'the zone supply reading is incomplete; fallback counts were used'
      : stale ? 'no weather reading inside its lifetime, so the sky is priced as clear'
      : `zone ${zoneId ?? 'outside every fence'} has ${supply.activeOrders} waiting and ${supply.activeRiders} free rider-equivalents`,
  };
}

/**
 * The fleet in a box, for the caller that already has coordinates but not a zone.
 *
 * `liveZone` asks Postgres, which is right for the quote: it is one round trip and
 * the database can see every rider. This is for the caller that has the riders in
 * hand — the dispatch fallback, and the tests — so the two paths cannot disagree
 * about capacity weighting because they both end in `supplyFor`.
 */
export function zoneFromFleet(
  riders: readonly FleetRider[],
  orders: readonly { lat: number; lng: number }[],
  zoneId: string | null,
): ZoneSupply {
  return supplyFor(riders, orders, zoneId);
}

/* ------------------------------------------------------------------------- */
/* Weather                                                                    */
/* ------------------------------------------------------------------------- */

export interface WeatherReport {
  readonly condition: WeatherCondition;
  readonly stale: boolean;
  readonly source: string;
  readonly observedAt: string | null;
}

/**
 * The platform's own view of the sky, for a zone or for the city.
 *
 * `0173`'s table is the storage; this is the read a screen gets. The classification
 * from numbers happens in `weatherFromReading`, and only when a raw reading is
 * supplied — a reading that arrived already classified is taken at its word,
 * because the provider may know something the millimetres do not (a hailstorm at
 * 3 mm/h is a storm).
 */
export async function weatherFor(
  db: SupabaseClient,
  zoneId: string | null,
): Promise<WeatherReport> {
  const rows = await db.rpc<Array<Record<string, unknown>>>('weather_now', { p_zone_id: zoneId });
  const row = Array.isArray(rows) ? rows[0] : undefined;
  return {
    condition: toCondition(row?.condition),
    stale: asBool(row?.stale),
    source: String(row?.source ?? 'default'),
    observedAt: (row?.observed_at as string | null | undefined) ?? null,
  };
}

/** Classify a raw provider reading, for the ingestion route. */
export function classifyReading(reading: WeatherReading, now: Date = new Date()) {
  return weatherFromReading(reading, now);
}

/**
 * Store a reading.
 *
 * The route validates the shape; this maps the fields and lets the database refuse
 * a nonsensical TTL. Two rules, and the second took a bug to find:
 *
 *   * **The condition is classified from the numbers, not copied from the
 *     provider's label.** A provider that writes `storm` at 2 mm/h still prices as
 *     rain, because rain-versus-storm is what decides 20% against 40%. The
 *     classification used here is `classifySky`, the clock-free half of
 *     `weatherFromReading`.
 *   * **A stale reading is stored as what it observed, not rewritten to `clear`.**
 *     An earlier version replaced a late reading with `clear` on the way in, which
 *     is a lie about the weather that happened — and unnecessary, because `0173`
 *     already excludes an expired reading from `weather_now`. Staleness is a
 *     property of the *read*, never of the record.
 */
export async function recordWeather(
  db: SupabaseClient,
  input: WeatherReading & { zoneId: string | null; ttlMinutes?: number },
): Promise<string> {
  const sky = classifySky(input);
  const rows = await db.rpc<string>('record_weather', {
    p_condition: sky.condition,
    p_rain_mm_per_hour: input.rainMmPerHour,
    p_temperature_c: input.temperatureC,
    p_observed_at: input.observedAt,
    p_zone_id: input.zoneId,
    p_source: 'provider',
    p_ttl_minutes: input.ttlMinutes ?? 30,
  });
  return String(rows ?? '');
}

/* ------------------------------------------------------------------------- */
/* Nudges                                                                     */
/* ------------------------------------------------------------------------- */

export interface NudgePlan {
  readonly nudges: readonly Nudge[];
  /** True when the customer's history could not be read, so the list is empty. */
  readonly degraded: boolean;
}

/**
 * At most three cards, one per kind — the same rule `0173`'s `nudge_plan` applies.
 *
 * The database does the grouping because it can see the customer's history in one
 * query; `planNudges` re-applies the cap so a caller that reads rows directly (the
 * Android client, which caches) still gets three. Applying the rule twice is
 * deliberate: the two implementations are tested against each other, and the cost
 * of the redundancy is one sort over at most five rows.
 */
export async function nudgePlan(db: SupabaseClient, uid: string): Promise<NudgePlan> {
  try {
    const rows = await db.rpc<Array<Record<string, unknown>>>('nudge_candidates', { p_uid: uid });
    const candidates = (Array.isArray(rows) ? rows : []).map((row) => ({
      kind: String(row.kind) as NudgeKind,
      score: asNumber(row.score, 0),
      storeId: (row.store_id as string | null | undefined) ?? null,
      orderId: (row.order_id as string | null | undefined) ?? null,
    }));
    const nudges = planNudges(candidates).slice(0, MAX_NUDGES);
    return { nudges, degraded: false };
  } catch {
    // A customer with no nudge cards is a customer with a clean screen; a customer
    // with an error banner because a ranking query failed is worse than both.
    return { nudges: [], degraded: true };
  }
}
