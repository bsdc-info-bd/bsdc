/**
 * Proof for 0154: Undal's catalog stays isolated and reports only real,
 * approved, online vendors whose configured radius contains the search point.
 * Fixtures are created only inside this disposable proof database.
 */
import { makeDb, asAnon, expectFail, check, summary } from './lib.mjs';

const db = await makeDb();
const ANON = '00000000-0000-4000-8000-000000000901';
const OWNER_UID = 'firebase-undal-proof-owner';
const CATEGORY = 'proof_food';

const blank = await asAnon(
  db,
  `select public.undal_public_catalog_v1(24.8949, 91.8687, null, 20, null, null) as result`,
  'anonymous catalog RPC is callable before any vendor exists',
);
check(
  JSON.stringify(blank?.rows[0]?.result) === JSON.stringify({ items: [], has_more: false }),
  'a truly empty Undal database returns an empty catalog, not fixtures',
  JSON.stringify(blank?.rows[0]?.result),
);

const tableSecurity = await db.query(`
  select n.nspname, c.relname, c.relrowsecurity, c.relforcerowsecurity
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'undal' and c.relkind = 'r'
   order by c.relname
`);
check(
  tableSecurity.rows.length === 3 && tableSecurity.rows.every((row) => row.relrowsecurity && row.relforcerowsecurity),
  'all Undal foundation tables enable and force row-level security',
  JSON.stringify(tableSecurity.rows),
);

await expectFail(db, ANON, `select * from undal.vendor`, '42501', 'anonymous callers cannot read the private vendor table');
await db.exec(`
  insert into undal.identity(firebase_uid) values ('${OWNER_UID}');
  insert into undal.category(category_key, label_en, label_bn)
    values ('${CATEGORY}', 'Proof category', 'পরীক্ষা');
  insert into undal.vendor(id, owner_firebase_uid, public_slug, public_name, vendor_type,
                           category_key, latitude, longitude, delivery_radius_m,
                           approval_state, operational_state)
  values
    ('00000000-0000-4000-8000-000000000101', '${OWNER_UID}', 'proof-near', 'Proof Near',
      'restaurant', '${CATEGORY}', 24.894900, 91.868700, 5000, 'approved', 'online'),
    ('00000000-0000-4000-8000-000000000102', '${OWNER_UID}', 'proof-far', 'Proof Far',
      'home_kitchen', '${CATEGORY}', 24.930000, 91.868700, 5000, 'approved', 'online'),
    ('00000000-0000-4000-8000-000000000103', '${OWNER_UID}', 'proof-pending', 'Proof Pending',
      'restaurant', '${CATEGORY}', 24.894900, 91.868700, 5000, 'pending', 'online'),
    ('00000000-0000-4000-8000-000000000104', '${OWNER_UID}', 'proof-offline', 'Proof Offline',
      'restaurant', '${CATEGORY}', 24.894900, 91.868700, 5000, 'approved', 'offline'),
    ('00000000-0000-4000-8000-000000000105', '${OWNER_UID}', 'proof-outside-radius', 'Proof Outside',
      'restaurant', '${CATEGORY}', 24.894900, 91.868700, 100, 'approved', 'online');
`);

const all = await asAnon(
  db,
  `select public.undal_public_catalog_v1(24.8949, 91.8687, null, 20, null, null) as result`,
  'public catalog RPC returns its narrowly projected catalog',
);
const result = all?.rows[0]?.result;
const listed = result?.items ?? [];
check(listed.length === 2, 'only eligible nearby, approved, online records are returned', JSON.stringify(listed));
check(
  listed.map((item) => item.slug).join(',') === 'proof-near,proof-far',
  'results sort by crow-fly distance and exclude pending, offline, and outside-radius rows',
  JSON.stringify(listed.map((item) => item.slug)),
);
check(
  listed.every((item) => !('latitude' in item) && !('longitude' in item)),
  'public projection does not expose precise vendor or home-kitchen coordinates',
  JSON.stringify(listed),
);

const firstPage = await asAnon(
  db,
  `select public.undal_public_catalog_v1(24.8949, 91.8687, null, 1, null, null) as result`,
  'catalog page limit is applied before cursor continuation',
);
const page = firstPage?.rows[0]?.result;
check(page?.items?.length === 1 && page?.has_more === true, 'first page exposes one item and signals continuation', JSON.stringify(page));
const tail = page?.items?.[0];
const secondPage = await asAnon(
  db,
  `select public.undal_public_catalog_v1(24.8949, 91.8687, null, 1, ${tail?.distance_m}, '${tail?.id}') as result`,
  'keyset cursor continues without offset pagination',
);
check(
  secondPage?.rows[0]?.result?.items?.[0]?.slug === 'proof-far'
    && secondPage?.rows[0]?.result?.has_more === false,
  'cursor continuation neither repeats nor skips a vendor',
  JSON.stringify(secondPage?.rows[0]?.result),
);

await expectFail(
  db,
  ANON,
  `select public.undal_public_catalog_v1(91, 0, null, 20, null, null)`,
  '22023',
  'invalid latitude is rejected by the database boundary too',
);
await expectFail(
  db,
  ANON,
  `select public.undal_public_catalog_v1(24, 91, null, 51, null, null)`,
  '22023',
  'database caps page size independently of the Worker',
);

await db.close();
process.exit(summary() === 0 ? 0 : 1);
