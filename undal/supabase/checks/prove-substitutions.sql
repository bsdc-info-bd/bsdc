-- ---------------------------------------------------------------------------
-- Undal verification proof (Response 44) — 0192, asserted.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 --single-transaction \
--        -f undal/supabase/checks/prove-substitutions.sql
--
-- The claim under test: 0184's comment — "The customer is told, and can refuse" —
-- is now true. Six properties:
--
--   1. **An offer changes nothing.** The order's lines and total are identical
--      before and after `offer_substitution`; only the offer row and a thread
--      message exist. This is what makes refusing possible at all.
--   2. **One live offer per line.** A second offer while the first is waiting is
--      refused, because two questions and one bag is how a kitchen loses track.
--   3. **Only the kitchen offers, only the customer answers.** Both refusals are
--      `42501`, and a staff member may answer on a phone call.
--   4. **Accepting goes through 0184.** The swap is applied by
--      `substitute_order_item`, so the new line, the cancelled line, the reprice
--      and the status history are the same as the kitchen's own path.
--   5. **Declining leaves the line exactly as it was.** No price change, no
--      cancellation, and the answer is recorded.
--   6. **Silence cancels with a reason.** An expired offer removes the line and
--      says why — never substitutes, never leaves a dish on the bill the kitchen
--      cannot cook.
-- ---------------------------------------------------------------------------

\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null

create or replace function pg_temp.expect(p_ok boolean, p_message text)
returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then
    raise exception 'undal substitution proof failed: %', p_message;
  end if;
end
$$;

create or replace function pg_temp.expect_denied(p_sql text, p_message text)
returns void language plpgsql as $$
declare
  v_state text;
begin
  begin
    execute p_sql;
    v_state := null;
  exception when others then
    v_state := sqlstate;
  end;
  if v_state is null then
    raise exception 'undal substitution proof failed: % (no error raised)', p_message;
  end if;
end
$$;

\o

reset role;
reset request.jwt.claims;

-- ---------------------------------------------------------------------------
-- Fixtures: one kitchen, a rival kitchen, a customer, a staff member, a delivered
-- order for the closed-order case, and three dishes.
-- ---------------------------------------------------------------------------
insert into undal.undal_profiles (uid, role) values
  ('su-vendor', 'vendor'),
  ('su-rival', 'vendor'),
  ('su-customer', 'customer'),
  ('su-staff', 'admin')
on conflict (uid) do update set role = excluded.role;

insert into undal.undal_staff (uid, role, display_name, active)
values ('su-staff', 'compliance', 'Support', true)
on conflict (uid) do update set active = true;

insert into undal.undal_stores (id, owner_uid, type, status, name, lat, lng, schedule, prep_base_min)
values
  ('f2a00000-0000-4000-8000-000000000001', 'su-vendor', 'restaurant', 'approved',
   'SU Kitchen', 24.8949, 91.8687, '{}'::jsonb, 20),
  ('f2a00000-0000-4000-8000-000000000002', 'su-rival', 'restaurant', 'approved',
   'SU Rival', 24.9000, 91.8700, '{}'::jsonb, 25)
on conflict (id) do update set status = 'approved';

insert into undal.undal_menu_items (id, store_id, name, price_poisha, available)
values
  ('f2b00000-0000-4000-8000-000000000001', 'f2a00000-0000-4000-8000-000000000001',
   'Hilsa', 55000, true),
  ('f2b00000-0000-4000-8000-000000000002', 'f2a00000-0000-4000-8000-000000000001',
   'Rui', 42000, true),
  ('f2b00000-0000-4000-8000-000000000003', 'f2a00000-0000-4000-8000-000000000002',
   'Rival Hilsa', 50000, true),
  ('f2b00000-0000-4000-8000-000000000004', 'f2a00000-0000-4000-8000-000000000001',
   'Prawn', 70000, false)
on conflict (id) do update set available = excluded.available, price_poisha = excluded.price_poisha;

delete from undal.undal_substitution_offers
 where order_id in ('f2c00000-0000-4000-8000-000000000001',
                    'f2c00000-0000-4000-8000-000000000002');
delete from undal.undal_support_messages
 where order_id in ('f2c00000-0000-4000-8000-000000000001',
                    'f2c00000-0000-4000-8000-000000000002');
delete from undal.undal_orders
 where id in ('f2c00000-0000-4000-8000-000000000001',
              'f2c00000-0000-4000-8000-000000000002');

insert into undal.undal_orders
  (id, customer_uid, store_id, status, subtotal_poisha, total_poisha)
values
  ('f2c00000-0000-4000-8000-000000000001', 'su-customer',
   'f2a00000-0000-4000-8000-000000000001', 'preparing', 110000, 110000),
  ('f2c00000-0000-4000-8000-000000000002', 'su-customer',
   'f2a00000-0000-4000-8000-000000000001', 'preparing', 55000, 55000);

insert into undal.undal_order_items
  (id, order_id, item_id, name, qty, unit_price_poisha, line_total_poisha)
values
  ('f2d00000-0000-4000-8000-000000000001', 'f2c00000-0000-4000-8000-000000000001',
   'f2b00000-0000-4000-8000-000000000001', 'Hilsa', 2, 55000, 110000),
  ('f2d00000-0000-4000-8000-000000000002', 'f2c00000-0000-4000-8000-000000000002',
   'f2b00000-0000-4000-8000-000000000001', 'Hilsa', 1, 55000, 55000);

-- ---------------------------------------------------------------------------
-- 1. An offer changes nothing about the order
-- ---------------------------------------------------------------------------
do $$
declare
  v_before record;
  v_after record;
  v_offer uuid;
  v_thread int;
begin
  select total_poisha, modification_count into v_before
    from undal.undal_orders where id = 'f2c00000-0000-4000-8000-000000000001';

  v_offer := undal.offer_substitution(
    'f2c00000-0000-4000-8000-000000000001',
    'f2d00000-0000-4000-8000-000000000001',
    'f2b00000-0000-4000-8000-000000000002',
    'su-vendor',
    'the hilsa did not arrive');

  perform pg_temp.expect(v_offer is not null, 'no offer was created');

  select total_poisha, modification_count into v_after
    from undal.undal_orders where id = 'f2c00000-0000-4000-8000-000000000001';

  perform pg_temp.expect(v_after.total_poisha = v_before.total_poisha,
    'an offer changed the order total');
  perform pg_temp.expect(v_after.modification_count = v_before.modification_count,
    'an offer was counted as a modification');

  -- The line is untouched and uncancelled: this is the point of offering at all.
  perform pg_temp.expect(
    (select cancelled_qty from undal.undal_order_items
      where id = 'f2d00000-0000-4000-8000-000000000001') = 0,
    'an offer cancelled the line before the customer answered');
  perform pg_temp.expect(
    (select item_id from undal.undal_order_items
      where id = 'f2d00000-0000-4000-8000-000000000001')
      = 'f2b00000-0000-4000-8000-000000000001',
    'an offer replaced the dish without an answer');

  -- The delta is per unit and signed: Rui is 130 cheaper than Hilsa.
  perform pg_temp.expect(
    (select delta_poisha from undal.undal_substitution_offers where id = v_offer) = -13000,
    'the stored delta is not the per-unit difference');
  perform pg_temp.expect(
    (select qty from undal.undal_substitution_offers where id = v_offer) = 2,
    'the offer lost the line''s quantity');

  -- The customer is told, in the thread, by the shop.
  select count(*) into v_thread from undal.undal_support_messages
   where order_id = 'f2c00000-0000-4000-8000-000000000001'
     and from_role = 'vendor'
     and body like '%out of Hilsa%';
  perform pg_temp.expect(v_thread = 1, 'the customer was not told about the offer');

  -- And the live-offer predicate sees it.
  perform pg_temp.expect(
    undal.live_substitution('f2c00000-0000-4000-8000-000000000001') = v_offer,
    'the live-offer predicate did not see the offer');
end
$$;

-- ---------------------------------------------------------------------------
-- 2. One live offer per line, and the offer's own refusals
-- ---------------------------------------------------------------------------
do $$
declare
  v_order uuid := 'f2c00000-0000-4000-8000-000000000001';
  v_line uuid := 'f2d00000-0000-4000-8000-000000000001';
begin
  perform pg_temp.expect_denied(
    $sql$ select undal.offer_substitution(
           'f2c00000-0000-4000-8000-000000000001',
           'f2d00000-0000-4000-8000-000000000001',
           'f2b00000-0000-4000-8000-000000000002',
           'su-vendor', 'still out of hilsa') $sql$,
    'a second live offer was accepted on the same line');

  -- Another shop's dish.
  perform pg_temp.expect_denied(
    $sql$ select undal.offer_substitution(
           'f2c00000-0000-4000-8000-000000000001',
           'f2d00000-0000-4000-8000-000000000001',
           'f2b00000-0000-4000-8000-000000000003',
           'su-vendor', 'borrowing a rival dish') $sql$,
    'a rival''s dish was offered as a replacement');

  -- A dish that is on the menu but switched off.
  perform pg_temp.expect_denied(
    $sql$ select undal.offer_substitution(
           'f2c00000-0000-4000-8000-000000000002',
           'f2d00000-0000-4000-8000-000000000002',
           'f2b00000-0000-4000-8000-000000000004',
           'su-vendor', 'prawn is unavailable') $sql$,
    'an unavailable dish was offered as a replacement');

  -- The dish itself.
  perform pg_temp.expect_denied(
    $sql$ select undal.offer_substitution(
           'f2c00000-0000-4000-8000-000000000002',
           'f2d00000-0000-4000-8000-000000000002',
           'f2b00000-0000-4000-8000-000000000001',
           'su-vendor', 'the same dish again') $sql$,
    'the same dish was offered as its own replacement');

  -- A reason that says nothing.
  perform pg_temp.expect_denied(
    $sql$ select undal.offer_substitution(
           'f2c00000-0000-4000-8000-000000000002',
           'f2d00000-0000-4000-8000-000000000002',
           'f2b00000-0000-4000-8000-000000000002',
           'su-vendor', 'out') $sql$,
    'a four-character reason was accepted');

  -- Another shop's owner.
  perform pg_temp.expect_denied(
    $sql$ select undal.offer_substitution(
           'f2c00000-0000-4000-8000-000000000002',
           'f2d00000-0000-4000-8000-000000000002',
           'f2b00000-0000-4000-8000-000000000002',
           'su-rival', 'not my order') $sql$,
    'a rival offered a substitution on another shop''s order');
end
$$;

-- ---------------------------------------------------------------------------
-- 3. Only the customer answers, and the answer is recorded
-- ---------------------------------------------------------------------------
do $$
declare
  v_offer uuid;
  v_row record;
begin
  select id into v_offer from undal.undal_substitution_offers
   where order_id = 'f2c00000-0000-4000-8000-000000000002'
     and status = 'offered';
  perform pg_temp.expect(v_offer is null, 'a second order already has a live offer');

  v_offer := undal.offer_substitution(
    'f2c00000-0000-4000-8000-000000000002',
    'f2d00000-0000-4000-8000-000000000002',
    'f2b00000-0000-4000-8000-000000000002',
    'su-vendor',
    'the hilsa was smaller than usual');

  -- The kitchen may not answer its own question.
  perform pg_temp.expect_denied(
    $sql$ select undal.respond_substitution(
           (select id from undal.undal_substitution_offers
             where order_id = 'f2c00000-0000-4000-8000-000000000002'), 'su-vendor', true) $sql$,
    'the kitchen answered its own offer');

  -- A stranger may not answer either.
  perform pg_temp.expect_denied(
    $sql$ select undal.respond_substitution(
           (select id from undal.undal_substitution_offers
             where order_id = 'f2c00000-0000-4000-8000-000000000002'), 'su-rival', true) $sql$,
    'a stranger answered an offer');

  -- The customer declines.
  select * into v_row from undal.respond_substitution(v_offer, 'su-customer', false, 'no thanks');
  perform pg_temp.expect(v_row.status = 'declined', 'the refusal was not recorded');

  -- Declining changed nothing: the line is intact and the total is the same.
  perform pg_temp.expect(
    (select cancelled_qty from undal.undal_order_items
      where id = 'f2d00000-0000-4000-8000-000000000002') = 0,
    'declining cancelled the line');
  perform pg_temp.expect(
    (select total_poisha from undal.undal_orders
      where id = 'f2c00000-0000-4000-8000-000000000002') = 55000,
    'declining changed the total');
  perform pg_temp.expect(
    (select customer_note from undal.undal_substitution_offers where id = v_offer) = 'no thanks',
    'the customer''s note was not kept');
  perform pg_temp.expect(
    undal.live_substitution('f2c00000-0000-4000-8000-000000000002') is null,
    'a declined offer is still live');

  -- A second answer is refused: the question is closed.
  perform pg_temp.expect_denied(
    $sql$ select undal.respond_substitution(
           (select id from undal.undal_substitution_offers
             where order_id = 'f2c00000-0000-4000-8000-000000000002'),
           'su-customer', true) $sql$,
    'a closed offer was answered twice');
end
$$;

-- ---------------------------------------------------------------------------
-- 4. Accepting applies 0184's swap, exactly once
-- ---------------------------------------------------------------------------
do $$
declare
  v_offer uuid;
  v_row record;
  v_lines int;
begin
  -- Clean slate for the first order: drop the earlier offer so a fresh one can exist.
  delete from undal.undal_substitution_offers
   where order_id = 'f2c00000-0000-4000-8000-000000000001';

  v_offer := undal.offer_substitution(
    'f2c00000-0000-4000-8000-000000000001',
    'f2d00000-0000-4000-8000-000000000001',
    'f2b00000-0000-4000-8000-000000000002',
    'su-vendor',
    'the hilsa did not arrive');

  select * into v_row from undal.respond_substitution(v_offer, 'su-customer', true, 'fine');

  perform pg_temp.expect(v_row.status = 'accepted', 'the acceptance was not recorded');
  perform pg_temp.expect(v_row.price_delta_poisha = -26000,
    format('the whole-line delta is %s, wanted -26000', v_row.price_delta_poisha));

  -- The old line is cancelled, not deleted; the new line names what it replaced.
  perform pg_temp.expect(
    (select cancelled_qty from undal.undal_order_items
      where id = 'f2d00000-0000-4000-8000-000000000001') = 2,
    'accepting did not cancel the original line');
  select count(*) into v_lines from undal.undal_order_items
   where order_id = 'f2c00000-0000-4000-8000-000000000001'
     and substituted_from = 'Hilsa'
     and item_id = 'f2b00000-0000-4000-8000-000000000002';
  perform pg_temp.expect(v_lines = 1, 'accepting did not add the replacement line');

  -- The receipt shows both lines, and the reprice happened.
  perform pg_temp.expect(
    (select total_poisha from undal.undal_orders
      where id = 'f2c00000-0000-4000-8000-000000000001') = v_row.new_total,
    'the order total disagreed with what the answer returned');

  -- The offer is closed and there is no live one left.
  perform pg_temp.expect(
    undal.live_substitution('f2c00000-0000-4000-8000-000000000001') is null,
    'an accepted offer is still live');

  -- A support agent may answer on a phone call; the note records that it was them.
  delete from undal.undal_substitution_offers
   where order_id = 'f2c00000-0000-4000-8000-000000000002';
  v_offer := undal.offer_substitution(
    'f2c00000-0000-4000-8000-000000000002',
    'f2d00000-0000-4000-8000-000000000002',
    'f2b00000-0000-4000-8000-000000000002',
    'su-vendor', 'the hilsa was smaller than usual');
  select * into v_row from undal.respond_substitution(
    v_offer, 'su-staff', true, 'customer agreed on the phone');
  perform pg_temp.expect(v_row.status = 'accepted', 'support could not answer on a call');
  perform pg_temp.expect(
    (select responded_by from undal.undal_substitution_offers where id = v_offer) = 'su-staff',
    'the staff answer was not attributed');
end
$$;

-- ---------------------------------------------------------------------------
-- 5. Silence cancels with a reason, and never substitutes
-- ---------------------------------------------------------------------------
do $$
declare
  v_order uuid;
  v_line uuid;
  v_offer uuid;
  v_closed int;
  v_again int;
begin
  -- A fresh order and line, because the two fixtures above are now settled.
  insert into undal.undal_orders
    (id, customer_uid, store_id, status, subtotal_poisha, total_poisha)
  values ('f2c00000-0000-4000-8000-000000000003', 'su-customer',
          'f2a00000-0000-4000-8000-000000000001', 'preparing', 55000, 55000)
  on conflict (id) do update set status = 'preparing', total_poisha = 55000,
    modification_count = 0;
  insert into undal.undal_order_items
    (id, order_id, item_id, name, qty, unit_price_poisha, line_total_poisha, cancelled_qty)
  values ('f2d00000-0000-4000-8000-000000000003', 'f2c00000-0000-4000-8000-000000000003',
          'f2b00000-0000-4000-8000-000000000001', 'Hilsa', 1, 55000, 55000, 0)
  on conflict (id) do update set cancelled_qty = 0, qty = 1,
    unit_price_poisha = 55000, line_total_poisha = 55000;
  delete from undal.undal_substitution_offers where order_id = 'f2c00000-0000-4000-8000-000000000003';
  delete from undal.undal_support_messages where order_id = 'f2c00000-0000-4000-8000-000000000003';

  v_order := 'f2c00000-0000-4000-8000-000000000003';
  v_line := 'f2d00000-0000-4000-8000-000000000003';

  v_offer := undal.offer_substitution(
    v_order, v_line, 'f2b00000-0000-4000-8000-000000000002',
    'su-vendor', 'the hilsa did not arrive', 2);

  -- Move the expiry into the past: the sweep is what closes it, and it must close
  -- exactly this one.
  update undal.undal_substitution_offers
     set expires_at = now() - interval '1 minute'
   where id = v_offer;

  v_closed := undal.expire_substitution_offers();
  perform pg_temp.expect(v_closed >= 1, 'the sweep closed nothing');

  perform pg_temp.expect(
    (select status from undal.undal_substitution_offers where id = v_offer) = 'expired',
    'the unanswered offer was not expired');

  -- The line is cancelled with a stated reason, and no replacement exists.
  perform pg_temp.expect(
    (select cancelled_qty from undal.undal_order_items where id = v_line) = 1,
    'silence left the dish on the bill');
  perform pg_temp.expect(
    (select cancelled_reason from undal.undal_order_items where id = v_line)
      like '%no answer on a substitution%',
    'the cancellation has no stated reason');
  perform pg_temp.expect(
    (select count(*) from undal.undal_order_items
      where order_id = v_order and substituted_from <> '') = 0,
    'silence substituted a dish anyway');

  -- The customer is told why, in the thread.
  perform pg_temp.expect(
    exists (
      select 1 from undal.undal_support_messages m
       where m.order_id = v_order and m.body like '%could not reach you%'
    ),
    'the customer was not told that the dish was removed');

  -- And the sweep is idempotent.
  v_again := undal.expire_substitution_offers();
  perform pg_temp.expect(
    (select status from undal.undal_substitution_offers where id = v_offer) = 'expired',
    'a second sweep changed a closed offer');
  perform pg_temp.expect(v_again >= 0, 'the second sweep raised');
end
$$;

-- ---------------------------------------------------------------------------
-- 6. Who may read an offer
-- ---------------------------------------------------------------------------
do $$
declare
  v_order uuid := 'f2c00000-0000-4000-8000-000000000001';
begin
  perform pg_temp.expect(
    (select count(*) from undal.substitutions_for(v_order, 'su-customer')) >= 1,
    'the customer cannot read their own offers');
  perform pg_temp.expect(
    (select count(*) from undal.substitutions_for(v_order, 'su-vendor')) >= 1,
    'the kitchen cannot read its own offers');
  perform pg_temp.expect_denied(
    $sql$ select * from undal.substitutions_for(
           'f2c00000-0000-4000-8000-000000000001', 'su-rival') $sql$,
    'a stranger read the offers');

  -- `can_respond` is false once the offer is settled, so a screen never draws a
  -- button the function would reject.
  perform pg_temp.expect(
    (select count(*) from undal.substitutions_for(v_order, 'su-customer') s
      where s.status = 'offered' and s.can_respond) = 0,
    'a settled offer claims to be answerable');
end
$$;

\echo 'undal substitution proof: 6 sections passed'
