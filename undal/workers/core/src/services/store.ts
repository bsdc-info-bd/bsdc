/**
 * Stores: the vendor's shopfront and the admin's decision about it.
 *
 * The rule that shapes this module is the brief's: a store may not go live on
 * fewer than **4 open hours a day across 5 days a week**. That verdict comes
 * from `@undal/shared-math` — the same function the vendor console calls to show
 * a live warning — so the warning and the refusal cannot disagree.
 *
 * A store is created `pending` and only an admin moves it to `approved`. A vendor
 * can edit their own store, resubmit, and close it; they cannot approve it, and
 * they cannot change their own `status` in any direction. That is enforced by the
 * 0155 policy (owner may update) plus an explicit strip here, plus a trigger in
 * 0158 that refuses a status change from anyone but an admin or the Worker.
 */
import { badRequest, conflict, forbidden, notFound, type SupabaseClient } from '@undal/shared-edge';
import {
  StoreDraftSchema,
  type StoreDraft,
  type StoreStatus,
  type StoreType,
} from '@undal/shared-types';
import { validateSchedule, type Week } from '@undal/shared-math';
import { parseSchedule } from './catalog.js';
import { isCloudinaryUrl } from './kyc.js';

export interface StoreRow {
  id: string;
  owner_uid: string;
  type: StoreType;
  status: StoreStatus;
  name: string;
  description: string;
  logo_url: string;
  cover_url: string;
  lat: number;
  lng: number;
  address: string;
  phone: string;
  prep_base_min: number;
  schedule: unknown;
  on_demand_only: boolean;
  avg_rating: number | string;
  rating_count: number;
  created_at: string;
  updated_at: string;
}

export const STORE_COLUMNS =
  'id,owner_uid,type,status,name,description,logo_url,cover_url,lat,lng,address,phone,' +
  'prep_base_min,schedule,on_demand_only,avg_rating,rating_count,created_at,updated_at';

export async function getStoreRow(db: SupabaseClient, storeId: string): Promise<StoreRow> {
  const { data } = await db.select<StoreRow[]>('undal_stores', {
    columns: STORE_COLUMNS,
    filter: { id: `eq.${storeId}` },
    limit: 1,
  });
  const row = data[0];
  if (!row) throw notFound('no such store');
  return row;
}

export async function listOwnStores(db: SupabaseClient, uid: string): Promise<StoreRow[]> {
  const { data } = await db.select<StoreRow[]>('undal_stores', {
    columns: STORE_COLUMNS,
    filter: { owner_uid: `eq.${uid}` },
    order: 'created_at.desc',
    limit: 20,
  });
  return data;
}

/**
 * A store and the categories it trades in.
 *
 * `StoreRow` cannot carry these: they live in the join table, so a vendor reading their
 * own profile could not tell which categories had been saved — and therefore could not
 * tell whether re-saving would drop one. Only the ids and names: the vendor's own screen
 * shows what they picked, not the whole taxonomy.
 */
export interface StoreWithCategories extends StoreRow {
  readonly categories: ReadonlyArray<{ id: string; name: string }>;
}

export interface StoreCategoryRow {
  id: string;
  name: string;
}

/** The categories of one store, in the order the vendor chose them. */
export async function listStoreCategories(
  db: SupabaseClient,
  storeId: string,
): Promise<StoreCategoryRow[]> {
  const { data: links } = await db.select<Array<{ category_id: string }>>('undal_store_categories', {
    columns: 'category_id',
    filter: { store_id: `eq.${storeId}` },
    // `limit` rather than `single`: a store with no categories is an empty array, and
    // `single` would turn that into a 406 the caller would have to special-case.
    limit: 10,
  });
  if (links.length === 0) return [];

  const ids = links.map((link) => link.category_id);
  const { data: rows } = await db.select<StoreCategoryRow[]>('undal_categories', {
    columns: 'id,name',
    filter: { id: `in.(${ids.join(',')})` },
    limit: ids.length,
  });

  // Preserve the join table's order, not the categories table's: a vendor who put
  // "Biryani" first should see it first.
  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids.flatMap((id) => {
    const row = byId.get(id);
    return row ? [row] : [];
  });
}

/** A store plus its categories — what `GET /vendor/stores/:id` answers. */
export async function getStoreWithCategories(
  db: SupabaseClient,
  storeId: string,
): Promise<StoreWithCategories> {
  const store = await getStoreRow(db, storeId);
  return { ...store, categories: await listStoreCategories(db, storeId) };
}

export interface CreateStoreResult {
  readonly store: StoreRow;
  /** What is still wrong with the submission, if anything. */
  readonly scheduleVerdict: ReturnType<typeof validateSchedule>;
}

/**
 * Open a new store.
 *
 * Created `pending`, always — even when the schedule is already valid — because
 * approval is a human decision about documents that this function has not looked
 * at. A store whose schedule is invalid is still created, with the verdict
 * returned, so the vendor can fix it in the same screen instead of losing their
 * work.
 */
export async function createStore(
  db: SupabaseClient,
  ownerUid: string,
  input: StoreDraft,
): Promise<CreateStoreResult> {
  const parsed = StoreDraftSchema.safeParse(input);
  if (!parsed.success) {
    throw badRequest(
      'the store details are incomplete',
      parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
    );
  }

  const existing = await listOwnStores(db, ownerUid);
  if (existing.length >= 5) {
    throw conflict('an account may operate at most five stores');
  }

  const verdict = validateSchedule(parsed.data.schedule as Week);

  // Image URLs must be ones Undal handed out. A vendor who pastes a competitor's
  // photo, or a URL that 404s in a week, is a support ticket either way.
  for (const [field, url] of [
    ['logoUrl', parsed.data.logoUrl],
    ['coverUrl', parsed.data.coverUrl],
  ] as const) {
    if (url && !isUndalImageHost(url)) {
      throw badRequest(`${field} must be an image uploaded through Undal`);
    }
  }

  const inserted = await db.insert<StoreRow[]>('undal_stores', {
    owner_uid: ownerUid,
    type: parsed.data.type,
    status: 'pending',
    name: parsed.data.name,
    description: parsed.data.description,
    logo_url: parsed.data.logoUrl,
    cover_url: parsed.data.coverUrl,
    lat: parsed.data.coordinate.lat,
    lng: parsed.data.coordinate.lng,
    address: parsed.data.address,
    phone: parsed.data.phone,
    prep_base_min: parsed.data.prepBaseMinutes,
    schedule: parsed.data.schedule,
    on_demand_only: parsed.data.onDemandOnly,
  });

  const store = inserted[0];
  if (!store) throw conflict('the store could not be created');

  await db.insert('undal_store_categories', categoryLinks(store.id, parsed.data.categoryIds));

  await db.insert('undal_audit_log', {
    actor_uid: ownerUid,
    action: 'store.created',
    entity: 'undal_stores',
    entity_id: store.id,
    after: { name: store.name, type: store.type, scheduleValid: verdict.valid },
  });

  return { store, scheduleVerdict: verdict };
}

/**
 * Edit a store you own.
 *
 * `status` is not in `StoreDraftSchema` at all, so it cannot be set here — but
 * the update below is explicit about the columns it writes rather than spreading
 * the input, which means a future schema addition cannot silently become
 * writable.
 */
export async function updateStore(
  db: SupabaseClient,
  uid: string,
  storeId: string,
  input: Partial<StoreDraft>,
): Promise<CreateStoreResult> {
  const existing = await getStoreRow(db, storeId);
  if (existing.owner_uid !== uid) throw forbidden('this store belongs to another account');
  if (existing.status === 'suspended') {
    throw forbidden('a suspended store cannot be edited; contact support');
  }

  const merged = StoreDraftSchema.safeParse({
    name: input.name ?? existing.name,
    type: input.type ?? existing.type,
    description: input.description ?? existing.description,
    phone: input.phone ?? existing.phone,
    address: input.address ?? existing.address,
    coordinate: input.coordinate ?? { lat: existing.lat, lng: existing.lng },
    schedule: input.schedule ?? parseSchedule(existing.schedule),
    categoryIds:
      input.categoryIds ??
      (await db.select<Array<{ category_id: string }>>('undal_store_categories', {
        columns: 'category_id',
        filter: { store_id: `eq.${storeId}` },
        limit: 10,
      })).data.map((row) => row.category_id),
    onDemandOnly: input.onDemandOnly ?? existing.on_demand_only,
    prepBaseMinutes: input.prepBaseMinutes ?? existing.prep_base_min,
    logoUrl: input.logoUrl ?? existing.logo_url,
    coverUrl: input.coverUrl ?? existing.cover_url,
  });

  if (!merged.success) {
    throw badRequest(
      'the store details are incomplete',
      merged.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
    );
  }

  const verdict = validateSchedule(merged.data.schedule as Week);

  const updated = await db.update<StoreRow[]>(
    'undal_stores',
    {
      name: merged.data.name,
      description: merged.data.description,
      logo_url: merged.data.logoUrl,
      cover_url: merged.data.coverUrl,
      lat: merged.data.coordinate.lat,
      lng: merged.data.coordinate.lng,
      address: merged.data.address,
      phone: merged.data.phone,
      prep_base_min: merged.data.prepBaseMinutes,
      schedule: merged.data.schedule,
      on_demand_only: merged.data.onDemandOnly,
      // An edit that moves an approved store out of compliance puts it back in
      // review: a kitchen cannot quietly become a two-hour-a-day operation while
      // customers still see it.
      ...(existing.status === 'approved' && !verdict.valid ? { status: 'pending' } : {}),
    },
    { id: `eq.${storeId}`, owner_uid: `eq.${uid}` },
  );

  const store = updated[0];
  if (!store) throw conflict('the store could not be updated');

  if (input.categoryIds) {
    await db.delete('undal_store_categories', { store_id: `eq.${storeId}` });
    await db.insert('undal_store_categories', categoryLinks(storeId, input.categoryIds));
  }

  return { store, scheduleVerdict: verdict };
}

export interface StoreDecision {
  readonly actorUid: string;
  readonly storeId: string;
  readonly decision: 'approve' | 'suspend';
  readonly reason: string;
}

/**
 * An admin approves or suspends a store.
 *
 * Approval re-checks the schedule and the KYC state, because the two things that
 * must both be true are owned by two different tables and an admin clicking
 * "approve" should not have to remember either.
 */
export async function decideStore(db: SupabaseClient, input: StoreDecision): Promise<StoreRow> {
  const store = await getStoreRow(db, input.storeId);

  if (input.decision === 'approve') {
    if (store.status === 'approved') throw conflict('this store is already approved');

    const verdict = validateSchedule(parseSchedule(store.schedule) as Week);
    if (!verdict.valid) {
      throw conflict(
        `this store is open ${verdict.openDays} days for at least 4 hours; the minimum is 5. Ask the vendor to extend their hours.`,
      );
    }

    const kyc = await db.select<Array<{ status: string }>>('undal_kyc_submissions', {
      columns: 'status',
      filter: { uid: `eq.${store.owner_uid}`, status: 'eq.approved' },
      limit: 1,
    });
    if (kyc.data.length === 0) {
      throw conflict('this vendor has no approved KYC submission yet');
    }
    if (!store.logo_url && !store.cover_url) {
      throw conflict('a store needs at least a logo or a cover photo before it can go live');
    }
  } else if (input.reason.trim().length < 10) {
    throw badRequest('a suspension needs a reason the vendor can act on');
  }

  const nextStatus: StoreStatus = input.decision === 'approve' ? 'approved' : 'suspended';

  const updated = await db.update<StoreRow[]>(
    'undal_stores',
    { status: nextStatus },
    { id: `eq.${input.storeId}` },
  );
  const row = updated[0];
  if (!row) throw conflict('the decision could not be saved');

  await db.insert('undal_audit_log', {
    actor_uid: input.actorUid,
    action: `store.${input.decision}`,
    entity: 'undal_stores',
    entity_id: input.storeId,
    before: { status: store.status },
    after: { status: nextStatus, reason: input.reason },
  });

  return row;
}

/* --------------------------------- helpers -------------------------------- */

function categoryLinks(storeId: string, categoryIds: readonly string[]): Array<Record<string, string>> {
  return categoryIds.map((categoryId) => ({ store_id: storeId, category_id: categoryId }));
}

/**
 * Is this URL one of the two hosts Undal publishes images from?
 *
 * imgbb for public photos, Cloudinary for anything signed. A store logo is
 * public, but it still has to come from somewhere Undal controls — otherwise a
 * vendor can point a card at an image that changes after approval.
 */
export function isUndalImageHost(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:') return false;
    if (url.hostname === 'i.ibb.co') return true;
    return isCloudinaryUrl(value);
  } catch {
    return false;
  }
}
