-- 0221 — Atomic Forem-style article publishing and opportunity extensions.
--
-- save_article is the only new article write path. It is security definer so it
-- can maintain tags, revisions and counters atomically, but every authorization
-- and visibility decision is repeated inside the function. It never accepts an
-- author uid, role, counter, or moderation state from the caller.

set search_path = public, bsdc, extensions, pg_temp;

-- ---------------------------------------------------------------------------
-- Conservative spam scoring. Trusted members and staff bypass the score; the
-- thresholds are deliberately high enough that ordinary technical links and
-- code examples remain publishable.
-- ---------------------------------------------------------------------------
create or replace function bsdc.spam_score(p_body text, p_author_uid text)
returns integer
language plpgsql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_urls integer;
  v_repeated integer;
  v_score integer := 0;
begin
  if p_author_uid is null or bsdc.is_trusted(p_author_uid) then return 0; end if;
  select count(*)::integer into v_urls from regexp_matches(lower(coalesce(p_body, '')), 'https?://', 'g');
  select coalesce(max(x.n), 0)::integer into v_repeated from (
    select count(*) as n from (
      select (regexp_matches(lower(coalesce(p_body, '')), 'https?://[^[:space:]]+', 'g'))[1] as url
    ) matches
    group by matches.url
  ) x;
  if v_urls > 4 then v_score := v_score + 2; end if;
  if v_repeated > 1 then v_score := v_score + 2; end if;
  if v_urls > 8 then v_score := v_score + 2; end if;
  return v_score;
end;
$$;

create or replace function bsdc.prevent_comment_spam()
returns trigger
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
begin
  if bsdc.spam_score(new.body, new.author_uid) >= 3 then
    raise exception 'comment rejected by spam filter' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

drop trigger if exists comments_spam_filter on public.comments;
create trigger comments_spam_filter before insert or update of body, author_uid on public.comments
  for each row execute function bsdc.prevent_comment_spam();

-- ---------------------------------------------------------------------------
-- Atomic article save. camelCase keys are the shared Web/Android contract;
-- the database stores the existing snake_case columns.
-- ---------------------------------------------------------------------------
create or replace function public.save_article(
  p_id uuid default null,
  p_slug text default null,
  p_data jsonb default '{}'::jsonb,
  p_tags text[] default null,
  p_scheduled_for timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_uid text := bsdc.current_uid();
  v_old public.posts%rowtype;
  v_existing boolean := false;
  v_collaborator_role text;
  v_id uuid := p_id;
  v_slug text;
  v_kind bsdc_post_kind;
  v_status bsdc_post_status;
  v_visibility bsdc_visibility;
  v_title text;
  v_body text;
  v_excerpt text;
  v_cover text;
  v_language text;
  v_code text;
  v_code_language text;
  v_frontmatter jsonb;
  v_org uuid;
  v_series uuid;
  v_series_position integer;
  v_scheduled timestamptz;
  v_canonical text;
  v_sensitive boolean;
  v_allow_comments boolean;
  v_reading_time integer;
  v_published_at timestamptz;
  v_tag text;
  v_resolved text;
begin
  if v_uid is null then raise exception 'authentication required' using errcode = '42501'; end if;
  if not exists (select 1 from public.profiles p where p.uid = v_uid and p.status = 'active') then
    raise exception 'active member required' using errcode = '42501';
  end if;
  if jsonb_typeof(p_data) is distinct from 'object' then raise exception 'article payload must be an object' using errcode = '22023'; end if;

  if p_id is not null then
    select * into v_old from public.posts p where p.id = p_id for update;
    if not found then raise exception 'article not found' using errcode = 'P0002'; end if;
    v_existing := true;
    if v_old.status in ('archived', 'removed') and not bsdc.is_staff() then
      raise exception 'article is not editable' using errcode = '42501';
    end if;
    select c.role into v_collaborator_role from public.post_collaborators c where c.post_id = p_id and c.uid = v_uid and c.status = 'active';
    if v_old.author_uid <> v_uid and v_collaborator_role is null and not bsdc.is_staff() then
      raise exception 'article editing permission required' using errcode = '42501';
    end if;
    if v_collaborator_role = 'translator' and not bsdc.is_staff() and (
      (p_data ? 'status' and (p_data->>'status')::bsdc_post_status <> v_old.status)
      or (p_data ? 'visibility' and (p_data->>'visibility')::bsdc_visibility <> v_old.visibility)
      or p_data ? 'organizationId' or p_data ? 'seriesId' or p_data ? 'scheduledFor'
    ) then
      raise exception 'translators cannot change publication or placement' using errcode = '42501';
    end if;
  end if;

  v_slug := case
    when v_existing then v_old.slug::text
    else coalesce(nullif(btrim(p_slug), ''), nullif(btrim(p_data->>'slug'), ''))
  end;
  if v_slug is null or v_slug !~ '^[a-z0-9][a-z0-9-]{2,119}$' then
    raise exception 'invalid article slug' using errcode = '22023';
  end if;
  v_slug := lower(v_slug);

  v_kind := coalesce(nullif(p_data->>'kind', '')::bsdc_post_kind, case when v_existing then v_old.kind else 'article'::bsdc_post_kind end);
  v_status := coalesce(nullif(p_data->>'status', '')::bsdc_post_status, case when v_existing then v_old.status else 'draft'::bsdc_post_status end);
  v_visibility := coalesce(nullif(p_data->>'visibility', '')::bsdc_visibility, case when v_existing then v_old.visibility else 'public'::bsdc_visibility end);
  if v_status not in ('draft', 'published') then raise exception 'article status must be draft or published' using errcode = '22023'; end if;

  v_title := coalesce(p_data->>'title', case when v_existing then v_old.title else '' end);
  v_body := coalesce(p_data->>'body', case when v_existing then v_old.body else '' end);
  v_excerpt := coalesce(p_data->>'excerpt', case when v_existing then v_old.excerpt else '' end);
  v_cover := coalesce(p_data->>'coverUrl', case when v_existing then v_old.cover_url else '' end);
  v_language := coalesce(nullif(p_data->>'language', ''), case when v_existing then v_old.language else 'bn' end);
  v_code := coalesce(p_data->>'code', case when v_existing then v_old.code else '' end);
  v_code_language := coalesce(p_data->>'codeLanguage', case when v_existing then v_old.code_language else '' end);
  v_frontmatter := case
    when p_data ? 'frontmatter' then coalesce(p_data->'frontmatter', '{}'::jsonb)
    when v_existing then v_old.frontmatter else '{}'::jsonb end;
  v_canonical := case
    when p_data ? 'canonicalUrl' then coalesce(p_data->>'canonicalUrl', '')
    when v_existing then v_old.canonical_url else '' end;
  v_sensitive := coalesce(nullif(p_data->>'isSensitive', '')::boolean, case when v_existing then v_old.is_sensitive else false end);
  v_allow_comments := coalesce(nullif(p_data->>'allowComments', '')::boolean, case when v_existing then v_old.allow_comments else true end);
  v_reading_time := least(greatest(coalesce(nullif(p_data->>'readingTime', '')::integer, case when v_existing then v_old.reading_time else 1 end), 1), 180);

  if char_length(v_title) > 160 or char_length(v_body) > 60000 or char_length(v_excerpt) > 320
    or char_length(v_code) > 20000 or char_length(v_code_language) > 80 then
    raise exception 'article field is too long' using errcode = '22023';
  end if;
  if v_kind in ('article', 'question') and char_length(btrim(v_title)) < 3 then
    raise exception 'article title is required' using errcode = '22023';
  end if;
  if v_kind = 'article' and char_length(btrim(v_body)) = 0 then
    raise exception 'article body is required' using errcode = '22023';
  end if;
  if v_kind = 'snippet' and char_length(btrim(v_code)) = 0 then
    raise exception 'snippet code is required' using errcode = '22023';
  end if;
  if v_language not in ('bn', 'en') then raise exception 'invalid article language' using errcode = '22023'; end if;
  if jsonb_typeof(v_frontmatter) is distinct from 'object' or pg_column_size(v_frontmatter) > 16384 then
    raise exception 'invalid article frontmatter' using errcode = '22023';
  end if;
  if v_frontmatter ?| array['__proto__', 'constructor', 'prototype'] then
    raise exception 'unsafe frontmatter key' using errcode = '22023';
  end if;
  if coalesce(v_cover, '') <> '' and v_cover !~* '^https://[^[:space:]]+$' then
    raise exception 'cover URL must use HTTPS' using errcode = '22023';
  end if;
  if coalesce(v_canonical, '') <> '' and v_canonical !~* '^https://[^[:space:]]+$' then
    raise exception 'canonical URL must use HTTPS' using errcode = '22023';
  end if;

  v_org := case
    when p_data ? 'organizationId' then nullif(p_data->>'organizationId', '')::uuid
    when v_existing then v_old.organization_id else null end;
  if v_org is not null and not (
    bsdc.is_staff() or exists (
      select 1 from public.organizations o join public.organization_memberships m on m.organization_id = o.id
       where o.id = v_org and o.status = 'active' and m.uid = v_uid and m.status = 'approved'
    )
  ) then raise exception 'organization membership required' using errcode = '42501'; end if;

  v_series := case
    when p_data ? 'seriesId' then nullif(p_data->>'seriesId', '')::uuid
    when v_existing then v_old.series_id else null end;
  v_series_position := case
    when p_data ? 'seriesPosition' then nullif(p_data->>'seriesPosition', '')::integer
    when v_existing then v_old.series_position else 1 end;
  if v_series is not null then
    if not exists (select 1 from public.article_series s where s.id = v_series and (s.owner_uid = v_uid or bsdc.is_staff())) then
      raise exception 'series permission required' using errcode = '42501';
    end if;
    v_series_position := least(greatest(coalesce(v_series_position, 1), 1), 10000);
  else
    v_series_position := null;
  end if;

  v_scheduled := case
    when p_data ? 'scheduledFor' then nullif(p_data->>'scheduledFor', '')::timestamptz
    when p_scheduled_for is not null then p_scheduled_for
    when v_existing then v_old.scheduled_for else null end;
  if v_scheduled is not null then
    if v_scheduled <= now() or v_scheduled > now() + interval '365 days' then
      raise exception 'schedule must be in the future and within one year' using errcode = '22023';
    end if;
    v_status := 'draft';
  end if;
  if bsdc.spam_score(v_body, v_uid) >= 4 then raise exception 'article rejected by spam filter' using errcode = 'P0001'; end if;

  v_published_at := case
    when v_status = 'published' then case when v_existing and v_old.published_at is not null then v_old.published_at else now() end
    else null end;

  if not v_existing then
    insert into public.posts (
      author_uid, slug, kind, status, visibility, title, body, excerpt, cover_url,
      language, code, code_language, frontmatter, organization_id, series_id, series_position, scheduled_for,
      canonical_url, is_sensitive, allow_comments, reading_time, published_at
    ) values (
      v_uid, v_slug, v_kind, v_status, v_visibility, btrim(v_title), v_body, btrim(v_excerpt), v_cover,
      v_language, v_code, v_code_language, v_frontmatter, v_org, v_series, v_series_position, v_scheduled,
      v_canonical, v_sensitive, v_allow_comments, v_reading_time, v_published_at
    ) returning id into v_id;
  else
    update public.posts p set
      kind = v_kind, status = v_status, visibility = v_visibility, title = btrim(v_title),
      body = v_body, excerpt = btrim(v_excerpt), cover_url = v_cover, language = v_language,
      code = v_code, code_language = v_code_language,
      frontmatter = v_frontmatter, organization_id = v_org, series_id = v_series,
      series_position = v_series_position, scheduled_for = v_scheduled,
      canonical_url = v_canonical, is_sensitive = v_sensitive, allow_comments = v_allow_comments,
      reading_time = v_reading_time, published_at = v_published_at
    where p.id = v_id;
  end if;

  if exists (
    select 1 from unnest(coalesce(p_tags, '{}'::text[])) as w
     where char_length(btrim(w)) not between 2 and 32
        or btrim(w) !~ '^[a-zA-Z0-9][a-zA-Z0-9-]*$'
  ) then
    raise exception 'invalid tag' using errcode = '22023';
  end if;
  -- NULL means an omitted tag list on an edit; an explicit empty array clears
  -- every tag. This distinction is part of the shared composer contract.
  if p_tags is not null then
    delete from public.post_tags pt where pt.post_id = v_id;
    for v_tag in
      select distinct lower(btrim(w)) from unnest(p_tags) as w
       where char_length(btrim(w)) between 2 and 32 and btrim(w) ~ '^[a-zA-Z0-9][a-zA-Z0-9-]*$'
    loop
      v_resolved := bsdc.resolve_tag_alias(v_tag);
      if v_resolved is null and exists (select 1 from public.tag_aliases a where a.alias_slug = v_tag) then
        raise exception 'tag alias cannot be resolved' using errcode = '22023';
      end if;
      if v_resolved is null then
        if not exists (select 1 from public.tags t where t.slug = v_tag) then
          insert into public.tags (slug, label_en, label_bn) values (v_tag, initcap(replace(v_tag, '-', ' ')), '');
        end if;
        v_resolved := v_tag;
      end if;
      insert into public.post_tags (post_id, tag_slug) values (v_id, v_resolved) on conflict do nothing;
    end loop;
  end if;

  if not v_existing and v_status = 'published' or v_existing and v_old.status <> 'published' and v_status = 'published' then
    perform bsdc.ensure_post_revision(v_id, v_uid, true);
  end if;
  perform bsdc.audit('article.saved', v_id::text, jsonb_build_object('status', v_status::text, 'scheduledFor', v_scheduled));

  return jsonb_build_object(
    'id', v_id, 'slug', v_slug, 'status', v_status::text, 'publishedAt', v_published_at,
    'scheduledFor', v_scheduled, 'tags', coalesce((select jsonb_agg(pt.tag_slug::text order by pt.tag_slug) from public.post_tags pt where pt.post_id = v_id), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.save_article(uuid, text, jsonb, text[], timestamptz) from public, anon;
grant execute on function public.save_article(uuid, text, jsonb, text[], timestamptz) to authenticated;

-- ---------------------------------------------------------------------------
-- Organization ownership for existing opportunity/event tables. The trigger
-- permits an empty organization and otherwise requires an approved membership.
-- ---------------------------------------------------------------------------
alter table public.events add column if not exists organization_id uuid references public.organizations(id) on delete set null;
alter table public.jobs add column if not exists organization_id uuid references public.organizations(id) on delete set null;
alter table public.gigs add column if not exists organization_id uuid references public.organizations(id) on delete set null;
create index if not exists events_organization_idx on public.events (organization_id, starts_at) where organization_id is not null;
create index if not exists jobs_organization_idx on public.jobs (organization_id, published_at desc) where organization_id is not null;
create index if not exists gigs_organization_idx on public.gigs (organization_id, published_at desc) where organization_id is not null;

create or replace function bsdc.validate_opportunity_organization()
returns trigger
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
begin
  if new.organization_id is not null and not (
    bsdc.is_staff() or exists (
      select 1 from public.organization_memberships m
       where m.organization_id = new.organization_id and m.uid = bsdc.current_uid() and m.status = 'approved'
    )
  ) then raise exception 'organization membership required' using errcode = '42501'; end if;
  return new;
end;
$$;

drop trigger if exists events_validate_organization on public.events;
create trigger events_validate_organization before insert or update of organization_id on public.events
  for each row execute function bsdc.validate_opportunity_organization();
drop trigger if exists jobs_validate_organization on public.jobs;
create trigger jobs_validate_organization before insert or update of organization_id on public.jobs
  for each row execute function bsdc.validate_opportunity_organization();
drop trigger if exists gigs_validate_organization on public.gigs;
create trigger gigs_validate_organization before insert or update of organization_id on public.gigs
  for each row execute function bsdc.validate_opportunity_organization();

-- ---------------------------------------------------------------------------
-- Podcasts and episodes. Audio/feed addresses are HTTPS only; playback remains
-- a deep link, not a new media host or paid service.
-- ---------------------------------------------------------------------------
create table if not exists public.podcasts (
  id            uuid primary key default gen_random_uuid(),
  slug          citext not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,59}$'),
  owner_uid     text not null references public.profiles(uid) on delete cascade,
  organization_id uuid references public.organizations(id) on delete set null,
  title         text not null check (char_length(btrim(title)) between 2 and 120),
  description   text not null default '' check (char_length(description) <= 10000),
  cover_url     text not null default '' check (char_length(cover_url) <= 500),
  feed_url      text not null default '' check (char_length(feed_url) <= 500),
  is_published  boolean not null default false,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint podcasts_https check (
    (cover_url = '' or cover_url ~* '^https://[^[:space:]]+$')
    and (feed_url = '' or feed_url ~* '^https://[^[:space:]]+$')
  )
);
create index if not exists podcasts_public_idx on public.podcasts (is_published, created_at desc);
create index if not exists podcasts_owner_idx on public.podcasts (owner_uid, created_at desc);
drop trigger if exists podcasts_touch on public.podcasts;
create trigger podcasts_touch before update on public.podcasts for each row execute function bsdc.touch_updated_at();

create table if not exists public.podcast_episodes (
  id             uuid primary key default gen_random_uuid(),
  podcast_id     uuid not null references public.podcasts(id) on delete cascade,
  slug           citext not null check (slug ~ '^[a-z0-9][a-z0-9-]{1,119}$'),
  title          text not null check (char_length(btrim(title)) between 2 and 160),
  description    text not null default '' check (char_length(description) <= 10000),
  audio_url      text not null check (char_length(audio_url) <= 1000 and audio_url ~* '^https://[^[:space:]]+$'),
  duration_seconds integer not null default 0 check (duration_seconds >= 0 and duration_seconds <= 86400),
  published_at   timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (podcast_id, slug)
);
create index if not exists podcast_episodes_public_idx on public.podcast_episodes (podcast_id, published_at desc);
drop trigger if exists podcast_episodes_touch on public.podcast_episodes;
create trigger podcast_episodes_touch before update on public.podcast_episodes for each row execute function bsdc.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Classifieds complement jobs and gigs with housing, services, sales and other
-- local listings. Prices are integer minor units, never floating point.
-- ---------------------------------------------------------------------------
create table if not exists public.classifieds (
  id             uuid primary key default gen_random_uuid(),
  slug           citext not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,119}$'),
  owner_uid      text not null references public.profiles(uid) on delete cascade,
  organization_id uuid references public.organizations(id) on delete set null,
  title          text not null check (char_length(btrim(title)) between 2 and 160),
  description    text not null default '' check (char_length(description) <= 20000),
  category       text not null check (category in ('job', 'gig', 'housing', 'service', 'sale', 'other')),
  price          integer check (price is null or price >= 0),
  currency       text not null default 'BDT' check (char_length(currency) = 3),
  location       text not null default '' check (char_length(location) <= 120),
  contact_url    text not null default '' check (char_length(contact_url) <= 500),
  status         text not null default 'draft' check (status in ('draft', 'open', 'closed')),
  expires_at     timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint classifieds_https check (contact_url = '' or contact_url ~* '^https://[^[:space:]]+$'),
  constraint classifieds_expiry check (expires_at is null or expires_at > created_at)
);
create index if not exists classifieds_public_idx on public.classifieds (status, expires_at, created_at desc);
create index if not exists classifieds_owner_idx on public.classifieds (owner_uid, created_at desc);
create index if not exists classifieds_category_idx on public.classifieds (category, status, created_at desc);
drop trigger if exists classifieds_touch on public.classifieds;
create trigger classifieds_touch before update on public.classifieds for each row execute function bsdc.touch_updated_at();

drop trigger if exists podcasts_validate_organization on public.podcasts;
create trigger podcasts_validate_organization before insert or update of organization_id on public.podcasts
  for each row execute function bsdc.validate_opportunity_organization();
drop trigger if exists classifieds_validate_organization on public.classifieds;
create trigger classifieds_validate_organization before insert or update of organization_id on public.classifieds
  for each row execute function bsdc.validate_opportunity_organization();

-- ---------------------------------------------------------------------------
-- RLS and narrow column grants for the new opportunity catalogs.
-- ---------------------------------------------------------------------------
alter table public.podcasts enable row level security;
alter table public.podcasts force row level security;
alter table public.podcast_episodes enable row level security;
alter table public.podcast_episodes force row level security;
alter table public.classifieds enable row level security;
alter table public.classifieds force row level security;

drop policy if exists podcasts_public_read on public.podcasts;
create policy podcasts_public_read on public.podcasts for select to anon, authenticated using (is_published or owner_uid = bsdc.current_uid() or bsdc.is_staff());
drop policy if exists podcasts_insert_own on public.podcasts;
create policy podcasts_insert_own on public.podcasts for insert to authenticated with check (owner_uid = bsdc.current_uid());
drop policy if exists podcasts_update_own on public.podcasts;
create policy podcasts_update_own on public.podcasts for update to authenticated using (owner_uid = bsdc.current_uid() or bsdc.is_staff()) with check (owner_uid = bsdc.current_uid() or bsdc.is_staff());
drop policy if exists podcasts_delete_own on public.podcasts;
create policy podcasts_delete_own on public.podcasts for delete to authenticated using (owner_uid = bsdc.current_uid() or bsdc.is_staff());

drop policy if exists podcast_episodes_public_read on public.podcast_episodes;
create policy podcast_episodes_public_read on public.podcast_episodes for select to anon, authenticated using (
  published_at is not null and exists(select 1 from public.podcasts p where p.id = podcast_id and p.is_published)
  or exists(select 1 from public.podcasts p where p.id = podcast_id and (p.owner_uid = bsdc.current_uid() or bsdc.is_staff()))
);
drop policy if exists podcast_episodes_insert_own on public.podcast_episodes;
create policy podcast_episodes_insert_own on public.podcast_episodes for insert to authenticated with check (
  exists(select 1 from public.podcasts p where p.id = podcast_id and (p.owner_uid = bsdc.current_uid() or bsdc.is_staff()))
);
drop policy if exists podcast_episodes_update_own on public.podcast_episodes;
create policy podcast_episodes_update_own on public.podcast_episodes for update to authenticated using (
  exists(select 1 from public.podcasts p where p.id = podcast_id and (p.owner_uid = bsdc.current_uid() or bsdc.is_staff()))
) with check (
  exists(select 1 from public.podcasts p where p.id = podcast_id and (p.owner_uid = bsdc.current_uid() or bsdc.is_staff()))
);
drop policy if exists podcast_episodes_delete_own on public.podcast_episodes;
create policy podcast_episodes_delete_own on public.podcast_episodes for delete to authenticated using (
  exists(select 1 from public.podcasts p where p.id = podcast_id and (p.owner_uid = bsdc.current_uid() or bsdc.is_staff()))
);

drop policy if exists classifieds_public_read on public.classifieds;
create policy classifieds_public_read on public.classifieds for select to anon, authenticated using (
  (status = 'open' and (expires_at is null or expires_at > now())) or owner_uid = bsdc.current_uid() or bsdc.is_staff()
);
drop policy if exists classifieds_insert_own on public.classifieds;
create policy classifieds_insert_own on public.classifieds for insert to authenticated with check (owner_uid = bsdc.current_uid());
drop policy if exists classifieds_update_own on public.classifieds;
create policy classifieds_update_own on public.classifieds for update to authenticated using (owner_uid = bsdc.current_uid() or bsdc.is_staff()) with check (owner_uid = bsdc.current_uid() or bsdc.is_staff());
drop policy if exists classifieds_delete_own on public.classifieds;
create policy classifieds_delete_own on public.classifieds for delete to authenticated using (owner_uid = bsdc.current_uid() or bsdc.is_staff());

revoke all on public.podcasts, public.podcast_episodes, public.classifieds from public, anon, authenticated;
grant select on public.podcasts, public.podcast_episodes, public.classifieds to anon, authenticated;
grant insert, delete on public.podcasts, public.podcast_episodes, public.classifieds to authenticated;
revoke update on public.podcasts, public.podcast_episodes, public.classifieds from authenticated;
grant update (slug, title, description, cover_url, feed_url, is_published, organization_id) on public.podcasts to authenticated;
grant update (slug, title, description, audio_url, duration_seconds, published_at, podcast_id) on public.podcast_episodes to authenticated;
grant update (slug, title, description, category, price, currency, location, contact_url, status, expires_at, organization_id) on public.classifieds to authenticated;
grant all on public.podcasts, public.podcast_episodes, public.classifieds to service_role;

revoke all on function bsdc.spam_score(text, text) from public;
grant execute on function bsdc.spam_score(text, text) to authenticated, service_role;
