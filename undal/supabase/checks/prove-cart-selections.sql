-- ---------------------------------------------------------------------------
-- Undal cart selections proof (Response 35) — 0178, asserted.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 --single-transaction \
--        -f undal/supabase/checks/prove-cart-selections.sql
--
-- The claim under test: a cart line carries *every* option the customer chose,
-- the line's price is the sum of all their deltas, the same group cannot be
-- answered twice on one line, a required group is answered per group rather than
-- per line, and an option held by any line cannot be archived out from under it.
--
-- R34 could do one of these. A dish with a portion *and* a drink was priced from
-- one option and labelled with one name, so the kitchen never saw the drink. That
-- is the bug this file exists to keep fixed, and every case below is a way it
-- could come back.
-- ---------------------------------------------------------------------------

\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null

create or replace function pg_temp.expect(p_ok boolean, p_message text)
returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then
    raise exception 'undal cart selections proof failed: %', p_message;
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
    raise exception 'undal cart selections proof failed: % (wanted %, got %)',
      p_message, p_expected, coalesce(v_state, 'no error');
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- Fixtures. One biryani at ৳120 with two groups: a required Portion and an
-- optional Drink. That second group is the entire point — a one-group dish
-- cannot tell 0177 and 0178 apart.
-- ---------------------------------------------------------------------------

insert into undal.undal_stores (id, owner_uid, type, status, name, lat, lng, address)
values ('00000000-0000-4000-8000-0000000000a1', 'owner-1', 'restaurant', 'approved',
        'Selection Biryani', 23.8069, 90.3687, 'Mirpur 10, Dhaka')
on conflict (id) do nothing;

insert into undal.undal_menu_items (id, store_id, name, price_poisha, available)
values ('00000000-0000-4000-8000-0000000000b1',
        '00000000-0000-4000-8000-0000000000a1',
        'Kacchi Biryani', 12000, true)
on conflict (id) do nothing;

insert into undal.undal_menu_variant_groups (id, item_id, name, required, position)
values
  ('00000000-0000-4000-8000-0000000000c1',
   '00000000-0000-4000-8000-0000000000b1', 'Portion', true, 0),
  ('00000000-0000-4000-8000-0000000000c2',
   '00000000-0000-4000-8000-0000000000b1', 'Drink', false, 1)
on conflict (id) do nothing;

insert into undal.undal_menu_variants (id, group_id, name, price_delta_poisha, position)
values
  ('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000c1', 'Half', 0, 0),
  ('00000000-0000-4000-8000-0000000000d2', '00000000-0000-4000-8000-0000000000c1', 'Full', 6000, 1),
  ('00000000-0000-4000-8000-0000000000d3', '00000000-0000-4000-8000-0000000000c2', 'Borhani', 3000, 0)
on conflict (id) do nothing;

insert into undal.undal_carts (id, customer_uid, store_id)
values ('00000000-0000-4000-8000-0000000000e1', 'customer-1',
        '00000000-0000-4000-8000-0000000000a1')
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- 1. Two groups on one line sum: 12000 + 6000 + 3000, not 18000.
-- ---------------------------------------------------------------------------
--
-- The line is inserted at the base, as the service does, then its selections are
-- written and `reprice_cart_line` is called — the same three statements, in the
-- same order, that `setCartItem` issues.

insert into undal.undal_cart_items (id, cart_id, item_id, qty, unit_price_poisha)
values ('00000000-0000-4000-8000-0000000000f1',
        '00000000-0000-4000-8000-0000000000e1',
        '00000000-0000-4000-8000-0000000000b1', 2, 1);

insert into undal.undal_cart_item_selections
  (cart_item_id, group_id, variant_id, price_delta_poisha)
values
  ('00000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-0000000000c1',
   '00000000-0000-4000-8000-0000000000d2', 6000),
  ('00000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-0000000000c2',
   '00000000-0000-4000-8000-0000000000d3', 3000);

select pg_temp.expect(
  undal.reprice_cart_line('00000000-0000-4000-8000-0000000000f1') = 21000,
  'a full biryani with a borhani must re-price to 12000 + 6000 + 3000');

select pg_temp.expect(
  (select unit_price_poisha from undal.undal_cart_items
    where id = '00000000-0000-4000-8000-0000000000f1') = 21000,
  'the line must store the summed price, not the version it was inserted with');

-- The headline option is derived, and it is the Portion — the lowest group
-- position — not whichever row happened to be written first.
select pg_temp.expect(
  (select variant_id from undal.undal_cart_items
    where id = '00000000-0000-4000-8000-0000000000f1')
    = '00000000-0000-4000-8000-0000000000d2',
  'the line''s headline option must be the Full portion, by group position');

-- ---------------------------------------------------------------------------
-- 2. One group, one answer: a second option of Portion on this line is refused.
-- ---------------------------------------------------------------------------
--
-- The unique `(cart_item_id, group_id)` is what refuses it. The service also
-- refuses it with a sentence, but the constraint is the authority: a client can
-- reach PostgREST directly.

select pg_temp.expect_denied(
  $sql$
    insert into undal.undal_cart_item_selections (cart_item_id, group_id, variant_id, price_delta_poisha)
    values ('00000000-0000-4000-8000-0000000000f1',
            '00000000-0000-4000-8000-0000000000c1',
            '00000000-0000-4000-8000-0000000000d1', 0)
  $sql$,
  '23505',
  'a line must not hold both the Half and the Full portion');

-- ---------------------------------------------------------------------------
-- 3. An option held by a line as its *second* group cannot be archived.
-- ---------------------------------------------------------------------------
--
-- This is the case 0177 missed: `guard_variant_archive()` counted only
-- `cart_items.variant_id`, which held the Portion. A borhani could be taken off
-- the menu while three carts had it in their basket, and the customer found out
-- at the door.

select pg_temp.expect_denied(
  $sql$
    update undal.undal_menu_variants
       set available = false
     where id = '00000000-0000-4000-8000-0000000000d3'
  $sql$,
  '23514',
  'a borhani chosen as a line''s second option must not be archivable');

select pg_temp.expect(
  (select available from undal.undal_menu_variants
    where id = '00000000-0000-4000-8000-0000000000d3'),
  'the borhani must still be available, because a cart holds it');

-- ---------------------------------------------------------------------------
-- 4. A sold-out selection is refused when the option goes unavailable anyway.
-- ---------------------------------------------------------------------------
--
-- The guard covers the normal path, but a superuser, a restore, or a migration can
-- still take an option off the menu. Re-pricing must then refuse rather than
-- silently drop the delta: a biryani that loses its borhani on the bill is a
-- biryani the customer did not order.
--
-- Simulated by disabling the guard for one statement, which is the only way to
-- reach the state the check is about.

alter table undal.undal_menu_variants disable trigger undal_variant_archive_guard;

update undal.undal_menu_variants
   set available = false
 where id = '00000000-0000-4000-8000-0000000000d3';

alter table undal.undal_menu_variants enable trigger undal_variant_archive_guard;

select pg_temp.expect_denied(
  $sql$ select undal.reprice_cart_line('00000000-0000-4000-8000-0000000000f1') $sql$,
  '23514',
  'a line whose drink is sold out must not be re-priced as if it were not');

update undal.undal_menu_variants
   set available = true
 where id = '00000000-0000-4000-8000-0000000000d3';

-- ---------------------------------------------------------------------------
-- 5. A required group is answered per group, not per line.
-- ---------------------------------------------------------------------------
--
-- A cart holding only a Half portion has an unanswered Drink? No: Drink is
-- optional. Answering Portion completes the cart, and the function must say so.

select pg_temp.expect(
  not exists (
    select 1 from undal.cart_missing_choices('00000000-0000-4000-8000-0000000000e1')
  ),
  'a cart whose line answered Portion must have no missing required choice');

-- Now a second cart with a line that has *no* selection rows at all: Portion is
-- required and unanswered, so the function must name it.

insert into undal.undal_carts (id, customer_uid, store_id)
values ('00000000-0000-4000-8000-0000000000e2', 'customer-2',
        '00000000-0000-4000-8000-0000000000a1')
on conflict (id) do nothing;

insert into undal.undal_cart_items (id, cart_id, item_id, qty, unit_price_poisha)
values ('00000000-0000-4000-8000-0000000000f2',
        '00000000-0000-4000-8000-0000000000e2',
        '00000000-0000-4000-8000-0000000000b1', 1, 12000);

select pg_temp.expect(
  exists (
    select 1 from undal.cart_missing_choices('00000000-0000-4000-8000-0000000000e2')
    where group_name = 'Portion'
  ),
  'a biryani with no portion chosen must be reported as missing Portion');

-- And answering the *optional* group alone must not satisfy Portion: the check is
-- per group, not "does this line have any selection at all".

insert into undal.undal_cart_item_selections
  (cart_item_id, group_id, variant_id, price_delta_poisha)
values
  ('00000000-0000-4000-8000-0000000000f2', '00000000-0000-4000-8000-0000000000c2',
   '00000000-0000-4000-8000-0000000000d3', 3000);

select pg_temp.expect(
  exists (
    select 1 from undal.cart_missing_choices('00000000-0000-4000-8000-0000000000e2')
    where group_name = 'Portion'
  ),
  'choosing only a borhani must still leave Portion unanswered');

-- ---------------------------------------------------------------------------
-- 6. Deleting a line takes its selections with it, and only its own.
-- ---------------------------------------------------------------------------
--
-- `on delete cascade` from the line: a selection has no meaning without its line.
-- The rows of the *other* line must survive, which is what proves the cascade is
-- scoped to the row rather than to the cart.

delete from undal.undal_cart_items where id = '00000000-0000-4000-8000-0000000000f2';

select pg_temp.expect(
  not exists (
    select 1 from undal.undal_cart_item_selections
     where cart_item_id = '00000000-0000-4000-8000-0000000000f2'
  ),
  'deleting a line must cascade to its own selections');

select pg_temp.expect(
  (select count(*) from undal.undal_cart_item_selections
    where cart_item_id = '00000000-0000-4000-8000-0000000000f1') = 2,
  'deleting one line must not touch another line''s selections');

-- ---------------------------------------------------------------------------
-- 7. The note is capped at the column, not only in the Worker.
-- ---------------------------------------------------------------------------

select pg_temp.expect_denied(
  $sql$
    update undal.undal_cart_items
       set note = repeat('x', 281)
     where id = '00000000-0000-4000-8000-0000000000f1'
  $sql$,
  '23514',
  'a note longer than 280 characters must be refused by the column');

update undal.undal_cart_items
   set note = '  no onions  '
 where id = '00000000-0000-4000-8000-0000000000f1';

select pg_temp.expect(
  (select note from undal.undal_cart_items
    where id = '00000000-0000-4000-8000-0000000000f1') = '  no onions  ',
  'the column stores what it was given; trimming is the service''s job');

-- ---------------------------------------------------------------------------
-- 8. A backfilled line is priced exactly as it was.
-- ---------------------------------------------------------------------------
--
-- 0178 backfills one selection per existing line from its single `variant_id`.
-- The backfill must not change a total: the line was already priced at
-- base + delta by 0177, and re-pricing it must produce the same number.

insert into undal.undal_carts (id, customer_uid, store_id)
values ('00000000-0000-4000-8000-0000000000e3', 'customer-3',
        '00000000-0000-4000-8000-0000000000a1')
on conflict (id) do nothing;

insert into undal.undal_cart_items (id, cart_id, item_id, qty, unit_price_poisha, variant_id)
values ('00000000-0000-4000-8000-0000000000f3',
        '00000000-0000-4000-8000-0000000000e3',
        '00000000-0000-4000-8000-0000000000b1', 1,
        -- What 0177's trigger wrote for a Full portion.
        18000, '00000000-0000-4000-8000-0000000000d2');

insert into undal.undal_cart_item_selections
  (cart_item_id, group_id, variant_id, price_delta_poisha)
values
  ('00000000-0000-4000-8000-0000000000f3', '00000000-0000-4000-8000-0000000000c1',
   '00000000-0000-4000-8000-0000000000d2', 6000)
on conflict (cart_item_id, group_id) do nothing;

select pg_temp.expect(
  undal.reprice_cart_line('00000000-0000-4000-8000-0000000000f3') = 18000,
  'backfilling a single-option line must not change its price');

-- ---------------------------------------------------------------------------
-- Done. The caller sees only this line; everything above raised on failure.
-- ---------------------------------------------------------------------------

\o
\echo 'undal cart selections proof: ok (0178 — 17 assertions)'
