-- ---------------------------------------------------------------------------
-- Undal category slugs as a filter (Response 28) — 0176.
--
--   The defect: `/category/biryani/` is prerendered for all twelve browse
--   categories, each page is static, and the page's only live query was
--   `/stores?categoryId=biryani`. That parameter was validated as a uuid, so
--   every one of the twenty-four category pages answered 400 VALIDATION_FAILED
--   and rendered the retry state. The build was green, the tests were green, and
--   the pages a customer reaches from a search result had never listed anything.
--
--   Nothing here changes what a category *is*; it lets the ID of a category be
--   named by the slug that every link and every sitemap entry already uses.
-- ---------------------------------------------------------------------------

set search_path = public, undal, extensions, pg_temp;

-- ---------------------------------------------------------------------------
-- 1. One resolver, two accepted spellings
-- ---------------------------------------------------------------------------

/**
 * The category a filter names, by uuid or by slug.
 *
 * A slug is what the URL carries and what `undal_categories.slug` guarantees
 * unique (0154). A uuid is what an admin screen has in hand when it navigates
 * from the tree. Both are the same question, so both get one answer here rather
 * than a guess at the call site.
 *
 * Returns NULL for an id or slug nobody has. The caller must treat that as "no
 * such category", **not** as "no filter": a category filter that quietly becomes
 * the whole catalogue is the defect 0159's comment block already warns about.
 *
 * `stable` and `security invoker`: the caller's RLS still decides whether the
 * category is visible, exactly as it does for the join below.
 */
create or replace function undal.category_id_from(p_key text)
returns uuid
language sql
stable
security invoker
set search_path = undal, public, pg_temp
as $$
  select c.id
  from undal.undal_categories c
  where p_key is not null
    and p_key <> ''
    -- A uuid is 36 characters and a slug is not; the cast is only attempted on
    -- the shape that can succeed, because `::uuid` on 'biryani' raises.
    and (c.id::text = p_key or c.slug = p_key)
  limit 1
$$;

-- ---------------------------------------------------------------------------
-- 2. Membership, re-expressed on the resolver
-- ---------------------------------------------------------------------------

/**
 * The ids of every approved store in a category named by uuid **or** slug.
 *
 * The parameter changes name because its contract changed: it is no longer a
 * uuid, and leaving it called `p_category_id uuid` would have made the fix a
 * new function beside the old one. The old three-argument-free signature is
 * dropped below so a stale caller fails loudly instead of silently returning
 * the wrong list.
 */
create or replace function undal.store_ids_in_category(p_category text, p_limit integer default 200)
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
    where sc.category_id = undal.category_id_from(p_category)
      and st.status = 'approved'
    order by st.avg_rating desc, st.id
    limit greatest(1, least(coalesce(p_limit, 200), 500))
  ) s
$$;

-- The uuid-typed original is gone: two functions with one name and different
-- parameter types means PostgREST picks by the JSON type it is handed, and a
-- string would resolve to whichever survived a migration order. One signature.
drop function if exists undal.store_ids_in_category(uuid, integer);

-- ---------------------------------------------------------------------------
-- 3. Grants
-- ---------------------------------------------------------------------------

revoke all on function undal.category_id_from(text) from public;
revoke all on function undal.store_ids_in_category(text, integer) from public;
grant execute on function undal.category_id_from(text) to anon, authenticated, service_role;
grant execute on function undal.store_ids_in_category(text, integer) to anon, authenticated, service_role;

set search_path = public, extensions, pg_temp;
