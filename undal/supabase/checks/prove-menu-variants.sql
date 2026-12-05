-- ---------------------------------------------------------------------------
-- Undal menu variants proof (Response 34) — 0177, asserted.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 --single-transaction \
--        -f undal/supabase/checks/prove-menu-variants.sql
--
-- The claim under test: a cart line is priced by the database for the option it
-- chose, the option must belong to the item, a sold-out option cannot be bought,
-- a required group must be answered before the cart is complete, and an option
-- held by an open cart cannot be archived out from under it.
--
-- Every one of these is enforced in Postgres rather than in the Worker, because
-- the Worker writes on the service role — RLS does not run there — and a
-- client can reach PostgREST directly with a token.
-- ---------------------------------------------------------------------------

\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null

create or replace function pg_temp.expect(p_ok boolean, p_message text)
returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then
    raise exception 'undal menu variants proof failed: %', p_message;
  end if;
end
$$;

create or replace function pg_temp.expect_denied(p_sql text, p_expected text, p_message text)
returns void language plpgsql as $$
declare
  v_ok boolean := false;
  v_state text;
begin
  begin
    execute p_sql;
  exception when others then
    v_state := sqlstate;
    v_ok := (p_expected = '*' or sqlstate = p_expected);
  end;
  if not v_ok then
    raise exception 'undal menu variants proof failed: % (wanted %, got %)',
      p_message, p_expected, coalesce(v_state, 'no error');
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- Fixtures. One store, one biryani at ৳120, one group, two options.
-- ---------------------------------------------------------------------------

-- The store needs the columns 0154 actually declares: a type, and a plausible
-- point. `type` has no default and is an enum, so a bare insert would fail on the
-- first column rather than on anything this proof is about.
insert into undal.undal_stores (id, owner_uid, type, status, name, lat, lng, address)
values ('00000000-0000-4000-8000-0000000000a1', 'owner-1', 'restaurant', 'approved',
        'Variant Biryani', 23.8069, 90.3687, 'Mirpur 10, Dhaka')
on conflict (id) do nothing;

insert into undal.undal_menu_items (id, store_id, name, price_poisha, available)
values ('00000000-0000-4000-8000-0000000000b1',
        '00000000-0000-4000-8000-0000000000a1',
        'Kacchi Biryani', 12000, true)
on conflict (id) do nothing;

-- A second item, to prove an option cannot be borrowed across items.
insert into undal.undal_menu_items (id, store_id, name, price_poisha, available)
values ('00000000-0000-4000-8000-0000000000b2',
        '00000000-0000-4000-8000-0000000000a1',
        'Borhani', 3000, true)
on conflict (id) do nothing;

insert into undal.undal_menu_variant_groups (id, item_id, name, required, position)
values ('00000000-0000-4000-8000-0000000000c1',
        '00000000-0000-4000-8000-0000000000b1',
        'Portion', true, 0)
on conflict (id) do nothing;

insert into undal.undal_menu_variants (id, group_id, name, price_delta_poisha, position)
values
  ('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000c1', 'Half', 0, 0),
  ('00000000-0000-4000-8000-0000000000d2', '00000000-0000-4000-8000-0000000000c1', 'Full', 6000, 1)
on conflict (id) do nothing;

insert into undal.undal_carts (id, customer_uid, store_id)
values ('00000000-0000-4000-8000-0000000000e1', 'customer-1',
        '00000000-0000-4000-8000-0000000000a1')
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- 1. The option's price is the item's plus its delta, and the client cannot say
--    otherwise.
-- ---------------------------------------------------------------------------

insert into undal.undal_cart_items (id, cart_id, item_id, qty, unit_price_poisha, variant_id)
values ('00000000-0000-4000-8000-0000000000f1',
        '00000000-0000-4000-8000-0000000000e1',
        '00000000-0000-4000-8000-0000000000b1',
        1, 1, '00000000-0000-4000-8000-0000000000d2');

select pg_temp.expect(
  (select unit_price_poisha from undal.undal_cart_items
    where id = '00000000-0000-4000-8000-0000000000f1') = 18000,
  'a full portion must be priced 12000 + 6000, not the 1 the client sent');

-- The same line with the cheaper option, in a second cart.
insert into undal.undal_carts (id, customer_uid, store_id)
values ('00000000-0000-4000-8000-0000000000e2', 'customer-2',
        '00000000-0000-4000-8000-0000000000a1')
on conflict (id) do nothing;

insert into undal.undal_cart_items (id, cart_id, item_id, qty, unit_price_poisha, variant_id)
values ('00000000-0000-4000-8000-0000000000f2',
        '00000000-0000-4000-8000-0000000000e2',
        '00000000-0000-4000-8000-0000000000b1',
        1, 999999, '00000000-0000-4000-8000-0000000000d1');

select pg_temp.expect(
  (select unit_price_poisha from undal.undal_cart_items
    where id = '00000000-0000-4000-8000-0000000000f2') = 12000,
  'a half portion must be priced at the base, not the client''s 999999');

-- An item with no option chosen is priced at its base, which is what makes the
-- delta model honest: the base is a real, buyable price.
insert into undal.undal_carts (id, customer_uid, store_id)
values ('00000000-0000-4000-8000-0000000000e3', 'customer-3',
        '00000000-0000-4000-8000-0000000000a1')
on conflict (id) do nothing;

insert into undal.undal_cart_items (id, cart_id, item_id, qty, unit_price_poisha)
values ('00000000-0000-4000-8000-0000000000f3',
        '00000000-0000-4000-8000-0000000000e3',
        '00000000-0000-4000-8000-0000000000b2', 1, 1);

select pg_temp.expect(
  (select unit_price_poisha from undal.undal_cart_items
    where id = '00000000-0000-4000-8000-0000000000f3') = 3000,
  'an item with no option is priced at its base');

-- ---------------------------------------------------------------------------
-- 2. An option that belongs to another item is refused.
-- ---------------------------------------------------------------------------

insert into undal.undal_carts (id, customer_uid, store_id)
values ('00000000-0000-4000-8000-0000000000e4', 'customer-4',
        '00000000-0000-4000-8000-0000000000a1')
on conflict (id) do nothing;

select pg_temp.expect_denied(
  $sql$
    insert into undal.undal_cart_items (cart_id, item_id, qty, unit_price_poisha, variant_id)
    values ('00000000-0000-4000-8000-0000000000e4',
            '00000000-0000-4000-8000-0000000000b2',
            1, 0, '00000000-0000-4000-8000-0000000000d2')
  $sql$,
  '23514',
  'a Borhani line must not be allowed to carry the biryani''s Full option');

-- ---------------------------------------------------------------------------
-- 3. A sold-out option cannot be bought.
-- ---------------------------------------------------------------------------

update undal.undal_menu_variants
   set available = false
 where id = '00000000-0000-4000-8000-0000000000d1';

select pg_temp.expect_denied(
  $sql$
    insert into undal.undal_cart_items (cart_id, item_id, qty, unit_price_poisha, variant_id)
    values ('00000000-0000-4000-8000-0000000000e4',
            '00000000-0000-4000-8000-0000000000b1',
            1, 0, '00000000-0000-4000-8000-0000000000d1')
  $sql$,
  '23514',
  'a sold-out option must not be addable to a cart');

-- ...and the same for the item itself, which 0161 already enforced and which this
-- proof re-establishes because 0177 replaced the function.
update undal.undal_menu_items
   set available = false
 where id = '00000000-0000-4000-8000-0000000000b2';

select pg_temp.expect_denied(
  $sql$
    insert into undal.undal_cart_items (cart_id, item_id, qty, unit_price_poisha)
    values ('00000000-0000-4000-8000-0000000000e4',
            '00000000-0000-4000-8000-0000000000b2', 1, 0)
  $sql$,
  '23514',
  'a sold-out item must not be addable to a cart');

update undal.undal_menu_items set available = true where id = '00000000-0000-4000-8000-0000000000b2';

-- ---------------------------------------------------------------------------
-- 4. An option held by an open cart cannot be archived out from under it.
-- ---------------------------------------------------------------------------

select pg_temp.expect_denied(
  $sql$
    update undal.undal_menu_variants
       set available = false
     where id = '00000000-0000-4000-8000-0000000000d2'
  $sql$,
  '23514',
  'the Full option is in an open cart and must not be archived');

-- Editing something other than availability on a held option is a normal edit.
update undal.undal_menu_variants
   set name = 'Full plate'
 where id = '00000000-0000-4000-8000-0000000000d2';

select pg_temp.expect(
  (select name from undal.undal_menu_variants
    where id = '00000000-0000-4000-8000-0000000000d2') = 'Full plate',
  'renaming a held option must be allowed');

-- ---------------------------------------------------------------------------
-- 5. A required group that no line has answered makes the cart incomplete.
-- ---------------------------------------------------------------------------

-- The cart holding only the Borhani has no biryani, so nothing is missing.
select pg_temp.expect(
  (select count(*) from undal.cart_missing_choices('00000000-0000-4000-8000-0000000000e3')) = 0,
  'a cart with no variant item has no missing choices');

-- A new cart holding the biryani with no option: the Portion group is unanswered.
insert into undal.undal_carts (id, customer_uid, store_id)
values ('00000000-0000-4000-8000-0000000000e5', 'customer-5',
        '00000000-0000-4000-8000-0000000000a1')
on conflict (id) do nothing;

insert into undal.undal_cart_items (id, cart_id, item_id, qty, unit_price_poisha)
values ('00000000-0000-4000-8000-0000000000f5',
        '00000000-0000-4000-8000-0000000000e5',
        '00000000-0000-4000-8000-0000000000b1', 1, 0);

select pg_temp.expect(
  (select count(*) from undal.cart_missing_choices('00000000-0000-4000-8000-0000000000e5')) = 1,
  'a biryani with no portion chosen must make the cart incomplete');

select pg_temp.expect(
  (select group_name from undal.cart_missing_choices('00000000-0000-4000-8000-0000000000e5')) = 'Portion',
  'the missing choice must name the group so the screen can ask');

-- Choosing a portion completes it.
update undal.undal_cart_items
   set variant_id = '00000000-0000-4000-8000-0000000000d2'
 where id = '00000000-0000-4000-8000-0000000000f5';

select pg_temp.expect(
  (select count(*) from undal.cart_missing_choices('00000000-0000-4000-8000-0000000000e5')) = 0,
  'choosing the portion must complete the cart');

select pg_temp.expect(
  (select unit_price_poisha from undal.undal_cart_items
    where id = '00000000-0000-4000-8000-0000000000f5') = 18000,
  'the update that chose an option must also re-price the line');

-- ---------------------------------------------------------------------------
-- 6. One line per item *and* option: two sizes are two lines, one size twice is
--    still one line.
-- ---------------------------------------------------------------------------

insert into undal.undal_cart_items (cart_id, item_id, qty, unit_price_poisha, variant_id)
values ('00000000-0000-4000-8000-0000000000e2',
        '00000000-0000-4000-8000-0000000000b1',
        1, 0, '00000000-0000-4000-8000-0000000000d2');

select pg_temp.expect(
  (select count(*) from undal.undal_cart_items
    where cart_id = '00000000-0000-4000-8000-0000000000e2') = 2,
  'half and full of the same biryani must be two lines of one cart');

select pg_temp.expect_denied(
  $sql$
    insert into undal.undal_cart_items (cart_id, item_id, qty, unit_price_poisha, variant_id)
    values ('00000000-0000-4000-8000-0000000000e2',
            '00000000-0000-4000-8000-0000000000b1',
            1, 0, '00000000-0000-4000-8000-0000000000d2')
  $sql$,
  '23505',
  'the same option twice in one cart must be a quantity change, not a second line');

-- ---------------------------------------------------------------------------
-- 7. The delta cannot be negative, and the group name is unique per item.
-- ---------------------------------------------------------------------------

select pg_temp.expect_denied(
  $sql$
    insert into undal.undal_menu_variants (group_id, name, price_delta_poisha)
    values ('00000000-0000-4000-8000-0000000000c1', 'Discount', -100)
  $sql$,
  '23514',
  'a negative delta would make an option cheaper than the item');

select pg_temp.expect_denied(
  $sql$
    insert into undal.undal_menu_variant_groups (item_id, name)
    values ('00000000-0000-4000-8000-0000000000b1', 'Portion')
  $sql$,
  '23505',
  'one item cannot have two groups with the same name');

select pg_temp.expect_denied(
  $sql$
    insert into undal.undal_menu_variant_groups (item_id, name, multi_select)
    values ('00000000-0000-4000-8000-0000000000b1', 'Extras', true)
  $sql$,
  '23514',
  'multi-select is not modelled in this version and must be refused, not ignored');

\echo '✓ menu variants: pricing, ownership, availability, completeness, archive guard'
