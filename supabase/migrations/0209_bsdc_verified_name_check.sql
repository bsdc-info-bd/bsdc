-- 0209 — the verified badge beside the name, in search.
--
-- The badge landed in 0208 as a column on profiles and a pill on the profile
-- heading. What it did not land as is the thing a member actually expects from a
-- verification mark: the glyph beside the name wherever the name appears. Feed
-- posts and comments read their authors through PostgREST embeds, so those two
-- surfaces needed only a wider column list on the client - the column was always
-- selectable, 0037's column-limited grant being an INSERT grant, not a SELECT
-- one. Search is different: global_search is a SQL function with a fixed returns
-- table, and a person row in it carried no verification state at all, so a
-- verified member looked identical to an unverified one in the one surface where
-- strangers decide whom to trust.
--
-- The change is one additive output column. Person rows carry the member's own
-- verified_until; post rows carry their AUTHOR's, because a post is the thing a
-- reader judges by whoever wrote it; every other kind carries null, because a
-- group or a job is not the kind of thing a badge verifies. Consumers that never
-- learned the column exists ignore it - PostgREST hands back json objects, not
-- positions - which is what makes an additive column the only safe shape here.
--
-- ## Why this is a new function rather than a replacement
--
-- CREATE OR REPLACE cannot alter a function's return type, so widening
-- global_search in place means dropping it and creating it again. That works
-- once, forwards. It breaks the property this repository proves in t48 and in
-- the database workflow: that the whole set replays, every file applied twice in
-- a fresh session. 0017 defines global_search and 0050 redefines it - both with
-- CREATE OR REPLACE, both returning eight columns - so once a later file has
-- made the function return nine, the second pass over 0017 fails with 42P13
-- "cannot change return type of existing function". A migration that cannot be
-- replayed is a migration that cannot be recovered from, and the set stops being
-- the description of the database it builds.
--
-- So the widened function is `global_search_v2`, and the old name becomes a
-- projection of it. That is deliberately not a copy: one body decides what
-- search returns, the eight-column name stays working for anything still calling
-- it, and the two cannot drift - a drift this repo has already paid for once,
-- when this very file was first written against 0017's body and silently lost
-- 0050's `deleted_at is null`, putting posts a member had deleted back into
-- search. t20 catches that class of regression through the wrapper, and t119
-- asserts the wrapper and v2 return the same rows in the same order.
--
-- The body below is 0050's, filter for filter, with the ninth column added.

create or replace function public.global_search_v2(
  p_query text,
  p_kinds text[] default null,
  p_limit integer default 30
)
returns table (
  kind           text,
  id             text,
  slug           text,
  title          text,
  subtitle       text,
  image_url      text,
  rank           real,
  created_at     timestamptz,
  verified_until timestamptz
)
language sql
stable
set search_path = public, bsdc, extensions, pg_temp
as $$
  with q as (select bsdc.to_search_query(p_query) as query),
  wanted as (
    select coalesce(p_kinds, array['post','person','group','course','job','project']) as kinds
  ),
  results as (
    select 'post' as kind, p.id::text as id, p.slug::text as slug,
           coalesce(nullif(p.title, ''), left(p.body, 80)) as title,
           left(p.excerpt, 160) as subtitle, p.cover_url as image_url,
           ts_rank(p.search_vector, q.query) as rank, p.created_at as created_at,
           (select au.verified_until from public.profiles au where au.uid = p.author_uid)
             as verified_until
    from public.posts p, q, wanted w
    where 'post' = any (w.kinds)
      and q.query is not null
      and p.status = 'published'
      and p.deleted_at is null
      and p.visibility = 'public'
      and p.search_vector @@ q.query

    union all
    select 'person', pr.uid, coalesce(pr.username::text, ''), pr.display_name,
           left(pr.bio, 160), pr.avatar_url,
           ts_rank(pr.search_vector, q.query), pr.created_at,
           pr.verified_until
    from public.profiles pr, q, wanted w
    where 'person' = any (w.kinds)
      and q.query is not null
      and pr.status = 'active'
      and coalesce((pr.privacy ->> 'discoverable')::boolean, true)
      and pr.search_vector @@ q.query

    union all
    select 'group', g.id::text, g.slug::text, g.name,
           left(g.description, 160), g.avatar_url,
           ts_rank(g.search_vector, q.query), g.created_at,
           null::timestamptz
    from public.groups g, q, wanted w
    where 'group' = any (w.kinds)
      and q.query is not null
      and not g.is_archived
      and g.search_vector @@ q.query

    union all
    select 'course', c.id::text, c.slug::text, c.title,
           left(c.summary, 160), c.cover_url,
           ts_rank(c.search_vector, q.query), c.created_at,
           null::timestamptz
    from public.courses c, q, wanted w
    where 'course' = any (w.kinds)
      and q.query is not null
      and c.status = 'published'
      and c.search_vector @@ q.query

    union all
    select 'job', j.id::text, j.slug::text, j.title,
           j.company || ' · ' || coalesce(nullif(j.city, ''), j.work_mode::text), '',
           ts_rank(j.search_vector, q.query), j.created_at,
           null::timestamptz
    from public.jobs j, q, wanted w
    where 'job' = any (w.kinds)
      and q.query is not null
      and j.status = 'open'
      and (j.expires_at is null or j.expires_at > now())
      and j.search_vector @@ q.query

    union all
    select 'project', pj.id::text, pj.slug::text, pj.name,
           left(pj.tagline, 160), pj.cover_url,
           ts_rank(pj.search_vector, q.query), pj.created_at,
           null::timestamptz
    from public.projects pj, q, wanted w
    where 'project' = any (w.kinds)
      and q.query is not null
      and pj.search_vector @@ q.query
  )
  select r.kind, r.id, r.slug, r.title, r.subtitle, r.image_url, r.rank,
         r.created_at, r.verified_until
  from results r
  order by r.rank desc, r.created_at desc
  limit greatest(1, least(p_limit, 100));
$$;

-- The eight-column name keeps working, as a projection rather than a second
-- copy. CREATE OR REPLACE is enough - the return type is the one 0017 gave it
-- and 0050 kept, so the existing ACL survives and a replay of either earlier
-- file still succeeds. The order by is restated because a projection of an
-- ordered set is not itself ordered: without it the wrapper could return the
-- same rows in a different order than the function it wraps.
create or replace function public.global_search(
  p_query text,
  p_kinds text[] default null,
  p_limit integer default 30
)
returns table (
  kind       text,
  id         text,
  slug       text,
  title      text,
  subtitle   text,
  image_url  text,
  rank       real,
  created_at timestamptz
)
language sql
stable
set search_path = public, bsdc, extensions, pg_temp
as $$
  select v.kind, v.id, v.slug, v.title, v.subtitle, v.image_url, v.rank, v.created_at
  from public.global_search_v2(p_query, p_kinds, p_limit) as v
  order by v.rank desc, v.created_at desc;
$$;

-- Search is public on purpose: a signed-out visitor is exactly whom the glyph
-- informs. 0017 granted the old name; the new one needs the same grant, and the
-- old one is restated so this file is the whole truth about who may search.
grant execute on function public.global_search_v2(text, text[], integer) to anon, authenticated;
grant execute on function public.global_search(text, text[], integer) to anon, authenticated;

-- Post rows carry their AUTHOR's verification state, read by a scalar subquery
-- rather than a join so the union's shape stays one row per hit and a post whose
-- author row is missing yields null instead of vanishing from results.
comment on function public.global_search_v2(text, text[], integer) is
  'Cross-entity search; person rows carry their own verified_until, post rows '
  'carry their author''s, every other kind carries null. The authority: '
  'public.global_search is a projection of this function.';
comment on function public.global_search(text, text[], integer) is
  'Cross-entity search, eight columns. A projection of public.global_search_v2, '
  'kept for callers that predate the verified-badge column.';
