/**
 * 0229: ratings are attributed to the thing actually reviewed.
 *
 * `mk_reviews` rates vendors (its only FK besides the order is `vendor_id`),
 * so 0228's COD-product branch — which copied the vendor's average onto each
 * product — made the edge emit borrowed stars as a product's aggregateRating.
 * 0229 removes the fields from the COD product branch and selects them on the
 * vendor branch instead, where they describe the Store the reviews are about.
 * The legacy `products` branch keeps its genuine per-product rating.
 *
 * This harness seeds one vendor with two delivered-order reviews (5 and 3), a
 * second vendor with none, a COD product from the first vendor, and a legacy
 * product with rating_sum 9 over rating_count 2 — then reads all four entities
 * back as anon and checks the attribution.
 */
import { asAnon, check, makeDb, summary } from './lib.mjs';

const db = await makeDb();

await db.exec(`
  insert into public.profiles (uid, username, display_name, role, status) values
    ('v229-owner', 'vendor229', 'Vendor 229', 'member', 'active'),
    ('v229-owner2', 'vendor229b', 'Vendor 229b', 'member', 'active'),
    ('v229-customer', 'customer229', 'Customer 229', 'member', 'active');
`);

for (const [owner, shop, slug, txn, label] of [
  ['v229-owner', 'Honest Store 229', 'honest-store-229', 'TXN-229-SHOP1', 'Zindabazar, Sylhet'],
  ['v229-owner2', 'Quiet Store 229', 'quiet-store-229', 'TXN-229-SHOP2', 'Ambarkhana, Sylhet'],
]) {
  await db.query(
    `insert into public.mk_vendor_applications (
       owner_uid, full_name, shop_name, nid_number, mobile, vendor_type, address_line, lat, lng,
       place_label, package_code, agreements, payment_sender, payment_holder, payment_txn_id, status
     ) values (
       $1, 'Owner 229', $2, '1234567890', '01712345678', 'electronics',
       'House 1, Road 2, Zindabazar', 24.8949, 91.8687, $3, '10',
       '{"terms":true,"privacy":true,"vendor_policy":true,"cod_policy":true,"self_delivery":true,"accuracy":true}'::jsonb,
       '01712345678', 'Owner 229', $4, 'approved'
     )`,
    [owner, shop, label, txn],
  );
  const app = await db.query(`select id from public.mk_vendor_applications where owner_uid = $1`, [
    owner,
  ]);
  await db.query(
    `insert into public.mk_vendors (owner_uid, application_id, slug, name, vendor_type, mobile,
       address_line, lat, lng, place_label, description, status)
     values ($1, $2, $3, $4, 'electronics', '01712345678',
       'House 1, Road 2, Zindabazar', 24.8949, 91.8687, $5, 'Sells honestly since 229.', 'active')`,
    [owner, app.rows[0].id, slug, shop, label],
  );
  // A shop can only sell while credited; the ledger balance is the credit count.
  await db.query(
    `insert into public.mk_credit_ledger (vendor_id, kind, orders_delta, memo)
     select id, 'purchase', 10, 'Credit package 10' from public.mk_vendors where slug = $1`,
    [slug],
  );
}

const vendor = await db.query(`select id from public.mk_vendors where slug = 'honest-store-229'`);
const vendorId = vendor.rows[0].id;

await db.query(
  `insert into public.mk_products (vendor_id, slug, name, description, price_poisha, stock, images, status)
   values ($1, 'honest-rice-229', 'Honest Rice 5kg', 'Fresh aromatic rice.', 45000, 9,
           array['https://i.ibb.co/example/rice229.jpg'], 'active')`,
  [vendorId],
);
await db.query(
  `insert into public.mk_products (vendor_id, slug, name, description, price_poisha, stock, images, status)
   values ($1, 'honest-draft-229', 'Honest Draft', '', 1000, 1, '{}', 'draft')`,
  [vendorId],
);
const product = await db.query(`select id from public.mk_products where slug = 'honest-rice-229'`);
const draft = await db.query(`select id from public.mk_products where slug = 'honest-draft-229'`);

// Two delivered orders, reviewed 5 and 3 stars: the vendor average is 4.0.
for (const [code, rating] of [
  ['BSD-202229-AAA29', 5],
  ['BSD-202229-AAA30', 3],
]) {
  await db.query(
    `insert into public.mk_orders (code, customer_uid, vendor_id, status, subtotal_poisha,
       delivery_fee_poisha, total_poisha, customer_name, customer_phone, address_line, lat, lng,
       place_label, delivered_at)
     values ($1, 'v229-customer', $2, 'delivered', 45000, 6000, 51000,
       'Customer 229', '01712345678', 'House 9, Road 9, Sylhet', 24.8949, 91.8687,
       'Zindabazar, Sylhet', now())`,
    [code, vendorId],
  );
  await db.query(
    `insert into public.mk_reviews (order_id, vendor_id, customer_uid, rating, body)
     select id, $2, 'v229-customer', $3, 'Reviewed in harness 229.'
       from public.mk_orders where code = $1`,
    [code, vendorId, rating],
  );
}

// Legacy shop + product with its own genuine rating: 9 stars over 2 ratings.
await db.query(`
  insert into public.shops (slug, name, owner_uid, status)
  values ('legacy-shop-229', 'Legacy Shop 229', 'v229-owner', 'active')`);
await db.query(`
  insert into public.products (shop_id, slug, title, summary, description, price, currency,
                                 stock, status, rating_sum, rating_count)
  select id, 'legacy-widget-229', 'Legacy Widget 229', 'A fine widget.', 'A very fine widget.',
         25000, 'BDT', 4, 'active', 9, 2
    from public.shops where slug = 'legacy-shop-229'`);

// --- COD product: no borrowed vendor rating -----------------------------------
const cod = await asAnon(
  db,
  `select public.seo_entity_for_path('/marketplace/product/${product.rows[0].id}') as entity`,
  'anon reads the COD product entity',
);
const codEntity = cod?.rows[0]?.entity;
check(codEntity?.kind === 'product', 'COD entity kind is product', JSON.stringify(codEntity));
check(Number(codEntity?.price) === 450, 'COD price in taka reaches the edge', codEntity?.price);
check(
  codEntity !== null && typeof codEntity === 'object' && !('rating_value' in codEntity),
  'COD product carries no rating_value (0229)',
  JSON.stringify(codEntity),
);
check(
  codEntity !== null && typeof codEntity === 'object' && !('review_count' in codEntity),
  'COD product carries no review_count (0229)',
  JSON.stringify(codEntity),
);

// --- Vendor (Store): the reviews really do rate this vendor -------------------
const store = await asAnon(
  db,
  `select public.seo_entity_for_path('/marketplace/shop/honest-store-229') as entity`,
  'anon reads the vendor entity',
);
const storeEntity = store?.rows[0]?.entity;
check(storeEntity?.kind === 'vendor', 'vendor entity kind is vendor', JSON.stringify(storeEntity));
check(
  Number(storeEntity?.rating_value) === 4,
  'vendor rating_value is the review average (5+3)/2',
  storeEntity?.rating_value,
);
check(storeEntity?.review_count === 2, 'vendor review_count is 2', storeEntity?.review_count);

// --- Vendor without reviews: count zero, average null -------------------------
const quiet = await asAnon(
  db,
  `select public.seo_entity_for_path('/marketplace/shop/quiet-store-229') as entity`,
  'anon reads the unreviewed vendor entity',
);
const quietEntity = quiet?.rows[0]?.entity;
check(
  quietEntity?.kind === 'vendor',
  'unreviewed vendor still resolves',
  JSON.stringify(quietEntity),
);
check(
  quietEntity?.review_count === 0,
  'unreviewed vendor review_count is 0',
  quietEntity?.review_count,
);
check(
  quietEntity?.rating_value === null,
  'unreviewed vendor rating_value is null, not 0',
  quietEntity?.rating_value,
);

// --- Legacy product: genuine per-product rating untouched ---------------------
const legacy = await asAnon(
  db,
  `select public.seo_entity_for_path('/shop/legacy-widget-229') as entity`,
  'anon reads the legacy product entity',
);
const legacyEntity = legacy?.rows[0]?.entity;
check(
  legacyEntity?.kind === 'product',
  'legacy entity kind is product',
  JSON.stringify(legacyEntity),
);
check(
  Number(legacyEntity?.rating_value) === 4.5,
  'legacy rating_value is rating_sum/rating_count',
  legacyEntity?.rating_value,
);
check(legacyEntity?.review_count === 2, 'legacy review_count is 2', legacyEntity?.review_count);

// --- Draft COD product answers null, as before --------------------------------
const draftEntity = await asAnon(
  db,
  `select public.seo_entity_for_path('/marketplace/product/${draft.rows[0].id}') as entity`,
  'anon asks for a draft COD product',
);
check(draftEntity?.rows[0]?.entity === null, 'a draft COD product answers null');

process.exitCode = summary() > 0 ? 1 : 0;
