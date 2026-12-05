-- ---------------------------------------------------------------------------
-- Undal verification proof (Response 28) — 0176, asserted.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 --single-transaction \
--        -f undal/supabase/checks/prove-verification.sql
--
-- The claim under test: a category can be named by the slug the site's links
-- carry, the resolver refuses a key nobody has instead of falling open, and the
-- membership list answers the same for both spellings of the same category.
--
-- This is the proof for a defect that every other gate in the repository could
-- not see. `prove-store.sql` called `store_ids_in_category()` with a uuid, which
-- is what the function wanted, and the pages passed a slug, which is what the
-- URL had. Both were green.
-- ---------------------------------------------------------------------------

\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null

create or replace function pg_temp.expect(p_ok boolean, p_message text)
returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then
    raise exception 'undal verification proof failed: %', p_message;
  end if;
end
$$;

\o

reset role;
reset request.jwt.claims;

-- Fixtures. One approved store in one top-level category, and one suspended store
-- in the same category. Section 2 needs a store that *should* be found, and
-- section 4 needs one that should not — a proof whose category is empty would pass
-- every comparison below by comparing two empty lists.
insert into undal.undal_stores (id, owner_uid, type, status, name, lat, lng, schedule)
values
  ('f0000000-0000-4000-8000-000000000001', 'vf-vendor', 'restaurant', 'approved',
   'Verification Kitchen', 24.8949, 91.8687, '{}'::jsonb),
  ('f0000000-0000-4000-8000-000000000002', 'vf-vendor', 'restaurant', 'suspended',
   'Closed Kitchen', 24.8949, 91.8687, '{}'::jsonb)
on conflict (id) do update set status = excluded.status;

insert into undal.undal_store_categories (store_id, category_id)
select s.id, c.id
from undal.undal_stores s
cross join undal.undal_categories c
where s.id in ('f0000000-0000-4000-8000-000000000001', 'f0000000-0000-4000-8000-000000000002')
  and c.slug = 'biryani'
  and c.parent_id is null
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- 1. The resolver: a slug, a uuid, and neither
-- ---------------------------------------------------------------------------

do $$
declare
  v_biryani uuid;
  v_slug    text;
begin
  select id, slug into v_biryani, v_slug
  from undal.undal_categories
  where parent_id is null and slug = 'biryani';

  perform pg_temp.expect(v_biryani is not null, 'the seed has no top-level biryani category');

  -- The slug is what the browse page carries.
  perform pg_temp.expect(
    undal.category_id_from(v_slug) = v_biryani,
    'a slug must resolve to its category');

  -- The uuid is what the admin tree and every existing caller has.
  perform pg_temp.expect(
    undal.category_id_from(v_biryani::text) = v_biryani,
    'a uuid must resolve to its category');

  -- A key nobody has is NULL, and the caller must treat that as "no such
  -- category". The dangerous alternative — returning every store — is what this
  -- asserts against.
  perform pg_temp.expect(
    undal.category_id_from('not-a-real-slug') is null,
    'an unknown slug must resolve to nothing, not to the whole catalogue');

  perform pg_temp.expect(
    undal.category_id_from('') is null and undal.category_id_from(null) is null,
    'empty and null keys must resolve to nothing');

  -- A child category resolves too: the URL for a subcategory is the same shape.
  perform pg_temp.expect(
    (select undal.category_id_from(slug) = id
     from undal.undal_categories
     where parent_id is not null
     order by sort, id limit 1),
    'a subcategory slug must resolve to its own row');
end
$$;

-- ---------------------------------------------------------------------------
-- 2. Membership answers the same for both spellings
-- ---------------------------------------------------------------------------

do $$
declare
  v_category uuid;
  v_slug     text;
  v_by_id    uuid[];
  v_by_slug  uuid[];
begin
  -- A category that actually has an approved store, so the comparison is not
  -- "both empty" — the failure mode a weaker proof would accept.
  select c.id, c.slug into v_category, v_slug
  from undal.undal_categories c
  join undal.undal_store_categories sc on sc.category_id = c.id
  join undal.undal_stores st on st.id = sc.store_id and st.status = 'approved'
  order by c.id
  limit 1;

  perform pg_temp.expect(v_category is not null,
    'no approved store is in any category; the rest of this section would prove nothing');

  v_by_id := undal.store_ids_in_category(v_category::text);
  v_by_slug := undal.store_ids_in_category(v_slug);

  perform pg_temp.expect(
    cardinality(v_by_id) > 0,
    'the chosen category resolved to no store, so the comparison is vacuous');

  -- Arrays compare element-wise, which is the claim: not "both contain the same
  -- stores" but "the caller gets the identical answer either way".
  perform pg_temp.expect(v_by_id = v_by_slug, 'a slug and a uuid must return the same store list');

  -- An unknown key is an empty list, never the catalogue.
  perform pg_temp.expect(
    cardinality(undal.store_ids_in_category('not-a-real-slug')) = 0,
    'an unknown category must return no store, not every store');

  -- The cap still clamps, through the new signature.
  perform pg_temp.expect(
    cardinality(undal.store_ids_in_category(v_slug, 1)) <= 1,
    'the limit must still clamp through the slug signature');
  perform pg_temp.expect(
    cardinality(undal.store_ids_in_category(v_slug, 0)) = 1,
    'a zero limit must clamp to one, not to everything');
end
$$;

-- ---------------------------------------------------------------------------
-- 3. One signature, and the grants a public page needs
-- ---------------------------------------------------------------------------

do $$
begin
  -- The uuid-typed original is gone. Two overloads would let PostgREST pick by
  -- the JSON type it is handed, which is a routing decision nobody can see.
  perform pg_temp.expect(
    (select count(*) from pg_proc p
     join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'undal' and p.proname = 'store_ids_in_category') = 1,
    'store_ids_in_category must have exactly one signature');

  perform pg_temp.expect(
    has_function_privilege('anon', 'undal.store_ids_in_category(text, integer)', 'EXECUTE'),
    'anon must be able to filter a category page: browsing precedes signing up');

  perform pg_temp.expect(
    has_function_privilege('anon', 'undal.category_id_from(text)', 'EXECUTE'),
    'anon must be able to resolve a slug, since that is the first thing a visitor does');

  -- And not a write in sight: both are reads, and a read that can mutate is a
  -- grant nobody would notice.
  perform pg_temp.expect(
    (select provolatile from pg_proc p
     join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'undal' and p.proname = 'category_id_from') = 's',
    'category_id_from must be stable, not volatile');
end
$$;

-- ---------------------------------------------------------------------------
-- 4. The public read path still refuses what it always refused
-- ---------------------------------------------------------------------------

do $$
declare
  v_visible integer;
begin
  -- 0176 changes nothing about visibility. A suspended store is in a category
  -- and must not appear in it, which is the assertion that would have caught a
  -- rewrite that dropped the status filter.
  perform pg_temp.expect(
    not exists (
      select 1
      from undal.undal_categories c
      cross join lateral unnest(undal.store_ids_in_category(c.slug)) as sid
      join undal.undal_stores st on st.id = sid
      where st.status <> 'approved'),
    'store_ids_in_category leaked a store that is not approved');

  select count(*) into v_visible from undal.store_ids_in_category('biryani');
  perform pg_temp.expect(v_visible >= 0, 'the biryani category must be answerable');
end
$$;

-- ---------------------------------------------------------------------------
-- 5. Leave no fixtures behind
--
-- Every proof file runs as its own transaction and *commits*, so the next file
-- sees what this one wrote. `prove-rls.sql` asserts an exact visible-store count
-- and caught this section's absence immediately — the second approved store in
-- the database made "anon sees approved stores only (expected 1, got 2)". A proof
-- that leaves rows behind is a proof that breaks the suite it belongs to.
-- ---------------------------------------------------------------------------

delete from undal.undal_store_categories
where store_id in ('f0000000-0000-4000-8000-000000000001', 'f0000000-0000-4000-8000-000000000002');

delete from undal.undal_stores
where id in ('f0000000-0000-4000-8000-000000000001', 'f0000000-0000-4000-8000-000000000002');

