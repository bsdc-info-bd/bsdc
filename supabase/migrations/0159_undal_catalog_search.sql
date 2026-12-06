-- ---------------------------------------------------------------------------
-- 0159_undal_catalog_search.sql — making the catalog queries work at size.
--
-- Two problems, both invisible at three seeded stores and both certain at three
-- hundred.
--
-- 1. The category filter did not work at all. `listStores` built the PostgREST
--    filter `id=in.(select store_id from undal_store_categories where ...)`.
--    PostgREST's `in` operator takes a *literal list*; it parses that string as a
--    single element, tries to cast it to uuid, and returns 400. So every
--    category page — the primary way a customer browses — failed. A subquery is
--    not expressible through the filter grammar at all, so the join belongs in
--    the database.
--
-- 2. The menu query filtered on `available=eq.true` and ordered by `name`, and
--    the category links were fetched with `item_id=in.(...)` built from every id
--    on the page. With no index on `undal_menu_items (store_id, available)` the
--    first is a sequential scan of every item on the platform; with no index on
--    `undal_store_categories (category_id)` the second is too, twice.
--
-- `undal.store_ids_in_category()` keeps the join in SQL, and the indexes make
-- both paths proportional to what the page shows rather than to the platform.
-- ---------------------------------------------------------------------------

set search_path = public, undal, pg_temp;

-- ---------------------------------------------------------------------------
-- 1. Indexes
-- ---------------------------------------------------------------------------

-- Category pages: "which stores are in this category?" The primary key is
-- (store_id, category_id), so a lookup by category alone cannot use it.
create index if not exists undal_store_categories_category_idx
  on undal.undal_store_categories (category_id);

-- The menu read: filter by store, then by availability, then sort by name.
create index if not exists undal_menu_items_store_available_idx
  on undal.undal_menu_items (store_id, available, name);

-- A category page lists stores filtered by status; the status index makes the
-- join selective in the other direction too.
create index if not exists undal_stores_status_idx
  on undal.undal_stores (status);

-- ---------------------------------------------------------------------------
-- 2. Category membership, resolved in the database
-- ---------------------------------------------------------------------------

/**
 * The ids of every approved store in a category.
 *
 * PostgREST cannot express a join in a filter, so the caller asks for this list
 * and then uses `id=in.(...)` with a literal list — which is exactly the shape
 * the filter grammar is built for. The list is capped at 200: a category with
 * more than 200 approved stores is a category that needs paging, and silently
 * returning a truncated page is better than a 400 with no explanation.
 *
 * `security invoker` on purpose. The caller is the Worker on the service role
 * (which bypasses RLS) or a signed-in user (whose RLS sees only approved
 * stores); either way the policy decides, not this function.
 */
create or replace function undal.store_ids_in_category(p_category_id uuid, p_limit integer default 200)
returns uuid[]
language sql
stable
security invoker
set search_path = undal, public, pg_temp
as $$
  select coalesce(array_agg(s.id), '{}'::uuid[])
  from (
    select st.id
    from undal.undal_stores st
    join undal.undal_store_categories sc on sc.store_id = st.id
    where sc.category_id = p_category_id
      and st.status = 'approved'
    order by st.avg_rating desc, st.id
    limit greatest(1, least(coalesce(p_limit, 200), 500))
  ) s
$$;

comment on function undal.store_ids_in_category(uuid, integer) is
  'Approved store ids in a category, for a PostgREST `in.(...)` filter.';

-- ---------------------------------------------------------------------------
-- 3. Vendor counts, in one pass
-- ---------------------------------------------------------------------------

/**
 * Live store counts per category, for the category rails and the admin tree.
 *
 * Counting per category meant one query per row — 146 round-trips to render a
 * tree that fits in one. This returns the whole map in a single call.
 */
create or replace function undal.category_store_counts()
returns table (category_id uuid, store_count bigint)
language sql
stable
security invoker
set search_path = undal, public, pg_temp
as $$
  select sc.category_id, count(*)::bigint
  from undal.undal_store_categories sc
  join undal.undal_stores st on st.id = sc.store_id
  where st.status = 'approved'
  group by sc.category_id
$$;

comment on function undal.category_store_counts() is
  'Approved store count per category, for the customer rails and admin tree.';

-- ---------------------------------------------------------------------------
-- 4. Grants
-- ---------------------------------------------------------------------------

-- Both are reads. `anon` may call them: a visitor browsing before signing up is
-- the first interaction in this market, and the counts they expose are public
-- already (they are on the page).
grant execute on function undal.store_ids_in_category(uuid, integer) to anon, authenticated, service_role;
grant execute on function undal.category_store_counts() to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Restore the session search_path.
-- ---------------------------------------------------------------------------
--
-- This file sets `search_path` at session level (beginning of the file, and again
-- for some functions), which is how `undal` is reachable unqualified. Left set,
-- it leaks into every statement that runs after this migration on the same
-- connection — and `main-site`'s harness replays the whole migration directory
-- through one connection. Its next statement mentions `citext`, which lives in
-- `extensions`, and `extensions` is no longer on the path, so an unrelated
-- product's proof failed with `type "citext" does not exist`.
--
-- A migration must not change the session it is applied in. Restore the path the
-- session had on entry.
set search_path = public, extensions, pg_temp;
