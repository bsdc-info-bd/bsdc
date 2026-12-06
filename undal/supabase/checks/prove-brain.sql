-- ---------------------------------------------------------------------------
-- Undal brain signal proof (Response 9) — 0163, asserted.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 --single-transaction \
--        -f undal/supabase/checks/prove-brain.sql
--
-- The ranker's arithmetic is pinned by Response 3's unit tests. What has never
-- been tested is whether the *evidence* is right, and every way it can be wrong
-- is a way a kitchen is ranked unfairly:
--
--   1. an on-time prep counted from `created_at` instead of `confirmed` charges
--      the kitchen for the two minutes it was allowed to think;
--   2. a category median over the wrong set ranks everyone against nothing;
--   3. an interaction score that never decays lets last month's browsing decide
--      today's first screen;
--   4. zone detection that swallows the city makes "demand balance" meaningless;
--   5. stored weights that do not sum to 1.0 make every score silently wrong.
-- ---------------------------------------------------------------------------

\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null

create or replace function pg_temp.expect(p_ok boolean, p_message text)
returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then
    raise exception 'undal brain proof failed: %', p_message;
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
    raise exception 'undal brain proof failed: % (wanted %, got %)',
      p_message, p_expected, coalesce(v_state, 'no error');
  end if;
end
$$;

\o

reset role;
reset request.jwt.claims;

-- ---------------------------------------------------------------------------
-- Fixtures: two kitchens, a customer, a zone, a menu.
-- ---------------------------------------------------------------------------
insert into undal.undal_profiles (uid, role) values
  ('br-vendor', 'vendor'),
  ('br-customer', 'customer')
on conflict (uid) do update set role = excluded.role;

insert into undal.undal_stores (id, owner_uid, type, status, name, lat, lng, schedule, prep_base_min)
values
  ('f0a00000-0000-4000-8000-000000000001', 'br-vendor', 'restaurant', 'approved',
   'BR Kitchen One', 24.8949, 91.8687, '{}'::jsonb, 20),
  ('f0a00000-0000-4000-8000-000000000002', 'br-vendor', 'restaurant', 'approved',
   'BR Kitchen Two', 24.9000, 91.8700, '{}'::jsonb, 40)
on conflict (id) do update set status = 'approved';

-- A third store that is not approved: it must never appear in any signal set.
insert into undal.undal_stores (id, owner_uid, type, status, name, lat, lng, schedule, prep_base_min)
values ('f0a00000-0000-4000-8000-000000000003', 'br-vendor', 'restaurant', 'pending',
        'BR Pending', 24.8950, 91.8690, '{}'::jsonb, 20)
on conflict (id) do update set status = 'pending';

delete from undal.undal_interactions where uid = 'br-customer';
delete from undal.undal_orders where customer_uid = 'br-customer';
delete from undal.undal_geofence_zones where name like 'BR Zone%';

-- A square around Sylhet city centre, roughly 3 km on a side.
insert into undal.undal_geofence_zones (id, name, polygon, active)
values ('f0b00000-0000-4000-8000-000000000001', 'BR Zone Centre', '[
  [91.84, 24.86], [91.90, 24.86], [91.90, 24.92], [91.84, 24.92]
]'::jsonb, true);

insert into undal.undal_menu_items (id, store_id, name, price_poisha, available)
values
  ('f0c00000-0000-4000-8000-000000000001', 'f0a00000-0000-4000-8000-000000000001', 'BR Tea', 2000, true),
  ('f0c00000-0000-4000-8000-000000000002', 'f0a00000-0000-4000-8000-000000000001', 'BR Rice', 20000, true),
  ('f0c00000-0000-4000-8000-000000000003', 'f0a00000-0000-4000-8000-000000000002', 'BR Kabab', 40000, true)
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- 1. Point in ring
-- ---------------------------------------------------------------------------
do $$
begin
  perform pg_temp.expect(
    undal.point_in_ring(91.87, 24.89, '[[91.84,24.86],[91.90,24.86],[91.90,24.92],[91.84,24.92]]'::jsonb),
    'a point inside the zone was reported outside');
  perform pg_temp.expect(
    not undal.point_in_ring(91.95, 24.89, '[[91.84,24.86],[91.90,24.86],[91.90,24.92],[91.84,24.92]]'::jsonb),
    'a point outside the zone was reported inside');
  -- A degenerate ring is not a polygon; it must not swallow the city.
  perform pg_temp.expect(
    not undal.point_in_ring(91.87, 24.89, '[[91.84,24.86],[91.90,24.90]]'::jsonb),
    'a two-point ring answered inside');
  perform pg_temp.expect(
    not undal.point_in_ring(0, 0, '[]'::jsonb),
    'an empty ring answered inside');
end
$$;

-- ---------------------------------------------------------------------------
-- 2. Zone resolution picks the zone, and nothing when outside all of them
-- ---------------------------------------------------------------------------
do $$
begin
  perform pg_temp.expect(
    undal.zone_for_point(24.89, 91.87) = 'f0b00000-0000-4000-8000-000000000001',
    'zone resolution missed a point inside the only zone');
  perform pg_temp.expect(
    undal.zone_for_point(23.81, 90.41) is null,
    'zone resolution found a zone for Dhaka');
end
$$;

-- ---------------------------------------------------------------------------
-- 3. Interaction scores: weights, decay, saturation, and no dislike
-- ---------------------------------------------------------------------------
do $$
declare
  v_score numeric;
begin
  perform set_config('request.jwt.claims',
    '{"sub":"br-customer","role":"authenticated"}', true);

  -- order_again 3 + favorite 2 = 5 → saturation.
  perform undal.record_interaction('f0a00000-0000-4000-8000-000000000001', 'order_again');
  perform undal.record_interaction('f0a00000-0000-4000-8000-000000000001', 'favorite');

  select score into v_score
    from undal.brain_interaction_scores('br-customer')
   where store_id = 'f0a00000-0000-4000-8000-000000000001';
  perform pg_temp.expect(v_score = 1.0000, format('weighted 5 units scored %s, wanted 1.0', v_score));

  -- A single view on the other store is 0.2 / 5 = 0.04.
  perform undal.record_interaction('f0a00000-0000-4000-8000-000000000002', 'view');
  select score into v_score
    from undal.brain_interaction_scores('br-customer')
   where store_id = 'f0a00000-0000-4000-8000-000000000002';
  perform pg_temp.expect(v_score = 0.0400, format('a single view scored %s, wanted 0.04', v_score));

  -- Abandons subtract but never push the score below zero. Store two now has one
  -- view (0.2) and two abandons (−2) = −1.8, which clamps to 0. A store the
  -- customer keeps abandoning is not evidence *for* it, and stage 7 has no way to
  -- express dislike, so the floor is neutral.
  perform undal.record_interaction('f0a00000-0000-4000-8000-000000000002', 'abandon');
  perform undal.record_interaction('f0a00000-0000-4000-8000-000000000002', 'abandon');
  select score into v_score
    from undal.brain_interaction_scores('br-customer')
   where store_id = 'f0a00000-0000-4000-8000-000000000002';
  perform pg_temp.expect(v_score = 0, format('two abandons scored %s, wanted 0 (never negative)', v_score));

  -- Clear store two so the decay assertions below measure only what they insert.
  delete from undal.undal_interactions
   where uid = 'br-customer' and store_id = 'f0a00000-0000-4000-8000-000000000002';

  -- Forty days old evidence is gone. The function filters it out rather than
  -- leaning on the decay multiplier reaching zero, so this row is removed again
  -- below before the decay assertion — otherwise that assertion would be testing
  -- the filter twice and the decay not at all.
  delete from undal.undal_interactions
   where uid = 'br-customer' and store_id = 'f0a00000-0000-4000-8000-000000000002';
  insert into undal.undal_interactions (uid, store_id, kind, created_at)
  values ('br-customer', 'f0a00000-0000-4000-8000-000000000002', 'order_again',
          now() - interval '40 days');
  select score into v_score
    from undal.brain_interaction_scores('br-customer')
   where store_id = 'f0a00000-0000-4000-8000-000000000002';
  -- No row at all is the correct answer, so `coalesce` rather than `= 0`: a NULL
  -- here means "this customer has no live evidence for this store", which is what
  -- we want, and comparing NULL to zero would report it as a failure.
  perform pg_temp.expect(coalesce(v_score, 0) = 0, 'evidence older than 30 days still counted');

  -- Half the window: linear decay to 0.5, so 3 units → 1.5 → 0.3. The stale row
  -- above is removed first — it is excluded by the function's 30-day filter, but
  -- leaving it would make this assertion depend on that filter rather than on the
  -- decay it is meant to test.
  delete from undal.undal_interactions
   where uid = 'br-customer' and store_id = 'f0a00000-0000-4000-8000-000000000002';
  insert into undal.undal_interactions (uid, store_id, kind, created_at)
  values ('br-customer', 'f0a00000-0000-4000-8000-000000000002', 'order_again',
          now() - interval '15 days');
  select score into v_score
    from undal.brain_interaction_scores('br-customer')
   where store_id = 'f0a00000-0000-4000-8000-000000000002';
  perform pg_temp.expect(v_score = 0.3000, format('half-decayed evidence scored %s, wanted 0.3', v_score));
end
$$;

-- ---------------------------------------------------------------------------
-- 4. A customer may not write another customer's signals
-- ---------------------------------------------------------------------------
do $$
begin
  /*
   * Run as the role the attacker would actually hold.
   *
   * A superuser session bypasses RLS entirely, so asserting here as `postgres`
   * would prove nothing — the first version of this proof did exactly that and
   * passed a row it should have refused. `set role authenticated` is the caller a
   * phone reaches PostgREST as.
   */
  set local role authenticated;
  perform pg_temp.expect_denied(
    $sql$ insert into undal.undal_interactions (uid, store_id, kind)
          values ('someone-else', 'f0a00000-0000-4000-8000-000000000001', 'favorite') $sql$,
    '42501',
    'a customer wrote another customer''s interaction');
  reset role;

  perform pg_temp.expect(
    not exists (select 1 from undal.undal_interactions where uid = 'someone-else'),
    'a row for another customer survived the attempt');

  -- And an anonymous caller cannot record anything at all.
  reset request.jwt.claims;
  set local role authenticated;
  perform pg_temp.expect_denied(
    $sql$ select undal.record_interaction('f0a00000-0000-4000-8000-000000000001', 'view') $sql$,
    '42501',
    'an anonymous caller recorded an interaction');
  reset role;
  perform set_config('request.jwt.claims',
    '{"sub":"br-customer","role":"authenticated"}', true);
end
$$;

-- ---------------------------------------------------------------------------
-- 5. try_new is refused for a kitchen the customer already ordered from
-- ---------------------------------------------------------------------------
do $$
begin
  perform set_config('request.jwt.claims',
    '{"sub":"br-customer","role":"authenticated"}', true);

  insert into undal.undal_orders (id, customer_uid, store_id, status, subtotal_poisha, total_poisha)
  values ('f0d00000-0000-4000-8000-000000000001', 'br-customer',
          'f0a00000-0000-4000-8000-000000000001', 'delivered', 20000, 20000)
  on conflict (id) do nothing;

  perform pg_temp.expect_denied(
    $sql$ select undal.record_interaction('f0a00000-0000-4000-8000-000000000001', 'try_new') $sql$,
    '23514',
    'try_new was recorded for a kitchen the customer already uses');

  -- The other kitchen is genuinely new to them, so it is allowed.
  perform undal.record_interaction('f0a00000-0000-4000-8000-000000000002', 'try_new');
  reset request.jwt.claims;
end
$$;

-- ---------------------------------------------------------------------------
-- 6. Category medians
-- ---------------------------------------------------------------------------
do $$
declare
  v_prep numeric;
  v_price numeric;
  v_stores bigint;
begin
  -- Make both kitchens members of one category so the median is over exactly the
  -- two of them: prep 20 and 40 → median 30. Average prices are 11,000 (mean of
  -- 2,000 and 20,000) and 40,000 → median 25,500.
  insert into undal.undal_categories (id, slug, name_bn, name_en, active)
  values ('f0e00000-0000-4000-8000-000000000001', 'br-category', 'বিআর', 'BR Category', true)
  on conflict (id) do nothing;

  insert into undal.undal_store_categories (store_id, category_id) values
    ('f0a00000-0000-4000-8000-000000000001', 'f0e00000-0000-4000-8000-000000000001'),
    ('f0a00000-0000-4000-8000-000000000002', 'f0e00000-0000-4000-8000-000000000001')
  on conflict do nothing;

  select median_prep_minutes, median_price_poisha, store_count
    into v_prep, v_price, v_stores
    from undal.brain_category_stats('f0e00000-0000-4000-8000-000000000001');

  perform pg_temp.expect(v_stores = 2, format('category counted %s stores, wanted 2', v_stores));
  perform pg_temp.expect(v_prep = 30, format('median prep was %s, wanted 30', v_prep));
  perform pg_temp.expect(v_price = 25500, format('median price was %s, wanted 25500', v_price));

  -- The unapproved store must not be part of the statistics.
  perform pg_temp.expect(
    not exists (
      select 1 from undal.brain_store_signals(null, null, null, null)
       where store_id = 'f0a00000-0000-4000-8000-000000000003'),
    'an unapproved store appeared in the signal set');
end
$$;

-- ---------------------------------------------------------------------------
-- 7. Prep reliability uses the Response 8 definition
-- ---------------------------------------------------------------------------
do $$
declare
  v_on_time bigint;
  v_total bigint;
  v_avg numeric;
begin
  -- One prep, promised 20 minutes, that took 10 measured from `confirmed`. It is
  -- on time. Measured from `created_at` (which is two minutes earlier) it would
  -- be 12 — still on time, so use a 19-minute prep to separate the two
  -- definitions: 19 from `confirmed` is on time, 21 from `created_at` is not.
  insert into undal.undal_orders (id, customer_uid, store_id, status, subtotal_poisha,
                                  total_poisha, prep_minutes, created_at)
  values ('f0d00000-0000-4000-8000-000000000002', 'br-customer',
          'f0a00000-0000-4000-8000-000000000001', 'delivered', 20000, 20000, 20,
          now() - interval '2 hours')
  on conflict (id) do nothing;

  insert into undal.undal_order_status_history (order_id, from_status, to_status, actor_uid, created_at)
  values
    ('f0d00000-0000-4000-8000-000000000002', 'placed', 'confirmed', 'br-vendor',
     now() - interval '2 hours' + interval '2 minutes'),
    ('f0d00000-0000-4000-8000-000000000002', 'preparing', 'ready', 'br-vendor',
     now() - interval '2 hours' + interval '21 minutes');

  select on_time_preps, total_preps, avg_prep_minutes
    into v_on_time, v_total, v_avg
    from undal.brain_store_signals('br-customer', null, null, null)
   where store_id = 'f0a00000-0000-4000-8000-000000000001';

  perform pg_temp.expect(v_total = 1, format('prep total was %s, wanted 1', v_total));
  perform pg_temp.expect(
    v_on_time = 1,
    format('the 19-minute prep was counted %s on time; measuring from created_at would say 0', v_on_time));
end
$$;

-- ---------------------------------------------------------------------------
-- 8. Freshness, outcomes, and the per-customer halves
-- ---------------------------------------------------------------------------
do $$
declare
  v_fresh integer;
  v_total bigint;
  v_cancelled bigint;
  v_past bigint;
  v_score numeric;
begin
  select menu_updated_days_ago, total_orders, cancelled_orders, past_orders, interaction_score
    into v_fresh, v_total, v_cancelled, v_past, v_score
    from undal.brain_store_signals('br-customer', null, null, null)
   where store_id = 'f0a00000-0000-4000-8000-000000000001';

  -- The menu was touched in this transaction, so freshness is 0 days.
  perform pg_temp.expect(v_fresh = 0, format('a freshly edited menu reported %s days', v_fresh));
  perform pg_temp.expect(v_total >= 2, format('store total orders was %s, wanted at least 2', v_total));
  perform pg_temp.expect(v_cancelled = 0, format('cancellations were %s, wanted 0', v_cancelled));
  perform pg_temp.expect(v_past >= 2, format('the customer''s past orders were %s, wanted at least 2', v_past));
  perform pg_temp.expect(v_score = 1, format('affinity score was %s, wanted 1', v_score));

  -- The other kitchen: this customer never ordered from it, and its only
  -- interaction is try_new (weight 0).
  select past_orders into v_past
    from undal.brain_store_signals('br-customer', null, null, null)
   where store_id = 'f0a00000-0000-4000-8000-000000000002';
  perform pg_temp.expect(v_past = 0, format('past orders for an unused kitchen were %s', v_past));

  -- An anonymous caller gets no affinity evidence at all, not someone else's.
  select interaction_score into v_score
    from undal.brain_store_signals(null, null, null, null)
   where store_id = 'f0a00000-0000-4000-8000-000000000001';
  perform pg_temp.expect(v_score = 0, format('an anonymous caller got affinity %s', v_score));
end
$$;

-- ---------------------------------------------------------------------------
-- 9. Zone load is the customer's zone, not the planet
-- ---------------------------------------------------------------------------
do $$
declare
  v_active bigint;
begin
  -- An order heading to a point inside the zone.
  update undal.undal_orders
     set delivery_lat = 24.89, delivery_lng = 91.87, status = 'confirmed'
   where id = 'f0d00000-0000-4000-8000-000000000002';

  select active_orders_in_zone into v_active
    from undal.brain_store_signals('br-customer', null, 24.89, 91.87)
   where store_id = 'f0a00000-0000-4000-8000-000000000001';
  perform pg_temp.expect(v_active >= 1, format('zone load inside the zone was %s', v_active));

  -- From Dhaka, the same order is in no zone, so the platform-wide count is used
  -- and must still see it — a customer outside every zone is not shown an empty
  -- marketplace.
  select active_orders_in_zone into v_active
    from undal.brain_store_signals('br-customer', null, 23.81, 90.41)
   where store_id = 'f0a00000-0000-4000-8000-000000000001';
  perform pg_temp.expect(v_active >= 1, format('platform load for an out-of-zone customer was %s', v_active));
end
$$;

-- ---------------------------------------------------------------------------
-- 10. Weights: the reviewed defaults, and a refusal to use a bad stored table
-- ---------------------------------------------------------------------------
do $$
declare
  v jsonb;
  v_sum numeric;
begin
  v := undal.brain_weights();
  select sum(value::numeric) into v_sum from jsonb_each_text(v);
  perform pg_temp.expect(v_sum = 1, format('the default weights sum to %s', v_sum));
  perform pg_temp.expect(jsonb_array_length(jsonb_path_query_array(v, '$.*')) = 10,
    'the default weight table does not have ten stages');

  -- A stored table that does not sum to 1 is ignored, not half-applied.
  insert into undal.undal_pricing_rules (key, value, active)
  values ('brain.weights', '{"geo":0.9,"quality":0.9,"prep_reliability":0,"prep_speed":0,
          "availability":0,"price":0,"affinity":0,"demand":0,"freshness":0,"reliability":0}'::jsonb, true)
  on conflict (key) do update set value = excluded.value, active = true;

  v := undal.brain_weights();
  select sum(value::numeric) into v_sum from jsonb_each_text(v);
  perform pg_temp.expect(v_sum = 1, format('a stored weight table summing to 1.8 was used (%s)', v_sum));

  -- A valid one is honoured.
  insert into undal.undal_pricing_rules (key, value, active)
  values ('brain.weights', '{"geo":0.5,"quality":0.1,"prep_reliability":0.1,"prep_speed":0.05,
          "availability":0.05,"price":0.05,"affinity":0.05,"demand":0.05,"freshness":0.03,"reliability":0.02}'::jsonb, true)
  on conflict (key) do update set value = excluded.value, active = true;

  v := undal.brain_weights();
  perform pg_temp.expect((v ->> 'geo')::numeric = 0.5, 'a valid stored weight table was ignored');
end
$$;

-- ---------------------------------------------------------------------------
-- 11. Leave no fixtures behind
-- ---------------------------------------------------------------------------
reset role;
reset request.jwt.claims;
delete from undal.undal_orders where customer_uid = 'br-customer';
delete from undal.undal_interactions where uid = 'br-customer';
delete from undal.undal_menu_items where name like 'BR %';
delete from undal.undal_store_categories where store_id in (
  'f0a00000-0000-4000-8000-000000000001',
  'f0a00000-0000-4000-8000-000000000002'
);
delete from undal.undal_categories where slug = 'br-category';
delete from undal.undal_geofence_zones where name like 'BR Zone%';
delete from undal.undal_pricing_rules where key = 'brain.weights';
delete from undal.undal_stores where id in (
  'f0a00000-0000-4000-8000-000000000001',
  'f0a00000-0000-4000-8000-000000000002',
  'f0a00000-0000-4000-8000-000000000003'
);
delete from undal.undal_profiles where uid in ('br-vendor', 'br-customer');

\o
select 'brain proof: all assertions passed' as result;
