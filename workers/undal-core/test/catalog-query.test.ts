import { describe, expect, it } from 'vitest';
import { encodeCatalogCursor, parseCatalogQuery } from '../src/catalog-query';
import type { CatalogItem } from '../src/contracts';

const validItem: CatalogItem = {
  id: 'b1ef32fc-6b79-4f81-8be1-a9ad16824ba0',
  slug: 'green-kitchen',
  name: 'Green Kitchen',
  vendor_type: 'restaurant',
  category_key: 'bangla',
  category_label_en: 'Bangla',
  category_label_bn: 'বাংলা',
  distance_m: 1_247,
};

function query(search: string) {
  return parseCatalogQuery(new URL(`https://core.example/v1/catalog${search}`));
}

describe('catalog query validation', () => {
  it('applies a bounded default page size', () => {
    expect(query('?lat=24.8949&lon=91.8687')).toMatchObject({
      latitude: 24.8949,
      longitude: 91.8687,
      categoryKey: null,
      limit: 20,
      afterDistanceM: null,
      afterVendorId: null,
    });
  });

  it('accepts supported page limits and category filters', () => {
    expect(query('?lat=0&lon=0&category=home_kitchen&limit=50')).toMatchObject({
      categoryKey: 'home_kitchen',
      limit: 50,
    });
  });

  it.each([
    '?lon=91',
    '?lat=NaN&lon=91',
    '?lat=91&lon=91',
    '?lat=1e2&lon=91',
    '?lat=24.1&lon=181',
    '?lat=24.1&lon=91&limit=0',
    '?lat=24.1&lon=91&limit=51',
    '?lat=24.1&lon=91&limit=1.5',
    '?lat=24.1&lon=91&category=../../private',
    '?lat=24&lat=25&lon=91',
  ])('rejects invalid query %s', (search) => {
    expect(() => query(search)).toThrow();
  });

  it('round-trips an opaque, bounded keyset cursor', () => {
    const cursor = encodeCatalogCursor(validItem, {
      latitude: 24.8,
      longitude: 91.8,
      categoryKey: null,
    });
    expect(cursor).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(query(`?lat=24.8&lon=91.8&cursor=${cursor}`)).toMatchObject({
      afterDistanceM: validItem.distance_m,
      afterVendorId: validItem.id,
    });
  });

  it('rejects a valid cursor reused for a different location or category', () => {
    const cursor = encodeCatalogCursor(validItem, {
      latitude: 24.8,
      longitude: 91.8,
      categoryKey: null,
    });
    expect(() => query(`?lat=24.9&lon=91.8&cursor=${cursor}`)).toThrow();
    expect(() => query(`?lat=24.8&lon=91.8&category=bangla&cursor=${cursor}`)).toThrow();
  });

  it.each(['x', '***', 'eyJkaXN0YW5jZV9tIjo5OTk5OTksInZlbmRvcl9pZCI6ImFiYyJ9', 'a'.repeat(257)])(
    'rejects malformed or out-of-range cursor %s',
    (cursor) => {
      expect(() => query(`?lat=1&lon=2&cursor=${cursor}`)).toThrow();
    },
  );
});
