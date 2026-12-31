-- ---------------------------------------------------------------------------
-- The Knowledge Graph entity feed and IndexNow.
--
-- `seo_for_path` (0032, rewritten through 0213) answers title, description,
-- image, canonical and robots — everything a link preview needs, and nothing
-- a search engine's entity layer does. Google reads a job page far better
-- with a salary, a product page with a price, and a profile with a Person
-- carrying skills and a sameAs. This migration adds that second function:
--
--   * `public.seo_entity_for_path(p_path)` — one jsonb row per public record,
--     discriminated by `kind`, carrying exactly the fields the edge builders
--     in `main-site/functions/_lib/seo.ts` turn into JobPosting, Product,
--     Event, ProfilePage, BlogPosting/QAPage, SoftwareSourceCode, Course,
--     Store and Organization nodes. The public/privacy verdicts are the same
--     ones `seo_for_path` applies (published + public posts incl. the channel
--     rule, active vendors with credits, open unexpired jobs…); a record that
--     is not public returns null, and the edge falls back to its generic
--     graph. Nothing here can widen what `seo_for_path` narrowed.
--   * IndexNow queue (`public.indexnow_queue`) — every insert/update that
--     makes public content public (or changes it) enqueues its URL. The edge
--     endpoint `GET /api/seo/indexnow?flush=1` (secret-gated) drains the
--     queue to api.indexNow.org. `public.indexnow_settings` optionally holds
--     a notify URL + secret so an installed pg_net can poke the flush
--     endpoint the moment a row lands; without pg_net the queue simply waits
--     for the scheduler, which is the documented operating mode.
--
-- Both functions are granted to anon exactly like `seo_for_path`: they run
-- under the edge's publishable key with row level security bypassed only by
-- their own definer rights, and they expose nothing beyond what the public
-- pages themselves publish.
-- ---------------------------------------------------------------------------

-- ===========================================================================
-- 1. seo_entity_for_path — the rich entity behind the generic SEO row
-- ===========================================================================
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
        'body', left(coalesce(p.body, ''), 8000),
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
        'body', left(coalesce(j.description, ''), 8000),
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
        'price', pr.price_poisha::numeric / 100.0,
        'currency', 'BDT',
        'stock', pr.stock,
        'status', case when pr.stock > 0 then 'in_stock' else 'out_of_stock' end,
        'brand', v.name,
        'vendor_name', v.name,
        'rating_value', (
          select avg(r.rating)::numeric from public.mk_reviews r where r.vendor_id = v.id
        ),
        'review_count', (
          select count(*)::integer from public.mk_reviews r where r.vendor_id = v.id
        ),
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
        'city', v.place_label,
        'place_label', v.place_label,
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
  'Rich Schema.org entity (jsonb, discriminated by kind) behind seo_for_path, or null when the record is not public.';

revoke all on function public.seo_entity_for_path(text) from public;
grant execute on function public.seo_entity_for_path(text) to anon, authenticated;

-- ===========================================================================
-- 2. IndexNow queue
-- ===========================================================================
create table if not exists public.indexnow_queue (
  id          bigint generated always as identity primary key,
  url         text not null check (char_length(btrim(url)) between 1 and 500),
  source      text not null default '' check (char_length(source) <= 60),
  attempts    integer not null default 0 check (attempts >= 0),
  last_status integer,
  created_at  timestamptz not null default now(),
  sent_at     timestamptz
);

-- One pending row per URL: re-publishing an edited post refreshes the same
-- pending entry instead of stacking duplicates the flush would resend.
create unique index if not exists indexnow_queue_pending_url
  on public.indexnow_queue (url) where sent_at is null;
create index if not exists indexnow_queue_pending_idx
  on public.indexnow_queue (created_at) where sent_at is null;

alter table public.indexnow_queue enable row level security;
-- No policies: only the definer RPCs below touch this table.

comment on table public.indexnow_queue is
  'URLs awaiting IndexNow submission; drained by GET /api/seo/indexnow?flush=1.';

create or replace function public.indexnow_pending(p_limit integer default 500)
returns table (id bigint, url text)
language sql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
  select q.id, q.url
    from public.indexnow_queue q
   where q.sent_at is null
   order by q.created_at, q.id
   limit least(500, greatest(1, coalesce(p_limit, 500)));
$$;

create or replace function public.indexnow_mark_sent(p_ids bigint[], p_ok boolean default true)
returns void
language plpgsql
volatile
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
begin
  if p_ids is null or coalesce(array_length(p_ids, 1), 0) = 0 then
    return;
  end if;
  update public.indexnow_queue q
     set attempts = q.attempts + 1,
         sent_at = case when p_ok then now() else q.sent_at end
   where q.id = any (p_ids);
end;
$$;

revoke all on function public.indexnow_pending(integer) from public;
revoke all on function public.indexnow_mark_sent(bigint[], boolean) from public;
grant execute on function public.indexnow_pending(integer) to anon, authenticated;
grant execute on function public.indexnow_mark_sent(bigint[], boolean) to anon, authenticated;

-- ===========================================================================
-- 3. Optional pg_net poke: settings row + enqueue trigger
-- ===========================================================================
-- Left empty by this migration. An operator who installs pg_net may set
-- notify_url (the deployed flush endpoint) and secret here; the trigger then
-- POSTs it fire-and-forget and swallows every failure, because a failed poke
-- must never fail the publish that queued the URL. Without pg_net — the
-- default on every free-tier project — the queue waits for the scheduler.
create table if not exists public.indexnow_settings (
  id          boolean primary key default true check (id),
  notify_url  text not null default '' check (char_length(notify_url) <= 300),
  secret      text not null default '' check (char_length(secret) <= 200),
  updated_at  timestamptz not null default now()
);

insert into public.indexnow_settings (id) values (true) on conflict (id) do nothing;

alter table public.indexnow_settings enable row level security;
revoke all on public.indexnow_settings from anon, authenticated;

create or replace function bsdc.enqueue_indexnow_url(p_url text, p_source text default '')
returns void
language plpgsql
volatile
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_settings record;
begin
  if p_url is null or char_length(btrim(p_url)) = 0 then
    return;
  end if;
  insert into public.indexnow_queue (url, source)
  values (p_url, left(coalesce(p_source, ''), 60))
  on conflict (url) where sent_at is null do nothing;

  -- Best-effort instant poke. Every failure path ends in return: the queue
  -- row above is the durable record, this is only latency.
  begin
    select s.notify_url, s.secret into v_settings
      from public.indexnow_settings s where s.id;
    if v_settings.notify_url is null or btrim(v_settings.notify_url) = '' then
      return;
    end if;
    if not exists (
      select 1
        from pg_proc proc
        join pg_namespace ns on ns.oid = proc.pronamespace
       where ns.nspname = 'net' and proc.proname = 'http_post'
    ) then
      return;
    end if;
    perform net.http_post(
      url := v_settings.notify_url,
      headers := jsonb_build_object(
        'authorization', 'Bearer ' || coalesce(v_settings.secret, ''),
        'content-type', 'application/json'
      ),
      body := '{}'::jsonb
    );
  exception
    when others then
      return;
  end;
end;
$$;

create or replace function bsdc.indexnow_after_change()
returns trigger
language plpgsql
volatile
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_url text;
begin
  case tg_table_name
    when 'posts' then
      if new.status = 'published' and new.visibility = 'public' and new.deleted_at is null
         and (
           new.channel_id is null
           or exists (
             select 1 from public.channels ch
             join public.groups grp on grp.id = ch.group_id
             where ch.id = new.channel_id and grp.privacy = 'public' and not grp.is_archived
           )
         ) then
        v_url := '/p/' || new.slug;
      end if;
    when 'profiles' then
      if new.username is not null and new.status = 'active'
         and coalesce((new.privacy ->> 'discoverable')::boolean, true) then
        v_url := '/@' || new.username;
      end if;
    when 'jobs' then
      if new.status = 'open' and (new.expires_at is null or new.expires_at > now()) then
        v_url := '/jobs/' || new.slug;
      end if;
    when 'gigs' then
      if new.status = 'open' then
        v_url := '/freelance/' || new.slug;
      end if;
    when 'mk_products' then
      if new.status = 'active' then
        v_url := '/marketplace/product/' || new.id::text;
      end if;
    when 'products' then
      if new.status in ('active', 'out_of_stock') then
        v_url := '/shop/' || new.slug;
      end if;
    when 'mk_vendors' then
      if new.status = 'active' then
        v_url := '/marketplace/shop/' || new.slug;
      end if;
    when 'groups' then
      if new.privacy = 'public' and not new.is_archived then
        v_url := '/g/' || new.slug;
      end if;
    when 'projects' then
      v_url := '/projects/' || new.slug;
    when 'courses' then
      if new.status = 'published' then
        v_url := '/learn/' || new.slug;
      end if;
    when 'events' then
      if not new.is_cancelled then
        v_url := '/events/' || new.slug;
      end if;
  end case;

  if v_url is not null then
    perform bsdc.enqueue_indexnow_url(v_url, tg_table_name);
  end if;
  return new;
end;
$$;

drop trigger if exists posts_indexnow on public.posts;
create trigger posts_indexnow
  after insert or update of slug, status, visibility, deleted_at, channel_id
  on public.posts for each row execute function bsdc.indexnow_after_change();

drop trigger if exists profiles_indexnow on public.profiles;
create trigger profiles_indexnow
  after insert or update of username, status, privacy
  on public.profiles for each row execute function bsdc.indexnow_after_change();

drop trigger if exists jobs_indexnow on public.jobs;
create trigger jobs_indexnow
  after insert or update of slug, status, expires_at
  on public.jobs for each row execute function bsdc.indexnow_after_change();

drop trigger if exists gigs_indexnow on public.gigs;
create trigger gigs_indexnow
  after insert or update of slug, status
  on public.gigs for each row execute function bsdc.indexnow_after_change();

drop trigger if exists mk_products_indexnow on public.mk_products;
create trigger mk_products_indexnow
  after insert or update of status
  on public.mk_products for each row execute function bsdc.indexnow_after_change();

drop trigger if exists products_indexnow on public.products;
create trigger products_indexnow
  after insert or update of slug, status
  on public.products for each row execute function bsdc.indexnow_after_change();

drop trigger if exists mk_vendors_indexnow on public.mk_vendors;
create trigger mk_vendors_indexnow
  after insert or update of slug, status
  on public.mk_vendors for each row execute function bsdc.indexnow_after_change();

drop trigger if exists groups_indexnow on public.groups;
create trigger groups_indexnow
  after insert or update of slug, privacy, is_archived
  on public.groups for each row execute function bsdc.indexnow_after_change();

drop trigger if exists projects_indexnow on public.projects;
create trigger projects_indexnow
  after insert or update of slug
  on public.projects for each row execute function bsdc.indexnow_after_change();

drop trigger if exists courses_indexnow on public.courses;
create trigger courses_indexnow
  after insert or update of slug, status
  on public.courses for each row execute function bsdc.indexnow_after_change();

drop trigger if exists events_indexnow on public.events;
create trigger events_indexnow
  after insert or update of slug, is_cancelled
  on public.events for each row execute function bsdc.indexnow_after_change();
