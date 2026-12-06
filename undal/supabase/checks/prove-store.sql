-- ---------------------------------------------------------------------------
-- Undal store proof (Response 5) — 0157 and 0158, asserted.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 --single-transaction \
--        -f undal/supabase/checks/prove-store.sql
--
-- The claim under test: a vendor cannot make their own store live, cannot take
-- one over, cannot seed its rating, and cannot tag themselves into every rail on
-- the home screen. Plus: the category seed is complete and its tree is sound.
-- ---------------------------------------------------------------------------

\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null

create or replace function pg_temp.expect(p_ok boolean, p_message text)
returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then
    raise exception 'undal store proof failed: %', p_message;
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
    raise exception 'undal store proof failed: % (wanted %, got %)',
      p_message, p_expected, coalesce(v_state, 'no error');
  end if;
end
$$;

create or replace function pg_temp.become(p_uid text)
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
end
$$;

create or replace function pg_temp.become_service()
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
end
$$;

\o

-- ---------------------------------------------------------------------------
-- 1. The category seed is complete
-- ---------------------------------------------------------------------------

select pg_temp.expect(
  (select count(*) >= 100 from undal.undal_categories),
  'the seed provides at least 100 categories');

select pg_temp.expect(
  (select count(*) >= 15 from undal.undal_categories where parent_id is null),
  'the seed provides at least 15 top-level categories');

select pg_temp.expect(
  (select count(*) > 0 from undal.undal_categories where parent_id is not null),
  'the seed provides subcategories, not only top-level rows');

select pg_temp.expect(
  (select count(*) = count(distinct slug) from undal.undal_categories),
  'every category slug is unique');

-- Both names on every row: a customer reading Bengali and a vendor reading
-- English must never see a blank.
select pg_temp.expect(
  (select count(*) = 0 from undal.undal_categories
    where length(trim(name_bn)) = 0 or length(trim(name_en)) = 0),
  'every category has both a Bengali and an English name');

-- Replaying the seed must not duplicate or null a parent.
select pg_temp.expect(
  (select count(*) = 0 from undal.undal_categories child
    where child.slug like 'restaurant-%' and child.parent_id is null),
  'a replayed seed keeps subcategories attached to their parent');

-- ---------------------------------------------------------------------------
-- 2. Category tree integrity
-- ---------------------------------------------------------------------------

select pg_temp.expect_denied(
  $sql$update undal.undal_categories
          set parent_id = (select id from undal.undal_categories where slug = 'restaurant-chinese')
        where slug = 'restaurants'$sql$,
  '23514',
  'a category becoming its own descendant');

select pg_temp.expect(
  (select parent_id is not null from undal.undal_categories where slug = 'biryani-kacchi'),
  'a seeded subcategory still has its parent');

-- ---------------------------------------------------------------------------
-- 3. A vendor cannot approve their own store
-- ---------------------------------------------------------------------------

-- Upserts, not plain inserts: prove-identity.sql runs before this file in CI and
-- its fixtures persist, so a bare insert here would collide on the second run of
-- the suite. A proof that only passes on a virgin database is not a proof.
insert into undal.undal_profiles (uid, role, display_name, phone) values
  ('vend-1', 'vendor', 'Kitchen', '01711111111'),
  ('adm-1', 'admin', 'Ops', '01722222222')
on conflict (uid) do update set role = excluded.role;

insert into undal.undal_stores
  (id, owner_uid, type, status, name, lat, lng, phone, schedule)
values
  ('11111111-1111-4111-8111-111111111111', 'vend-1', 'restaurant', 'pending', 'Rahman Kitchen',
   24.8949, 91.8687, '01711111111', '{}'::jsonb)
on conflict (id) do update
  set status = 'pending',
      name = 'Rahman Kitchen',
      avg_rating = 0,
      rating_count = 0,
      owner_uid = 'vend-1';

set local role authenticated;
select pg_temp.become('vend-1');

select pg_temp.expect_denied(
  $sql$update undal.undal_stores
          set status = 'approved'
        where id = '11111111-1111-4111-8111-111111111111'$sql$,
  '42501',
  'a vendor approving their own store');

select pg_temp.expect_denied(
  $sql$update undal.undal_stores
          set avg_rating = 5, rating_count = 100
        where id = '11111111-1111-4111-8111-111111111111'$sql$,
  '42501',
  'a vendor seeding their own rating');

select pg_temp.expect_denied(
  $sql$update undal.undal_stores
          set owner_uid = 'someone-else'
        where id = '11111111-1111-4111-8111-111111111111'$sql$,
  '42501',
  'a store changing hands');

-- A legitimate edit still works.
do $$
begin
  update undal.undal_stores set name = 'Rahman Kitchen & Grill'
   where id = '11111111-1111-4111-8111-111111111111';
end
$$;

select pg_temp.expect(
  (select name = 'Rahman Kitchen & Grill' from undal.undal_stores
    where id = '11111111-1111-4111-8111-111111111111'),
  'a vendor can still rename their own store');

-- And a vendor cannot insert a store that is already approved.
select pg_temp.expect_denied(
  $sql$insert into undal.undal_stores (owner_uid, type, status, name, lat, lng)
       values ('vend-1', 'home_kitchen', 'approved', 'Sneaky', 24.9, 91.8)$sql$,
  '42501',
  'a vendor inserting an already-approved store');

select pg_temp.expect_denied(
  $sql$insert into undal.undal_stores (owner_uid, type, name, lat, lng, avg_rating, rating_count)
       values ('vend-1', 'home_kitchen', 'Sneaky', 24.9, 91.8, 5, 50)$sql$,
  '42501',
  'a vendor inserting a store with a seeded rating');

-- ---------------------------------------------------------------------------
-- 4. An admin and the Worker can still decide
-- ---------------------------------------------------------------------------

reset role;
set local role authenticated;
select pg_temp.become('adm-1');

do $$
begin
  update undal.undal_stores set status = 'approved'
   where id = '11111111-1111-4111-8111-111111111111';
end
$$;

select pg_temp.expect(
  (select status = 'approved' from undal.undal_stores
    where id = '11111111-1111-4111-8111-111111111111'),
  'an admin can approve a store');

reset role;
set local role service_role;
select pg_temp.become_service();

do $$
begin
  update undal.undal_stores set avg_rating = 4.5, rating_count = 20
   where id = '11111111-1111-4111-8111-111111111111';
end
$$;

select pg_temp.expect(
  (select rating_count = 20 from undal.undal_stores
    where id = '11111111-1111-4111-8111-111111111111'),
  'the review pipeline (service role) can set a rating');

reset role;

-- ---------------------------------------------------------------------------
-- 5. A store cannot tag itself into every rail
-- ---------------------------------------------------------------------------

set local role authenticated;
select pg_temp.become('vend-1');

do $$
declare
  v_category uuid;
begin
  for v_category in
    select id from undal.undal_categories where parent_id is null order by sort limit 5
  loop
    insert into undal.undal_store_categories (store_id, category_id)
    values ('11111111-1111-4111-8111-111111111111', v_category);
  end loop;
end
$$;

select pg_temp.expect(
  (select count(*) = 5 from undal.undal_store_categories
    where store_id = '11111111-1111-4111-8111-111111111111'),
  'a store can belong to five categories');

select pg_temp.expect_denied(
  $sql$insert into undal.undal_store_categories (store_id, category_id)
       select '11111111-1111-4111-8111-111111111111', id
         from undal.undal_categories where parent_id is null order by sort offset 5 limit 1$sql$,
  '23514',
  'a sixth category');

reset role;

-- ---------------------------------------------------------------------------
-- 6. Catalog search: the joins PostgREST cannot express (0159)
--
-- The category filter used to be a subquery smuggled into a PostgREST filter,
-- which cannot work — `in.()` takes a literal list. The fix moved the join into
-- the database, and this section asserts the function returns what the filter
-- depends on: approved stores only, capped, and ordered by rating.
-- ---------------------------------------------------------------------------

do $$
declare
  v_biryani uuid;
  v_ids uuid[];
  v_complete integer;
  v_statuses text[];
begin
  -- Section 5 left a signed-in claim set; the insert guard treats that as a
  -- client and refuses an approved status. Reset before writing fixtures, the
  -- same way the earlier sections do.
  reset role;
  -- `reset all`, not an empty string: `current_setting` on an empty jsonb cast
  -- is a 22P02, and the guard reads the claim on every write.
  reset request.jwt.claims;

  select id into v_biryani from undal.undal_categories where slug = 'biryani';
  perform pg_temp.expect(v_biryani is not null, 'the biryani category is missing from the seed');

  insert into undal.undal_profiles (uid, role) values
    ('cat-vendor', 'vendor')
  on conflict (uid) do update set role = excluded.role;

  insert into undal.undal_stores (id, owner_uid, type, status, name, lat, lng, avg_rating, schedule)
  values
    ('99999999-9999-4999-8999-999999999991', 'cat-vendor', 'restaurant', 'approved', 'In Category A', 24.9, 91.8, 4.2, '{}'::jsonb),
    ('99999999-9999-4999-8999-999999999992', 'cat-vendor', 'restaurant', 'approved', 'In Category B', 24.9, 91.8, 4.8, '{}'::jsonb),
    ('99999999-9999-4999-8999-999999999993', 'cat-vendor', 'restaurant', 'pending',  'Not In Category', 24.9, 91.8, 5.0, '{}'::jsonb)
  on conflict (id) do update set status = excluded.status, avg_rating = excluded.avg_rating;

  insert into undal.undal_store_categories (store_id, category_id) values
    ('99999999-9999-4999-8999-999999999991', v_biryani),
    ('99999999-9999-4999-8999-999999999992', v_biryani),
    ('99999999-9999-4999-8999-999999999993', v_biryani)
  on conflict do nothing;

  -- ... the approved ones, and only those. A pending store must never leak into
  -- a public category page, which is a claim RLS makes too but the function
  -- makes at the source.
  -- Membership, not a count: earlier sections of this file legitimately put
  -- stores in the same category, and an assertion on the total would break the
  -- day another fixture is added while proving nothing extra. The claim is
  -- "these two are in, that one is not".
  v_ids := undal.store_ids_in_category(v_biryani::text);
  perform pg_temp.expect(
    '99999999-9999-4999-8999-999999999991' = any(v_ids),
    'an approved store is missing from its category');
  perform pg_temp.expect(
    '99999999-9999-4999-8999-999999999992' = any(v_ids),
    'an approved store is missing from its category');
  perform pg_temp.expect(
    not ('99999999-9999-4999-8999-999999999993' = any(v_ids)),
    'a pending store leaked into a category listing');

  -- Rating order: the highest-rated of *these two* comes first. Compared by
  -- position within the returned array rather than absolutely, for the same
  -- reason as above — another fixture may legitimately outrank both.
  perform pg_temp.expect(
    array_position(undal.store_ids_in_category(v_biryani::text),
      '99999999-9999-4999-8999-999999999992')
    < array_position(undal.store_ids_in_category(v_biryani::text),
      '99999999-9999-4999-8999-999999999991'),
    'category ids are not ordered by rating');

  -- The cap is honoured, and never zero.
  -- `cardinality`, not `array_length`: `array_length('{}'::uuid[], 1)` is NULL,
  -- so the empty-category case below would compare NULL and fail for the wrong
  -- reason. cardinality counts an empty array as 0.
  perform pg_temp.expect(
    cardinality(undal.store_ids_in_category(v_biryani::text, 1)) = 1,
    'the category limit was ignored');
  perform pg_temp.expect(
    cardinality(undal.store_ids_in_category(v_biryani::text, 0)) = 1,
    'a zero limit must clamp to one rather than returning everything');

  -- An empty category is an empty array, not NULL: `in.()` built from NULL
  -- produces a filter that matches nothing, which is the same answer but
  -- arrives as a 400 instead of an empty page.
  perform pg_temp.expect(
    cardinality(undal.store_ids_in_category(
      (select id::text from undal.undal_categories where slug = 'stationery-print'))) = 0,
    'an empty category must return an empty array, not null');

  -- Counts agree with the listing.
  -- The two reads must agree. Compare them to each other rather than to a
  -- constant, which is what makes this a consistency check.
  select coalesce(sum(store_count), 0) into v_complete
  from undal.category_store_counts() where category_id = v_biryani;
  perform pg_temp.expect(
    v_complete = cardinality(undal.store_ids_in_category(v_biryani::text)),
    'category_store_counts disagrees with store_ids_in_category');
end
$$;

-- ---------------------------------------------------------------------------
-- 7. Leave no fixtures behind
--
-- `prove-rls.sql` asserts exact row counts ("anon sees approved stores only,
-- expected 1"), so a store left over from this file would break it — and the
-- failure would look like an RLS bug rather than a test-ordering problem. Every
-- proof in this folder is responsible for its own residue.
-- ---------------------------------------------------------------------------

reset role;
delete from undal.undal_store_categories
 where store_id = '11111111-1111-4111-8111-111111111111';
delete from undal.undal_stores
 where id = '11111111-1111-4111-8111-111111111111';
delete from undal.undal_store_categories
 where store_id in (
   '99999999-9999-4999-8999-999999999991',
   '99999999-9999-4999-8999-999999999992',
   '99999999-9999-4999-8999-999999999993'
 );
delete from undal.undal_stores
 where id in (
   '99999999-9999-4999-8999-999999999991',
   '99999999-9999-4999-8999-999999999992',
   '99999999-9999-4999-8999-999999999993'
 );
delete from undal.undal_profiles where uid in ('vend-1', 'adm-1', 'cat-vendor');

\o
select 'store proof: all assertions passed' as result;
