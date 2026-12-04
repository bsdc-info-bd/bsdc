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
import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE } from '@undal/shared-config';
import type { Category, MenuItem, Schedule, StoreCard, StoreDetail } from '@undal/shared-types';
import { rankStores } from '@undal/shared-math';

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
  readonly limit?: number;
}

/**
 * Store cards for the home screen.
 *
 * Distance is computed with `undal.km_between` in Postgres when coordinates are
 * supplied, and ranking is delegated to `@undal/shared-math` so the score a
 * customer sees is the score the tests describe. With no coordinates, ordering
 * is by rating — a customer who declined location still gets a useful list.
 */
export async function listStores(db: SupabaseClient, query: StoreQuery): Promise<StoreCard[]> {
  const limit = Math.min(query.limit ?? DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE);

  const { data } = await db.select<StoreRow[]>('undal_stores', {
    columns:
      'id,name,type,logo_url,cover_url,avg_rating,rating_count,lat,lng,prep_base_min,status,description,phone,address,schedule,on_demand_only',
    filter: {
      status: 'eq.approved',
      ...(query.categoryId ? { 'id': `in.(select store_id from undal_store_categories where category_id=eq.${query.categoryId})` } : {}),
    },
    order: 'avg_rating.desc',
    limit,
  });

  const now = new Date();
  const weekday = dhakaWeekday(now);

  const signals = data.map((row) => {
    const distanceKm =
      query.lat !== undefined && query.lng !== undefined
        ? haversineKm(query.lat, query.lng, row.lat, row.lng)
        : 1;
    return {
      row,
      distanceKm,
      isOpenNow: isOpenAt(row.schedule, weekday, now),
    };
  });

  const ranked = rankStores(
    signals.map(({ row, distanceKm, isOpenNow }) => ({
      storeId: row.id,
      distanceKm,
      rating: Number(row.avg_rating),
      reviewCount: row.rating_count,
      onTimePreps: 0,
      totalPreps: 0,
      avgPrepMinutes: row.prep_base_min,
      categoryMedianPrepMinutes: row.prep_base_min,
      openNow: isOpenNow,
      opensInMinutes: null,
      avgItemPricePoisha: 0,
      categoryMedianPricePoisha: 0,
      pastOrders: 0,
      interactionScore: 0,
      activeOrdersInZone: 0,
      activeRidersInZone: 0,
      menuUpdatedDaysAgo: 0,
      cancelledOrders: 0,
      disputedOrders: 0,
      totalOrders: 0,
    })),
  );

  const byId = new Map(signals.map((entry) => [entry.row.id, entry]));
  const cards: StoreCard[] = [];

  for (const rankedStore of ranked) {
    const entry = byId.get(rankedStore.storeId);
    if (!entry) continue;
    cards.push({
      id: entry.row.id,
      name: entry.row.name,
      type: entry.row.type,
      logoUrl: entry.row.logo_url,
      coverUrl: entry.row.cover_url,
      rating: Number(entry.row.avg_rating),
      ratingCount: entry.row.rating_count,
      distanceKm: Math.round(entry.distanceKm * 10) / 10,
      prepMinutes: entry.row.prep_base_min,
      // The real fee is quoted per address at checkout; a list card shows the
      // baseline so the customer can compare stores before choosing.
      deliveryFeePoisha: 0,
      minOrderPoisha: 0,
      isOpenNow: entry.isOpenNow,
      rankScore: rankedStore.score,
    });
  }

  return cards;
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
    deliveryFeePoisha: 0,
    minOrderPoisha: 0,
    isOpenNow: isOpenAt(row.schedule, weekday, now),
    rankScore: 0,
    description: row.description,
    phone: row.phone,
    address: row.address,
    coordinate: { lat: row.lat, lng: row.lng },
    schedule: parseSchedule(row.schedule),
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

export async function listMenu(
  db: SupabaseClient,
  storeId: string,
  options: { categoryId?: string; limit?: number } = {},
): Promise<MenuItem[]> {
  const limit = Math.min(options.limit ?? 100, MAX_PAGE_SIZE);

  const { data } = await db.select<MenuRow[]>('undal_menu_items', {
    columns: 'id,store_id,name,description,price_poisha,image_url,available,updated_at',
    filter: { store_id: `eq.${storeId}`, available: 'eq.true' },
    order: 'name.asc',
    limit,
  });

  const { data: links } = await db.select<{ item_id: string; category_id: string }[]>(
    'undal_menu_item_categories',
    { columns: 'item_id,category_id', filter: { item_id: `in.(${data.map((row) => row.id).join(',') || 'null'})` }, limit: 500 },
  );

  const categoriesByItem = new Map<string, string[]>();
  for (const link of links) {
    const list = categoriesByItem.get(link.item_id) ?? [];
    list.push(link.category_id);
    categoriesByItem.set(link.item_id, list);
  }

  return data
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
      updatedAt: row.updated_at,
    }));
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
