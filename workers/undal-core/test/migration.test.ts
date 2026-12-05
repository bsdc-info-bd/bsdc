import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const migration = readFileSync(
  new URL('../../../supabase/migrations/0154_undal_catalog_foundation.sql', import.meta.url),
  'utf8',
);
let db: PGlite;

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon nologin noinherit;
    create role authenticated nologin noinherit;
    grant usage on schema public to anon, authenticated;
  `);
  await db.exec(migration);
});

afterAll(async () => {
  await db.close();
});

describe('0154 Undal catalog database boundary', () => {
  it('replays, keeps raw tables private, and serves an honest empty catalog', async () => {
    const initial = await db.query<{ result: { items: unknown[]; has_more: boolean } }>(
      `select public.undal_public_catalog_v1(24.8949, 91.8687, null, 20, null, null) as result`,
    );
    expect(initial.rows[0]?.result).toEqual({ items: [], has_more: false });

    await db.exec('set role anon');
    await expect(db.query('select * from undal.vendor')).rejects.toThrow();
    const anonymousCatalog = await db.query<{ result: { items: unknown[]; has_more: boolean } }>(
      `select public.undal_public_catalog_v1(24.8949, 91.8687, null, 20, null, null) as result`,
    );
    expect(anonymousCatalog.rows[0]?.result).toEqual({ items: [], has_more: false });
    await db.exec('reset role');

    await db.exec(`
      insert into undal.identity(firebase_uid) values ('firebase-test-owner');
      insert into undal.category(category_key, label_en, label_bn)
        values ('bangla', 'Bangla', 'বাংলা');
      insert into undal.vendor(id, owner_firebase_uid, public_slug, public_name, vendor_type,
        category_key, latitude, longitude, delivery_radius_m, approval_state, operational_state)
      values
        ('00000000-0000-4000-8000-000000000101', 'firebase-test-owner', 'near-cafe', 'Near Cafe',
          'restaurant', 'bangla', 24.894900, 91.868700, 5000, 'approved', 'online'),
        ('00000000-0000-4000-8000-000000000102', 'firebase-test-owner', 'pending-cafe', 'Pending Cafe',
          'restaurant', 'bangla', 24.894900, 91.868700, 5000, 'pending', 'online');
    `);

    await db.exec('set role anon');
    const populated = await db.query<{
      result: { items: Array<Record<string, unknown>>; has_more: boolean };
    }>(`select public.undal_public_catalog_v1(24.8949, 91.8687, null, 20, null, null) as result`);
    const response = populated.rows[0]?.result;
    expect(response?.items).toHaveLength(1);
    expect(response?.items[0]).toMatchObject({
      slug: 'near-cafe',
      name: 'Near Cafe',
      distance_m: 0,
    });
    expect(response?.items[0]).not.toHaveProperty('latitude');
    expect(response?.items[0]).not.toHaveProperty('longitude');
    await db.exec('reset role');
  });

  it('enforces input limits in Postgres, not only at the Worker boundary', async () => {
    await expect(
      db.query(`select public.undal_public_catalog_v1(91, 0, null, 20, null, null)`),
    ).rejects.toThrow(/invalid catalog coordinates/);
    await expect(
      db.query(`select public.undal_public_catalog_v1(24, 91, null, 51, null, null)`),
    ).rejects.toThrow(/invalid catalog page size/);
  });
});
