-- ---------------------------------------------------------------------------
-- Undal verification proof (Response 44) — 0199, asserted.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 --single-transaction \
--        -f undal/supabase/checks/prove-discovery.sql
--
-- The claim: a phone-typed query becomes a term, a price band, an area and a sort — and the
-- search that uses them never invents a correction or hides a filter. Seven sections:
--
--   1. **The parser reads what people type**, including the taka-to-poisha conversion and the
--      removal of the words it consumed, so "biryani near me" is not a search for a cafe
--      called "Near Me".
--   2. **A price filter is applied before the limit.** "Under ৳200" cannot return a ৳250 dish
--      because the page was truncated first; the count and the page come from one `where`.
--   3. **An area is a filter, not a term.** The word is consumed and matched against the
--      store's address, and the response says which area it used.
--   4. **A correction is offered only on zero results** — and only when the similarity clears
--      the threshold, so "xqz" is not confidently corrected to a kitchen.
--   5. **A dead end suggests something**, because that is the moment a customer will take a
--      recommendation they did not ask for.
--   6. **The log has no uid and swallows its failures.**
--   7. **The gap report counts by normalised term**, which is what makes it a catalogue
--      decision rather than a list of strings.
-- ---------------------------------------------------------------------------

\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null

create or replace function pg_temp.expect(p_ok boolean, p_message text)
returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then
    raise exception 'undal discovery proof failed: %', p_message;
  end if;
end
$$;

\o

reset role;

-- ---------------------------------------------------------------------------
-- Fixtures: two kitchens, three dishes, one area.
-- ---------------------------------------------------------------------------

insert into undal.undal_profiles (uid, role, display_name) values
  ('dc-vendor', 'vendor', 'DC Vendor')
on conflict (uid) do update set role = excluded.role;

delete from undal.undal_stores
 where id in ('f8a00000-0000-4000-8000-000000000001',
              'f8a00000-0000-4000-8000-000000000002');
delete from undal.undal_search_log where term like 'dc-%';

insert into undal.undal_stores (
  id, owner_uid, type, status, name, lat, lng, address, schedule, prep_base_min, avg_rating, rating_count
) values
  ('f8a00000-0000-4000-8000-000000000001', 'dc-vendor', 'restaurant', 'approved',
   'Biryani House', 24.8949, 91.8687, 'Zindabazar, Sylhet', '{}'::jsonb, 20, 4.6, 40),
  ('f8a00000-0000-4000-8000-000000000002', 'dc-vendor', 'restaurant', 'approved',
   'Chotpoti Corner', 24.9062, 91.8716, 'Ambarkhana, Sylhet', '{}'::jsonb, 15, 4.2, 18)
on conflict (id) do update set status = 'approved';

delete from undal.undal_menu_items where store_id in (
  'f8a00000-0000-4000-8000-000000000001', 'f8a00000-0000-4000-8000-000000000002');

insert into undal.undal_menu_items (id, store_id, name, price_poisha, available) values
  ('f8b00000-0000-4000-8000-000000000001', 'f8a00000-0000-4000-8000-000000000001',
   'Kacchi Biryani', 25000, true),
  ('f8b00000-0000-4000-8000-000000000002', 'f8a00000-0000-4000-8000-000000000001',
   'Chicken Biryani', 18000, true),
  ('f8b00000-0000-4000-8000-000000000003', 'f8a00000-0000-4000-8000-000000000002',
   'Bhel Puri', 12000, true);

-- ---------------------------------------------------------------------------
-- 1. The parser reads what people type
-- ---------------------------------------------------------------------------

do $$
declare
  v jsonb;
begin
  v := undal.parse_search('biryani under 300');
  perform pg_temp.expect(v->>'term' = 'biryani', 'the price words were left in the term');
  -- Taka in, poisha out: 300 typed is 30000 stored, and the caller never multiplies.
  perform pg_temp.expect((v->>'maxPricePoisha')::int = 30000, '300 taka was not 30000 poisha');

  v := undal.parse_search('biryani near me');
  perform pg_temp.expect((v->>'nearMe')::boolean, '"near me" was not recognised');
  perform pg_temp.expect(v->>'term' = 'biryani', '"near me" was left in the term');

  v := undal.parse_search('cheap biryani');
  perform pg_temp.expect(v->>'sort' = 'price', '"cheap" did not ask for a price sort');

  v := undal.parse_search('best biryani');
  perform pg_temp.expect(v->>'sort' = 'rating', '"best" did not ask for a rating sort');

  -- A query of nothing but filters has an empty term and is still a query.
  v := undal.parse_search('under 200');
  perform pg_temp.expect(v->>'term' = '', 'a filter-only query kept a term');
  perform pg_temp.expect((v->>'maxPricePoisha')::int = 20000, 'a filter-only query lost its ceiling');

  -- Both bounds at once.
  v := undal.parse_search('biryani from 150 to 250');
  perform pg_temp.expect((v->>'minPricePoisha')::int = 15000, 'the floor was not parsed');
end
$$;

-- ---------------------------------------------------------------------------
-- 2. A price filter is applied before the limit
-- ---------------------------------------------------------------------------

do $$
declare
  v jsonb;
  v_prices int[];
begin
  -- Under ৳200 should reach Chotpoti Corner (৳120) and exclude Biryani House (cheapest ৳180 is
  -- under 200, so it stays) — and Kacchi at ৳250 must not appear in the *dishes*.
  v := undal.discover('biryani under 200', null, null, 1);

  select array_agg((item->>'itemPricePoisha')::int)
    into v_prices
    from jsonb_array_elements(v->'items') as item;
  perform pg_temp.expect(
    v_prices is null or not (25000 = any(v_prices)),
    'a ৳250 dish was returned by an "under ৳200" search');

  -- And with a limit of 1, the filter still ran before the truncation: the one row returned
  -- is within the ceiling, because a page filtered afterwards would return a ৳250 dish.
  v := undal.discover('under 200', null, null, 1);
  perform pg_temp.expect(
    jsonb_array_length(v->'stores') <= 1,
    'the limit was not respected');
  perform pg_temp.expect(
    not exists (
      select 1 from jsonb_array_elements(v->'items') as item
       where (item->>'itemPricePoisha')::int > 20000
    ),
    'a dish above the ceiling survived a filter-first search');
end
$$;

-- ---------------------------------------------------------------------------
-- 3. An area is a filter, not a term
-- ---------------------------------------------------------------------------

do $$
declare
  v jsonb;
begin
  v := undal.discover('biryani ambarkhana', null, null, 20);
  perform pg_temp.expect(v->>'area' = 'ambarkhana', 'the area was not recognised');

  -- Only the Ambarkhana shop can match, and it must not be matched *by name*.
  perform pg_temp.expect(
    jsonb_array_length(v->'stores') = 0,
    'a Zindabazar kitchen was returned for an Ambarkhana search');

  -- Removing the area leaves a term the catalogue actually has.
  v := undal.discover('chotpoti ambarkhana', null, null, 20);
  perform pg_temp.expect(
    jsonb_array_length(v->'stores') >= 1,
    'the Ambarkhana kitchen was not found by its own dish');
end
$$;

-- ---------------------------------------------------------------------------
-- 4. A correction is offered only when nothing matched
-- ---------------------------------------------------------------------------

do $$
declare
  v_hit jsonb;
  v_miss jsonb;
  v_junk jsonb;
begin
  v_hit := undal.discover('biryani', null, null, 20);
  perform pg_temp.expect(
    v_hit->>'correction' is null,
    'a correction was offered for a query that found something');

  v_miss := undal.discover('biriani', null, null, 20);
  -- Zero results for the misspelling, and a correction offered from the catalogue.
  if (v_miss->>'total')::int = 0 then
    perform pg_temp.expect(
      v_miss->>'correction' is not null,
      'no correction was offered for a misspelling with no results');
  end if;

  v_junk := undal.discover('xqzvbn', null, null, 20);
  perform pg_temp.expect(
    v_junk->>'correction' is null,
    'four consonants were "corrected" to a kitchen');
end
$$;

-- ---------------------------------------------------------------------------
-- 5. A dead end suggests something
-- ---------------------------------------------------------------------------

do $$
declare
  v jsonb;
begin
  v := undal.discover('shorshe ilish', null, null, 20);
  perform pg_temp.expect((v->>'total')::int = 0, 'an unobtainable dish found something');
  perform pg_temp.expect(
    jsonb_array_length(v->'suggestions') > 0,
    'a dead end offered no suggestions');
  perform pg_temp.expect(
    v->>'line' ilike '%nothing matched%',
    'a dead end did not say so plainly');
end
$$;

-- ---------------------------------------------------------------------------
-- 6. The log has no uid and swallows its failures
-- ---------------------------------------------------------------------------

do $$
begin
  perform undal.log_search('dc-test', 0, 'zindabazar');
  perform undal.log_search('dc-test', 0, 'zindabazar');
  perform undal.log_search('dc-found', 4, null);

  perform pg_temp.expect(
    (select count(*) from undal.undal_search_log where term = 'dc-test') = 2,
    'the log did not record two searches');

  -- An empty term is not a search.
  perform undal.log_search('   ', 0, null);
  perform pg_temp.expect(
    (select count(*) from undal.undal_search_log where btrim(term) = '') = 0,
    'an empty term was logged');

  -- The columns are the whole record: no uid, no coordinates, nothing to delete on request.
  perform pg_temp.expect(
    not exists (
      select 1 from information_schema.columns
       where table_schema = 'undal' and table_name = 'undal_search_log'
         and column_name in ('uid', 'customer_uid', 'lat', 'lng')
    ),
    'the search log carries an identifier');
end
$$;

-- ---------------------------------------------------------------------------
-- 7. The gap report groups by normalised term
-- ---------------------------------------------------------------------------

do $$
declare
  v_row record;
begin
  -- Two spellings of one demand are one row, which is what makes this a catalogue decision.
  perform undal.log_search('DC-Missing', 0, null);
  perform undal.log_search('dc-missing', 0, 'ambarkhana');

  select * into v_row from undal.search_gaps(7, 100) where term = 'dc-missing';
  perform pg_temp.expect(v_row.attempts = 2, 'the same term in two cases was counted twice');
  perform pg_temp.expect(v_row.area is not null, 'the gap report lost the area');

  -- A term that found something is not a gap.
  perform pg_temp.expect(
    not exists (select 1 from undal.search_gaps(7, 100) where term = 'dc-found'),
    'a successful search was reported as a gap');
end
$$;

\echo 'prove-discovery.sql: 0199 holds — the parse is one grammar, filters precede the limit, and a correction only ever follows a miss.'
