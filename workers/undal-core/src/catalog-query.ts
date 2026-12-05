import { ApiFault, type CatalogItem } from './contracts';

const CATEGORY_KEY = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CURSOR_MAX_LENGTH = 256;
const COORDINATE = /^-?\d{1,3}(?:\.\d{1,8})?$/;

export interface CatalogQuery {
  latitude: number;
  longitude: number;
  categoryKey: string | null;
  limit: number;
  afterDistanceM: number | null;
  afterVendorId: string | null;
}

interface CursorPayload {
  distance_m: number;
  vendor_id: string;
  latitude: number;
  longitude: number;
  category_key: string | null;
}

function singleParameter(url: URL, name: string): string | null {
  const values = url.searchParams.getAll(name);
  if (values.length > 1)
    throw new ApiFault(400, 'DUPLICATE_PARAMETER', `${name} must appear at most once.`);
  return values[0] ?? null;
}

function parseCoordinate(raw: string | null, name: string, min: number, max: number): number {
  if (raw === null || raw.length > 24 || !COORDINATE.test(raw)) {
    throw new ApiFault(400, 'INVALID_COORDINATE', `${name} must be a decimal coordinate.`);
  }
  const value = Number(raw);
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new ApiFault(400, 'INVALID_COORDINATE', `${name} is outside its valid range.`);
  }
  return value;
}

function decodeCursor(
  raw: string | null,
  context: Pick<CatalogQuery, 'latitude' | 'longitude' | 'categoryKey'>,
): CursorPayload | null {
  if (raw === null) return null;
  if (raw.length === 0 || raw.length > CURSOR_MAX_LENGTH || !/^[A-Za-z0-9_-]+$/.test(raw)) {
    throw new ApiFault(400, 'INVALID_CURSOR', 'The catalog cursor is invalid.');
  }
  try {
    const padded = raw
      .replace(/-/g, '+')
      .replace(/_/g, '/')
      .padEnd(Math.ceil(raw.length / 4) * 4, '=');
    const parsed: unknown = JSON.parse(atob(padded));
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed))
      throw new Error('shape');
    const candidate = parsed as Record<string, unknown>;
    const distance = candidate['distance_m'];
    const vendorId = candidate['vendor_id'];
    const latitude = candidate['latitude'];
    const longitude = candidate['longitude'];
    const categoryKey = candidate['category_key'];
    if (
      categoryKey !== null &&
      (typeof categoryKey !== 'string' || !CATEGORY_KEY.test(categoryKey))
    ) {
      throw new Error('category');
    }
    if (
      typeof distance !== 'number' ||
      !Number.isSafeInteger(distance) ||
      distance < 0 ||
      distance > 50_000 ||
      typeof vendorId !== 'string' ||
      !UUID.test(vendorId) ||
      typeof latitude !== 'number' ||
      latitude !== context.latitude ||
      typeof longitude !== 'number' ||
      longitude !== context.longitude ||
      categoryKey !== context.categoryKey
    ) {
      throw new Error('fields');
    }
    return {
      distance_m: distance,
      vendor_id: vendorId,
      latitude,
      longitude,
      category_key: categoryKey as string | null,
    };
  } catch {
    throw new ApiFault(400, 'INVALID_CURSOR', 'The catalog cursor is invalid.');
  }
}

export function encodeCatalogCursor(
  item: CatalogItem,
  context: Pick<CatalogQuery, 'latitude' | 'longitude' | 'categoryKey'>,
): string {
  const raw = JSON.stringify({
    distance_m: item.distance_m,
    vendor_id: item.id,
    latitude: context.latitude,
    longitude: context.longitude,
    category_key: context.categoryKey,
  });
  return btoa(raw).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function parseCatalogQuery(url: URL): CatalogQuery {
  const latitude = parseCoordinate(singleParameter(url, 'lat'), 'lat', -90, 90);
  const longitude = parseCoordinate(singleParameter(url, 'lon'), 'lon', -180, 180);
  const rawCategory = singleParameter(url, 'category');
  if (rawCategory !== null && !CATEGORY_KEY.test(rawCategory)) {
    throw new ApiFault(400, 'INVALID_CATEGORY', 'The category filter is invalid.');
  }

  const rawLimit = singleParameter(url, 'limit');
  const limit = rawLimit === null ? 20 : Number(rawLimit);
  if (
    rawLimit !== null &&
    (!/^\d{1,2}$/.test(rawLimit) || !Number.isInteger(limit) || limit < 1 || limit > 50)
  ) {
    throw new ApiFault(400, 'INVALID_LIMIT', 'limit must be an integer from 1 to 50.');
  }

  const cursor = decodeCursor(singleParameter(url, 'cursor'), {
    latitude,
    longitude,
    categoryKey: rawCategory,
  });
  return {
    latitude,
    longitude,
    categoryKey: rawCategory,
    limit,
    afterDistanceM: cursor?.distance_m ?? null,
    afterVendorId: cursor?.vendor_id ?? null,
  };
}
