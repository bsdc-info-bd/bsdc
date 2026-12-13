/**
 * The zone pricing matrix, for the admin screen — Response 36.
 *
 * `0180` made the fare a table: one cell per (zone, vehicle), with a nullable zone for the
 * platform default. This module is the operator's side of it, and it exists as its own file
 * because it is the **only** place in the Worker that writes a number a customer is charged
 * for delivery. The pricing screen's other half (`admin-ops-desk.ts`) writes the fee,
 * commission and tax settings; keeping the two apart means the review of "what can change a
 * delivery fee" is one file with one function in it.
 *
 * Three rules, each learned from a real failure mode:
 *
 *   1. **Read, never derive.** The numbers come from `undal.fare_rules()` or from the table;
 *      nothing here recomputes a fare. A Worker that re-derived the matrix would be a second
 *      implementation of a rule the database already enforces.
 *   2. **Show the source.** Every cell says `zone`, `default` or `constant`, because an
 *      operator editing an inherited number must know they are about to create an override.
 *   3. **Preview before saving.** "What does this do to a ৳450 order" is the only question
 *      an operator actually asks, and answering it after the fact is answering it too late.
 */
import { badRequest, forbidden, notFound, type SupabaseClient } from '@undal/shared-edge';
import type { Role } from '@undal/shared-types';

/** One row of the matrix as the panel shows it. */
export interface FareCell {
  readonly zoneId: string | null;
  readonly zoneName: string | null;
  readonly vehicle: 'motorbike' | 'bicycle';
  readonly baseFareBdt: number;
  readonly poishaPerKm: number;
  readonly surgeCap: number;
  readonly rainPremiumRate: number;
  readonly stormPremiumRate: number;
  readonly trafficBlockPoisha: number;
  readonly active: boolean;
  /** `zone` when this cell is an override, `default` for the platform row. */
  readonly source: 'zone' | 'default';
  readonly updatedAt: string | null;
  readonly updatedBy: string;
}

interface MatrixRow {
  zone_id: string | null;
  vehicle: string;
  base_fare_bdt: number | string;
  poisha_per_km: number | string;
  surge_cap: number | string;
  rain_premium_rate: number | string;
  storm_premium_rate: number | string;
  traffic_block_poisha: number | string;
  active: boolean;
  updated_at: string | null;
  updated_by: string | null;
}

const CELL_COLUMNS =
  'zone_id,vehicle,base_fare_bdt,poisha_per_km,surge_cap,rain_premium_rate,' +
  'storm_premium_rate,traffic_block_poisha,active,updated_at,updated_by';

/** PostgREST returns every `numeric` as a string; the coercion is not optional. */
const num = (value: unknown, fallback = 0): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

/**
 * Every cell, defaults first, with the zone names attached.
 *
 * Two reads rather than a join: the matrix is tiny (one row per zone per vehicle — dozens,
 * not thousands) and an embedded join on a nullable foreign key is the shape that produces
 * a `null` zone name for the default row and a `zone_id` the panel cannot label.
 */
export async function listFareMatrix(db: SupabaseClient): Promise<FareCell[]> {
  const [{ data: cells }, { data: zones }] = await Promise.all([
    db.select<MatrixRow[]>('undal_fare_matrix', {
      columns: CELL_COLUMNS,
      order: 'zone_id.asc.nullsfirst,vehicle.asc',
      limit: 500,
    }),
    db.select<Array<{ id: string; name: string }>>('undal_geofence_zones', {
      columns: 'id,name',
      limit: 500,
    }),
  ]);

  const names = new Map((zones ?? []).map((zone) => [zone.id, zone.name]));
  return (cells ?? []).map((row) => ({
    zoneId: row.zone_id,
    zoneName: row.zone_id === null ? null : (names.get(row.zone_id) ?? null),
    vehicle: row.vehicle === 'bicycle' ? 'bicycle' : 'motorbike',
    baseFareBdt: num(row.base_fare_bdt),
    poishaPerKm: Math.round(num(row.poisha_per_km)),
    surgeCap: num(row.surge_cap, 2.2),
    rainPremiumRate: num(row.rain_premium_rate, 0.2),
    stormPremiumRate: num(row.storm_premium_rate, 0.4),
    trafficBlockPoisha: Math.round(num(row.traffic_block_poisha, 800)),
    active: row.active,
    source: row.zone_id === null ? 'default' : 'zone',
    updatedAt: row.updated_at,
    updatedBy: row.updated_by ?? '',
  }));
}

export interface SaveFareCellInput {
  readonly zoneId: string | null;
  readonly vehicle: 'motorbike' | 'bicycle';
  readonly baseFareBdt: number;
  readonly poishaPerKm: number;
  readonly surgeCap: number;
  readonly rainPremiumRate?: number;
  readonly stormPremiumRate?: number;
  readonly trafficBlockPoisha?: number;
  readonly active?: boolean;
}

/**
 * Save one cell.
 *
 * The validation here is deliberately shallow: the database is the authority (`0180`'s
 * column checks and the below-default refusal), and a Worker that duplicated them would be
 * a second set of rules that can drift. What this function adds is the messages — a 23514
 * from a CHECK constraint says nothing a screen can show — and the role check, which must
 * happen before the round trip so a non-admin gets a 403 rather than a database error.
 */
export async function saveFareCell(
  db: SupabaseClient,
  role: Role,
  input: SaveFareCellInput,
): Promise<{ id: string; before: Record<string, unknown>; after: Record<string, unknown> }> {
  if (role !== 'admin') throw forbidden('only an admin may change the fare matrix');
  if (input.vehicle !== 'motorbike' && input.vehicle !== 'bicycle') {
    throw badRequest('a fare cell is for a motorbike or a bicycle');
  }
  if (!Number.isFinite(input.baseFareBdt) || input.baseFareBdt <= 0) {
    throw badRequest('a base fare must be more than zero');
  }
  if (!Number.isInteger(input.poishaPerKm) || input.poishaPerKm <= 0) {
    throw badRequest('a per-kilometre rate must be a whole number of poisha, above zero');
  }
  // The one message worth writing by hand: 1.0× is a legitimate "surge off" and 3.0× is
  // the ceiling, so the sentence names the range rather than saying "invalid".
  if (!Number.isFinite(input.surgeCap) || input.surgeCap < 1 || input.surgeCap > 3) {
    throw badRequest('a surge ceiling is between 1.00 (off) and 3.00 times');
  }

  const result = await db.rpc<{
    id: string;
    before: Record<string, unknown>;
    after: Record<string, unknown>;
  }>('save_fare_matrix', {
    p_zone: input.zoneId,
    p_vehicle: input.vehicle,
    p_base_fare_bdt: input.baseFareBdt,
    p_poisha_per_km: input.poishaPerKm,
    p_surge_cap: input.surgeCap,
    p_rain_premium_rate: input.rainPremiumRate ?? 0.2,
    p_storm_premium_rate: input.stormPremiumRate ?? 0.4,
    p_traffic_block_poisha: input.trafficBlockPoisha ?? 800,
    p_active: input.active ?? true,
  });

  if (!result || typeof result !== 'object' || !('after' in result)) {
    // `save_fare_matrix` raises for every refusal it knows about, so reaching here means
    // the function is missing or a branch is mid-migration. A 503-ish conflict is honest;
    // a silent success would tell the operator their number was saved.
    throw notFound('the fare matrix could not be saved — is migration 0180 applied?');
  }
  return { id: String(result.id), before: result.before ?? {}, after: result.after ?? {} };
}

/** What a proposed cell would charge on the sample trips the panel shows. */
export async function previewFareCell(
  db: SupabaseClient,
  input: { baseFareBdt: number; poishaPerKm: number; surgeCap: number },
): Promise<Record<string, unknown>> {
  const preview = await db.rpc<Record<string, unknown>>('fare_matrix_preview', {
    p_base_fare_bdt: input.baseFareBdt,
    p_poisha_per_km: input.poishaPerKm,
    p_surge_cap: input.surgeCap,
  });
  return preview ?? { trips: [], surgeCap: input.surgeCap };
}

/** The numbers a store's quote would use right now — the panel's "what is live" line. */
export async function resolvedFare(
  db: SupabaseClient,
  zoneId: string | null,
  vehicle: 'motorbike' | 'bicycle' = 'motorbike',
): Promise<{
  baseFareBdt: number;
  poishaPerKm: number;
  surgeCap: number;
  rainPremiumRate: number;
  stormPremiumRate: number;
  trafficBlockPoisha: number;
  source: string;
}> {
  const rows = await db.rpc<Array<Record<string, unknown>>>('fare_rules', {
    p_zone: zoneId,
    p_vehicle: vehicle,
  });
  const row = (Array.isArray(rows) ? rows[0] : undefined) ?? {};
  return {
    baseFareBdt: num(row.base_fare_bdt, 20),
    poishaPerKm: Math.round(num(row.poisha_per_km, vehicle === 'bicycle' ? 800 : 1200)),
    surgeCap: num(row.surge_cap, 2.2),
    rainPremiumRate: num(row.rain_premium_rate, 0.2),
    stormPremiumRate: num(row.storm_premium_rate, 0.4),
    trafficBlockPoisha: Math.round(num(row.traffic_block_poisha, 800)),
    source: String(row.source ?? 'constant'),
  };
}
