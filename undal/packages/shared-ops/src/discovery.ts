/**
 * Discovery — R44g, `0199`.
 *
 * `0187` shipped a search that ranks text honestly. This is the half that decides whether a
 * customer finds dinner at all: a query parsed into a term and filters, a price ceiling applied
 * before the page is truncated, a correction offered *only* when nothing matched, suggestions on
 * a dead end, and a log of the queries that found nothing.
 *
 * ### The five decisions
 *
 *   1. **The parse is the database's.** `parse_search` owns the grammar — "under 300", "near
 *      me", "cheapest", an area name. A TypeScript tokenizer would be the thing that disagreed
 *      with the ranker about what "under 300" means, and the disagreement would surface as a
 *      filter that silently did nothing.
 *   2. **Filters are applied before `limit`.** A client that fetched a page and filtered it
 *      would show "3 results" for a query with three hundred; the count and the page must come
 *      from the same `where`.
 *   3. **A correction is offered only on zero results.** A search that "corrects" a query which
 *      found something is a search arguing with the customer, and the argument is always lost.
 *   4. **The log has no uid and no coordinates.** Its purpose is "what should we add to the
 *      catalogue", and a table that could answer a second question about a person has to be
 *      deleted on request. `log_search` swallows its own failures so a search never fails
 *      because its log did.
 *   5. **Suggestions are prefix-only and capped at eight.** Every extra row is a row the thumb
 *      has to avoid; the field is for speed, not for browsing.
 *
 * Nothing here trusts a limit, a sort or an offset from the client without a bound: the SQL
 * clamps them again, and this clamps them first so the sentence a client gets names the bound.
 */
import type { SupabaseClient } from '@undal/shared-edge';

/** The most rows any discovery response will carry. The SQL clamps at the same number. */
export const SEARCH_LIMIT_MAX = 50;
export const SUGGEST_LIMIT_MAX = 12;
export const GAPS_DAYS_MAX = 90;

/** What a query asked for, as `parse_search` read it. */
export interface ParsedQuery {
  readonly term: string;
  readonly raw: string;
  readonly maxPricePoisha: number | null;
  readonly minPricePoisha: number | null;
  readonly nearMe: boolean;
  readonly openNow: boolean;
  readonly sort: 'relevance' | 'price' | 'rating';
  readonly area: string | null;
}

export interface StoreHit {
  readonly storeId: string;
  readonly storeName: string;
  readonly storeType: string;
  readonly logoUrl: string;
  readonly coverUrl: string;
  readonly avgRating: number;
  readonly ratingCount: number;
  readonly prepBaseMin: number;
  readonly distanceKm: number | null;
  readonly cheapestItemPoisha: number | null;
  readonly matches: number;
}

export interface ItemHit {
  readonly itemId: string;
  readonly itemName: string;
  readonly itemPricePoisha: number;
  readonly storeId: string;
  readonly storeName: string;
  readonly avgRating: number;
  readonly distanceKm: number | null;
}

export interface Suggestion {
  readonly itemId: string;
  readonly itemName: string;
  readonly storeId: string;
  readonly storeName: string;
}

export interface Discovery {
  readonly term: string;
  readonly raw: string;
  readonly stores: readonly StoreHit[];
  readonly items: readonly ItemHit[];
  readonly total: number;
  /** A store or dish name worth trying, when nothing matched. Never set otherwise. */
  readonly correction: string | null;
  readonly suggestions: readonly Suggestion[];
  readonly area: string | null;
  readonly parsed: ParsedQuery;
  readonly line: string;
}

interface RawDiscovery {
  stores: Array<{
    storeId: string;
    storeName: string;
    storeType: string;
    logoUrl: string;
    coverUrl: string;
    avgRating: number | string;
    ratingCount: number | string;
    prepBaseMin: number | string;
    distanceKm: number | string | null;
    cheapestItemPoisha: number | string | null;
    matches: number | string;
  }>;
  items: Array<{
    itemId: string;
    itemName: string;
    itemPricePoisha: number | string;
    storeId: string;
    storeName: string;
    avgRating: number | string;
    distanceKm: number | string | null;
  }>;
  total: number | string;
  correction: string | null;
  suggestions: Array<{
    itemId: string;
    itemName: string;
    storeId: string;
    storeName: string;
  }> | null;
  area: string | null;
  parsed: {
    term: string;
    raw: string;
    maxPricePoisha: number | string | null;
    minPricePoisha: number | string | null;
    nearMe: boolean;
    openNow: boolean;
    sort: string;
    area: string | null;
  };
  line: string;
}

function num(value: number | string | null | undefined, fallback = 0): number {
  if (value === null || value === undefined || value === '') return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function numOrNull(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Search, with the filters a customer types.
 *
 * A query too short to be worth running is answered **without a round trip** — the same rule the
 * screen uses to decide whether to show a spinner, so the two cannot disagree about whether a
 * search happened. "Under 300" with no term is a legitimate query and does travel: it is a
 * filter, not a text search.
 */
export async function discover(
  db: SupabaseClient,
  input: {
    query: string;
    lat?: number;
    lng?: number;
    limit?: number;
    /** The route's own decision: whether to write the log. Tests turn it off. */
    log?: boolean;
  },
): Promise<Discovery & { ran: boolean; logged: boolean }> {
  const raw = (input.query ?? '').trim();
  const limit = Math.min(Math.max(Math.trunc(input.limit ?? 20), 1), SEARCH_LIMIT_MAX);

  // The parse is repeated here only to decide whether the round trip is worth making; the
  // authoritative parse is the one the SQL returns, and it is what the response carries.
  const worth = raw.length >= 2 || /\d/.test(raw);
  if (!worth) {
    return {
      term: '',
      raw,
      stores: [],
      items: [],
      total: 0,
      correction: null,
      suggestions: [],
      area: null,
      parsed: {
        term: '',
        raw,
        maxPricePoisha: null,
        minPricePoisha: null,
        nearMe: false,
        openNow: false,
        sort: 'relevance',
        area: null,
      },
      line: 'Type at least two characters.',
      ran: false,
      logged: false,
    };
  }

  const payload = await db.rpc<RawDiscovery>('discover', {
    p_query: raw,
    p_lat: input.lat ?? null,
    p_lng: input.lng ?? null,
    p_limit: limit,
  });

  const parsed: ParsedQuery = {
    term: payload?.parsed?.term ?? '',
    raw: payload?.parsed?.raw ?? raw,
    maxPricePoisha: numOrNull(payload?.parsed?.maxPricePoisha),
    minPricePoisha: numOrNull(payload?.parsed?.minPricePoisha),
    nearMe: Boolean(payload?.parsed?.nearMe),
    openNow: Boolean(payload?.parsed?.openNow),
    sort:
      payload?.parsed?.sort === 'price' || payload?.parsed?.sort === 'rating'
        ? payload.parsed.sort
        : 'relevance',
    area: payload?.parsed?.area ?? null,
  };

  const stores: StoreHit[] = (payload?.stores ?? []).map((row) => ({
    storeId: row.storeId,
    storeName: row.storeName,
    storeType: row.storeType,
    logoUrl: row.logoUrl ?? '',
    coverUrl: row.coverUrl ?? '',
    avgRating: num(row.avgRating),
    ratingCount: num(row.ratingCount),
    prepBaseMin: num(row.prepBaseMin),
    distanceKm: numOrNull(row.distanceKm),
    cheapestItemPoisha: numOrNull(row.cheapestItemPoisha),
    matches: num(row.matches),
  }));

  const items: ItemHit[] = (payload?.items ?? []).map((row) => ({
    itemId: row.itemId,
    itemName: row.itemName,
    itemPricePoisha: num(row.itemPricePoisha),
    storeId: row.storeId,
    storeName: row.storeName,
    avgRating: num(row.avgRating),
    distanceKm: numOrNull(row.distanceKm),
  }));

  const total = num(payload?.total, stores.length + items.length);

  // The log is best-effort and awaited only because the write is one row on a table with no
  // index the customer waits on; a failed log is swallowed by the SQL and this `catch` covers
  // the transport.
  let logged = false;
  if (input.log !== false && parsed.term.length > 0) {
    try {
      await db.rpc('log_search', {
        p_term: parsed.term,
        p_results: total,
        p_area: parsed.area,
      });
      logged = true;
    } catch {
      logged = false;
    }
  }

  return {
    term: parsed.term,
    raw,
    stores,
    items,
    total,
    correction: payload?.correction ?? null,
    suggestions: payload?.suggestions ?? [],
    area: parsed.area,
    parsed,
    line: payload?.line ?? (total === 0 ? 'Nothing matched that.' : `${total} result(s).`),
    ran: true,
    logged,
  };
}

export interface Gap {
  readonly term: string;
  readonly attempts: number;
  readonly lastSeen: string;
  readonly area: string | null;
}

interface RawGap {
  term: string;
  attempts: number | string;
  last_seen: string;
  area: string | null;
}

/**
 * What people typed and did not find.
 *
 * The only report in the platform about *demand* rather than supply: a term typed forty times in
 * a week with nothing to show is a dish worth adding, and it is a decision no amount of looking
 * at the existing catalogue would produce.
 */
export async function gaps(
  db: SupabaseClient,
  input: { days?: number; limit?: number } = {},
): Promise<{ gaps: Gap[]; line: string }> {
  const days = Math.min(Math.max(Math.trunc(input.days ?? 7), 1), GAPS_DAYS_MAX);
  const rows = await db.rpc<RawGap[]>('search_gaps', {
    p_days: days,
    p_limit: Math.min(Math.max(Math.trunc(input.limit ?? 25), 1), 100),
  });

  const list = (rows ?? []).map((row) => ({
    term: row.term,
    attempts: num(row.attempts),
    lastSeen: row.last_seen,
    area: row.area,
  }));

  return {
    gaps: list,
    line:
      list.length === 0
        ? `Every search in the last ${days} day(s) found something.`
        : `${list.length} term(s) found nothing in the last ${days} day(s); the top one was typed ${list[0]!.attempts} time(s).`,
  };
}

/** Suggestions while typing. Prefix-only and capped: the field is for speed, not browsing. */
export async function suggest(
  db: SupabaseClient,
  prefix: string,
  limit = 8,
): Promise<{ suggestions: Array<{ text: string; kind: string }>; ran: boolean }> {
  const query = (prefix ?? '').trim();
  if (query.length < 2) return { suggestions: [], ran: false };
  const rows = await db.rpc<Array<{ text: string; kind: string }>>('search_suggest', {
    p_prefix: query,
    p_limit: Math.min(Math.max(Math.trunc(limit), 1), SUGGEST_LIMIT_MAX),
  });
  return { suggestions: rows ?? [], ran: true };
}
