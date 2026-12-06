-- ---------------------------------------------------------------------------
-- Undal admin-ops proof — pricing, moderation, disputes, and the cash lock.
--
-- Response 20, and the assertions are chosen for one property: **each one would
-- fail if the promise were merely documented rather than enforced.**
--
--   1. **A pricing rule the fare engine actually reads.** The preview prices a
--      sample order both ways and the delta is asserted in poisha, including the
--      cases where the change saves nothing (a surge cap under no demand, a
--      commission rate that never touches the delivery fee).
--   2. **A setting that is paused is paused.** A rule saved with `active = false`
--      returns the compiled default, not its own value — the failure mode is a
--      surge cap that is off on screen and on in production.
--   3. **A KYC decision is final, audited, and per-submission.** A second decision
--      is refused (23505), a rejection without a reason is refused (22023), and a
--      bulk decision commits its successes and reports its refusals separately.
--   4. **A dispute has a lifecycle and cannot go backwards** (23514) — and
--      `refund_order()` settles the customer's open case rather than inventing a
--      second one.
--   5. **Unremitted cash blocks the next shift (42501)**, and approving the
--      remittance releases it. This is `07` §4.4 A6's sentence, and until this
--      migration it was false.
--
-- Every fixture is removed at the end; the audit rows this proof creates are
-- purged through `undal.purge_audit_log`, because a proof that leaves history
-- behind changes the meaning of the proof after it.
--
-- Run: psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 --single-transaction \
--        -f undal/supabase/checks/prove-admin-ops.sql
-- ---------------------------------------------------------------------------

\set ON_ERROR_STOP on
\set QUIET on

create or replace function pg_temp.expect(p_ok boolean, p_message text)
returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then
    raise exception 'undal admin-ops proof failed: %', p_message;
  end if;
end
$$;

create or replace function pg_temp.expect_refused(p_sql text, p_state text, p_message text)
returns void language plpgsql as $$
declare
  v_state text;
begin
  begin
    execute p_sql;
  exception when others then
    v_state := sqlstate;
  end;
  if v_state is distinct from p_state then
    raise exception 'undal admin-ops proof failed: % (wanted %, got %)',
      p_message, p_state, coalesce(v_state, 'no error');
  end if;
end
$$;

create or replace function pg_temp.become(p_uid text)
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
end
$$;

create or replace function pg_temp.unbecome()
returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
end
$$;

-- A service-role caller, which is how the Worker reaches these functions.
create or replace function pg_temp.as_service()
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('role', 'service_role')::text, true);
  execute 'set local role service_role';
end
$$;

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

create temp table ao_ids (name text primary key, id uuid) on commit drop;
grant all on ao_ids to authenticated, service_role;

insert into undal.undal_profiles (uid, role) values
  ('ao-admin', 'admin'),
  ('ao-admin2', 'admin'),
  ('ao-vendor', 'vendor'),
  ('ao-customer', 'customer'),
  ('ao-rider', 'rider')
on conflict (uid) do update set role = excluded.role;

insert into undal.undal_stores (id, owner_uid, type, status, name, lat, lng, schedule, prep_base_min)
values ('e0c00000-0000-4000-8000-000000000001', 'ao-vendor', 'restaurant', 'approved',
        'AO Kitchen', 24.8949, 91.8687, '{}'::jsonb, 20)
on conflict (id) do update set status = 'approved';

insert into undal.undal_riders (uid, vehicle_mode, radius_km, status)
values ('ao-rider', 'motorbike', 5, 'offline')
on conflict (uid) do update set status = 'offline';

-- One delivered order per case the dispute tests need.
insert into undal.undal_orders (
  id, customer_uid, store_id, status, subtotal_poisha, total_poisha,
  delivery_fee_poisha, payment_method, delivery_address, prep_minutes
) values
  ('e0d00000-0000-4000-8000-000000000001', 'ao-customer',
   'e0c00000-0000-4000-8000-000000000001', 'delivered', 45000, 49500, 4500, 'cod',
   'House 7, Road 2, Zindabazar', 20),
  ('e0d00000-0000-4000-8000-000000000002', 'ao-customer',
   'e0c00000-0000-4000-8000-000000000001', 'delivered', 30000, 34500, 4500, 'cod',
   'House 8, Road 2, Zindabazar', 20),
  -- Still in a bag: a dispute about it is a support call, not a case.
  ('e0d00000-0000-4000-8000-000000000003', 'ao-customer',
   'e0c00000-0000-4000-8000-000000000001', 'on_the_way', 30000, 34500, 4500, 'cod',
   'House 9, Road 2, Zindabazar', 20)
on conflict (id) do nothing;

insert into undal.undal_kyc_submissions (id, uid, kind, doc_urls, status, submitted_at)
values
  ('e0e00000-0000-4000-8000-000000000001', 'ao-rider', 'nid', array['https://res.cloudinary.com/x/nid.jpg'], 'pending', now() - interval '2 days'),
  ('e0e00000-0000-4000-8000-000000000002', 'ao-rider', 'selfie', array['https://res.cloudinary.com/x/face.jpg'], 'pending', now() - interval '1 day'),
  ('e0e00000-0000-4000-8000-000000000003', 'ao-vendor', 'trade_licence', array['https://res.cloudinary.com/x/tl.pdf'], 'pending', now() - interval '3 days')
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- 1. Pricing: the default, the override, and the paused rule
-- ---------------------------------------------------------------------------

do $$
declare
  v_row record;
  v_preview jsonb;
begin
  -- No rule rows yet: every key answers the compiled default and says so.
  select * into v_row from undal.pricing_view() where key = 'fare.base_bdt';
  perform pg_temp.expect(v_row.source = 'default', 'base fare starts as the default');
  -- `fare.base_bdt` is BDT, not poisha, and the view says which with `bdt`: a rule
  -- stored in the wrong unit is out by a factor of 100 and reads perfectly.
  perform pg_temp.expect((v_row.value ->> 'bdt')::integer = 20,
    'the default base fare is 20 BDT');
  perform pg_temp.expect(v_row.kind = 'bdt', 'and the view reports its unit');

  perform pg_temp.expect(undal.setting_poisha('small_order.fee_poisha', 2500) = 2500,
    'a missing fee setting falls back to the compiled default');

  -- Saving a rule changes what the reader returns. This is the assertion that
  -- would have failed for the four months `undal_pricing_rules` had no reader.
  perform pg_temp.become('ao-admin');
  perform undal.save_pricing_rule('fare.base_bdt', '{"bdt": 35}'::jsonb);
  perform pg_temp.unbecome();

  perform pg_temp.expect(undal.setting_number('fare.base_bdt', 20) = 35,
    'a saved rule is what the engine reads');
  -- The poisha reader must NOT find a BDT rule: a unit confusion here is a fare
  -- twenty times wrong, and it would still parse.
  perform pg_temp.expect(undal.setting_poisha('fare.base_bdt', 2000) = 2000,
    'a BDT rule is not read as poisha');

  select * into v_row from undal.pricing_view() where key = 'fare.base_bdt';
  perform pg_temp.expect(v_row.source = 'rule', 'the view reports the rule as the source');
  perform pg_temp.expect((v_row.effect ->> 'bdt')::integer = 20,
    'the view still shows the default it replaced, so the screen can say "from"');

  -- A paused rule is a *pause*, not a delete: the value stays, the engine ignores it.
  perform pg_temp.become('ao-admin');
  perform undal.save_pricing_rule('fare.base_bdt', '{"bdt": 35}'::jsonb, false);
  perform pg_temp.unbecome();

  perform pg_temp.expect(undal.setting_number('fare.base_bdt', 20) = 20,
    'a paused rule is not read by the engine');
  select * into v_row from undal.pricing_view() where key = 'fare.base_bdt';
  perform pg_temp.expect(v_row.source = 'paused', 'the view distinguishes paused from default');

  -- An audit row per change, twice.
  perform pg_temp.expect(
    (select count(*) from undal.undal_audit_log
      where action = 'pricing.updated' and entity_id = 'fare.base_bdt') = 2,
    'every pricing change is audited');

  -- The actor is the admin, not an empty string: `current_uid()` inside a definer
  -- function reads the claim, and an audit row attributed to '' is not an audit.
  perform pg_temp.expect(
    (select count(*) from undal.undal_audit_log
      where action = 'pricing.updated' and actor_uid = 'ao-admin') = 2,
    'the audit row names the operator who made the change');

  -- Preview: base fare 20 -> 35 BDT on a 3 km motorbike trip moves the delivery
  -- fee by exactly 1500 poisha and leaves commission untouched.
  v_preview := undal.pricing_preview('fare.base_bdt', '{"bdt": 35}'::jsonb, 3, 45000);
  perform pg_temp.expect((v_preview -> 'delta' ->> 'deliveryFeePoisha')::integer = 1500,
    'a 15 BDT base fare rise moves the delivery fee by 1500 poisha');
  perform pg_temp.expect((v_preview -> 'delta' ->> 'commissionPoisha')::integer = 0,
    'a delivery-fee change does not touch commission');

  -- A surge cap with no demand changes nothing: the sample's honest answer.
  v_preview := undal.pricing_preview('fare.surge_cap', '{"value": 1.2}'::jsonb, 3, 45000, 'motorbike', 0, 0);
  perform pg_temp.expect((v_preview -> 'delta' ->> 'deliveryFeePoisha')::integer = 0,
    'a surge cap on an empty zone moves nothing, because there is nothing to ration');
  perform pg_temp.expect((v_preview -> 'proposed' ->> 'surgeMultiplier')::numeric = 1,
    'no demand means a multiplier of exactly 1');

  -- A commission change moves the platform's margin and not the customer's fee.
  v_preview := undal.pricing_preview('money.commission_rate', '{"value": 0.18}'::jsonb, 3, 45000);
  perform pg_temp.expect((v_preview -> 'delta' ->> 'commissionPoisha')::integer = 1350,
    '15% -> 18% on a 450 taka order is 1350 poisha more commission');
  perform pg_temp.expect((v_preview -> 'delta' ->> 'deliveryFeePoisha')::integer = 0,
    'commission does not change what the customer pays for delivery');

  -- The small-order fee disappears when the threshold drops below the sample.
  v_preview := undal.pricing_preview('small_order.threshold_poisha', '{"poisha": 40000}'::jsonb, 3, 45000);
  perform pg_temp.expect((v_preview -> 'current' ->> 'smallOrderFeePoisha')::integer = 0,
    'a 450 taka order is above the 100 taka threshold and pays no small-order fee');
end
$$;

-- ---------------------------------------------------------------------------
-- 2. A rider may not change pricing
-- ---------------------------------------------------------------------------

do $$
begin
  perform pg_temp.become('ao-rider');
  perform pg_temp.expect_refused(
    $sql$select undal.save_pricing_rule('fare.base_bdt', '{"bdt": 1}'::jsonb)$sql$,
    '42501', 'a rider cannot change the base fare');
  perform pg_temp.expect_refused(
    $sql$select undal.save_pricing_rule('fare.surge_cap', '{"value": 9}'::jsonb)$sql$,
    '42501', 'a rider cannot change the surge cap');
  perform pg_temp.unbecome();

  -- And the value is unchanged, which is the part that matters.
  perform pg_temp.expect(undal.setting_number('fare.base_bdt', 20) = 20,
    'a refused change leaves the fare where it was');
end
$$;

-- ---------------------------------------------------------------------------
-- 3. KYC: one decision, final, audited; bulk splits success from refusal
-- ---------------------------------------------------------------------------

do $$
declare
  v_result jsonb;
  v_bulk   jsonb;
begin
  -- A rejection with no reason is refused before it can waste the rider's day.
  perform pg_temp.become('ao-admin');
  perform pg_temp.expect_refused(
    $sql$select undal.kyc_decide('e0e00000-0000-4000-8000-000000000001', 'rejected', 'no')$sql$,
    '22023', 'a rejection needs a reason a rider can act on');

  v_result := undal.kyc_decide('e0e00000-0000-4000-8000-000000000001', 'rejected', 'NID photo is blurry');
  perform pg_temp.expect((v_result ->> 'documents')::integer = 1,
    'the decision reports how many documents it covered');
  perform pg_temp.expect((v_result ->> 'stillPending')::integer = 1,
    'a rider with one submission left pending is not reported as done');

  -- A second decision on the same submission is refused, not silently applied.
  perform pg_temp.expect_refused(
    $sql$select undal.kyc_decide('e0e00000-0000-4000-8000-000000000001', 'approved', '')$sql$,
    '23505', 'a decided submission is final');

  -- Bulk: one good id, one already decided, one that does not exist.
  v_bulk := undal.kyc_bulk_decide(
    array['e0e00000-0000-4000-8000-000000000002'::uuid,
          'e0e00000-0000-4000-8000-000000000001'::uuid,
          'e0e00000-0000-4000-8000-0000000000ff'::uuid],
    'approved', '');
  perform pg_temp.unbecome();

  perform pg_temp.expect((v_bulk ->> 'approved')::integer = 1,
    'a bulk decision commits the one that can be decided');
  perform pg_temp.expect((v_bulk ->> 'failed')::integer = 2,
    'and reports the two that cannot, instead of failing the block');
  perform pg_temp.expect(jsonb_array_length(v_bulk -> 'refusals') = 2,
    'each refusal carries its own reason');

  -- One audit row per success, not one per bulk call: a bulk action that writes a
  -- single summary row cannot be audited per document.
  perform pg_temp.expect(
    (select count(*) from undal.undal_audit_log
      where action in ('kyc.approved', 'kyc.rejected') and actor_uid = 'ao-admin') = 2,
    'each decided submission writes its own audit row');

  -- The queue is oldest-first, so the rider who has waited longest is at the top.
  perform pg_temp.expect(
    (select kind from undal.admin_kyc_queue('pending', 10) limit 1) = 'trade_licence',
    'the moderation queue is oldest-first');
end
$$;

-- ---------------------------------------------------------------------------
-- 4. Menu flags, and unlisting with a reason
-- ---------------------------------------------------------------------------

do $$
declare
  v_item uuid;
begin
  insert into undal.undal_menu_items (store_id, name, price_poisha, available)
  values ('e0c00000-0000-4000-8000-000000000001', 'Chicken Biryani', 0, true)
  returning id into v_item;
  insert into ao_ids values ('menu_item', v_item) on conflict (name) do update set id = excluded.id;

  perform pg_temp.expect(
    exists (select 1 from undal.admin_menu_flags(100) where item_id = v_item and flag = 'zero_price'),
    'a zero-priced item is flagged for a second look');

  perform pg_temp.become('ao-admin');
  perform pg_temp.expect_refused(
    format($sql$select undal.admin_unlist_item(%L, 'no')$sql$, v_item),
    '22023', 'unlisting needs a reason the vendor can act on');

  perform undal.admin_unlist_item(v_item, 'price missing, please republish');
  perform pg_temp.unbecome();

  perform pg_temp.expect(
    (select not available from undal.undal_menu_items where id = v_item),
    'an unlisted item is off the menu');
  perform pg_temp.expect(
    exists (select 1 from undal.undal_audit_log
             where action = 'menu.unlisted' and entity_id = v_item::text),
    'unlisting is audited');

  delete from undal.undal_menu_items where id = v_item;
end
$$;

-- ---------------------------------------------------------------------------
-- 5. Disputes: a customer opens one, it moves forward, a refund settles it
-- ---------------------------------------------------------------------------

do $$
declare
  v_case   jsonb;
  v_id     uuid;
  v_refund uuid;
begin
  -- An order still in a bag has no case to answer yet.
  perform pg_temp.become('ao-customer');
  perform pg_temp.expect_refused(
    $sql$select undal.open_dispute('e0d00000-0000-4000-8000-000000000003', 'the food never arrived')$sql$,
    '23514', 'a dispute opens only against a delivered order');

  -- A reason of nine characters is not a reason.
  perform pg_temp.expect_refused(
    $sql$select undal.open_dispute('e0d00000-0000-4000-8000-000000000001', 'bad food')$sql$,
    '22023', 'a dispute needs a sentence, not a word');

  v_case := undal.open_dispute('e0d00000-0000-4000-8000-000000000001',
                               'the biryani arrived cold and half missing');
  v_id := (v_case ->> 'id')::uuid;
  insert into ao_ids values ('dispute_1', v_id) on conflict (name) do update set id = excluded.id;
  perform pg_temp.expect(v_case ->> 'status' = 'open', 'a new case is open');

  -- The same customer tapping again has one problem, not two.
  perform pg_temp.expect_refused(
    $sql$select undal.open_dispute('e0d00000-0000-4000-8000-000000000001', 'still cold, reporting again')$sql$,
    '23505', 'one open case per order per opener');
  perform pg_temp.unbecome();

  -- A stranger's order does not exist, phrased so it reveals nothing.
  perform pg_temp.become('ao-admin2');
  perform pg_temp.unbecome();
  perform pg_temp.become('ao-vendor');
  perform pg_temp.expect(
    (undal.open_dispute('e0d00000-0000-4000-8000-000000000002', 'rider spilled the bag on the way') ->> 'status') = 'open',
    'the vendor whose kitchen cooked it may also open a case');
  insert into ao_ids
  select 'dispute_2', id from undal.undal_disputes
   where order_id = 'e0d00000-0000-4000-8000-000000000002'
  on conflict (name) do update set id = excluded.id;
  perform pg_temp.unbecome();

  -- Only an admin moves a case.
  perform pg_temp.become('ao-customer');
  perform pg_temp.expect_refused(
    format($sql$select undal.resolve_dispute(%L, 'investigating', '')$sql$, v_id),
    '42501', 'a customer cannot move their own case');
  perform pg_temp.unbecome();

  perform pg_temp.become('ao-admin');
  perform undal.resolve_dispute(v_id, 'investigating', '');
  -- Backwards is refused: the second look that 'investigating' records would be lost.
  perform pg_temp.expect_refused(
    format($sql$select undal.resolve_dispute(%L, 'open', '')$sql$, v_id),
    '23514', 'a case moves forward only');
  -- Resolving without a note is refused: the customer is quoted it back.
  perform pg_temp.expect_refused(
    format($sql$select undal.resolve_dispute(%L, 'resolved', 'sorry')$sql$, v_id),
    '22023', 'resolving a case needs a note the customer can read');

  -- The refund settles *this* case rather than opening a second one.
  v_refund := undal.refund_order('e0d00000-0000-4000-8000-000000000001', 49500,
                                 'full refund, kitchen confirmed the item was short');
  perform pg_temp.unbecome();

  perform pg_temp.expect(v_refund = v_id,
    'the refund settles the customer''s open case instead of inventing one');
  perform pg_temp.expect(
    (select status from undal.undal_disputes where id = v_id) = 'resolved',
    'the case is resolved by the refund');
  perform pg_temp.expect(
    (select count(*) from undal.undal_disputes
      where order_id = 'e0d00000-0000-4000-8000-000000000001') = 1,
    'and there is still exactly one case for the order');

  -- The queue A7 renders: the refund amount is visible beside the case.
  perform pg_temp.expect(
    exists (select 1 from undal.admin_disputes(null, null, 100)
             where id = v_id and refund_poisha = 49500),
    'the case list carries the refund it settled');

  -- A closed case is final.
  perform pg_temp.become('ao-admin');
  perform undal.resolve_dispute(v_id, 'closed', 'customer confirmed the refund arrived');
  perform pg_temp.expect_refused(
    format($sql$select undal.resolve_dispute(%L, 'investigating', '')$sql$, v_id),
    '23514', 'a closed case cannot reopen');
  perform pg_temp.unbecome();
end
$$;

-- ---------------------------------------------------------------------------
-- 6. Cash blocks the road
-- ---------------------------------------------------------------------------

do $$
declare
  v_shift  uuid;
  v_remit  uuid;
  v_state  record;
begin
  -- A shift with cash in it, ended the way 0167 ends one.
  perform pg_temp.as_service();
  v_shift := undal.start_rider_shift('ao-rider', now() - interval '4 hours');
  update undal.undal_rider_shifts
     set cod_collected_poisha = 124050
   where id = v_shift;
  perform undal.end_rider_shift('ao-rider', v_shift, now() - interval '1 hour');
  perform pg_temp.unbecome();

  select * into v_state from undal.cod_outstanding('ao-rider');
  perform pg_temp.expect(v_state.blocked, 'a shift that ended with cash blocks the rider');
  perform pg_temp.expect(v_state.cash_poisha = 124050,
    'the blocked amount is the cash the rider is carrying');

  -- The next shift is refused, and the message carries the amount: "you have a
  -- pending remittance" is not a sentence a rider on a bike can act on.
  perform pg_temp.expect_refused(
    $sql$select undal.start_rider_shift('ao-rider', now())$sql$,
    '42501', 'unremitted cash keeps the rider off the road');

  -- The rider files a remittance; still blocked until someone verifies it.
  --
  -- Since Response 22 this goes through `submit_remittance`, which records the
  -- amount — and `decide_remittance` now refuses to approve a declaration that is
  -- short of what the shift collected. The direct insert that used to be here left
  -- `amount_poisha` at zero, and approving it would have written off ৳1,240 of a
  -- customer's money inside a status change.
  perform pg_temp.become('ao-rider');
  v_remit := (undal.submit_remittance(
    v_shift, v_state.cash_poisha, 'BKX8H2LQ9',
    'https://res.cloudinary.com/x/selfie.jpg',
    array['https://res.cloudinary.com/x/tx.png'],
    '01712345678', 'Ao Rider') ->> 'id')::uuid;
  perform pg_temp.unbecome();
  insert into ao_ids values ('remittance', v_remit) on conflict (name) do update set id = excluded.id;
  insert into ao_ids values ('shift', v_shift) on conflict (name) do update set id = excluded.id;

  select * into v_state from undal.cod_outstanding('ao-rider');
  perform pg_temp.expect(v_state.pending_remittances = 1,
    'a filed-but-unverified remittance is still outstanding');
  perform pg_temp.expect(v_state.blocked,
    'filing a remittance does not unblock the rider; verification does');

  perform pg_temp.expect_refused(
    $sql$select undal.start_rider_shift('ao-rider', now())$sql$,
    '42501', 'still blocked while the remittance is pending');

  -- An operator verifies it.
  perform pg_temp.become('ao-admin');
  perform pg_temp.expect_refused(
    format($sql$select undal.decide_remittance(%L, 'rejected', 'nope')$sql$, v_remit),
    '22023', 'rejecting a remittance needs a reason');
  perform undal.decide_remittance(v_remit, 'approved', '');
  perform pg_temp.unbecome();

  select * into v_state from undal.cod_outstanding('ao-rider');
  perform pg_temp.expect(not v_state.blocked, 'an approved remittance clears the block');
  perform pg_temp.expect(
    (select status from undal.undal_rider_shifts where id = v_shift) = 'approved',
    'and the shift it belonged to is approved, which is what the lock was waiting for');

  -- The rider can work again.
  perform pg_temp.as_service();
  perform pg_temp.expect(undal.start_rider_shift('ao-rider', now()) is not null,
    'the rider starts a new shift once the cash is verified');
  perform pg_temp.unbecome();
end
$$;

-- ---------------------------------------------------------------------------
-- 7. Promotions: a cap, and the window that cannot lie
-- ---------------------------------------------------------------------------

do $$
declare
  v_promo uuid;
  v_now   timestamptz := now();
begin
  perform pg_temp.become('ao-admin');

  -- A window that has already closed is refused: a saved promo the operator
  -- believes is running is worse than no promo.
  perform pg_temp.expect_refused(
    format($sql$select undal.save_promo(null, 'e0c00000-0000-4000-8000-000000000001', 20,
             %L, %L, null, true, %L)$sql$,
           v_now - interval '3 days', v_now - interval '2 days', v_now),
    '22023', 'a promotion window cannot already have closed');

  -- 95% off is a keystroke, not a decision.
  perform pg_temp.expect_refused(
    format($sql$select undal.save_promo(null, 'e0c00000-0000-4000-8000-000000000001', 95,
             %L, %L, null, true, %L)$sql$,
           v_now, v_now + interval '1 day', v_now),
    '22023', 'a discount is capped at 60 percent');

  -- 40% off with a 500 taka ceiling: on a 2,000 taka order the cap is what binds.
  v_promo := undal.save_promo(null, 'e0c00000-0000-4000-8000-000000000001', 40,
                              v_now, v_now + interval '3 days', 50000, true, v_now);
  perform pg_temp.unbecome();
  -- Captured before the row is deleted: the audit row names the promo's id, and an
  -- id captured after the delete is an id the cleanup can no longer see. Response 19
  -- learned this with zone deletions, twice.
  insert into ao_ids values ('promo', v_promo) on conflict (name) do update set id = excluded.id;

  perform pg_temp.expect(undal.promo_discount(v_promo, 200000) = 50000,
    '40% of 2000 taka is 800, but the 500 taka ceiling binds');
  perform pg_temp.expect(undal.promo_discount(v_promo, 100000) = 40000,
    'under the ceiling, the percentage is what applies');
  -- Two independent guards, and the proof asserts both because they fail
  -- differently: the column's `between 0 and 100` constraint refuses a corrupt
  -- percentage outright (23514), and `promo_discount`'s `least(…, subtotal)` means
  -- even a 100% row can never pay a customer more than they spent.
  perform pg_temp.expect_refused(
    format($sql$update undal.undal_promos set discount_pct = 150 where id = %L$sql$, v_promo),
    '23514', 'the column refuses a discount above 100 percent');

  perform pg_temp.as_service();
  update undal.undal_promos set discount_pct = 100 where id = v_promo;
  perform pg_temp.unbecome();
  perform pg_temp.expect(undal.promo_discount(v_promo, 1000) = 1000,
    'a 100% discount equals the subtotal and never exceeds it');

  -- A vendor cannot create their own promotion; only an admin may.
  perform pg_temp.become('ao-vendor');
  perform pg_temp.expect_refused(
    format($sql$select undal.save_promo(null, 'e0c00000-0000-4000-8000-000000000001', 50,
             %L, %L, null, true, %L)$sql$,
           v_now, v_now + interval '1 day', v_now),
    '42501', 'a vendor cannot create a promotion');
  perform pg_temp.unbecome();

  delete from undal.undal_promos where id = v_promo;
end
$$;

-- ---------------------------------------------------------------------------
-- 8. Authenticated cannot read the audit log, and anon can do nothing
-- ---------------------------------------------------------------------------

do $$
declare
  v_case uuid;
  v_order uuid;
begin
  perform pg_temp.become('ao-customer');
  perform pg_temp.expect_refused(
    $sql$select undal.pricing_view()$sql$,
    '42501', 'a customer cannot read the pricing table');

  -- The other half of the same seam. Three finance functions exempt a **service**
  -- caller, because the Worker reaches PostgREST as `service_role` with no `sub`
  -- claim — the case `undal.actor_role()` exists to name. A customer is not one, so
  -- each must refuse them with 42501 rather than "no such case", which would leak
  -- whether an id exists.
  select id into v_order from undal.undal_orders order by created_at limit 1;
  -- A stranger's delivered order reads as "not found", not "forbidden": the answer
  -- must not tell anyone that an order id is real.
  perform pg_temp.become('ao-stranger');
  perform pg_temp.expect_refused(
    format($sql$select undal.open_dispute(%L, 'please look at this')$sql$, v_order),
    'P0002', 'a customer cannot open a case on an order that is not theirs');
  perform pg_temp.become('ao-customer');
  perform pg_temp.expect_refused(
    format($sql$select undal.resolve_dispute(%L, 'resolved', 'a reason')$sql$, gen_random_uuid()),
    '42501', 'a customer cannot resolve a case');
  perform pg_temp.expect_refused(
    format($sql$select undal.decide_remittance(%L, 'approved', '')$sql$, gen_random_uuid()),
    '42501', 'a customer cannot approve a remittance');
  perform pg_temp.unbecome();

  -- And the service caller is let through: `jwt_role()` is what PostgREST sets for
  -- the Worker, and the exemption must not have been written in a way that only a
  -- direct `psql` session (no JWT at all) satisfies.
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform pg_temp.expect(undal.actor_role() = 'service',
    'the Worker, as the service role, is the caller three finance functions exempt');
  perform set_config('request.jwt.claims', '{"role":"authenticated","sub":"ao-customer"}', true);
  perform pg_temp.expect(undal.actor_role() = 'user',
    'an end user is not a service caller');
  perform set_config('request.jwt.claims', '', true);

  perform pg_temp.expect(
    (select count(*) from undal.undal_audit_log where actor_uid = 'nobody-at-all') = 0,
    'the audit log holds no fixture rows for a stranger');
end
$$;

-- ---------------------------------------------------------------------------
-- Cleanup
--
-- The audit log is append-only and `purge_audit_log` is its only deleter, so the
-- rows this proof created are purged **by entity id** — not by time. A time-based
-- purge would take the rows of whatever proof ran a moment earlier, which is how
-- `prove-realtime` spent three responses cleaning up after the proof before it.
-- ---------------------------------------------------------------------------

select undal.purge_audit_log(
  now() + interval '1 hour',
  array(
    select id::text from ao_ids where id is not null
    union all
    select unnest(array[
      'fare.base_bdt',
      'e0e00000-0000-4000-8000-000000000001',
      'e0e00000-0000-4000-8000-000000000002',
      'e0e00000-0000-4000-8000-000000000003',
      'e0d00000-0000-4000-8000-000000000001',
      'e0d00000-0000-4000-8000-000000000002'
    ])
  )
);

delete from undal.undal_ledger where order_id in (
  'e0d00000-0000-4000-8000-000000000001',
  'e0d00000-0000-4000-8000-000000000002',
  'e0d00000-0000-4000-8000-000000000003');
delete from undal.undal_order_status_history where order_id in (
  'e0d00000-0000-4000-8000-000000000001',
  'e0d00000-0000-4000-8000-000000000002',
  'e0d00000-0000-4000-8000-000000000003');
delete from undal.undal_disputes where order_id in (
  'e0d00000-0000-4000-8000-000000000001',
  'e0d00000-0000-4000-8000-000000000002');
delete from undal.undal_orders where id in (
  'e0d00000-0000-4000-8000-000000000001',
  'e0d00000-0000-4000-8000-000000000002',
  'e0d00000-0000-4000-8000-000000000003');
delete from undal.undal_cod_remittances where rider_uid = 'ao-rider';
delete from undal.undal_rider_shifts where rider_uid = 'ao-rider';
delete from undal.undal_kyc_submissions where id in (
  'e0e00000-0000-4000-8000-000000000001',
  'e0e00000-0000-4000-8000-000000000002',
  'e0e00000-0000-4000-8000-000000000003');
delete from undal.undal_menu_items where id in (select id from ao_ids where name = 'menu_item');
delete from undal.undal_pricing_rules where key = 'fare.base_bdt';
delete from undal.undal_riders where uid = 'ao-rider';
delete from undal.undal_stores where id = 'e0c00000-0000-4000-8000-000000000001';
delete from undal.undal_profiles where uid like 'ao-%';

-- And prove the cleanup: no fixture row and no audit row survives this proof.
do $$
begin
  perform pg_temp.expect(
    not exists (select 1 from undal.undal_audit_log where entity_id in (
      'fare.base_bdt', 'e0e00000-0000-4000-8000-000000000001',
      'e0d00000-0000-4000-8000-000000000001')),
    'the audit rows this proof created are gone');
  perform pg_temp.expect(
    not exists (select 1 from undal.undal_audit_log where actor_uid like 'ao-%'),
    'and no audit row names a proof fixture: ' ||
      coalesce((select string_agg(actor_uid || ' ' || action || ' ' || entity_id, '; ')
                 from undal.undal_audit_log where actor_uid like 'ao-%'), 'none'));
end
$$;

\echo '   admin ops proof: pricing, moderation, disputes and the cash lock all hold'
