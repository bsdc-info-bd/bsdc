import {
  ApiFault,
  type CatalogItem,
  type CatalogResponse,
  type CatalogRpcResult,
  type Env,
} from './contracts';
import { encodeCatalogCursor, type CatalogQuery } from './catalog-query';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const CATEGORY = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const VENDOR_TYPES = new Set(['restaurant', 'home_kitchen', 'cloud_kitchen']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseItem(value: unknown): CatalogItem {
  if (!isRecord(value))
    throw new ApiFault(
      502,
      'CATALOG_UPSTREAM_INVALID',
      'Catalog data is temporarily unavailable.',
      true,
    );
  const id = value['id'];
  const slug = value['slug'];
  const name = value['name'];
  const vendorType = value['vendor_type'];
  const categoryKey = value['category_key'];
  const labelEn = value['category_label_en'];
  const labelBn = value['category_label_bn'];
  const distance = value['distance_m'];
  if (
    typeof id !== 'string' ||
    !UUID.test(id) ||
    typeof slug !== 'string' ||
    !SLUG.test(slug) ||
    typeof name !== 'string' ||
    name.trim().length < 1 ||
    name.length > 160 ||
    typeof vendorType !== 'string' ||
    !VENDOR_TYPES.has(vendorType) ||
    typeof categoryKey !== 'string' ||
    !CATEGORY.test(categoryKey) ||
    typeof labelEn !== 'string' ||
    labelEn.length > 120 ||
    typeof labelBn !== 'string' ||
    labelBn.length > 120 ||
    typeof distance !== 'number' ||
    !Number.isSafeInteger(distance) ||
    distance < 0 ||
    distance > 50_000
  ) {
    throw new ApiFault(
      502,
      'CATALOG_UPSTREAM_INVALID',
      'Catalog data is temporarily unavailable.',
      true,
    );
  }
  return {
    id,
    slug,
    name: name.trim(),
    vendor_type: vendorType as CatalogItem['vendor_type'],
    category_key: categoryKey,
    category_label_en: labelEn,
    category_label_bn: labelBn,
    distance_m: distance,
  };
}

function parseRpcResult(value: unknown, requestedLimit: number): CatalogRpcResult {
  if (
    !isRecord(value) ||
    !Array.isArray(value['items']) ||
    typeof value['has_more'] !== 'boolean'
  ) {
    throw new ApiFault(
      502,
      'CATALOG_UPSTREAM_INVALID',
      'Catalog data is temporarily unavailable.',
      true,
    );
  }
  const items = value['items'].map(parseItem);
  if (items.length > requestedLimit || (value['has_more'] && items.length !== requestedLimit)) {
    throw new ApiFault(
      502,
      'CATALOG_UPSTREAM_INVALID',
      'Catalog data is temporarily unavailable.',
      true,
    );
  }
  return { items, has_more: value['has_more'] };
}

export async function getCatalog(
  env: Env,
  query: CatalogQuery,
  fetcher: typeof fetch = fetch,
): Promise<CatalogResponse> {
  const endpoint = new URL(
    '/rest/v1/rpc/undal_public_catalog_v1',
    normalizeSupabaseUrl(env.SUPABASE_URL),
  );
  let response: Response;
  try {
    response = await fetcher(endpoint, {
      method: 'POST',
      headers: {
        apikey: env.SUPABASE_ANON_KEY,
        authorization: `Bearer ${env.SUPABASE_ANON_KEY}`,
        'content-type': 'application/json',
        'content-profile': 'public',
        accept: 'application/json',
      },
      body: JSON.stringify({
        p_latitude: query.latitude,
        p_longitude: query.longitude,
        p_category_key: query.categoryKey,
        p_limit: query.limit,
        p_after_distance_m: query.afterDistanceM,
        p_after_vendor_id: query.afterVendorId,
      }),
      signal: AbortSignal.timeout(4_000),
    });
  } catch {
    throw new ApiFault(
      503,
      'CATALOG_UNAVAILABLE',
      'Vendor search is temporarily unavailable. Please try again.',
      true,
    );
  }
  if (!response.ok) {
    // Do not forward PostgREST body or provider diagnostics to the caller.
    throw new ApiFault(
      503,
      'CATALOG_UNAVAILABLE',
      'Vendor search is temporarily unavailable. Please try again.',
      true,
    );
  }

  let raw: unknown;
  try {
    raw = await response.json();
  } catch {
    throw new ApiFault(
      502,
      'CATALOG_UPSTREAM_INVALID',
      'Catalog data is temporarily unavailable.',
      true,
    );
  }
  const result = parseRpcResult(raw, query.limit);
  const lastItem = result.items.at(-1);
  const availability = result.items.length > 0 ? 'AVAILABLE' : 'NO_VENDORS';
  return {
    items: result.items,
    has_more: result.has_more,
    next_cursor:
      result.has_more && lastItem
        ? encodeCatalogCursor(lastItem, {
            latitude: query.latitude,
            longitude: query.longitude,
            categoryKey: query.categoryKey,
          })
        : null,
    availability,
    message_key: availability === 'NO_VENDORS' ? 'catalog.no_vendors' : null,
  };
}

function normalizeSupabaseUrl(raw: string): string {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new ApiFault(
      503,
      'SERVICE_MISCONFIGURED',
      'Vendor search is temporarily unavailable.',
      true,
    );
  }
  if (
    parsed.protocol !== 'https:' ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash ||
    (parsed.pathname !== '/' && parsed.pathname !== '')
  ) {
    throw new ApiFault(
      503,
      'SERVICE_MISCONFIGURED',
      'Vendor search is temporarily unavailable.',
      true,
    );
  }
  return parsed.toString();
}
