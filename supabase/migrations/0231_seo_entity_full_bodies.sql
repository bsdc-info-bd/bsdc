-- ---------------------------------------------------------------------------
-- Full-length bodies for seo_entity_for_path (0229's successor).
--
-- The crawlable shell the edge serves with every record page carried only
-- the meta description: a crawler (or a reader whose scripts never run) saw
-- a title and one sentence where the article should be. The entity feed now
-- carries each record's full body — posts to the column's own 60000-char
-- limit, jobs/gigs/projects/courses/groups/events to 20000, COD products to
-- their 2000 column check, legacy products to 20000, vendors to 1000 — under
-- a new `body` key, while `description` keeps its 300–400 char clip for meta
-- and JSON-LD. Everything else is byte-identical to 0229. Idempotent:
-- a straight CREATE OR REPLACE.
-- ---------------------------------------------------------------------------

create or replace function public.seo_entity_for_path(p_path text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $function$
declare
  v_path text := bsdc.normalise_path(p_path);
  v_slug text;
begin
  -- Posts and questions ------------------------------------------------------
  if v_path like '/p/%' and v_path not like '/p/%/comments/%' then
    v_slug := substr(v_path, 4);
    return (
      select jsonb_build_object(
        'kind', 'post',
        'post_kind', p.kind::text,
        'title', coalesce(nullif(p.title, ''), bsdc.clip_text(coalesce(nullif(p.excerpt, ''), p.body), 110)),
        'description', bsdc.clip_text(coalesce(nullif(p.excerpt, ''), p.body), 300),
        'body', left(coalesce(p.body, ''), 60000),
        'language', p.language,
        'published_at', p.published_at,
        'modified_at', coalesce(p.edited_at, p.updated_at),
        'author_name', pf.display_name,
        'author_username', pf.username::text,
        'author_avatar', pf.avatar_url,
        'tags', coalesce(
          (select array_agg(pt.tag_slug::text order by pt.tag_slug)
             from public.post_tags pt where pt.post_id = p.id),
          array[]::text[]),
        'comments_count', p.comments_count,
        'likes_count', p.likes_count,
        'reading_time', p.reading_time
      )
      from public.posts p
      join public.profiles pf on pf.uid = p.author_uid
      where p.slug = v_slug
        and p.status = 'published'
        and p.visibility = 'public'
        and p.deleted_at is null
        and (
          p.channel_id is null
          or exists (
            select 1 from public.channels ch
            join public.groups grp on grp.id = ch.group_id
            where ch.id = p.channel_id and grp.privacy = 'public' and not grp.is_archived
          )
        )
    );

  -- Developer profiles --------------------------------------------------------
  elsif v_path like '/@%' then
    v_slug := substr(v_path, 3);
    return (
      select jsonb_build_object(
        'kind', 'profile',
        'display_name', pf.display_name,
        'username', pf.username::text,
        'bio', pf.bio,
        'avatar_url', pf.avatar_url,
        'cover_url', pf.cover_url,
        'location', pf.location,
        'website', pf.website,
        'skills', pf.skills,
        'interests', pf.interests,
        'language', pf.language,
        'followers_count', pf.followers_count,
        'following_count', pf.following_count,
        'posts_count', pf.posts_count,
        'published_at', pf.created_at,
        'modified_at', pf.updated_at
      )
      from public.profiles pf
      where pf.username = v_slug
        and pf.status = 'active'
        and coalesce((pf.privacy ->> 'discoverable')::boolean, true)
    );

  -- Jobs ----------------------------------------------------------------------
  elsif v_path like '/jobs/%' then
    v_slug := substr(v_path, 7);
    return (
      select jsonb_build_object(
        'kind', 'job',
        'id', j.id::text,
        'title', j.title,
        'description', bsdc.clip_text(j.description, 400),
        'body', left(coalesce(j.description, ''), 20000),
        'company', j.company,
        'job_type', j.job_type::text,
        'work_mode', j.work_mode::text,
        'level', j.level::text,
        'city', j.city,
        'country', j.country,
        'salary_min', j.salary_min,
        'salary_max', j.salary_max,
        'salary_currency', j.salary_currency,
        'salary_period', j.salary_period,
        'skills', j.skills,
        'published_at', coalesce(j.published_at, j.created_at),
        'expires_at', j.expires_at,
        'modified_at', j.updated_at
      )
      from public.jobs j
      where j.slug = v_slug
        and j.status = 'open'
        and (j.expires_at is null or j.expires_at > now())
    );

  -- Freelance gigs -------------------------------------------------------------
  elsif v_path like '/freelance/%' then
    v_slug := substr(v_path, 12);
    return (
      select jsonb_build_object(
        'kind', 'gig',
        'title', g.title,
        'description', bsdc.clip_text(g.description, 400),
        'body', left(coalesce(g.description, ''), 20000),
        'budget_min', g.budget_min,
        'budget_max', g.budget_max,
        'currency', g.currency,
        'is_hourly', g.is_hourly,
        'duration_days', g.duration_days,
        'skills', g.skills,
        'published_at', coalesce(g.published_at, g.created_at),
        'modified_at', g.updated_at,
        'author_name', pf.display_name,
        'author_username', pf.username::text,
        'author_avatar', pf.avatar_url
      )
      from public.gigs g
      join public.profiles pf on pf.uid = g.client_uid
      where g.slug = v_slug and g.status = 'open'
    );

  -- COD marketplace products (price stored in poisha) --------------------------
  elsif v_path like '/marketplace/product/%' then
    v_slug := substr(v_path, 22);
    return (
      select jsonb_build_object(
        'kind', 'product',
        'id', pr.id::text,
        'sku', pr.id::text,
        'name', pr.name,
        'title', pr.name,
        'description', bsdc.clip_text(coalesce(nullif(pr.description, ''), pr.name), 400),
        'body', left(coalesce(pr.description, ''), 2000),
        'price', pr.price_poisha::numeric / 100.0,
        'currency', 'BDT',
        'stock', pr.stock,
        'status', case when pr.stock > 0 then 'in_stock' else 'out_of_stock' end,
        'brand', v.name,
        'vendor_name', v.name,
        'modified_at', pr.updated_at
      )
      from public.mk_products pr
      join public.mk_vendors v on v.id = pr.vendor_id
      where pr.id::text = lower(v_slug)
        and pr.status = 'active'
        and v.status = 'active'
        and bsdc.mk_vendor_credits(v.id) > 0
    );

  -- Legacy shop products (price stored in poisha) ------------------------------
  elsif v_path like '/shop/%' then
    v_slug := substr(v_path, 7);
    return (
      select jsonb_build_object(
        'kind', 'product',
        'id', pr.id::text,
        'sku', pr.slug::text,
        'name', pr.title,
        'title', pr.title,
        'description', bsdc.clip_text(coalesce(nullif(pr.summary, ''), pr.description, pr.title), 400),
        'body', left(coalesce(pr.description, ''), 20000),
        'price', pr.price::numeric / 100.0,
        'currency', pr.currency,
        'stock', pr.stock,
        'status', pr.status::text,
        'category', nullif(pr.category, ''),
        'brand', s.name,
        'vendor_name', s.name,
        'rating_value', case when pr.rating_count > 0
                               then pr.rating_sum::numeric / pr.rating_count end,
        'review_count', pr.rating_count,
        'modified_at', pr.updated_at
      )
      from public.products pr
      join public.shops s on s.id = pr.shop_id
      where pr.slug = v_slug
        and pr.status in ('active', 'out_of_stock')
        and s.status = 'active'
    );

  -- Marketplace shops -----------------------------------------------------------
  elsif v_path like '/marketplace/shop/%' then
    v_slug := substr(v_path, 19);
    return (
      select jsonb_build_object(
        'kind', 'vendor',
        'name', v.name,
        'title', v.name,
        'description', bsdc.clip_text(coalesce(nullif(v.description, ''),
                               v.name || ' sells on BSDC Marketplace, with cash on delivery.'), 300),
        'body', left(coalesce(v.description, ''), 1000),
        'city', v.place_label,
        'place_label', v.place_label,
        'rating_value', (
          select avg(r.rating)::numeric from public.mk_reviews r where r.vendor_id = v.id
        ),
        'review_count', (
          select count(*)::integer from public.mk_reviews r where r.vendor_id = v.id
        ),
        'modified_at', v.updated_at
      )
      from public.mk_vendors v
      where v.slug = v_slug
        and v.status = 'active'
        and bsdc.mk_vendor_credits(v.id) > 0
    );

  -- Events ----------------------------------------------------------------------
  elsif v_path like '/events/%' then
    v_slug := substr(v_path, 9);
    return (
      select jsonb_build_object(
        'kind', 'event',
        'title', e.title,
        'description', bsdc.clip_text(e.description, 400),
        'body', left(coalesce(e.description, ''), 20000),
        'mode', e.mode::text,
        'venue', e.venue,
        'city', e.city,
        'starts_at', e.starts_at,
        'ends_at', e.ends_at,
        'timezone', e.timezone,
        'author_name', pf.display_name,
        'author_username', pf.username::text,
        'author_avatar', pf.avatar_url,
        'modified_at', e.updated_at
      )
      from public.events e
      join public.profiles pf on pf.uid = e.host_uid
      where e.slug = v_slug
        and not e.is_cancelled
        and (e.group_id is null or exists (
          select 1 from public.groups g
          where g.id = e.group_id and g.privacy = 'public' and not g.is_archived
        ))
    );

  -- Open-source projects ----------------------------------------------------------
  elsif v_path like '/projects/%' then
    v_slug := substr(v_path, 11);
    return (
      select jsonb_build_object(
        'kind', 'project',
        'name', pj.name,
        'title', pj.name,
        'tagline', pj.tagline,
        'description', bsdc.clip_text(coalesce(nullif(pj.tagline, ''), pj.description), 400),
        'body', left(coalesce(pj.description, ''), 20000),
        'repo_url', pj.repo_url,
        'demo_url', pj.demo_url,
        'tech', pj.tech,
        'license', pj.license,
        'stars_count', pj.stars_count,
        'published_at', pj.created_at,
        'modified_at', pj.updated_at,
        'author_name', pf.display_name,
        'author_username', pf.username::text,
        'author_avatar', pf.avatar_url
      )
      from public.projects pj
      join public.profiles pf on pf.uid = pj.owner_uid
      where pj.slug = v_slug
    );

  -- Courses -----------------------------------------------------------------------
  elsif v_path like '/learn/%' then
    v_slug := substr(v_path, 8);
    return (
      select jsonb_build_object(
        'kind', 'course',
        'title', c.title,
        'description', bsdc.clip_text(coalesce(nullif(c.summary, ''), c.description, c.title), 400),
        'body', left(coalesce(c.description, ''), 20000),
        'level', c.level::text,
        'language', c.language,
        'tags', c.tags,
        'duration_minutes', c.duration_minutes,
        'lesson_count', c.lesson_count,
        'published_at', coalesce(c.published_at, c.created_at),
        'modified_at', c.updated_at,
        'author_name', pf.display_name,
        'author_username', pf.username::text,
        'author_avatar', pf.avatar_url
      )
      from public.courses c
      join public.profiles pf on pf.uid = c.instructor_uid
      where c.slug = v_slug and c.status = 'published'
    );

  -- Groups ------------------------------------------------------------------------
  elsif v_path like '/g/%' then
    v_slug := substr(v_path, 4);
    return (
      select jsonb_build_object(
        'kind', 'group',
        'name', g.name,
        'title', g.name,
        'description', bsdc.clip_text(g.description, 300),
        'body', left(coalesce(g.description, ''), 20000),
        'language', g.language,
        'members_count', g.members_count,
        'posts_count', g.posts_count,
        'published_at', g.created_at,
        'modified_at', g.updated_at,
        'author_name', pf.display_name,
        'author_username', pf.username::text,
        'author_avatar', pf.avatar_url
      )
      from public.groups g
      join public.profiles pf on pf.uid = g.owner_uid
      where g.slug = v_slug and g.privacy = 'public' and not g.is_archived
    );

  -- Tags --------------------------------------------------------------------------
  elsif v_path like '/tag/%' then
    v_slug := substr(v_path, 5);
    return (
      select jsonb_build_object(
        'kind', 'collection',
        'title', coalesce(nullif(t.label_en, ''), '#' || t.slug::text),
        'description', bsdc.clip_text(nullif(t.description, ''), 300)
      )
      from public.tags t
      where t.slug = v_slug and t.posts_count > 0
    );
  end if;

  return null;
end;
$function$;

comment on function public.seo_entity_for_path(text) is
  'Rich Schema.org entity (jsonb, discriminated by kind) behind seo_for_path, or null when the record is not public. Full body included for the crawlable shell (0231); ratings attributed to the reviewed thing (0229).';

revoke all on function public.seo_entity_for_path(text) from public;
grant execute on function public.seo_entity_for_path(text) to anon, authenticated;
