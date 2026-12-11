-- 0209 — the verified badge beside the name, in search.
--
-- The badge landed in 0208 as a column on profiles and a pill on the profile
-- heading. What it did not land as is the thing a member actually expects from
-- a verification mark: the glyph beside the name wherever the name appears.
-- Feed posts and comments read their authors through PostgREST embeds, so those
-- two surfaces needed only a wider column list on the client - the column was
-- always selectable, 0037's column-limited grant being an INSERT grant, not a
-- SELECT one. Search is different: global_search is a SQL function with a fixed
-- returns table, and a person row in it carried no verification state at all, so
-- a verified member looked identical to an unverified one in the one surface
-- where strangers decide whom to trust.
--
-- The change is one additive output column. Person rows carry the member's
-- verified_until; every other kind carries null, because a group or a job is not
-- the kind of thing a badge verifies. Consumers that never learned the column
-- exist ignore it - PostgREST hands back json objects, not positions - which is
-- what makes an additive column the only safe shape for this change.
--
-- CREATE OR REPLACE cannot alter a function's return type, so this is a drop and
-- create. The grant is restated because dropping a function drops its ACL with
-- it; 0017 granted execute to anon and authenticated, and search must keep
-- working for signed-out members.

drop function if exists public.global_search(text, text[], integer);

create function public.global_search(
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

-- Restated, not remembered: dropping the function dropped its ACL, and search
-- is public on purpose - a signed-out visitor is exactly whom the glyph informs.
grant execute on function public.global_search(text, text[], integer) to anon, authenticated;

-- Post rows now carry their AUTHOR's verification state, read by a scalar
-- subquery rather than a join so the union's shape stays one row per hit and a
-- post whose author row is missing (author_uid has no fk orphan guard today)
-- yields null instead of vanishing from results. A comment on the column, so
-- the next reader learns why a search row knows about badges:
comment on function public.global_search(text, text[], integer) is
  'Cross-entity search; person rows carry their own verified_until, post rows '
  'carry their author''s, every other kind carries null.';
