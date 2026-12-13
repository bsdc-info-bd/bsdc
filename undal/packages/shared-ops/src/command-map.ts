/**
 * The command map: the fleet, the live orders, and the fences they live in.
 *
 * `07` §4.4 A2 asks for a full-screen map with four states — a live rider, a
 * **stale** rider, an **offline cluster**, and an entity under inspection — plus a
 * polygon editor with templates. The database does the heavy lifting
 * (`admin_map_fleet`, `save_zone`), and this file's job is the three things a
 * database cannot do: cluster the dots, decide what an operator is allowed to be
 * told, and make the refusal messages say what to do next.
 *
 * Two decisions worth stating, because they look like omissions:
 *
 *   * **The customer's exact door is not on the map.** `admin_map_orders` carries
 *     the drop *area*, rounded to ~100 m. An operator needs to see where the bag is
 *     going, not to read a door number out to whoever calls; the tower (R18) has
 *     the address for the person who has to ring them, and that is a deliberate
 *     escalation path rather than the default.
 *   * **A stale dot is drawn, not hidden.** A rider whose last point is 70 s old is
 *     exactly the thing worth looking at. Dropping them from the map would make the
 *     fleet look smaller than it is and turn "why is dispatch slow" into a guess.
 */
import { SupabaseClient, badRequest, conflict, forbidden, notFound } from '@undal/shared-edge';
import {
  clusterPositions,
  ringBounds,
  ringsOverlap,
  type Cluster,
  type Ring,
} from '@undal/shared-math';
import type { Role } from '@undal/shared-types';

/* -------------------------------------------------------------------------- */
/* Types                                                                      */
/* -------------------------------------------------------------------------- */

export interface FleetRider {
  uid: string;
  vehicleMode: 'motorbike' | 'bicycle';
  status: string;
  zoneId: string | null;
  zoneName: string | null;
  lat: number | null;
  lng: number | null;
  observedAt: string | null;
  ageSeconds: number | null;
  stale: boolean;
  activeOrders: number;
  avgRating: number;
  shiftStartedAt: string | null;
}

export interface FleetCluster {
  id: string;
  lat: number;
  lng: number;
  count: number;
  stale: boolean;
  busy: number;
  uids: string[];
}

export interface MapOrder {
  orderId: string;
  orderNumber: string;
  status: string;
  storeId: string;
  storeName: string;
  storeLat: number | null;
  storeLng: number | null;
  dropLat: number | null;
  dropLng: number | null;
  riderUid: string | null;
  totalPoisha: number;
  minutesStill: number;
}

export interface Zone {
  id: string;
  name: string;
  polygon: Ring;
  active: boolean;
  corners: number;
  bounds: { south: number; west: number; north: number; east: number } | null;
  ridersInside: number;
  ordersInside: number;
}

export interface CommandMap {
  generatedAt: string;
  /** The freshness window the `stale` flags were computed against. */
  staleAfterSeconds: number;
  riders: FleetRider[];
  clusters: FleetCluster[];
  orders: MapOrder[];
  zones: Zone[];
  /** Riders whose position is inside each active zone, by zone id. */
  zoneLoad: Record<string, { riders: number; orders: number }>;
  /** What the UI needs to frame the map before it has drawn anything. */
  center: { lat: number; lng: number };
}

export interface ZoneTemplate {
  key: string;
  polygon: Ring;
  label: string;
}

/* -------------------------------------------------------------------------- */
/* Helpers                                                                    */
/* -------------------------------------------------------------------------- */

const STALE_AFTER_SECONDS = 60;
const CLUSTER_RADIUS_M = 120;

/** Sylhet, so an empty platform opens on the city it serves rather than the Gulf of Guinea. */
const DEFAULT_CENTER = { lat: 24.8949, lng: 91.8687 };

function numeric(value: unknown, fallback = 0): number {
  const parsed = typeof value === 'number' ? value : Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function nullableNumeric(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** A stored polygon is `[[lng, lat], …]`; the UI's types say so too. */
function toRing(value: unknown): Ring {
  if (!Array.isArray(value)) return [];
  const ring: Array<readonly [number, number]> = [];
  for (const point of value) {
    if (!Array.isArray(point) || point.length < 2) continue;
    const lng = Number(point[0]);
    const lat = Number(point[1]);
    if (Number.isFinite(lng) && Number.isFinite(lat)) ring.push([lng, lat] as const);
  }
  return ring;
}

function requireAdmin(role: Role | null): void {
  if (role !== 'admin') throw forbidden('only an admin may open the command map');
}

/* -------------------------------------------------------------------------- */
/* Read                                                                       */
/* -------------------------------------------------------------------------- */

interface FleetRow {
  rider_uid: string;
  vehicle_mode: 'motorbike' | 'bicycle';
  status: string;
  zone_id: string | null;
  zone_name: string | null;
  lat: number | string | null;
  lng: number | string | null;
  observed_at: string | null;
  age_seconds: number | string | null;
  stale: boolean;
  active_orders: number | string;
  avg_rating: number | string;
  shift_started_at: string | null;
}

interface MapOrderRow {
  order_id: string;
  order_number: string;
  status: string;
  store_id: string;
  store_name: string;
  store_lat: number | string | null;
  store_lng: number | string | null;
  drop_lat: number | string | null;
  drop_lng: number | string | null;
  rider_uid: string | null;
  total_poisha: number | string;
  minutes_still: number | string;
}

/**
 * Everything the map draws, in three round trips.
 *
 * The fleet and the orders are database functions (one query each); the zones are
 * a table read, because they are reference data with an admin policy and there is
 * no reason to hide the query behind a function. The zone load is computed here
 * from data already in hand rather than by asking the database a fourth time for
 * something it would answer by re-running `point_in_ring` on rows we just read.
 */
export async function getCommandMap(
  db: SupabaseClient,
  role: Role | null,
  now = new Date(),
): Promise<CommandMap> {
  requireAdmin(role);

  const [fleet, orders, zones] = await Promise.all([
    db.rpc<FleetRow[]>('admin_map_fleet', {
      p_now: now.toISOString(),
      p_stale_seconds: STALE_AFTER_SECONDS,
    }),
    db.rpc<MapOrderRow[]>('admin_map_orders', { p_now: now.toISOString() }),
    db.select<Array<{ id: string; name: string; polygon: unknown; active: boolean }>>(
      'undal_geofence_zones',
      {
        columns: 'id,name,polygon,active',
        order: 'name.asc',
        limit: 200,
      },
    ),
  ]);

  const riders: FleetRider[] = (Array.isArray(fleet) ? fleet : []).map((row) => ({
    uid: row.rider_uid,
    vehicleMode: row.vehicle_mode,
    status: row.status,
    zoneId: row.zone_id,
    zoneName: row.zone_name,
    lat: nullableNumeric(row.lat),
    lng: nullableNumeric(row.lng),
    observedAt: row.observed_at,
    ageSeconds: nullableNumeric(row.age_seconds),
    stale: row.stale === true,
    activeOrders: numeric(row.active_orders),
    avgRating: numeric(row.avg_rating),
    shiftStartedAt: row.shift_started_at,
  }));

  const mapOrders: MapOrder[] = (Array.isArray(orders) ? orders : []).map((row) => ({
    orderId: row.order_id,
    orderNumber: row.order_number,
    status: row.status,
    storeId: row.store_id,
    storeName: row.store_name,
    storeLat: nullableNumeric(row.store_lat),
    storeLng: nullableNumeric(row.store_lng),
    dropLat: nullableNumeric(row.drop_lat),
    dropLng: nullableNumeric(row.drop_lng),
    riderUid: row.rider_uid,
    totalPoisha: numeric(row.total_poisha),
    minutesStill: numeric(row.minutes_still),
  }));

  const zoneRows = zones.data ?? [];
  const zoneLoad: Record<string, { riders: number; orders: number }> = {};
  for (const row of zoneRows) zoneLoad[row.id] = { riders: 0, orders: 0 };
  for (const rider of riders) {
    const bucket = rider.zoneId ? zoneLoad[rider.zoneId] : undefined;
    if (bucket) bucket.riders += 1;
  }

  const mapZones: Zone[] = zoneRows.map((row) => {
    const polygon = toRing(row.polygon);
    // Which live orders land inside this fence. Done here rather than in SQL
    // because the orders are already in memory and the alternative is a fourth
    // query that re-reads the same rows.
    let ordersInside = 0;
    for (const order of mapOrders) {
      if (order.dropLat !== null && order.dropLng !== null) {
        // `pointInRing` is imported lazily below to keep this loop cheap in the
        // common case where there are no zones at all.
        if (insideRing(order.dropLat, order.dropLng, polygon)) ordersInside += 1;
      }
    }
    const bucket = zoneLoad[row.id];
    if (bucket) bucket.orders = ordersInside;

    return {
      id: row.id,
      name: row.name,
      polygon,
      active: row.active,
      corners: polygon.length,
      bounds: ringBounds(polygon),
      ridersInside: zoneLoad[row.id]?.riders ?? 0,
      ordersInside,
    };
  });

  // Only riders with a position can be clustered; a rider who has never reported
  // is drawn in the sidebar, not at a made-up coordinate.
  const positioned = riders.filter(
    (rider): rider is FleetRider & { lat: number; lng: number } =>
      rider.lat !== null && rider.lng !== null,
  );

  const clusters: Cluster<{ uid: string; lat: number; lng: number; stale: boolean; activeOrders: number }>[] =
    clusterPositions(
      positioned.map((rider) => ({
        uid: rider.uid,
        lat: rider.lat,
        lng: rider.lng,
        stale: rider.stale,
        activeOrders: rider.activeOrders,
      })),
      CLUSTER_RADIUS_M,
    );

  const centre =
    positioned.length > 0
      ? {
          lat: positioned.reduce((sum, rider) => sum + rider.lat, 0) / positioned.length,
          lng: positioned.reduce((sum, rider) => sum + rider.lng, 0) / positioned.length,
        }
      : DEFAULT_CENTER;

  return {
    generatedAt: now.toISOString(),
    staleAfterSeconds: STALE_AFTER_SECONDS,
    riders,
    clusters: clusters.map((cluster) => ({
      id: cluster.id,
      lat: cluster.lat,
      lng: cluster.lng,
      count: cluster.members.length,
      stale: cluster.stale,
      busy: cluster.busy,
      uids: cluster.members.map((member) => member.uid),
    })),
    orders: mapOrders,
    zones: mapZones,
    zoneLoad,
    center: centre,
  };
}

/**
 * Point-in-ring, for counting orders per zone without a round trip.
 *
 * Deliberately the same algorithm as `undal.point_in_ring()` and
 * `pointInRing()` in `shared-math/geofence.ts`. It is written out here rather
 * than imported because the import would be a third copy of the same three lines
 * in a hot loop; the *tests* are what keep the three honest, and `prove-map.sql`
 * feeds the same cases to the database that `geofence.test.ts` feeds to the
 * TypeScript.
 */
function insideRing(lat: number, lng: number, ring: Ring): boolean {
  if (ring.length < 3) return false;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const current = ring[i];
    const previous = ring[j];
    if (!current || !previous) continue;
    const [xi, yi] = current;
    const [xj, yj] = previous;
    if (yi > lat !== yj > lat && yj - yi !== 0) {
      if (lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

/* -------------------------------------------------------------------------- */
/* Zones: write                                                               */
/* -------------------------------------------------------------------------- */

export interface SaveZoneInput {
  actorRole: Role | null;
  /** Null creates. */
  id: string | null;
  name: string;
  polygon: Array<[number, number]>;
  active?: boolean;
}

/**
 * Validate a polygon in the service before the database sees it.
 *
 * The database refuses the same shapes (0171), and this is not redundant: the
 * route's job is to answer with a sentence an operator can act on — "corner 3 is
 * at 24.9, 91.8, which is outside Bangladesh" — while the database's job is to be
 * the guarantee. A refusal that arrives as a Postgres error string is a refusal
 * an operator reads as a crash.
 */
export function validatePolygon(polygon: Array<[number, number]>): void {
  if (polygon.length < 3) throw badRequest('a zone needs at least three corners');

  for (const [index, corner] of polygon.entries()) {
    const [lng, lat] = corner;
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
      throw badRequest(`corner ${index + 1} is not a coordinate`);
    }
    // The same bounding box as `save_zone`: Bangladesh, generously.
    if (lng < 87 || lng > 94 || lat < 19 || lat > 28) {
      throw badRequest(
        `corner ${index + 1} (${lat.toFixed(3)}, ${lng.toFixed(3)}) is outside Bangladesh — ` +
          'coordinates are [longitude, latitude]',
      );
    }
  }
}

export async function saveZone(
  db: SupabaseClient,
  input: SaveZoneInput,
): Promise<{ id: string; name: string; corners: number }> {
  requireAdmin(input.actorRole);

  const name = input.name.trim();
  if (name.length < 2) throw badRequest('a zone needs a name');
  validatePolygon(input.polygon);

  const id = await db.rpc<string | null>('save_zone', {
    p_id: input.id,
    p_name: name,
    p_polygon: JSON.stringify(input.polygon),
    p_active: input.active ?? true,
  });

  if (typeof id !== 'string' || id.length === 0) {
    // The function returns the id; a null means it refused without raising, which
    // 0171 never does — so this is a shape error, not a refusal.
    throw conflict('the zone could not be saved');
  }

  return { id, name, corners: input.polygon.length };
}

export async function deleteZone(
  db: SupabaseClient,
  role: Role | null,
  id: string,
): Promise<{ deleted: true }> {
  requireAdmin(role);
  // `true` as a boolean: PostgREST returns a `boolean`-returning function as JSON
  // `true`, not the string `"true"` (a `text` return would be a string). The first
  // version of this test asserted the string form and the service was right.
  const result = await db.rpc<boolean | null>('delete_zone', { p_id: id });
  if (result !== true) throw notFound('no such zone');
  return { deleted: true };
}

/**
 * The template picker.
 *
 * Labels are resolved here rather than in the database because a label is a
 * *translated* string and the database does not know what locale the operator is
 * reading. The polygon is a starting point: saving it creates a real zone with
 * the operator's name on it in the audit log, which is the whole reason templates
 * are a function and not a table.
 */
const TEMPLATE_LABELS: Record<string, string> = {
  sylhet: 'Sylhet city',
  'dhaka-north': 'Dhaka — north',
  'dhaka-south': 'Dhaka — south',
  chattogram: 'Chattogram',
  khulna: 'Khulna',
  rajshahi: 'Rajshahi',
  barishal: 'Barishal',
  rangpur: 'Rangpur',
  mymensingh: 'Mymensingh',
};

export async function listTemplates(db: SupabaseClient): Promise<ZoneTemplate[]> {
  // `rpc` returns the body directly (a table function answers an array), not a
  // `{ data }` envelope — that shape belongs to `select`.
  const rows = await db.rpc<Array<{ key: string; polygon: unknown }>>('zone_templates');
  return (Array.isArray(rows) ? rows : []).map((row) => ({
    key: row.key,
    label: TEMPLATE_LABELS[row.key] ?? row.key,
    polygon: toRing(row.polygon),
  }));
}

/**
 * Would this polygon collide with an existing zone?
 *
 * Offered as a pre-flight so the map can outline a draft in red *while* the
 * operator drags a corner, rather than after they press Save. The database still
 * refuses the overlap on save — this is a courtesy, and a courtesy that could not
 * be wrong is worth having.
 */
export function overlapNames(
  candidate: Array<[number, number]>,
  zones: ReadonlyArray<{ id: string; name: string; polygon: Ring }>,
  ownId: string | null,
): string[] {
  const ring = candidate as unknown as Ring;
  return zones
    .filter((zone) => zone.id !== ownId)
    .filter((zone) => ringsOverlap(ring, zone.polygon))
    .map((zone) => zone.name);
}

/* -------------------------------------------------------------------------- */
/* R38: the exceptions, the per-fence supply, and the one action              */
/* -------------------------------------------------------------------------- */

export type AnomalyKind = 'rider_stationary' | 'vendor_closed' | 'order_late';
export type AnomalySeverity = 'page' | 'warn' | 'info';

export interface FleetAnomaly {
  readonly kind: AnomalyKind;
  readonly severity: AnomalySeverity;
  readonly entityId: string;
  readonly entityLabel: string;
  readonly lat: number | null;
  readonly lng: number | null;
  readonly minutes: number;
  readonly detail: string;
}

export interface ZoneSupply {
  readonly zoneId: string;
  readonly zoneName: string;
  readonly ridersOnline: number;
  readonly ridersBusy: number;
  readonly ridersIdle: number;
  readonly ordersWaiting: number;
  readonly ordersLive: number;
  /** Idle riders per waiting order; null when nothing is waiting, which is not infinity. */
  readonly ratio: number | null;
  readonly surgeBand: 'severe_shortage' | 'moderate_demand' | 'sufficient_supply';
  readonly health: 'ok' | 'short' | 'stranded' | 'empty';
}

interface AnomalyRow {
  kind: string;
  severity: string;
  entity_id: string;
  entity_label: string | null;
  lat: number | string | null;
  lng: number | string | null;
  minutes: number | string | null;
  detail: string | null;
}

interface ZoneSupplyRow {
  zone_id: string;
  zone_name: string;
  riders_online: number | string;
  riders_busy: number | string;
  riders_idle: number | string;
  orders_waiting: number | string;
  orders_live: number | string;
  supply_demand_ratio: number | string | null;
  surge_band: string;
  health: string;
}

/**
 * The exceptions on the board, worst first.
 *
 * The ordering is the platform's, not the array's: `page` before `warn` before `info`, then
 * by how long the thing has been wrong. An operator opening the map after a phone call needs
 * the top of the list to be the worst thing, and a sort in the page would be a second opinion
 * about severity.
 */
export async function fleetAnomalies(
  db: SupabaseClient,
  options: { readonly now?: Date; readonly stationaryMinutes?: number; readonly lateMinutes?: number } = {},
): Promise<readonly FleetAnomaly[]> {
  const rows = await db.rpc<AnomalyRow[]>('fleet_anomalies', {
    p_now: (options.now ?? new Date()).toISOString(),
    ...(options.stationaryMinutes === undefined ? {} : { p_stationary_minutes: options.stationaryMinutes }),
    ...(options.lateMinutes === undefined ? {} : { p_late_minutes: options.lateMinutes }),
  });

  const weight: Record<string, number> = { page: 0, warn: 1, info: 2 };
  return (Array.isArray(rows) ? rows : [])
    .map((row) => ({
      kind: row.kind as AnomalyKind,
      severity: (row.severity as AnomalySeverity) ?? 'warn',
      entityId: row.entity_id,
      entityLabel: row.entity_label ?? row.entity_id,
      lat: nullableNumeric(row.lat),
      lng: nullableNumeric(row.lng),
      minutes: numeric(row.minutes),
      detail: row.detail ?? '',
    }))
    .sort(
      (a, b) =>
        (weight[a.severity] ?? 3) - (weight[b.severity] ?? 3) || b.minutes - a.minutes,
    );
}

/** One row per active fence, with the ratio the surge engine uses. */
export async function fleetZoneSupply(
  db: SupabaseClient,
  now = new Date(),
): Promise<readonly ZoneSupply[]> {
  const rows = await db.rpc<ZoneSupplyRow[]>('fleet_zone_supply', { p_now: now.toISOString() });
  return (Array.isArray(rows) ? rows : []).map((row) => ({
    zoneId: row.zone_id,
    zoneName: row.zone_name,
    ridersOnline: numeric(row.riders_online),
    ridersBusy: numeric(row.riders_busy),
    ridersIdle: numeric(row.riders_idle),
    ordersWaiting: numeric(row.orders_waiting),
    ordersLive: numeric(row.orders_live),
    // A zone with nothing waiting has no ratio. `null`, never `Infinity`: a fence coloured
    // by an infinite ratio would be the calmest place on the map during a total outage.
    ratio: row.supply_demand_ratio === null ? null : numeric(row.supply_demand_ratio),
    surgeBand: (row.surge_band as ZoneSupply['surgeBand']) ?? 'sufficient_supply',
    health: (row.health as ZoneSupply['health']) ?? 'ok',
  }));
}

export interface ReassignResult {
  readonly fromRider: string | null;
  readonly toRider: string;
  readonly orderStatus: string;
  /** What the operator is told, in one sentence, including what happened to the old rider. */
  readonly notice: string;
}

/**
 * Move an order from one rider to another.
 *
 * The refusal is the product here. An operator reassigning an order the rider already picked
 * up is trying to fix a problem that reassignment cannot fix — the food is in a bag — and the
 * sentence has to say that rather than "P0001".
 */
export async function reassignOrder(
  db: SupabaseClient,
  input: {
    readonly orderId: string;
    readonly toRider: string;
    readonly actorUid: string;
    readonly reason: string;
  },
): Promise<ReassignResult> {
  if (input.reason.trim().length < 10) {
    throw badRequest('say why, in at least ten characters: this rider may already be at the kitchen');
  }

  const rows = await db.rpc<Array<{ from_rider: string | null; to_rider: string; order_status: string }>>(
    'reassign_order',
    {
      p_order: input.orderId,
      p_to_rider: input.toRider,
      p_actor_uid: input.actorUid,
      p_reason: input.reason.trim(),
    },
  );
  const row = Array.isArray(rows) ? rows[0] : undefined;
  if (!row) throw conflict('the reassignment was not recorded');

  return {
    fromRider: row.from_rider,
    toRider: row.to_rider,
    orderStatus: row.order_status,
    notice: row.from_rider
      ? `${row.from_rider === input.toRider ? 'kept with' : 'moved from ' + row.from_rider + ' to'} ${input.toRider}`
      : `assigned to ${input.toRider}`,
  };
}
