/**
 * Addresses and the delivery-area check.
 *
 * A customer's address is not just a label: it decides whether Undal can serve
 * them at all, and the answer has to be honest *before* they pay. So this module
 * owns two things the checkout depends on later —
 *
 *   * `isInsideAnyZone`, a point-in-polygon test that runs in the Worker (the
 *     geofence list is small, cached per request, and a round-trip to Postgres
 *     for each is worse than doing the arithmetic here);
 *   * the one-default invariant, enforced by a partial unique index in the
 *     database and by an explicit demotion here, so the caller never sees a
 *     unique-violation.
 */
import { badRequest, conflict, type SupabaseClient } from '@undal/shared-edge';
import type { Address } from '@undal/shared-types';

export interface AddressRow {
  id: string;
  uid: string;
  label: 'home' | 'work' | 'other';
  nickname: string;
  address: string;
  lat: number;
  lng: number;
  source: 'search' | 'gps' | 'pin';
  is_default: boolean;
  created_at: string;
}

const COLUMNS = 'id,uid,label,nickname,address,lat,lng,source,is_default,created_at';

export function toAddress(row: AddressRow): Address {
  return {
    id: row.id,
    source: row.source,
    address: row.address,
    lat: row.lat,
    lng: row.lng,
    label: row.label,
    isDefault: row.is_default,
  } as Address;
}

export async function listAddresses(db: SupabaseClient, uid: string): Promise<Address[]> {
  const { data } = await db.select<AddressRow[]>('undal_addresses', {
    columns: COLUMNS,
    filter: { uid: `eq.${uid}` },
    order: 'is_default.desc,created_at.desc',
    limit: 25,
  });
  return data.map(toAddress);
}

export async function defaultAddress(db: SupabaseClient, uid: string): Promise<AddressRow | null> {
  const { data } = await db.select<AddressRow[]>('undal_addresses', {
    columns: COLUMNS,
    filter: { uid: `eq.${uid}`, is_default: 'eq.true' },
    limit: 1,
  });
  return data[0] ?? null;
}

export interface AddressInput {
  readonly label: 'home' | 'work' | 'other';
  readonly nickname?: string;
  readonly address: string;
  readonly lat: number;
  readonly lng: number;
  readonly source: 'search' | 'gps' | 'pin';
  readonly isDefault: boolean;
}

/**
 * Add an address.
 *
 * The first address is always the default — a customer with one address who has
 * to separately mark it default is a customer who reaches checkout with no
 * address selected.
 */
export async function addAddress(
  db: SupabaseClient,
  uid: string,
  input: AddressInput,
): Promise<Address> {
  const existing = await listAddresses(db, uid);
  const makeDefault = input.isDefault || existing.length === 0;

  if (existing.length >= 25) throw badRequest('an account may keep at most 25 addresses');

  if (makeDefault && existing.length > 0) {
    // Demote first: the partial unique index refuses two defaults, and the
    // caller should not have to know that.
    await db.update(
      'undal_addresses',
      { is_default: false },
      { uid: `eq.${uid}`, is_default: 'eq.true' },
    );
  }

  const inserted = await db.insert<AddressRow[]>('undal_addresses', {
    uid,
    label: input.label,
    nickname: (input.nickname ?? '').slice(0, 40),
    address: input.address.trim(),
    lat: input.lat,
    lng: input.lng,
    source: input.source,
    is_default: makeDefault,
  });

  const row = inserted[0];
  if (!row) throw conflict('the address could not be saved');
  return toAddress(row);
}

export async function removeAddress(db: SupabaseClient, uid: string, addressId: string): Promise<void> {
  const { data } = await db.select<AddressRow[]>('undal_addresses', {
    columns: COLUMNS,
    filter: { id: `eq.${addressId}`, uid: `eq.${uid}` },
    limit: 1,
  });

  const target = data[0];
  if (!target) throw conflict('no such address on this account');

  await db.delete('undal_addresses', { id: `eq.${addressId}`, uid: `eq.${uid}` });

  // Removing the default promotes the most recently used remaining address,
  // rather than leaving the account with addresses and no default.
  if (target.is_default) {
    const { data: rest } = await db.select<AddressRow[]>('undal_addresses', {
      columns: 'id',
      filter: { uid: `eq.${uid}` },
      order: 'created_at.desc',
      limit: 1,
    });
    const next = rest[0];
    if (next) {
      await db.update('undal_addresses', { is_default: true }, { id: `eq.${next.id}` });
    }
  }
}

export async function makeDefault(db: SupabaseClient, uid: string, addressId: string): Promise<void> {
  const { data } = await db.select<AddressRow[]>('undal_addresses', {
    columns: 'id',
    filter: { id: `eq.${addressId}`, uid: `eq.${uid}` },
    limit: 1,
  });
  if (data.length === 0) throw conflict('no such address on this account');

  await db.update('undal_addresses', { is_default: false }, { uid: `eq.${uid}`, is_default: 'eq.true' });
  await db.update('undal_addresses', { is_default: true }, { id: `eq.${addressId}`, uid: `eq.${uid}` });
}

/* ------------------------------- geofences -------------------------------- */

export interface Zone {
  readonly id: string;
  readonly name: string;
  readonly polygon: ReadonlyArray<{ lat: number; lng: number }>;
}

/** Load the active delivery polygons. Small, and cached by the caller per request. */
export async function loadZones(db: SupabaseClient): Promise<Zone[]> {
  const { data } = await db.select<Array<{ id: string; name: string; polygon: unknown }>>(
    'undal_geofence_zones',
    { columns: 'id,name,polygon', filter: { active: 'eq.true' }, limit: 200 },
  );

  return data.map((row) => ({
    id: row.id,
    name: row.name,
    polygon: parsePolygon(row.polygon),
  }));
}

/** Coerce whatever JSONB holds into a polygon, discarding malformed vertices. */
export function parsePolygon(value: unknown): Array<{ lat: number; lng: number }> {
  if (!Array.isArray(value)) return [];
  const points: Array<{ lat: number; lng: number }> = [];
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) continue;
    const candidate = entry as { lat?: unknown; lng?: unknown };
    if (typeof candidate.lat !== 'number' || typeof candidate.lng !== 'number') continue;
    if (candidate.lat < -90 || candidate.lat > 90) continue;
    if (candidate.lng < -180 || candidate.lng > 180) continue;
    points.push({ lat: candidate.lat, lng: candidate.lng });
  }
  return points;
}

/**
 * Ray casting: is (lat, lng) inside this polygon?
 *
 * Written out rather than pulled from a library because it is twelve lines and
 * because a dependency here would be the only runtime dependency in the Worker
 * that is not zod or jose. A polygon with fewer than three vertices is not a
 * polygon and returns false — an empty or broken zone must never mean "serve
 * everyone".
 */
export function pointInPolygon(
  point: { lat: number; lng: number },
  polygon: ReadonlyArray<{ lat: number; lng: number }>,
): boolean {
  if (polygon.length < 3) return false;

  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i];
    const b = polygon[j];
    if (!a || !b) continue;

    const straddles = a.lat > point.lat !== b.lat > point.lat;
    if (!straddles) continue;

    const crossingLng = ((b.lng - a.lng) * (point.lat - a.lat)) / (b.lat - a.lat) + a.lng;
    if (point.lng < crossingLng) inside = !inside;
  }
  return inside;
}

export function isInsideAnyZone(
  point: { lat: number; lng: number },
  zones: readonly Zone[],
): boolean {
  return zones.some((zone) => pointInPolygon(point, zone.polygon));
}

/**
 * The serviceability answer the customer app shows before checkout.
 *
 * `false` is not an error: an address outside every zone is a normal thing that
 * happens when someone hears about Undal from a cousin in another district.
 */
export function serviceability(
  point: { lat: number; lng: number },
  zones: readonly Zone[],
): { serviceable: boolean; zoneName: string | null } {
  const zone = zones.find((candidate) => pointInPolygon(point, candidate.polygon));
  return { serviceable: zone !== undefined, zoneName: zone?.name ?? null };
}
