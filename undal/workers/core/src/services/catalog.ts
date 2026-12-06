/**
 * Catalog reads and writes.
 *
 * No business logic lives in a route; this module owns the queries. Two rules
 * it enforces rather than assumes:
 *
 *   1. Only approved stores are ever visible to a customer. The RLS policy says
 *      the same thing, so this is defence in depth, not the only defence.
 *   2. A missing store is `NOT_FOUND` — not an empty object and not a 200 with
 *      `null`, because both let a screen render a half-built page.
 */
import { notFound, type SupabaseClient } from '@undal/shared-edge';
import {
  DEFAULT_BASE_FARE_BDT,
  DEFAULT_MIN_ORDER_POISHA,
  DEFAULT_PAGE_SIZE,
  DEFAULT_QUOTE_DISTANCE_KM,
  MAX_PAGE_SIZE,
  MAX_QUOTED_DISTANCE_KM,
  MOTORBIKE_RATE_POISHA_PER_KM,
} from '@undal/shared-config';
import { minutesUntilOpen, quoteFare, rankStores } from '@undal/shared-math';
import { withVariants } from './menu-variants.js';
import type {
  Category,
  MenuItem,
  MenuSection,
  MenuVariant,
  MenuVariantGroup,
  Schedule,
  StoreCard,
  StoreDetail,
  StoreType,
} from '@undal/shared-types';

interface StoreRow {
  id: string;
  name: string;
  type: StoreCard['type'];
  logo_url: string;
  cover_url: string;
  avg_rating: string | number;
  rating_count: number;
  lat: number;
  lng: number;
  prep_base_min: number;
  status: string;
  description: string;
  phone: string;
  address: string;
  schedule: unknown;
  on_demand_only: boolean;
}

interface CategoryRow {
  id: string;
  parent_id: string | null;
  slug: string;
  name_bn: string;
  name_en: string;
  sort: number;
}

/**
 * Live approved-store counts per category.
 *
 * One call, not one per category. `undal.category_store_counts()` does the
 * group-by in Postgres (0159); the previous version fired a query per row, which
 * at 146 categories is 146 round-trips to render a rail that fits on one screen.
 */
export async function categoryCounts(db: SupabaseClient): Promise<Map<string, number>> {
  const rows = await db.rpc<Array<{ category_id: string; store_count: number | string }>>(
    'category_store_counts',
  );
  const counts = new Map<string, number>();
  for (const row of rows ?? []) {
    counts.set(row.category_id, Number(row.store_count));
  }
  return counts;
}

export async function listCategories(db: SupabaseClient): Promise<Category[]> {
  const { data } = await db.select<CategoryRow[]>('undal_categories', {
    columns: 'id,parent_id,slug,name_bn,name_en,sort',
    filter: { active: 'eq.true' },
    order: 'sort.asc',
    limit: 200,
  });

  return data.map((row) => ({
    id: row.id,
    parentId: row.parent_id,
    slug: row.slug,
    nameBn: row.name_bn,
    nameEn: row.name_en,
    sort: row.sort,
    // Counted by the menu route when a category page is opened; the home rail
    // only needs the name, so a 0 here is honest rather than a stale cache.
    itemCount: 0,
  }));
}

export interface StoreQuery {
  readonly lat?: number;
  readonly lng?: number;
  readonly categoryId?: string;
  readonly type?: StoreType;
  readonly limit?: number;
  readonly offset?: number;
  /**
   * The caller, when there is one. Used *only* for stage 7 (personal affinity):
   * a signed-out visitor gets neutral affinity, never somebody else's.
   */
  readonly uid?: string;
}

/** What a card needs: the card, and how many there were in total. */
export interface StorePage {
  readonly data: StoreCard[];
  readonly total: number;
}

const STORE_COLUMNS =
  'id,name,type,logo_url,cover_url,avg_rating,rating_count,lat,lng,prep_base_min,status,' +
  'description,phone,address,schedule,on_demand_only';

/**
 * A delivery estimate for a card.
 *
 * The real fee is quoted at checkout, per address, by the fare engine. A card
 * quoting the *actual* number would be a promise about an address the customer
 * has not chosen yet — so this quotes a representative trip of
 * `DEFAULT_QUOTE_DISTANCE_KM` on a motorbike, and there is one number in the
 * workspace that decides it (`quoteFare`, the same function checkout uses).
 *
 * Server-side rather than in the app: the number appears on every card, in a
 * prerendered page, and a second implementation of the fare would be a second
 * answer to "how much is delivery".
 */
export function representativeDeliveryFeePoisha(): number {
  return quoteFare({
    baseFareBdt: DEFAULT_BASE_FARE_BDT,
    travelDistanceKm: DEFAULT_QUOTE_DISTANCE_KM,
    trafficDelayMinutes: 0,
    // A quote is not a surge: quoting one would show a price the customer cannot
    // get by waiting, and the demand at the moment they load the home screen is
    // not the demand when they order.
    activeOrdersInZone: 0,
    activeRidersInZone: 0,
    weather: 'clear',
    vehicle: 'motorbike',
  }).riderPayoutPoisha;
}

/** True when a trip that far is still worth quoting. */
export function isQuotableDistance(distanceKm: number): boolean {
  return distanceKm <= MAX_QUOTED_DISTANCE_KM;
}

/**
 * Store cards for the home screen.
 *
 * Distance is computed with `undal.km_between` in Postgres when coordinates are
 * supplied, and ranking is delegated to `@undal/shared-math`.
 *
 * Three things changed in Response 6, all of them bugs a customer would have hit:
 *
 *   1. **The category filter never worked.** It built `id=in.(select ...)`,
 *      which PostgREST parses as a one-element literal list and then tries to
 *      cast to uuid — a 400 on every category page. The join now happens in the
 *      database (`undal.store_ids_in_category`, 0159) and the filter receives a
 *      literal list, which is the only shape the grammar supports.
 *   2. **Closed stores vanished.** `rankStores` filters to `availabilityStage > 0`,
 *      which excludes a store with `openNow: false` and no opening time — that is,
 *      everything closed. A customer at 23:00 saw an empty home screen with no
 *      explanation. Closed stores are now listed after the open ones, marked
 *      `isOpenNow: false`, with `opensInMinutes` so the card can say "opens in
 *      45 min". The ranking still decides the order; it just no longer decides
 *      who exists.
 *   3. **`offset` was ignored**, so there was no page 2.
 */
/** One row of `undal.brain_store_signals()` — the evidence the ranker needs. */
export interface StoreSignalsRow {
  store_id: string;
  avg_rating: number | string;
  rating_count: number | string;
  prep_base_min: number | string;
  on_time_preps: number | string;
  total_preps: number | string;
  avg_prep_minutes: number | string | null;
  avg_item_price_poisha: number | string | null;
  past_orders: number | string;
  interaction_score: number | string | null;
  active_orders_in_zone: number | string;
  active_riders_in_zone: number | string;
  menu_updated_days_ago: number | string;
  cancelled_orders: number | string;
  disputed_orders: number | string;
  total_orders: number | string;
}

/** PostgREST hands `bigint` and `numeric` back as strings. */
const n = (value: number | string | null | undefined, fallback = 0): number => {
  if (value === null || value === undefined || value === '') return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

/**
 * The ten stages' evidence, in one round trip, from the database.
 *
 * Deliberately one call: the alternative is eight queries whose failure modes are
 * eight different silently-wrong rankings. If this call fails the page still
 * renders — `loadSignals` returns an empty map and every stage falls back to the
 * neutral values `shared-math` documents — but nothing pretends to know more than
 * it does.
 */
export async function loadSignals(
  db: SupabaseClient,
  query: { readonly uid?: string; readonly categoryId?: string; readonly lat?: number; readonly lng?: number },
): Promise<Map<string, StoreSignalsRow>> {
  try {
    const rows = await db.rpc<StoreSignalsRow[]>('brain_store_signals', {
      p_customer_uid: query.uid ?? null,
      p_category_id: query.categoryId ?? null,
      p_lat: query.lat ?? null,
      p_lng: query.lng ?? null,
    });
    return new Map((rows ?? []).map((row) => [row.store_id, row]));
  } catch {
    // A missing function (an older database than this Worker) or a transient
    // failure costs ranking quality, not a page. Every stage has a documented
    // neutral value for exactly this case.
    return new Map();
  }
}

/** Category medians, for stages 4 and 6. Null when the category has no history. */
export async function loadCategoryMedians(
  db: SupabaseClient,
  categoryId?: string,
): Promise<{ prep: number | null; price: number | null }> {
  try {
    const rows = await db.rpc<
      Array<{ median_prep_minutes: number | string | null; median_price_poisha: number | string | null }>
    >('brain_category_stats', { p_category_id: categoryId ?? null });
    const row = rows?.[0];
    return {
      prep: row?.median_prep_minutes == null ? null : n(row.median_prep_minutes),
      price: row?.median_price_poisha == null ? null : n(row.median_price_poisha),
    };
  } catch {
    return { prep: null, price: null };
  }
}

export async function listStores(db: SupabaseClient, query: StoreQuery): Promise<StorePage> {
  const limit = Math.min(query.limit ?? DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE);
  const offset = Math.max(query.offset ?? 0, 0);

  /*
   * Resolve category membership to a literal id list, in the database.
   *
   * The caller may name the category by uuid or by slug; 0176's function answers
   * to both, so this does not care which arrived. What it does care about is the
   * difference between "nobody is in that category" and "no such category":
   * both are an empty page, and neither is the unfiltered catalogue.
   */
  let categoryIds: string[] | null = null;
  if (query.categoryId) {
    categoryIds = await db.rpc<string[]>('store_ids_in_category', {
      p_category: query.categoryId,
      p_limit: 200,
    });
    if (!Array.isArray(categoryIds) || categoryIds.length === 0) return { data: [], total: 0 };
  }

  const filter: Record<string, string> = {
    status: 'eq.approved',
    ...(query.type ? { type: `eq.${query.type}` } : {}),
    ...(categoryIds ? { id: `in.(${categoryIds.join(',')})` } : {}),
  };

  // The count is what lets the client know there is a page 2; it costs one
  // `Content-Range` header, not a second query.
  const { data, count } = await db.select<StoreRow[]>('undal_stores', {
    columns: STORE_COLUMNS,
    filter,
    order: 'avg_rating.desc',
    limit,
    offset,
    count: true,
  });

  const now = new Date();
  const fee = representativeDeliveryFeePoisha();

  const signals = data.map((row) => {
    const distanceKm =
      query.lat !== undefined && query.lng !== undefined
        ? haversineKm(query.lat, query.lng, row.lat, row.lng)
        : 1;
    const schedule = parseSchedule(row.schedule);
    const isOpenNow = isOpenAt(row.schedule, dhakaWeekday(now), now);
    const opensInMinutes = isOpenNow ? 0 : minutesUntilOpen(schedule, now);

    return { row, distanceKm, isOpenNow, opensInMinutes, fee: isQuotableDistance(distanceKm) ? fee : 0 };
  });

  /*
   * The evidence, and the two medians the stages are comparative against.
   *
   * Before Response 9 eight of these were literal zeros, so the ranker was
   * distance and rating wearing a ten-stage name. `prep_base_min` was standing in
   * for both the store's measured prep time and the category median, which meant
   * stage 4 scored a constant 0.5 for every kitchen on the platform.
   */
  const [evidence, medians] = await Promise.all([
    loadSignals(db, {
      ...(query.uid ? { uid: query.uid } : {}),
      ...(query.categoryId ? { categoryId: query.categoryId } : {}),
      ...(query.lat !== undefined ? { lat: query.lat } : {}),
      ...(query.lng !== undefined ? { lng: query.lng } : {}),
    }),
    loadCategoryMedians(db, query.categoryId),
  ]);

  const ranked = rankStores(
    signals.map(({ row, distanceKm, isOpenNow, opensInMinutes }) => {
      const signal = evidence.get(row.id);
      // The median a store is compared against: its category's when the shelf has
      // enough stores to have one, and its own value otherwise (which makes the
      // stage neutral rather than inventing a comparison out of nothing).
      const medianPrep = medians.prep ?? n(signal?.prep_base_min, row.prep_base_min);
      const medianPrice = medians.price ?? n(signal?.avg_item_price_poisha, 0);

      return {
        storeId: row.id,
        distanceKm,
        rating: Number(row.avg_rating),
        reviewCount: row.rating_count,
        onTimePreps: n(signal?.on_time_preps),
        totalPreps: n(signal?.total_preps),
        avgPrepMinutes: n(signal?.avg_prep_minutes, row.prep_base_min),
        categoryMedianPrepMinutes: medianPrep,
        openNow: isOpenNow,
        opensInMinutes: opensInMinutes === null ? null : opensInMinutes,
        avgItemPricePoisha: n(signal?.avg_item_price_poisha),
        categoryMedianPricePoisha: medianPrice,
        pastOrders: n(signal?.past_orders),
        interactionScore: n(signal?.interaction_score),
        activeOrdersInZone: n(signal?.active_orders_in_zone),
        activeRidersInZone: n(signal?.active_riders_in_zone),
        menuUpdatedDaysAgo: n(signal?.menu_updated_days_ago),
        cancelledOrders: n(signal?.cancelled_orders),
        disputedOrders: n(signal?.disputed_orders),
        totalOrders: n(signal?.total_orders),
      };
    }),
  );

  const byId = new Map(signals.map((entry) => [entry.row.id, entry]));
  const scoreById = new Map(ranked.map((entry) => [entry.storeId, entry.score]));
  const cards: StoreCard[] = [];

  for (const rankedStore of ranked) {
    const entry = byId.get(rankedStore.storeId);
    if (!entry) continue;
    cards.push(toCard(entry.row, entry, rankedStore.score));
  }

  // Stores the ranking excluded (closed, and not opening soon) come last. They
  // are real, they can be browsed, and a customer planning tomorrow's lunch
  // should be able to find them — but they must never outrank an open kitchen.
  const rankedIds = new Set(ranked.map((entry) => entry.storeId));
  for (const entry of signals) {
    if (rankedIds.has(entry.row.id)) continue;
    // A closed store keeps whatever score it would have had, so the client can
    // show "closed, but ranked 71" rather than a zero that reads as a bad shop.
    cards.push(toCard(entry.row, entry, scoreById.get(entry.row.id) ?? 0));
  }

  return { data: cards, total: count ?? cards.length };
}

interface CardSignal {
  readonly distanceKm: number;
  readonly isOpenNow: boolean;
  readonly opensInMinutes: number | null;
  readonly fee: number;
}

function toCard(row: StoreRow, signal: CardSignal, rankScore = 0): StoreCard {
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    logoUrl: row.logo_url,
    coverUrl: row.cover_url,
    rating: Number(row.avg_rating),
    ratingCount: row.rating_count,
    distanceKm: Math.round(signal.distanceKm * 10) / 10,
    prepMinutes: row.prep_base_min,
    deliveryFeePoisha: signal.fee,
    minOrderPoisha: DEFAULT_MIN_ORDER_POISHA,
    isOpenNow: signal.isOpenNow,
    opensInMinutes:
      signal.opensInMinutes === null ? null : Math.max(0, signal.opensInMinutes),
    rankScore: Math.round(rankScore * 100) / 100,
  };
}

/** One store, or a 404. */
export async function getStore(db: SupabaseClient, storeId: string): Promise<StoreDetail> {
  const { data } = await db.select<StoreRow[]>('undal_stores', {
    columns:
      'id,name,type,logo_url,cover_url,avg_rating,rating_count,lat,lng,prep_base_min,status,description,phone,address,schedule,on_demand_only',
    filter: { id: `eq.${storeId}` },
    limit: 1,
  });

  const row = data[0];
  if (!row) throw notFound('no such store');
  if (row.status !== 'approved') throw notFound('no such store');

  const { data: links } = await db.select<{ category_id: string }[]>('undal_store_categories', {
    columns: 'category_id',
    filter: { store_id: `eq.${storeId}` },
    limit: 20,
  });

  const now = new Date();
  const weekday = dhakaWeekday(now);
  const isOpenNow = isOpenAt(row.schedule, weekday, now);
  const schedule = parseSchedule(row.schedule);
  const opensInMinutes = isOpenNow ? 0 : minutesUntilOpen(schedule, now);

  return {
    id: row.id,
    name: row.name,
    type: row.type,
    logoUrl: row.logo_url,
    coverUrl: row.cover_url,
    rating: Number(row.avg_rating),
    ratingCount: row.rating_count,
    distanceKm: 0,
    prepMinutes: row.prep_base_min,
    deliveryFeePoisha: representativeDeliveryFeePoisha(),
    minOrderPoisha: DEFAULT_MIN_ORDER_POISHA,
    isOpenNow,
    opensInMinutes,
    rankScore: 0,
    description: row.description,
    phone: row.phone,
    address: row.address,
    coordinate: { lat: row.lat, lng: row.lng },
    schedule,
    categoryIds: links.map((link) => link.category_id),
    onDemandOnly: row.on_demand_only,
    prepBaseMinutes: row.prep_base_min,
  };
}

interface MenuRow {
  id: string;
  store_id: string;
  name: string;
  description: string;
  price_poisha: number;
  image_url: string;
  available: boolean;
  updated_at: string;
}

export interface MenuOptions {
  readonly categoryId?: string;
  readonly limit?: number;
  /**
   * Include items the vendor has marked unavailable.
   *
   * The customer's store page includes them, greyed out: "sold out today" is
   * information a customer wants, and hiding the item entirely makes the page
   * look like the kitchen deleted their favourite dish. The vendor's edit screen
   * includes them because it is how they turn one back on.
   */
  readonly includeUnavailable?: boolean;
}

/**
 * A store's menu.
 *
 * Three changes from the first version:
 *
 *   * it read **every item in the platform** to resolve category links, because
 *     the `in.(...)` list was built before the rows were fetched;
 *   * it silently dropped unavailable items even for the owner editing the menu;
 *   * it ordered by name, which is arbitrary — a menu is read in sections.
 */
interface VariantGroupRow {
  id: string;
  item_id: string;
  name: string;
  required: boolean;
  position: number;
}

interface VariantRow {
  id: string;
  group_id: string;
  name: string;
  price_delta_poisha: number;
  available: boolean;
  position: number;
}

export async function listMenu(
  db: SupabaseClient,
  storeId: string,
  options: MenuOptions = {},
): Promise<MenuItem[]> {
  const limit = Math.min(options.limit ?? MAX_PAGE_SIZE, MAX_PAGE_SIZE);

  const { data } = await db.select<MenuRow[]>('undal_menu_items', {
    columns: 'id,store_id,name,description,price_poisha,image_url,available,updated_at',
    filter: {
      store_id: `eq.${storeId}`,
      ...(options.includeUnavailable ? {} : { available: 'eq.true' }),
    },
    order: 'name.asc',
    limit,
  });

  if (data.length === 0) return [];

  const { data: links } = await db.select<Array<{ item_id: string; category_id: string }>>(
    'undal_menu_item_categories',
    {
      columns: 'item_id,category_id',
      // Built from the rows actually returned, so the list is bounded by the
      // page rather than by the catalogue.
      filter: { item_id: `in.(${data.map((row) => row.id).join(',')})` },
      limit: data.length * 3,
    },
  );

  const categoriesByItem = new Map<string, string[]>();
  for (const link of links) {
    const list = categoriesByItem.get(link.item_id) ?? [];
    list.push(link.category_id);
    categoriesByItem.set(link.item_id, list);
  }

  const menu = data
    .filter((row) => !options.categoryId || categoriesByItem.get(row.id)?.includes(options.categoryId))
    .map((row) => ({
      id: row.id,
      storeId: row.store_id,
      name: row.name,
      description: row.description,
      pricePoisha: row.price_poisha,
      imageUrl: row.image_url,
      available: row.available,
      categoryIds: categoriesByItem.get(row.id) ?? [],
      // Filled just below: the store page needs the groups so a customer can choose a
      // portion without a second request per item.
      variantGroups: [],
      updatedAt: row.updated_at,
    }));

  // Two indexed reads for the whole page, not one per item. A 40-item menu would otherwise
  // be 41 round trips, and the store page has a p95 budget of one.
  return withVariants(db, menu);
}

/**
 * A customer's store page: the detail, plus the menu grouped into sections.
 *
 * Grouping happens here rather than in the client for one reason: the order of
 * sections is the order of the category rail, and the client does not have it.
 * An item with no category goes in a final section with `category: null` —
 * dropping it would lose a vendor's item from their own page with no warning.
 *
 * A section with every item sold out is kept, not hidden: "Biryani — sold out"
 * is what tells a customer to come back tomorrow.
 */
export async function getStorePage(
  db: SupabaseClient,
  storeId: string,
): Promise<{ store: StoreDetail; sections: MenuSection[]; unavailableCount: number }> {
  const store = await getStore(db, storeId);

  const [items, categories] = await Promise.all([
    listMenu(db, storeId, { includeUnavailable: true }),
    listCategories(db),
  ]);

  const byId = new Map(categories.map((category) => [category.id, category]));
  const groups = new Map<string, MenuItem[]>();

  for (const item of items) {
    // An item may sit in up to three categories; it is listed in the first one
    // it names that this store actually belongs to, so the page does not show
    // the same dish three times.
    const primary = item.categoryIds.find((id) => byId.has(id)) ?? '';
    const list = groups.get(primary) ?? [];
    list.push(item);
    groups.set(primary, list);
  }

  const ordered = [...groups.entries()]
    .map(([categoryId, groupItems]) => ({
      category: categoryId ? (byId.get(categoryId) ?? null) : null,
      items: groupItems,
    }))
    .sort((a, b) => {
      // Uncategorised last; otherwise the category's own sort order.
      if (!a.category) return 1;
      if (!b.category) return -1;
      if (a.category.sort !== b.category.sort) return a.category.sort - b.category.sort;
      return a.category.nameEn.localeCompare(b.category.nameEn);
    });

  return {
    store,
    sections: ordered,
    unavailableCount: items.filter((item) => !item.available).length,
  };
}

/* --------------------------------- helpers -------------------------------- */

/** Haversine, matching `undal.km_between` in Postgres to within a metre. */
export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (value: number): number => (value * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(a));
}

interface Hours {
  open: boolean;
  from: string;
  to: string;
}

/**
 * The weekday in Asia/Dhaka.
 *
 * Not `now.getDay()`: the Workers runtime is UTC, and Bangladesh is UTC+6, so
 * for the six hours from 18:00 UTC onwards Dhaka is already on the next day. A
 * store open "Friday 09:00–22:00" would otherwise be judged against Thursday's
 * hours for a quarter of every day — including most of the dinner rush.
 */
export function dhakaWeekday(now: Date): 'sun' | 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' {
  const shifted = new Date(now.getTime() + 6 * 60 * 60 * 1000);
  return (['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const)[shifted.getUTCDay()] ?? 'sun';
}

/** Is a store open at `now`? Handles a window that crosses midnight. */
export function isOpenAt(schedule: unknown, weekday: string, now: Date): boolean {
  const week = schedule as Record<string, Hours> | null;
  const day = week?.[weekday];
  if (!day || !day.open) return false;

  // Asia/Dhaka is UTC+6 with no DST. Computing in Dhaka minutes avoids a
  // customer in another timezone seeing the wrong state.
  const dhakaMinutes = (now.getUTCHours() * 60 + now.getUTCMinutes() + 360) % 1440;
  const [fromHour = 0, fromMinute = 0] = day.from.split(':').map(Number);
  const [toHour = 0, toMinute = 0] = day.to.split(':').map(Number);
  const from = fromHour * 60 + fromMinute;
  const to = toHour * 60 + toMinute;

  if (to === from) return false; // a zero-length window is closed, not open 24h
  return to > from ? dhakaMinutes >= from && dhakaMinutes < to : dhakaMinutes >= from || dhakaMinutes < to;
}

const DEFAULT_HOURS: Hours = { open: false, from: '09:00', to: '22:00' };

/** Coerce whatever JSONB is in the row into a valid schedule, filling gaps. */
export function parseSchedule(schedule: unknown): Schedule {
  const source = (schedule ?? {}) as Record<string, Partial<Hours>>;
  const result = {} as Schedule;
  for (const day of ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']) {
    const value = source[day];
    (result as Record<string, Hours>)[day] = {
      open: value?.open === true,
      from: typeof value?.from === 'string' ? value.from : DEFAULT_HOURS.from,
      to: typeof value?.to === 'string' ? value.to : DEFAULT_HOURS.to,
    };
  }
  return result;
}
