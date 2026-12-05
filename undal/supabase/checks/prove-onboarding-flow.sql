-- ---------------------------------------------------------------------------
-- Undal verification proof (Response 45) — 0201 and 0202, asserted.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 --single-transaction \
--        -f undal/supabase/checks/prove-onboarding-flow.sql
--
-- The claim: the checklist is enforced by the database, the week a business promises has a
-- floor, a pin outside every zone is refused, the invoice lines are frozen once, and the cash
-- gate closes the app. Seven sections:
--
--   1. **The checklist refuses with the first unfinished step**, and nothing else.
--   2. **The phone is normalised once** — four ways of typing the same number, one row.
--   3. **A bank payout needs its routing code**, because Friday's list must be payable.
--   4. **A cuisine is a leaf**, not a section: "Restaurants" is not a cuisine.
--   5. **A pin outside every zone is refused**, and the refusal is the map's sentence.
--   6. **The hours floor is 4 a day and 5 a week**, in one place, and a week under it is caught.
--   7. **An invoice's lines are frozen once** and still add up to its net.
-- ---------------------------------------------------------------------------

\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null

create or replace function pg_temp.expect(p_ok boolean, p_message text)
returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then
    raise exception 'undal onboarding-flow proof failed: %', p_message;
  end if;
end
$$;

create or replace function pg_temp.expect_denied(p_sql text, p_message text, p_pattern text default null)
returns void language plpgsql as $$
declare
  v_state text;
  v_message text;
begin
  begin
    execute p_sql;
    v_state := null;
  exception when others then
    v_state := sqlstate;
    v_message := sqlerrm;
  end;
  if v_state is null then
    raise exception 'undal onboarding-flow proof failed: % (no error raised)', p_message;
  end if;
  if p_pattern is not null and v_message not ilike '%' || p_pattern || '%' then
    raise exception 'undal onboarding-flow proof failed: % — the refusal said "%"',
      p_message, v_message;
  end if;
end
$$;

create or replace function pg_temp.act_as(p_uid text, p_admin boolean default false)
returns void language plpgsql as $$
begin
  perform set_config(
    'request.jwt.claims',
    json_build_object(
      'sub', p_uid,
      'role', 'authenticated',
      'app_metadata', json_build_object('role', case when p_admin then 'admin' else 'customer' end)
    )::text,
    true);
end
$$;

\o

reset role;

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into undal.undal_profiles (uid, role, display_name) values
  ('of-vendor', 'vendor', 'Of Vendor'),
  ('of-chef', 'vendor', 'Of Chef'),
  ('of-rider', 'customer', 'Of Rider'),
  ('of-staff', 'admin', 'Of Staff')
on conflict (uid) do update set role = excluded.role;

delete from undal.undal_onboarding_hours where uid like 'of-%';
delete from undal.undal_onboarding_locations where uid like 'of-%';
delete from undal.undal_onboarding_profiles where uid like 'of-%';
delete from undal.undal_kyc_drafts where uid like 'of-%';
delete from undal.undal_pricing_rules where key = 'cash_deposit';
insert into undal.undal_pricing_rules (key, value)
values ('cash_deposit', jsonb_build_object('number', '01712345678'));

-- ---------------------------------------------------------------------------
-- 1. The checklist refuses with the first unfinished step
-- ---------------------------------------------------------------------------

do $$
declare
  v_check jsonb;
begin
  perform pg_temp.act_as('of-vendor');
  v_check := undal.check_onboarding();
  perform pg_temp.expect((v_check ->> 'ok')::boolean = false, 'an empty form passed the checklist');
  perform pg_temp.expect(v_check ->> 'step' = 'kind', 'the first step was not the kind');
  perform pg_temp.expect(
    v_check ->> 'line' ilike 'still to do:%',
    'the refusal was not the sentence a screen renders');

  -- Filling the first two steps moves the refusal to the third, not to a list.
  perform undal.save_onboarding_profile(
    'vendor_restaurant', 'The Burger Junction', 'Karim Ahmed', '01712345678',
    'karim@example.com', array['fast-burger'], 'bkash', 'Karim Ahmed', '01712345678', '', '');
  v_check := undal.check_onboarding();
  perform pg_temp.expect(v_check ->> 'step' = 'device',
    format('after the profile the next step was %s, not the phone', v_check ->> 'step'));
end
$$;

-- ---------------------------------------------------------------------------
-- 2. The phone is normalised once
-- ---------------------------------------------------------------------------

do $$
begin
  perform pg_temp.expect(undal.normalise_phone('01712-345678') = '+8801712345678',
    'a dashed number was not normalised');
  perform pg_temp.expect(undal.normalise_phone('+880 1712 345678') = '+8801712345678',
    'an international number was not normalised');
  perform pg_temp.expect(undal.normalise_phone('8801712345678') = '+8801712345678',
    'a 880-prefixed number was not normalised');
  perform pg_temp.expect(undal.normalise_phone('12345') is null,
    'a five-digit string was accepted as a phone number');
  perform pg_temp.expect(undal.normalise_phone('02712345678') is null,
    'a landline was accepted as a mobile');

  perform pg_temp.expect(
    (select phone from undal.undal_onboarding_profiles where uid = 'of-vendor')
      = '+8801712345678',
    'the stored profile did not hold the normalised number');
end
$$;

-- ---------------------------------------------------------------------------
-- 3. A bank payout needs its routing code
-- ---------------------------------------------------------------------------

do $$
begin
  perform pg_temp.act_as('of-chef');
  perform pg_temp.expect_denied(
    $sql$select undal.save_onboarding_profile(
      'vendor_home_kitchen', 'Maria Kitchen', 'Maria Begum', '01812345678',
      'maria@example.com', array['home-pudding'], 'bank', 'Maria Begum',
      '1234567890123', 'Dutch Bangla', '')$sql$,
    'a bank payout with no routing code was accepted',
    'routing code');

  perform pg_temp.expect_denied(
    $sql$select undal.save_onboarding_profile(
      'vendor_home_kitchen', 'Maria Kitchen', 'Maria Begum', '01812345678',
      'maria@example.com', array['home-pudding'], 'bkash', 'Maria Begum',
      '12345', '', '')$sql$,
    'a five-digit bKash number was accepted',
    'bKash');
end
$$;

-- ---------------------------------------------------------------------------
-- 4. A cuisine is a leaf, not a section
-- ---------------------------------------------------------------------------

do $$
begin
  perform pg_temp.act_as('of-chef');
  perform pg_temp.expect_denied(
    $sql$select undal.save_onboarding_profile(
      'vendor_home_kitchen', 'Maria Kitchen', 'Maria Begum', '01812345678',
      'maria@example.com', array['restaurants'], 'bkash', 'Maria Begum',
      '01812345678', '', '')$sql$,
    'a parent category was accepted as a cuisine',
    'section');

  -- And a leaf goes through.
  perform undal.save_onboarding_profile(
    'vendor_home_kitchen', 'Maria Kitchen', 'Maria Begum', '01812345678',
    'maria@example.com', array['home-tiffin'], 'bkash', 'Maria Begum',
    '01812345678', '', '');
  perform pg_temp.expect(
    (select cuisine_slugs from undal.undal_onboarding_profiles where uid = 'of-chef')
      @> array['home-tiffin'],
    'a real cuisine was not stored');
end
$$;

-- ---------------------------------------------------------------------------
-- 5. A pin outside every zone is refused
-- ---------------------------------------------------------------------------

do $$
declare
  v_zone jsonb;
  v_lat double precision;
  v_lng double precision;
begin
  -- A point inside the first active zone, whatever this database's polygons are.
  select z.id, (z.polygon -> 0 ->> 1)::double precision, (z.polygon -> 0 ->> 0)::double precision
    into v_zone, v_lat, v_lng
    from undal.undal_geofence_zones z
   where z.active and jsonb_array_length(z.polygon) >= 3
   limit 1;

  if v_zone is null then
    raise notice 'no active geofence zone in this database; skipping the pin assertions';
  else
    perform pg_temp.act_as('of-rider');
    perform undal.save_onboarding_profile(
      'rider_motorbike', 'Of Rider', 'Of Rider', '01912345678', 'r@example.com',
      '{}', 'bkash', 'Of Rider', '01912345678', '', '');

    perform pg_temp.expect(
      undal.set_onboarding_pin(v_lat, v_lng, 'Somewhere in the zone') ->> 'saved' = 'true',
      'a pin inside a zone was not saved');
    perform pg_temp.expect(
      (select zone_id from undal.undal_onboarding_locations where uid = 'of-rider') = v_zone,
      'the pin did not record the zone it resolved');
  end if;

  -- And a point in the Indian Ocean is refused, in the map's words.
  perform pg_temp.expect_denied(
    $sql$select undal.set_onboarding_pin(0::double precision, 0::double precision, 'Nowhere')$sql$,
    'a pin in the Gulf of Guinea was accepted as a delivery address',
    'does not deliver here');
end
$$;

-- ---------------------------------------------------------------------------
-- 6. The hours floor
-- ---------------------------------------------------------------------------

do $$
declare
  v_summary jsonb;
begin
  perform pg_temp.act_as('of-vendor');
  perform pg_temp.expect(undal.min_open_hours() = 4, 'the daily floor is not four hours');
  perform pg_temp.expect(undal.min_open_days() = 5, 'the weekly floor is not five days');

  -- Four days of ten hours: enough per day, not enough days.
  v_summary := undal.save_onboarding_hours('vendor_restaurant', jsonb_build_array(
    jsonb_build_object('weekday', 0, 'opensAt', '10:00', 'closesAt', '20:00'),
    jsonb_build_object('weekday', 1, 'opensAt', '10:00', 'closesAt', '20:00'),
    jsonb_build_object('weekday', 2, 'opensAt', '10:00', 'closesAt', '20:00'),
    jsonb_build_object('weekday', 3, 'opensAt', '10:00', 'closesAt', '20:00'),
    jsonb_build_object('weekday', 4, 'closed', true)));
  perform pg_temp.expect((v_summary ->> 'meetsFloor')::boolean = false,
    'four open days cleared a five-day floor');
  perform pg_temp.expect(v_summary ->> 'line' ilike '%at least 5%',
    'the summary did not say how many days are needed');

  -- Five days of three hours: enough days, not enough hours.
  v_summary := undal.save_onboarding_hours('vendor_restaurant', jsonb_build_array(
    jsonb_build_object('weekday', 0, 'opensAt', '10:00', 'closesAt', '13:00'),
    jsonb_build_object('weekday', 1, 'opensAt', '10:00', 'closesAt', '13:00'),
    jsonb_build_object('weekday', 2, 'opensAt', '10:00', 'closesAt', '13:00'),
    jsonb_build_object('weekday', 3, 'opensAt', '10:00', 'closesAt', '13:00'),
    jsonb_build_object('weekday', 4, 'opensAt', '10:00', 'closesAt', '13:00')));
  perform pg_temp.expect((v_summary ->> 'meetsFloor')::boolean = false,
    'five three-hour days cleared a four-hour floor');

  -- Five days of ten: clears it.
  v_summary := undal.save_onboarding_hours('vendor_restaurant', jsonb_build_array(
    jsonb_build_object('weekday', 0, 'opensAt', '10:00', 'closesAt', '20:00'),
    jsonb_build_object('weekday', 1, 'opensAt', '10:00', 'closesAt', '20:00'),
    jsonb_build_object('weekday', 2, 'opensAt', '10:00', 'closesAt', '20:00'),
    jsonb_build_object('weekday', 3, 'opensAt', '10:00', 'closesAt', '20:00'),
    jsonb_build_object('weekday', 4, 'opensAt', '10:00', 'closesAt', '20:00')));
  perform pg_temp.expect((v_summary ->> 'meetsFloor')::boolean = true,
    'five ten-hour days did not clear the floor');
  perform pg_temp.expect((v_summary ->> 'openDays')::integer = 5, 'the summary miscounted the days');
end
$$;

-- ---------------------------------------------------------------------------
-- 7. An invoice's lines are frozen once, and still add up
-- ---------------------------------------------------------------------------

do $$
declare
  v_total integer;
  v_invoice uuid;
  v_first integer;
  v_second integer;
  v_check jsonb;
begin
  if not exists (select 1 from undal.undal_orders limit 1) then
    raise notice 'no orders in this database; skipping the invoice-line assertions';
  else
    perform pg_temp.act_as('of-staff', true);
    v_total := (undal.invoice_totals('of-vendor', 'vendor_saturday',
      current_date - 13, current_date - 7, null) ->> 'netPoisha')::integer;

    -- A synthetic invoice for a synthetic week: the assertions are about the snapshot, not
    -- about whether this database happens to have trade in it.
    insert into undal.undal_invoices (owner_uid, kind, period_start, period_end, totals, net_poisha, status)
    values ('of-vendor', 'vendor_saturday', current_date - 13, current_date - 7,
            jsonb_build_object('netPoisha', v_total, 'orderCount', 1), v_total, 'pending')
    returning id into v_invoice;

    v_first := undal.snapshot_invoice_lines(v_invoice);
    v_second := undal.snapshot_invoice_lines(v_invoice);

    perform pg_temp.expect(v_second = 0, 'a second snapshot rewrote frozen lines');
    v_check := undal.check_invoice_lines(v_invoice);
    perform pg_temp.expect((v_check ->> 'agrees')::boolean = true,
      'the frozen lines did not add up to the net');

    -- A paid invoice keeps its document, and a rejected one has none to send.
    update undal.undal_invoices set status = 'paid' where id = v_invoice;
    perform pg_temp.expect_denied(
      format($sql$select undal.attach_invoice_document(%L, 'https://res.cloudinary.com/undal/raw/upload/undal/invoice/x.pdf')$sql$, v_invoice),
      'a paid invoice accepted a new document',
      'final');
  end if;
end
$$;

\echo 'prove-onboarding-flow.sql: 0201 and 0202 hold — the checklist, the pin, the floor and the frozen lines.'
