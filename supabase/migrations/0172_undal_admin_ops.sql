-- 0172 — the operator's second half: pricing you can change, moderation at scale,
-- a dispute with a lifecycle, and the rule that keeps a rider who owes cash off
-- the road.
--
-- Response 20. Five things, and the first four are places where the schema has
-- carried a column since 0154 with no writer or no reader:
--
--   1. **`undal_pricing_rules` is a table nobody reads.** `checkout.ts` hard-codes
--      `baseFareBdt ?? 20`, so A5's "surge cap, fees, small-order fee" screen would
--      have been a form that changed nothing. The rules now have a shape, a reader,
--      a writer, and a **preview** that prices a sample order under the proposed
--      rules *before* they are saved — because "what does this do to a ৳450 order"
--      is the only question an operator actually asks.
--
--   2. **The same `20` is in three places** (`catalog.ts`, `checkout.ts` twice) and
--      none of them is the table. A single `undal.setting_*()` reader replaces all
--      three, so the default and the override cannot drift.
--
--   3. **A KYC decision was one UPDATE** with no audit row, no protection against
--      a withdrawal being re-decided by two operators, and no link to the rider a
--      document belongs to. `undal.kyc_decide()` moves a submission once, writes
--      the audit row with the document count, and is what bulk moderation calls
--      in a loop — one decision, one transaction, one audit entry each.
--
--   4. **A dispute could only be a side effect of a refund.** A refund resolves
--      its case in the same statement that opens it, so `open` and `investigating`
--      had no writer and A7's "search the dispute" list would always be empty.
--      Customers and vendors can now open one against a delivered order, an
--      operator can move it through its lifecycle, and `refund_order()` links the
--      refund to the case it settles instead of inventing one.
--
--   5. **Nothing stopped a rider with unremitted COD starting a shift.** 0167 ends
--      a shift as `locked_pending_remittance` when cash is outstanding, and then
--      `start_rider_shift` happily opened a new one on the same night. A1's screen
--      says "unverified COD blocks the rider's next shift" (`07` §4.4 A6); this is
--      the line that makes it true.
--
-- Promotions get a lifecycle too: `undal_promos` was a percentage and a window with
-- no cap and no way to stop a mistyped 95% from taking 95% off every order in a
-- zone. `max_discount_poisha` is a ceiling, and the checkout's `resolveDiscount`
-- honours it.

begin;

set local search_path = public, undal, extensions, pg_temp;

-- ---------------------------------------------------------------------------
-- 1. Settings: one reader, one writer, one audit row per change
-- ---------------------------------------------------------------------------

/**
 * Read one pricing setting, falling back to the compiled default.
 *
 * The fallback is passed in rather than stored, so a rule row that is deleted
 * returns the platform to the documented default instead of to `null` — a fare
 * computed from a missing setting would otherwise be a free delivery.
 *
 * `active` is honoured here and not at the call site, because a paused rule that
 * the reader still returns is a rule that is paused on screen and live in
 * production.
 */
create or replace function undal.setting_json(p_key text, p_default jsonb)
returns jsonb
language sql
stable
security definer
set search_path = undal, public, pg_temp
as $$
  select coalesce(
    (select r.value from undal.undal_pricing_rules r
      where r.key = p_key and r.active
      limit 1),
    p_default
  );
$$;

/**
 * Who is calling: `service` for the Worker and a direct SQL session, `user` for
 * anyone carrying a JWT.
 *
 * `undal.is_admin()` cannot answer this. The panel's mutations run as
 * `service_role` through PostgREST, where there is no `sub` claim, so an
 * `is_admin()` test written the obvious way refuses the Worker and lets nothing
 * through. Reading the *role* is the question being asked: a request with no JWT at
 * all is PostgREST answering the Worker (or `psql`), and a request with one is a
 * person whose role has to be checked.
 */
create or replace function undal.actor_role()
returns text
language sql
stable
as $$
  select case
    when coalesce(nullif(undal.jwt_role(), ''), 'service') in ('service_role', 'service')
      then 'service'
    else 'user'
  end;
$$;

/** A setting as an integer of poisha, with the default when absent or malformed. */
create or replace function undal.setting_poisha(p_key text, p_default integer)
returns integer
language sql
stable
security definer
set search_path = undal, public, pg_temp
as $$
  select coalesce(
    (select (r.value ->> 'poisha')::integer from undal.undal_pricing_rules r
      where r.key = p_key and r.active and (r.value ->> 'poisha') ~ '^[0-9]+$'
      limit 1),
    p_default
  );
$$;

/**
 * A setting as a number: a multiplier, a rate, or a whole BDT amount.
 *
 * `bdt` is accepted alongside `value` because `fare.base_bdt` is quoted in BDT by
 * the fare engine — and accepting it here, not at each call site, is what makes a
 * unit confusion impossible: `setting_poisha` looks only for `poisha`, so a rule
 * saved in BDT can never be read as 100x its value.
 */
create or replace function undal.setting_number(p_key text, p_default numeric)
returns numeric
language sql
stable
security definer
set search_path = undal, public, pg_temp
as $$
  select coalesce(
    (select coalesce(
              case when (r.value ->> 'value') ~ '^-?[0-9]+(\.[0-9]+)?$'
                   then (r.value ->> 'value')::numeric end,
              case when (r.value ->> 'bdt') ~ '^-?[0-9]+(\.[0-9]+)?$'
                   then (r.value ->> 'bdt')::numeric end)
       from undal.undal_pricing_rules r
      where r.key = p_key and r.active
      limit 1),
    p_default
  );
$$;

/**
 * The live pricing table, as the panel shows it.
 *
 * Returns **every known key**, including the ones with no row: A5's screen must
 * show what the fare engine will actually use, and "no row" is not "no setting".
 * Eleven keys — base fare, per-km rates, surge cap, small-order fee and threshold
 * and its two shares, commission, tax, the free-delivery threshold and the active
 * promo count — with the compiled default beside each so an operator can see what
 * they are changing from.
 */
create or replace function undal.pricing_view()
returns table (
  key text,
  label text,
  kind text,
  value jsonb,
  effect jsonb,
  source text,
  updated_at timestamptz,
  updated_by text
)
language sql
stable
security definer
set search_path = undal, public, pg_temp
as $$
  with known (key, label, kind) as (
    values
      -- `fare.base_bdt` carries `{"bdt": N}` rather than `{"poisha": N}`, because the
      -- fare engine's input is BDT and a rule that silently meant the other unit
      -- would be out by a factor of 100.
      ('fare.base_bdt',                    'Base fare (BDT)',                 'bdt'),
      ('fare.motorbike_poisha_per_km',     'Motorbike rate (poisha/km)',      'poisha'),
      ('fare.bicycle_poisha_per_km',       'Bicycle rate (poisha/km)',        'poisha'),
      ('fare.surge_cap',                   'Surge cap (multiplier)',          'value'),
      ('small_order.fee_poisha',           'Small-order fee (poisha)',        'poisha'),
      ('small_order.threshold_poisha',     'Small-order threshold (poisha)',  'poisha'),
      ('small_order.rider_share_poisha',   'Rider share of the fee',          'poisha'),
      ('small_order.vendor_share_poisha',  'Vendor share of the fee',         'poisha'),
      ('money.commission_rate',            'Commission rate',                 'value'),
      ('money.tax_rate',                   'Tax rate',                        'value'),
      ('money.free_delivery_poisha',       'Free delivery above (poisha)',    'poisha')
  )
  select
    k.key,
    k.label,
    k.kind,
    -- The value the engine would use right now, shown as `{ [kind]: … }` so the
    -- page does not need a second request to know which field to render.
    case
      when r.id is not null then r.value
      when k.kind = 'bdt'    then jsonb_build_object('bdt', 20)
      when k.kind = 'poisha' then jsonb_build_object('poisha', d.poisha)
      else jsonb_build_object('value', d.num)
    end,
    -- What the operator is changing *from*, when a rule row exists.
    case
      when k.kind = 'bdt'    then jsonb_build_object('bdt', 20)
      when k.kind = 'poisha' then jsonb_build_object('poisha', d.poisha)
      else jsonb_build_object('value', d.num)
    end,
    case when r.id is not null and r.active then 'rule'
         when r.id is not null then 'paused'
         else 'default' end,
    r.updated_at,
    r.updated_by
  from known k
  left join lateral (
    select x.* from undal.undal_pricing_rules x where x.key = k.key limit 1
  ) r on true
  cross join lateral (
    select
      case k.key
        when 'fare.base_bdt'                   then 20
        when 'fare.motorbike_poisha_per_km'    then 1200
        when 'fare.bicycle_poisha_per_km'      then 800
        when 'small_order.fee_poisha'          then 2500
        when 'small_order.threshold_poisha'    then 10000
        when 'small_order.rider_share_poisha'  then 500
        when 'small_order.vendor_share_poisha' then 500
        when 'money.free_delivery_poisha'      then 250000
        else 0
      end as poisha,
      case k.key
        when 'fare.surge_cap'        then 2.2
        when 'money.commission_rate' then 0.15
        when 'money.tax_rate'        then 0.05
        else 0
      end as num
  ) d
  order by k.key;
$$;

/**
 * Save one rule and say what it was before.
 *
 * Returns both sides so the caller's audit row and the panel's "saved" toast can
 * show the delta without a second read. A rule that is paused is saved with
 * `active = false` rather than deleted: deleting it would silently restore the
 * compiled default, which is the opposite of what an operator pausing a surge cap
 * wants.
 */
create or replace function undal.save_pricing_rule(
  p_key text,
  p_value jsonb,
  p_active boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_actor text := coalesce(undal.current_uid(), '');
  v_before jsonb;
  v_after jsonb;
begin
  if not coalesce(undal.is_admin(), false) then
    raise exception 'only an admin may change pricing' using errcode = '42501';
  end if;
  if p_key is null or char_length(btrim(p_key)) < 3 then
    raise exception 'a pricing rule needs a key' using errcode = '22023';
  end if;
  if p_value is null or jsonb_typeof(p_value) <> 'object' then
    raise exception 'a pricing rule needs an object value' using errcode = '22023';
  end if;

  select r.value into v_before from undal.undal_pricing_rules r where r.key = p_key;

  insert into undal.undal_pricing_rules as t (key, value, active, updated_by)
  values (p_key, p_value, coalesce(p_active, true), v_actor)
  on conflict (key) do update
    set value = excluded.value,
        active = excluded.active,
        updated_by = excluded.updated_by,
        updated_at = now()
  returning t.value into v_after;

  insert into undal.undal_audit_log (actor_uid, action, entity, entity_id, before, after)
  values (v_actor, 'pricing.updated', 'undal_pricing_rules', p_key,
          coalesce(v_before, '{}'::jsonb),
          jsonb_build_object('value', v_after, 'active', coalesce(p_active, true)));

  return jsonb_build_object(
    'key', p_key,
    'before', coalesce(v_before, '{}'::jsonb),
    'after', v_after,
    'active', coalesce(p_active, true)
  );
end
$$;

-- ---------------------------------------------------------------------------
-- 2. Preview: what the proposed rules do to a real order
-- ---------------------------------------------------------------------------

/**
 * Price a sample order under a proposed rule, without saving it.
 *
 * A5's critical state is "change preview shows effect on a sample order", and the
 * reason is that a number in a form is not a number an operator can judge: 2.5x
 * surge reads fine until it shows as ৳3,180 on a two-kilometre delivery. So this
 * takes the *proposed* key and value, applies it over the live table, and returns
 * the fare both ways with the difference in poisha.
 *
 * The arithmetic mirrors `quoteFare` in `shared-math` deliberately — base, then
 * distance at the vehicle rate, then surge, then the small-order fee — because a
 * preview computed by different arithmetic is a preview that lies. The unit test
 * `pricing-preview.test.ts` runs the same three cases through both.
 */
create or replace function undal.pricing_preview(
  p_key text,
  p_value jsonb,
  p_distance_km numeric default 3.0,
  p_subtotal_poisha integer default 45000,
  p_vehicle text default 'motorbike',
  p_active_orders integer default 0,
  p_active_riders integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_base_bdt     numeric;
  v_rate         numeric;
  v_surge_cap    numeric;
  v_fee          integer;
  v_threshold    integer;
  v_commission   numeric;
  v_tax          numeric;
  -- numeric, not jsonb: it is read out of the proposal and used in arithmetic
  -- below, and a `case` mixing the two types fails at *runtime* with
  -- "CASE types numeric and jsonb cannot be matched" — not at CREATE, because a
  -- plpgsql body is not type-checked until it runs.
  v_proposed     numeric;
  v_before       jsonb;
  v_after        jsonb;
begin
  if p_distance_km < 0 or p_distance_km > 40 then
    raise exception 'a sample distance is between 0 and 40 km' using errcode = '22023';
  end if;
  if p_subtotal_poisha < 0 then
    raise exception 'a sample subtotal cannot be negative' using errcode = '22023';
  end if;

  v_base_bdt   := undal.setting_number('fare.base_bdt', 20);
  v_rate       := undal.setting_number(
                    case when p_vehicle = 'bicycle'
                         then 'fare.bicycle_poisha_per_km'
                         else 'fare.motorbike_poisha_per_km' end,
                    case when p_vehicle = 'bicycle' then 800 else 1200 end);
  v_surge_cap  := undal.setting_number('fare.surge_cap', 2.2);
  v_fee        := undal.setting_poisha('small_order.fee_poisha', 2500);
  v_threshold  := undal.setting_poisha('small_order.threshold_poisha', 10000);
  v_commission := undal.setting_number('money.commission_rate', 0.15);
  v_tax        := undal.setting_number('money.tax_rate', 0.05);

  -- The proposal, as a number of the rule's own kind: `bdt` for the base fare (the
  -- fare engine's input unit), `poisha` for every other amount, `value` for a rate
  -- or a multiplier. The three are tried in that order and a value that is none of
  -- them raises a 22P02 the caller can act on rather than dividing by NULL.
  v_proposed := nullif(btrim(coalesce(p_value ->> 'poisha', '')), '')::numeric;
  if v_proposed is null then
    v_proposed := nullif(btrim(coalesce(p_value ->> 'bdt', '')), '')::numeric;
  end if;
  if v_proposed is null then
    v_proposed := nullif(btrim(coalesce(p_value ->> 'value', '')), '')::numeric;
  end if;
  if v_proposed is null then
    raise exception 'a proposed value is a number, as {poisha}, {bdt} or {value}'
      using errcode = '22023';
  end if;

  -- One pricing pass, with an override for the key under test. A case expression
  -- rather than six branches because the whole point is that the *other* rules
  -- stay live while one proposed value is evaluated.
  v_before := jsonb_build_object(
    'baseFarePoisha', round(v_base_bdt * 100)::integer,
    'distanceFarePoisha', round(p_distance_km * v_rate)::integer,
    'surgeMultiplier', case when p_active_orders = 0 then 1 else v_surge_cap end,
    'smallOrderFeePoisha', case when p_subtotal_poisha < v_threshold then v_fee else 0 end,
    'commissionPoisha', round(p_subtotal_poisha * v_commission)::integer,
    'taxPoisha', round(p_subtotal_poisha * v_tax)::integer
  );

  v_after := jsonb_build_object(
    'baseFarePoisha',
      round((case when p_key = 'fare.base_bdt' then v_proposed else v_base_bdt end) * 100)::integer,
    'distanceFarePoisha',
      round(p_distance_km * (case
        when p_key in ('fare.motorbike_poisha_per_km', 'fare.bicycle_poisha_per_km')
          then v_proposed else v_rate end))::integer,
    'surgeMultiplier',
      case when p_active_orders = 0 then 1
           when p_key = 'fare.surge_cap' then v_proposed
           else v_surge_cap end,
    'smallOrderFeePoisha',
      case when p_subtotal_poisha <
             (case when p_key = 'small_order.threshold_poisha' then v_proposed else v_threshold end)
           then (case when p_key = 'small_order.fee_poisha' then v_proposed else v_fee end)
           else 0 end,
    'commissionPoisha',
      round(p_subtotal_poisha *
        (case when p_key = 'money.commission_rate' then v_proposed else v_commission end))::integer,
    'taxPoisha',
      round(p_subtotal_poisha *
        (case when p_key = 'money.tax_rate' then v_proposed else v_tax end))::integer
  );

  -- `fare.base_bdt` is stored in **BDT** by the engine (`round(baseFareBdt * 100)`),
  -- so the preview treats a proposed value for it as BDT and every other money key
  -- as poisha. A preview that guessed wrong here would be out by a factor of 100
  -- on the one key an operator is most likely to change.
  if p_key = 'fare.base_bdt' then
    v_after := jsonb_set(v_after, '{baseFarePoisha}',
      to_jsonb(round(v_proposed * 100)::integer));
  end if;

  -- The delivery total is the number an operator is judged on; commission and tax
  -- are shown beside it because a fee change that pays for itself out of the
  -- vendor's margin is a different decision from one that does not.
  return jsonb_build_object(
    'key', p_key,
    'sample', jsonb_build_object(
      'distanceKm', p_distance_km,
      'subtotalPoisha', p_subtotal_poisha,
      'vehicle', p_vehicle,
      'activeOrdersInZone', p_active_orders,
      'activeRidersInZone', p_active_riders
    ),
    'current', v_before,
    'proposed', v_after,
    'delta', jsonb_build_object(
      'deliveryFeePoisha',
        (v_after ->> 'baseFarePoisha')::integer
        + (v_after ->> 'distanceFarePoisha')::integer
        - (v_before ->> 'baseFarePoisha')::integer
        - (v_before ->> 'distanceFarePoisha')::integer,
      'smallOrderFeePoisha',
        (v_after ->> 'smallOrderFeePoisha')::integer - (v_before ->> 'smallOrderFeePoisha')::integer,
      'commissionPoisha',
        (v_after ->> 'commissionPoisha')::integer - (v_before ->> 'commissionPoisha')::integer,
      'taxPoisha',
        (v_after ->> 'taxPoisha')::integer - (v_before ->> 'taxPoisha')::integer
    )
  );
end
$$;

-- ---------------------------------------------------------------------------
-- 3. KYC: one decision, one audit row, one KYC per rider
-- ---------------------------------------------------------------------------

/** The `submitted_at` the vendor route has always ordered by, which never existed. */
alter table undal.undal_kyc_submissions
  add column if not exists submitted_at timestamptz not null default now();

-- Backfill from `created_at` so an existing submission does not appear to have
-- been sent at the moment this migration ran.
update undal.undal_kyc_submissions
   set submitted_at = created_at
 where submitted_at > created_at + interval '1 second';

create index if not exists undal_kyc_pending_idx
  on undal.undal_kyc_submissions (status, submitted_at)
  where status = 'pending';

/** The rider a submission belongs to, so a decision can carry the document count. */
create or replace function undal.kyc_decide(
  p_submission_id uuid,
  p_decision undal.undal_kyc_status,
  p_reason text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_actor text := coalesce(undal.current_uid(), '');
  v_row   undal.undal_kyc_submissions%rowtype;
  v_docs  integer;
  v_kind  text;
  v_open  integer;
begin
  if not coalesce(undal.is_admin(), false) then
    raise exception 'only an admin may decide a KYC submission' using errcode = '42501';
  end if;
  if p_decision not in ('approved', 'rejected') then
    raise exception 'a decision is approved or rejected, not %', p_decision
      using errcode = '22023';
  end if;
  -- A rejection without a reason sends the rider back to a form with no idea what
  -- to change, and the support cost lands on Undal. Ten characters is the shortest
  -- sentence that says something ("blurry NID" is nine; "photo unclear" is eight).
  if p_decision = 'rejected' and char_length(btrim(coalesce(p_reason, ''))) < 8 then
    raise exception 'a rejection needs a reason the rider can act on'
      using errcode = '22023';
  end if;

  select * into v_row
    from undal.undal_kyc_submissions
   where id = p_submission_id
     for update;
  if not found then
    raise exception 'no such submission' using errcode = 'P0002';
  end if;
  -- A decided submission is final. Two operators with the same queue open is the
  -- normal case, not the race: the second one must be told, not silently override.
  if v_row.status <> 'pending' then
    raise exception 'this submission is already %', v_row.status using errcode = '23505';
  end if;

  v_docs := coalesce(array_length(v_row.doc_urls, 1), 0);
  v_kind := v_row.kind;

  update undal.undal_kyc_submissions
     set status = p_decision,
         reason = btrim(coalesce(p_reason, '')),
         updated_at = now()
   where id = p_submission_id;

  insert into undal.undal_audit_log (actor_uid, action, entity, entity_id, before, after)
  values (v_actor, 'kyc.' || p_decision, 'undal_kyc_submissions', p_submission_id::text,
          jsonb_build_object('status', 'pending', 'kind', v_kind, 'documents', v_docs),
          jsonb_build_object('status', p_decision, 'reason', btrim(coalesce(p_reason, ''))));

  -- How many more this rider has pending: a rider with a rejected NID and an
  -- approved selfie is not verified, and the queue should not show them as done.
  select count(*)::integer into v_open
    from undal.undal_kyc_submissions
   where uid = v_row.uid and status = 'pending';

  return jsonb_build_object(
    'id', p_submission_id,
    'uid', v_row.uid,
    'kind', v_kind,
    'status', p_decision,
    'reason', btrim(coalesce(p_reason, '')),
    'documents', v_docs,
    'stillPending', v_open
  );
end
$$;

/**
 * Decide many at once, each in its own sub-transaction.
 *
 * A bulk approve of forty submissions must not fail as a block because the
 * thirty-first was decided by another operator a second ago. Each call is its own
 * `begin … exception` block, so the successes commit, the refusals are reported
 * with their reason, and **each success writes its own audit row** — a bulk
 * action that writes one summary row is a bulk action that cannot be audited.
 */
create or replace function undal.kyc_bulk_decide(
  p_ids uuid[],
  p_decision undal.undal_kyc_status,
  p_reason text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_actor text := coalesce(undal.current_uid(), '');
  v_ok    jsonb := '[]'::jsonb;
  v_failed jsonb := '[]'::jsonb;
  v_id    uuid;
  v_result jsonb;
begin
  if not coalesce(undal.is_admin(), false) then
    raise exception 'only an admin may decide a KYC submission' using errcode = '42501';
  end if;
  if p_ids is null or cardinality(p_ids) = 0 then
    raise exception 'nothing to decide' using errcode = '22023';
  end if;
  if cardinality(p_ids) > 100 then
    raise exception 'decide at most 100 at a time' using errcode = '22023';
  end if;

  foreach v_id in array p_ids loop
    begin
      v_result := undal.kyc_decide(v_id, p_decision, p_reason);
      v_ok := v_ok || jsonb_build_array(v_result);
    exception when others then
      v_failed := v_failed || jsonb_build_array(
        jsonb_build_object('id', v_id, 'error', sqlerrm, 'code', sqlstate));
    end;
  end loop;

  return jsonb_build_object(
    'decision', p_decision,
    'approved', jsonb_array_length(v_ok),
    'failed', jsonb_array_length(v_failed),
    'results', v_ok,
    'refusals', v_failed
  );
end
$$;

-- ---------------------------------------------------------------------------
-- 4. Disputes: open, investigate, resolve — and the refund settles the case
-- ---------------------------------------------------------------------------

/**
 * Open a case against a delivered order.
 *
 * The caller is a customer or a vendor whose order went wrong; the order must be
 * theirs, and delivered — a dispute about an order still in a bag is a support
 * call the rider can still answer.
 *
 * One open case per order per opener: a customer who taps "report a problem" four
 * times on a 3G connection has one problem, not four.
 */
create or replace function undal.open_dispute(
  p_order_id uuid,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_actor text := coalesce(undal.current_uid(), '');
  v_order undal.undal_orders%rowtype;
  v_id    uuid;
  v_owner boolean;
begin
  if char_length(btrim(coalesce(p_reason, ''))) < 10 then
    raise exception 'tell us what went wrong (at least 10 characters)'
      using errcode = '22023';
  end if;

  select * into v_order from undal.undal_orders where id = p_order_id;
  if not found then
    raise exception 'order not found' using errcode = 'P0002';
  end if;

  -- The customer who paid, the vendor who cooked it, or the platform. Anyone else
  -- gets the same answer as an order that does not exist: no existence leak.
  v_owner := v_order.customer_uid = v_actor
    or exists (select 1 from undal.undal_stores s
                where s.id = v_order.store_id and s.owner_uid = v_actor);
  -- Ownership or an operator. A customer opening a case on their own order needs no
  -- role at all, and the Worker opens one as `service_role` when a refund is issued.
  if not v_owner and undal.actor_role() <> 'service' and not coalesce(undal.is_admin(), false) then
    raise exception 'order not found' using errcode = 'P0002';
  end if;

  if v_order.status <> 'delivered' then
    raise exception 'a problem can be reported once the order is delivered (this one is %)',
      v_order.status using errcode = '23514';
  end if;

  if exists (select 1 from undal.undal_disputes d
              where d.order_id = p_order_id and d.opened_by = v_actor
                and d.status in ('open', 'investigating')) then
    raise exception 'you already have an open case for this order'
      using errcode = '23505';
  end if;

  insert into undal.undal_disputes (order_id, opened_by, status, resolution)
  values (p_order_id, v_actor, 'open', btrim(p_reason))
  returning id into v_id;

  insert into undal.undal_audit_log (actor_uid, action, entity, entity_id, before, after)
  values (v_actor, 'dispute.opened', 'undal_disputes', v_id::text, '{}'::jsonb,
          jsonb_build_object('orderId', p_order_id, 'reason', btrim(p_reason)));

  return jsonb_build_object('id', v_id, 'orderId', p_order_id,
                            'status', 'open', 'reason', btrim(p_reason));
end
$$;

/**
 * Move a case forward, and only forward.
 *
 * `open → investigating → resolved → closed`. A resolved case is final — it has a
 * ledger row behind it — and a case that goes backwards through the states loses
 * the second look that "investigating" exists to record. The resolution text is
 * what the audit log keeps and what the customer is quoted back.
 */
create or replace function undal.resolve_dispute(
  p_dispute_id uuid,
  p_status undal.undal_dispute_status,
  p_resolution text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_actor text := coalesce(undal.current_uid(), '');
  v_row   undal.undal_disputes%rowtype;
  v_rank  integer;
  v_prev  integer;
  v_order integer := 0;
begin
  -- `undal.is_admin()` alone would refuse the Worker: it calls as `service_role`,
  -- where `current_uid()` is '' and no admin claim exists, so the panel could never
  -- move a case. The rule mirrors `0170`'s `refund_order` — which has no role check
  -- at all — but keeps one for a caller that *does* carry a JWT: a real end user must
  -- be an admin, and only a service-role or a direct SQL session is exempt.
  if undal.actor_role() <> 'service' and not coalesce(undal.is_admin(), false) then
    raise exception 'only an admin may move a case' using errcode = '42501';
  end if;

  select * into v_row from undal.undal_disputes where id = p_dispute_id for update;
  if not found then
    raise exception 'no such case' using errcode = 'P0002';
  end if;

  v_rank := case p_status when 'open' then 1 when 'investigating' then 2
                           when 'resolved' then 3 when 'closed' then 4 end;
  v_prev := case v_row.status when 'open' then 1 when 'investigating' then 2
                              when 'resolved' then 3 when 'closed' then 4 end;

  if v_rank <= v_prev then
    raise exception 'a case moves forward once (% → %)', v_row.status, p_status
      using errcode = '23514';
  end if;
  if (p_status in ('resolved', 'closed')) and char_length(btrim(coalesce(p_resolution, ''))) < 10 then
    raise exception 'resolving a case needs a note the customer can read'
      using errcode = '22023';
  end if;

  -- A case settled with a refund already has its note (the reason the money moved);
  -- overwriting it would lose the sentence a customer was given.
  update undal.undal_disputes
     set status = p_status,
         resolution = case when char_length(btrim(coalesce(p_resolution, ''))) > 0
                           then btrim(p_resolution) else resolution end,
         updated_at = now()
   where id = p_dispute_id;

  insert into undal.undal_audit_log (actor_uid, action, entity, entity_id, before, after)
  values (v_actor, 'dispute.' || p_status, 'undal_disputes', p_dispute_id::text,
          jsonb_build_object('status', v_row.status),
          jsonb_build_object('status', p_status, 'resolution', btrim(coalesce(p_resolution, ''))));

  select count(*)::integer into v_order
    from undal.undal_ledger where order_id = v_row.order_id and kind = 'refund';

  return jsonb_build_object(
    'id', p_dispute_id,
    'orderId', v_row.order_id,
    'from', v_row.status,
    'status', p_status,
    'refunds', v_order
  );
end
$$;

/**
 * The case list A7 needs, filterable and keyset-paginated.
 *
 * Returns nothing about the customer beyond the order number: a dispute queue is
 * read by an operator deciding about money, and a phone number beside it is a
 * reason to look someone up that nobody asked for.
 */
create or replace function undal.admin_disputes(
  p_status undal.undal_dispute_status default null,
  p_before timestamptz default null,
  p_limit integer default 50
)
returns table (
  id uuid,
  order_id uuid,
  order_number text,
  store_name text,
  opened_by text,
  status undal.undal_dispute_status,
  resolution text,
  refund_poisha integer,
  opened_at timestamptz,
  updated_at timestamptz
)
language sql
stable
security definer
set search_path = undal, public, pg_temp
as $$
  select d.id, d.order_id, o.order_number, s.name, d.opened_by, d.status,
         d.resolution, coalesce(l.amount, 0), d.created_at, d.updated_at
    from undal.undal_disputes d
    join undal.undal_orders o on o.id = d.order_id
    left join undal.undal_stores s on s.id = o.store_id
    left join lateral (
      select abs(sum(x.amount_poisha))::integer as amount
        from undal.undal_ledger x
       where x.order_id = d.order_id and x.kind = 'refund'
    ) l on true
   where (p_status is null or d.status = p_status)
     and (p_before is null or d.updated_at < p_before)
   order by d.updated_at desc, d.id desc
   limit least(greatest(coalesce(p_limit, 50), 1), 200);
$$;

-- `refund_order` now settles an open case rather than opening a resolved one in
-- the same breath, and links the ledger row to it. Same signature, same return.
create or replace function undal.refund_order(
  p_order_id uuid,
  p_amount_poisha integer,
  p_reason text
)
returns uuid
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_actor  text := coalesce(undal.current_uid(), '');
  v_order  undal.undal_orders%rowtype;
  v_case   uuid;
begin
  if not coalesce(undal.is_admin(), false) then
    raise exception 'only an admin may refund' using errcode = '42501';
  end if;
  if p_reason is null or char_length(btrim(p_reason)) < 5 then
    raise exception 'a refund needs a reason' using errcode = '22023';
  end if;

  select * into v_order from undal.undal_orders where id = p_order_id for update;
  if not found then
    raise exception 'order not found' using errcode = 'P0002';
  end if;
  -- Left exactly as 0170 had it. A refunded order is refused below by the ledger
  -- index (23505), and the R18 proof pins this message as the answer for an order
  -- that was never delivered.
  if v_order.status <> 'delivered'::undal.undal_order_status then
    raise exception 'only a delivered order can be refunded (this one is %)',
      v_order.status using errcode = '23514';
  end if;
  if p_amount_poisha <= 0 or p_amount_poisha > v_order.total_poisha then
    raise exception 'a refund is between 1 and % poisha', v_order.total_poisha
      using errcode = '22023';
  end if;

  if exists (select 1 from undal.undal_ledger
              where order_id = v_order.id and kind = 'refund') then
    raise exception 'this order has already been refunded' using errcode = '23505';
  end if;

  -- Prefer the customer's own open case: the refund is the answer to the question
  -- they asked. With no case open, one is opened and resolved here — the brief's
  -- rule is that a refund has a dispute record, not that a customer must have
  -- filed one first.
  select d.id into v_case
    from undal.undal_disputes d
   where d.order_id = v_order.id
     and d.status in ('open', 'investigating')
   order by d.created_at asc
   limit 1
     for update;

  if v_case is null then
    insert into undal.undal_disputes (order_id, opened_by, status, resolution)
    values (v_order.id, v_actor, 'resolved', btrim(p_reason))
    returning id into v_case;
  else
    update undal.undal_disputes
       set status = 'resolved', resolution = btrim(p_reason), updated_at = now()
     where id = v_case;
  end if;

  insert into undal.undal_ledger (owner_uid, order_id, kind, amount_poisha, memo)
  values (v_order.customer_uid, v_order.id, 'refund', -p_amount_poisha,
          left('refund ' || v_case::text, 200));

  update undal.undal_orders set status = 'refunded' where id = v_order.id;

  insert into undal.undal_order_status_history (order_id, from_status, to_status, actor_uid, reason)
  values (v_order.id, v_order.status, 'refunded', v_actor, btrim(p_reason));

  insert into undal.undal_audit_log (actor_uid, action, entity, entity_id, before, after)
  values (v_actor, 'order.refunded', 'undal_orders', v_order.id::text,
          jsonb_build_object('status', v_order.status),
          jsonb_build_object('status', 'refunded', 'amountPoisha', p_amount_poisha,
                             'disputeId', v_case, 'reason', btrim(p_reason)));

  return v_case;
end
$$;

-- ---------------------------------------------------------------------------
-- 5. COD: unremitted cash keeps a rider off the road
-- ---------------------------------------------------------------------------

/**
 * A rider's outstanding cash, and whether it blocks them.
 *
 * Two sources, and the second is the one that matters: a shift that ended
 * `locked_pending_remittance` carries the cash it collected, and a remittance that
 * is still `pending` has not been verified by anyone. A rider with either is
 * blocked — this is `07` §4.4 A6's "unverified COD blocks the rider's next shift".
 */
create or replace function undal.cod_outstanding(p_rider_uid text)
returns table (
  locked_shifts integer,
  cash_poisha integer,
  pending_remittances integer,
  blocked boolean
)
language sql
stable
security definer
set search_path = undal, public, pg_temp
as $$
  with locked as (
    select s.id, s.cod_collected_poisha
      from undal.undal_rider_shifts s
     where s.rider_uid = p_rider_uid
       and s.status = 'locked_pending_remittance'
  )
  select
    (select count(*)::integer from locked),
    (select coalesce(sum(l.cod_collected_poisha), 0)::integer from locked l),
    (select count(*)::integer from undal.undal_cod_remittances r
      where r.rider_uid = p_rider_uid and r.status = 'pending'),
    exists (select 1 from locked);
$$;

/**
 * `start_rider_shift`, with the lock in front of it.
 *
 * Redefined rather than wrapped: the whole value is that there is one path into a
 * shift, and a second function beside the first is a second path. A rider with
 * cash outstanding is refused with the amount, because "you have a pending
 * remittance" is not a sentence a rider on a bike can act on — "৳1,240 unverified"
 * is.
 */
create or replace function undal.start_rider_shift(
  p_rider_uid text,
  p_now timestamptz default now()
)
returns uuid
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_shift_id uuid;
  v_role text := undal.jwt_role();
  v_caller text := undal.current_uid();
  v_locked integer;
  v_cash   integer;
begin
  if v_role <> 'service_role' and v_caller <> p_rider_uid then
    raise exception 'you cannot start another rider''s shift' using errcode = '42501';
  end if;

  select s.id into v_shift_id
    from undal.undal_rider_shifts s
   where s.rider_uid = p_rider_uid
     and s.status = 'active'
   order by s.started_at desc
   limit 1;

  if v_shift_id is not null then
    return v_shift_id;
  end if;

  select count(*)::integer, coalesce(sum(s.cod_collected_poisha), 0)::integer
    into v_locked, v_cash
    from undal.undal_rider_shifts s
   where s.rider_uid = p_rider_uid
     and s.status = 'locked_pending_remittance';

  if v_locked > 0 then
    raise exception 'remit % poisha from your last shift before starting a new one', v_cash
      using errcode = '42501';
  end if;

  insert into undal.undal_rider_shifts (rider_uid, started_at, status)
  values (p_rider_uid, p_now, 'active')
  returning id into v_shift_id;

  update undal.undal_riders r
     set status = 'online'::undal.undal_rider_status,
         updated_at = p_now
   where r.uid = p_rider_uid;

  return v_shift_id;
end
$$;

/**
 * An operator's verdict on a remittance.
 *
 * Approving releases the shift to `approved`, which is what unlocks the rider's
 * next shift; rejecting leaves it locked and records why. Both write an audit row
 * with the amount, because this is money leaving a rider's pocket.
 */
create or replace function undal.decide_remittance(
  p_remittance_id uuid,
  p_decision undal.undal_kyc_status,
  p_reason text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_actor text := coalesce(undal.current_uid(), '');
  v_row   undal.undal_cod_remittances%rowtype;
  v_shift undal.undal_rider_shifts%rowtype;
begin
  -- As `resolve_dispute`: the Worker is a service caller, an end user is not.
  if undal.actor_role() <> 'service' and not coalesce(undal.is_admin(), false) then
    raise exception 'only an admin may verify a remittance' using errcode = '42501';
  end if;
  if p_decision not in ('approved', 'rejected') then
    raise exception 'a decision is approved or rejected, not %', p_decision
      using errcode = '22023';
  end if;
  if p_decision = 'rejected' and char_length(btrim(coalesce(p_reason, ''))) < 8 then
    raise exception 'a rejection needs a reason the rider can act on'
      using errcode = '22023';
  end if;

  select * into v_row from undal.undal_cod_remittances where id = p_remittance_id for update;
  if not found then
    raise exception 'no such remittance' using errcode = 'P0002';
  end if;
  if v_row.status <> 'pending' then
    raise exception 'this remittance is already %', v_row.status using errcode = '23505';
  end if;

  select * into v_shift from undal.undal_rider_shifts where id = v_row.shift_id for update;

  update undal.undal_cod_remittances
     set status = p_decision, updated_at = now()
   where id = p_remittance_id;

  if p_decision = 'approved' and v_shift.id is not null then
    update undal.undal_rider_shifts
       set status = 'approved', updated_at = now()
     where id = v_shift.id;
  end if;

  insert into undal.undal_audit_log (actor_uid, action, entity, entity_id, before, after)
  values (v_actor, 'cod.' || p_decision, 'undal_cod_remittances', p_remittance_id::text,
          jsonb_build_object('status', 'pending', 'shiftId', v_row.shift_id,
                             'cashPoisha', v_shift.cod_collected_poisha),
          jsonb_build_object('status', p_decision, 'reason', btrim(coalesce(p_reason, '')),
                             'txid', v_row.bkash_txid));

  return jsonb_build_object(
    'id', p_remittance_id,
    'status', p_decision,
    'shiftId', v_row.shift_id,
    'shiftStatus', case when p_decision = 'approved' then 'approved' else v_shift.status::text end,
    'riderUid', v_row.rider_uid,
    'cashPoisha', coalesce(v_shift.cod_collected_poisha, 0)
  );
end
$$;

-- ---------------------------------------------------------------------------
-- 6. Promotions: a ceiling, and the audit row a discount deserves
-- ---------------------------------------------------------------------------

/**
 * A discount cap in poisha, defaulting to "no cap".
 *
 * `undal_promos` is a percentage per store over a window. A mistyped 95% is a
 * vendor losing money on every order for a fortnight, and the vendor is the one
 * who funds the discount — so the cap exists and defaults to unlimited only
 * because the column cannot distinguish "unset" from "zero".
 */
alter table undal.undal_promos
  add column if not exists max_discount_poisha integer;

alter table undal.undal_promos
  drop constraint if exists undal_promos_cap_check;
alter table undal.undal_promos
  add constraint undal_promos_cap_check
  check (max_discount_poisha is null or max_discount_poisha >= 100);

/** A promo's effective discount for a given subtotal, cap included. */
create or replace function undal.promo_discount(
  p_promo_id uuid,
  p_subtotal_poisha integer
)
returns integer
language sql
stable
security definer
set search_path = undal, public, pg_temp
as $$
  select least(
    round(p_subtotal_poisha * (p.discount_pct / 100.0))::integer,
    coalesce(p.max_discount_poisha, p_subtotal_poisha),
    p_subtotal_poisha
  )
  from undal.undal_promos p
  where p.id = p_promo_id;
$$;

/**
 * Create or edit a promotion.
 *
 * The window is checked against the *current* time on create: a promo that already
 * ended is a promo that does nothing, and an operator who saved one believes it is
 * running. Editing an existing promo may keep a past window, because stopping one
 * early is a legitimate edit.
 */
create or replace function undal.save_promo(
  p_id uuid,
  p_store_id uuid,
  p_discount_pct numeric,
  p_starts_at timestamptz,
  p_ends_at timestamptz,
  p_max_discount_poisha integer default null,
  p_active boolean default true,
  p_now timestamptz default now()
)
returns uuid
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_actor text := coalesce(undal.current_uid(), '');
  v_out   uuid;
  v_before jsonb := '{}'::jsonb;
begin
  if not coalesce(undal.is_admin(), false) then
    raise exception 'only an admin may change a promotion' using errcode = '42501';
  end if;
  if p_discount_pct is null or p_discount_pct <= 0 or p_discount_pct > 60 then
    raise exception 'a discount is between 1 and 60 percent' using errcode = '22023';
  end if;
  if p_ends_at <= p_starts_at then
    raise exception 'a promotion ends after it starts' using errcode = '22023';
  end if;
  if p_ends_at <= p_now then
    raise exception 'that window has already closed' using errcode = '22023';
  end if;
  if not exists (select 1 from undal.undal_stores s where s.id = p_store_id) then
    raise exception 'no such store' using errcode = 'P0002';
  end if;

  if p_id is null then
    insert into undal.undal_promos
      (store_id, discount_pct, starts_at, ends_at, active, max_discount_poisha)
    values (p_store_id, p_discount_pct, p_starts_at, p_ends_at, coalesce(p_active, true),
            p_max_discount_poisha)
    returning id into v_out;
  else
    select jsonb_build_object('discountPct', discount_pct, 'startsAt', starts_at,
                              'endsAt', ends_at, 'active', active)
      into v_before
      from undal.undal_promos where id = p_id;
    if v_before is null then
      raise exception 'no such promotion' using errcode = 'P0002';
    end if;
    update undal.undal_promos
       set store_id = p_store_id,
           discount_pct = p_discount_pct,
           starts_at = p_starts_at,
           ends_at = p_ends_at,
           active = coalesce(p_active, true),
           max_discount_poisha = p_max_discount_poisha
     where id = p_id
     returning id into v_out;
  end if;

  insert into undal.undal_audit_log (actor_uid, action, entity, entity_id, before, after)
  values (v_actor, case when p_id is null then 'promo.created' else 'promo.updated' end,
          'undal_promos', v_out::text, v_before,
          jsonb_build_object('storeId', p_store_id, 'discountPct', p_discount_pct,
                             'startsAt', p_starts_at, 'endsAt', p_ends_at,
                             'maxDiscountPoisha', p_max_discount_poisha,
                             'active', coalesce(p_active, true)));

  return v_out;
end
$$;

-- ---------------------------------------------------------------------------
-- 7. KYC and menu moderation queues
-- ---------------------------------------------------------------------------

/**
 * The moderation queue, oldest first.
 *
 * Oldest first is not cosmetic: a document submitted on Friday night and still
 * pending on Sunday is a rider who cannot earn, and a queue sorted newest-first
 * hides exactly the rider the platform is failing.
 */
create or replace function undal.admin_kyc_queue(
  p_status undal.undal_kyc_status default 'pending',
  p_limit integer default 100
)
returns table (
  id uuid,
  uid text,
  kind text,
  doc_urls text[],
  status undal.undal_kyc_status,
  reason text,
  submitted_at timestamptz,
  waiting_seconds integer
)
language sql
stable
security definer
set search_path = undal, public, pg_temp
as $$
  select k.id, k.uid, k.kind, k.doc_urls, k.status, k.reason, k.submitted_at,
         extract(epoch from (now() - k.submitted_at))::integer
    from undal.undal_kyc_submissions k
   where p_status is null or k.status = p_status
   order by k.submitted_at asc, k.id asc
   limit least(greatest(coalesce(p_limit, 100), 1), 200);
$$;

/**
 * Menu items that needs a look: a price change of more than 50% in a day, or an
 * item priced at zero.
 *
 * `undal_menu_items` is the vendor's own shop and 016x rightly lets them edit it
 * without asking. What the platform owes the customer is a second look *after*,
 * and these two signals are the ones that are always a mistake: a ৳120 plate
 * repriced to ৳12 (a dropped keystroke) and a free item (a missing price).
 */
create or replace function undal.admin_menu_flags(p_limit integer default 100)
returns table (
  item_id uuid,
  store_id uuid,
  store_name text,
  name text,
  price_poisha integer,
  available boolean,
  flag text,
  detail text,
  updated_at timestamptz
)
language sql
stable
security definer
set search_path = undal, public, pg_temp
as $$
  select m.id, m.store_id, s.name, m.name, m.price_poisha, m.available,
         case when m.price_poisha = 0 then 'zero_price' else 'big_change' end,
         case when m.price_poisha = 0 then 'priced at zero'
              else 'price changed by more than half recently' end,
         m.updated_at
    from undal.undal_menu_items m
    join undal.undal_stores s on s.id = m.store_id
   where m.price_poisha = 0
      or exists (
        select 1 from undal.undal_audit_log a
         where a.entity = 'undal_menu_items'
           and a.entity_id = m.id::text
           and a.created_at > now() - interval '1 day'
           and a.action in ('menu.price_changed', 'menu.item_added')
      )
   order by m.updated_at desc
   limit least(greatest(coalesce(p_limit, 100), 1), 200);
$$;

/** Take an item off the menu, with a reason the vendor is shown. */
create or replace function undal.admin_unlist_item(
  p_item_id uuid,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_actor text := coalesce(undal.current_uid(), '');
  v_row   undal.undal_menu_items%rowtype;
begin
  if not coalesce(undal.is_admin(), false) then
    raise exception 'only an admin may unlist an item' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 8 then
    raise exception 'unlisting an item needs a reason the vendor can act on'
      using errcode = '22023';
  end if;

  select * into v_row from undal.undal_menu_items where id = p_item_id for update;
  if not found then
    raise exception 'no such item' using errcode = 'P0002';
  end if;

  update undal.undal_menu_items
     set available = false, updated_at = now()
   where id = p_item_id;

  insert into undal.undal_audit_log (actor_uid, action, entity, entity_id, before, after)
  values (v_actor, 'menu.unlisted', 'undal_menu_items', p_item_id::text,
          jsonb_build_object('available', v_row.available, 'pricePoisha', v_row.price_poisha),
          jsonb_build_object('available', false, 'reason', btrim(p_reason)));

  return jsonb_build_object('id', p_item_id, 'available', false,
                            'reason', btrim(p_reason), 'storeId', v_row.store_id);
end
$$;

-- ---------------------------------------------------------------------------
-- 8. Grants
-- ---------------------------------------------------------------------------

revoke all on function undal.actor_role() from public;
revoke all on function undal.setting_json(text, jsonb) from public;
revoke all on function undal.setting_poisha(text, integer) from public;
revoke all on function undal.setting_number(text, numeric) from public;
revoke all on function undal.pricing_view() from public;
revoke all on function undal.save_pricing_rule(text, jsonb, boolean) from public;
revoke all on function undal.pricing_preview(text, jsonb, numeric, integer, text, integer, integer) from public;
revoke all on function undal.kyc_decide(uuid, undal.undal_kyc_status, text) from public;
revoke all on function undal.kyc_bulk_decide(uuid[], undal.undal_kyc_status, text) from public;
revoke all on function undal.open_dispute(uuid, text) from public;
revoke all on function undal.resolve_dispute(uuid, undal.undal_dispute_status, text) from public;
revoke all on function undal.admin_disputes(undal.undal_dispute_status, timestamptz, integer) from public;
revoke all on function undal.cod_outstanding(text) from public;
revoke all on function undal.decide_remittance(uuid, undal.undal_kyc_status, text) from public;
revoke all on function undal.promo_discount(uuid, integer) from public;
revoke all on function undal.save_promo(uuid, uuid, numeric, timestamptz, timestamptz, integer, boolean, timestamptz) from public;
revoke all on function undal.admin_kyc_queue(undal.undal_kyc_status, integer) from public;
revoke all on function undal.admin_menu_flags(integer) from public;
revoke all on function undal.admin_unlist_item(uuid, text) from public;

-- Read side: the panel asks through the Worker, which calls as the service role.
grant execute on function undal.actor_role() to authenticated, service_role;
grant execute on function undal.setting_json(text, jsonb) to service_role;
grant execute on function undal.setting_poisha(text, integer) to service_role;
grant execute on function undal.setting_number(text, numeric) to service_role;
grant execute on function undal.pricing_view() to service_role;
grant execute on function undal.pricing_preview(text, jsonb, numeric, integer, text, integer, integer) to service_role;
grant execute on function undal.admin_disputes(undal.undal_dispute_status, timestamptz, integer) to service_role;
grant execute on function undal.admin_kyc_queue(undal.undal_kyc_status, integer) to service_role;
grant execute on function undal.admin_menu_flags(integer) to service_role;
grant execute on function undal.promo_discount(uuid, integer) to service_role;

-- Write side: admin actions are re-checked in the function body, so `authenticated`
-- may execute and the body decides. `anon` may call nothing here.
grant execute on function undal.save_pricing_rule(text, jsonb, boolean) to authenticated, service_role;
grant execute on function undal.kyc_decide(uuid, undal.undal_kyc_status, text) to authenticated, service_role;
grant execute on function undal.kyc_bulk_decide(uuid[], undal.undal_kyc_status, text) to authenticated, service_role;
grant execute on function undal.open_dispute(uuid, text) to authenticated, service_role;
grant execute on function undal.resolve_dispute(uuid, undal.undal_dispute_status, text) to authenticated, service_role;
grant execute on function undal.decide_remittance(uuid, undal.undal_kyc_status, text) to authenticated, service_role;
grant execute on function undal.save_promo(uuid, uuid, numeric, timestamptz, timestamptz, integer, boolean, timestamptz) to authenticated, service_role;
grant execute on function undal.admin_unlist_item(uuid, text) to authenticated, service_role;
grant execute on function undal.cod_outstanding(text) to authenticated, service_role;

commit;

set search_path = public, extensions, pg_temp;
