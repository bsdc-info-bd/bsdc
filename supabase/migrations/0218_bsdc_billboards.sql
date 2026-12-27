-- 0218 — native, privacy-first billboards and responsive placement delivery.
--
-- Billboards are editorial/house placements, not paid ad campaigns. They have
-- their own tables and RPCs so paid auction/budget behavior in 0207 is untouched.
-- No client receives the billboard table directly: delivery and admin operations
-- are explicit security-definer RPCs with staff checks and constrained inputs.

set search_path = public, bsdc, extensions, pg_temp;

create table if not exists public.billboards (
  id                 uuid primary key default gen_random_uuid(),
  internal_name      text not null check (char_length(btrim(internal_name)) between 1 and 120),
  placement          text not null check (placement in (
    'sidebar_left_1', 'sidebar_right_1', 'sidebar_right_2',
    'feed_first', 'feed_second', 'post_comments_top', 'post_footer',
    'mobile_pull', 'mobile_popup', 'mobile_slide'
  )),
  template           text not null default 'plain' check (template in ('plain', 'hero', 'inline')),
  body_markdown      text not null default '' check (char_length(body_markdown) <= 10000),
  body_html          text not null default '' check (char_length(body_html) <= 20000),
  image_url          text not null default '' check (char_length(image_url) <= 500),
  image_alt          text not null default '' check (char_length(image_alt) <= 200),
  cta_label          text not null default '' check (char_length(cta_label) <= 40),
  cta_url            text not null default '' check (char_length(cta_url) <= 500),
  badge_label        text not null default '' check (char_length(badge_label) <= 40),
  accent_color       text not null default '' check (char_length(accent_color) <= 7),
  display_to         text not null default 'all' check (display_to in ('all', 'member', 'guest')),
  target_tags        text[] not null default '{}',
  audience_segment   text not null default 'all' check (audience_segment in ('all', 'new', 'lurker', 'trusted')),
  target_platforms   text[] not null default '{web,android}',
  excluded_paths     text[] not null default '{}',
  priority_weight    integer not null default 5 check (priority_weight between 1 and 10),
  freq_cap_daily     integer not null default 3 check (freq_cap_daily between 1 and 20),
  starts_at          timestamptz,
  ends_at            timestamptz,
  dismissible        boolean not null default true,
  is_published       boolean not null default false,
  approved_at        timestamptz,
  approved_by        text references public.profiles(uid) on delete set null,
  created_by         text references public.profiles(uid) on delete set null,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint billboards_schedule check (
    ends_at is null or starts_at is null or ends_at > starts_at
  ),
  constraint billboards_platforms check (
    cardinality(target_platforms) > 0 and target_platforms <@ array['web','android']::text[]
  ),
  constraint billboards_badge check (badge_label in ('', 'Sponsored', 'Announcement')),
  constraint billboards_image check (
    image_url = '' or (strpos(image_url, chr(92)) = 0 and image_url !~ '[[:cntrl:]]' and
      image_url ~* '^https://[^[:space:]]+$')
  ),
  constraint billboards_cta check (
    cta_url = '' or (strpos(cta_url, chr(92)) = 0 and cta_url !~ '[[:cntrl:]]' and (
      cta_url ~* '^https://[^[:space:]]+$' or (cta_url ~ '^/' and cta_url !~ '^//')
    ))
  )
);

alter table public.billboards alter column template set default 'plain';

create index if not exists billboards_delivery_idx
  on public.billboards (placement, is_published, starts_at, ends_at);
create index if not exists billboards_created_idx
  on public.billboards (created_at desc);
create index if not exists billboards_target_tags_idx
  on public.billboards using gin (target_tags);

create table if not exists public.billboard_events (
  id          uuid primary key default gen_random_uuid(),
  event_key   uuid not null default gen_random_uuid(),
  billboard_id uuid not null references public.billboards(id) on delete cascade,
  viewer_key  text not null,
  page_key    text not null default '',
  uid         text references public.profiles(uid) on delete set null,
  kind        text not null check (kind in ('impression', 'click', 'dismiss')),
  placement   text not null,
  dwell_ms    integer not null default 0 check (dwell_ms between 0 and 3600000),
  viewable    boolean not null default true,
  created_at  timestamptz not null default now(),
  unique (billboard_id, viewer_key, kind, event_key)
);
alter table public.billboard_events
  add column if not exists page_key text not null default '';
alter table public.billboard_events drop constraint if exists billboard_events_page_key_check;
alter table public.billboard_events add constraint billboard_events_page_key_check
  check (page_key = '' or page_key ~ '^[A-Za-z0-9_-]{16,80}$');

create index if not exists billboard_events_frequency_idx
  on public.billboard_events (billboard_id, viewer_key, kind, created_at desc);
create index if not exists billboard_events_page_idx
  on public.billboard_events (viewer_key, page_key, kind, created_at desc);
create index if not exists billboard_events_page_creative_idx
  on public.billboard_events (billboard_id, viewer_key, page_key, kind, created_at desc);
create index if not exists billboard_events_metrics_idx
  on public.billboard_events (billboard_id, kind, created_at);

create table if not exists public.billboard_dismissals (
  billboard_id uuid not null references public.billboards(id) on delete cascade,
  viewer_key   text not null,
  uid          text references public.profiles(uid) on delete set null,
  dismissed_at timestamptz not null default now(),
  primary key (billboard_id, viewer_key)
);
create index if not exists billboard_dismissals_viewer_idx
  on public.billboard_dismissals (viewer_key, dismissed_at desc);

alter table public.billboards enable row level security;
alter table public.billboard_events enable row level security;
alter table public.billboard_dismissals enable row level security;
revoke all on public.billboards from public, anon, authenticated;
revoke all on public.billboard_events from public, anon, authenticated;
revoke all on public.billboard_dismissals from public, anon, authenticated;
grant all on public.billboards, public.billboard_events, public.billboard_dismissals to service_role;

-- Keep the raw tables inaccessible to client roles. Delivery and telemetry are
-- available only through the checked security-definer RPCs; service_role
-- bypasses RLS for the administrative/backend paths.
drop policy if exists billboards_no_direct_access on public.billboards;
create policy billboards_no_direct_access on public.billboards
  for all to public using (false) with check (false);
drop policy if exists billboard_events_no_direct_access on public.billboard_events;
create policy billboard_events_no_direct_access on public.billboard_events
  for all to public using (false) with check (false);
drop policy if exists billboard_dismissals_no_direct_access on public.billboard_dismissals;
create policy billboard_dismissals_no_direct_access on public.billboard_dismissals
  for all to public using (false) with check (false);

drop trigger if exists billboards_touch on public.billboards;
create trigger billboards_touch before update on public.billboards
for each row execute function bsdc.touch_updated_at();

create or replace function bsdc.billboard_can_manage()
returns boolean
language sql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
  -- The central admin console is gated at manager rank. Keep its write
  -- authorization on that same boundary; bsdc.is_staff() also includes
  -- moderators, who must not author or approve central billboards.
  select bsdc.role_rank(bsdc.actor_role()) >= bsdc.role_rank('manager'::bsdc_role);
$$;

comment on function bsdc.billboard_can_manage() is
  'Central billboard authoring/approval requires the same active manager-or-above authority as admin-site.';

create or replace function bsdc.billboard_norm_token(p_raw text)
returns text
language sql
immutable
as $$
  select regexp_replace(
    lower(btrim(coalesce(p_raw, ''))),
    '[#[:space:]_-]+', '', 'g'
  );
$$;

create or replace function bsdc.billboard_viewer_key(p_token text)
returns text
language sql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
  select case
    when bsdc.current_uid() is not null then 'uid:' || bsdc.current_uid()
    when coalesce(p_token, '') ~ '^[A-Za-z0-9_-]{16,80}$' then 'token:' || p_token
    else null
  end;
$$;

create or replace function bsdc.billboard_page_key_valid(p_key text)
returns boolean
language sql
immutable
as $$
  select coalesce(p_key, '') = '' or coalesce(p_key, '') ~ '^[A-Za-z0-9_-]{16,80}$';
$$;
revoke all on function bsdc.billboard_page_key_valid(text) from public, anon, authenticated;

create or replace function bsdc.billboard_json_array(p_data jsonb, p_key text)
returns text[]
language plpgsql
immutable
as $$
begin
  if not (p_data ? p_key) or p_data -> p_key is null then
    return '{}'::text[];
  end if;
  if jsonb_typeof(p_data -> p_key) <> 'array' then
    raise exception 'billboard array field must be an array' using errcode = '22023';
  end if;
  return coalesce((
    select array_agg(value) from jsonb_array_elements_text(p_data -> p_key)
  ), '{}'::text[]);
end;
$$;

-- Custom HTML is an authoring subset, not arbitrary member markup. This internal
-- helper rejects unknown elements before the row reaches any client. The public
-- renderers additionally sanitize attributes, URLs and CSS.
create or replace function bsdc.billboard_html_tags_allowed(p_html text)
returns boolean
language plpgsql
immutable
as $$
declare
  v_match text[];
  v_tag text;
begin
  if p_html is null then return true; end if;
  for v_match in
    select regexp_matches(
      p_html,
      '<[[:space:]]*/?[[:space:]]*([a-zA-Z][a-zA-Z0-9]*)[[:space:]/>]',
      'g'
    )
  loop
    v_tag := lower(v_match[1]);
    if v_tag not in (
      'p','br','hr','strong','b','em','i','u','blockquote','ul','ol','li',
      'a','code','pre','span','div','h2','h3','h4','img'
    ) then
      return false;
    end if;
  end loop;
  return true;
end;
$$;
revoke all on function bsdc.billboard_html_tags_allowed(text) from public, anon, authenticated;

-- Return only eligible, approved placements. Targeted rows win over global rows
-- in the same slot; global rows are the fallback when no tag matches.
-- weighted sampling gives proportional rotation without repeating a row.
drop function if exists public.serve_billboards(text, text[], text, integer, text, text, timestamptz);

create or replace function public.serve_billboards(
  p_path text default '/',
  p_tags text[] default '{}',
  p_placement text default '',
  p_limit integer default 1,
  p_viewer_token text default '',
  p_platform text default 'web',
  p_at timestamptz default now(),
  p_page_key text default ''
)
returns table (
  id uuid,
  placement text,
  template text,
  body_markdown text,
  body_html text,
  image_url text,
  image_alt text,
  cta_label text,
  cta_url text,
  badge_label text,
  accent_color text,
  dismissible boolean,
  priority_weight integer
)
language plpgsql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_at timestamptz := coalesce(p_at, now());
  v_path text := coalesce(nullif(btrim(p_path), ''), '/');
  v_viewer_key text := bsdc.billboard_viewer_key(p_viewer_token);
  v_uid text := bsdc.current_uid();
  v_page_key text := btrim(coalesce(p_page_key, ''));
begin
  if not bsdc.billboard_page_key_valid(v_page_key) then
    raise exception 'invalid billboard page key' using errcode = '22023';
  end if;
  if v_path !~ '^/' or v_path ~ '[\\\\[:cntrl:]]' then
    raise exception 'invalid billboard path' using errcode = '22023';
  end if;
  if p_platform not in ('web', 'android') then
    raise exception 'invalid billboard platform' using errcode = '22023';
  end if;
  if p_placement <> '' and p_placement not in (
    'sidebar_left_1', 'sidebar_right_1', 'sidebar_right_2',
    'feed_first', 'feed_second', 'post_comments_top', 'post_footer',
    'mobile_pull', 'mobile_popup', 'mobile_slide'
  ) then
    raise exception 'invalid billboard placement' using errcode = '22023';
  end if;

  return query
    with viewer as (
      select v_viewer_key as viewer_key, v_uid as uid
    ), candidates as (
      select b.*,
        exists (
          select 1 from unnest(b.target_tags) target
          where bsdc.billboard_norm_token(target) in (
            select bsdc.billboard_norm_token(tag)
            from unnest(coalesce(p_tags, '{}'::text[])) tag
          )
        ) as tag_match
      from public.billboards b
      cross join viewer v
      left join public.profiles pr on pr.uid = v.uid
      where b.is_published
        and b.approved_at is not null
        and (p_placement = '' or b.placement = p_placement)
        and (b.starts_at is null or b.starts_at <= v_at)
        and (b.ends_at is null or b.ends_at > v_at)
        and p_platform = any(b.target_platforms)
        and (
          b.display_to = 'all'
          or (b.display_to = 'member' and v.uid is not null)
          or (b.display_to = 'guest' and v.uid is null)
        )
        and (
          b.audience_segment = 'all'
          or (b.audience_segment = 'new' and v.uid is not null
              and pr.created_at >= v_at - interval '14 days')
          or (b.audience_segment = 'lurker' and v.uid is not null
              and pr.posts_count = 0
              and not exists (select 1 from public.comments cm where cm.author_uid = v.uid))
          or (b.audience_segment = 'trusted' and v.uid is not null and (
              pr.role::text in ('moderator','manager','admin','owner')
              or pr.posts_count >= 5 or pr.reputation >= 100
          ))
        )
        and not exists (
          select 1 from unnest(b.excluded_paths) excluded
          where v_path = excluded or v_path like excluded || '/%'
        )
        and not exists (
          select 1 from public.billboard_dismissals d
          where d.billboard_id = b.id and d.viewer_key = v.viewer_key
        )
        -- A verified unit already shown in this page session must not return
        -- in a sibling placement. This is deliberately scoped to the page key,
        -- not to every page the viewer has ever visited.
        and (
          v_page_key = '' or not exists (
            select 1 from public.billboard_events e
            where e.billboard_id = b.id and e.viewer_key = v.viewer_key
              and e.page_key = v_page_key and e.kind = 'impression'
              and e.created_at >= v_at - interval '24 hours'
          )
        )
        -- At most three active units per viewer/page session. Dismissed units
        -- leave the count so the next eligible billboard can replace them.
        and (
          v_page_key = '' or (
            select count(distinct e.billboard_id)
            from public.billboard_events e
            left join public.billboard_dismissals d
              on d.billboard_id = e.billboard_id and d.viewer_key = e.viewer_key
            where e.viewer_key = v.viewer_key and e.page_key = v_page_key
              and e.kind = 'impression' and e.created_at >= v_at - interval '24 hours'
              and d.billboard_id is null
          ) < 3
        )
        and not exists (
          select 1 from public.billboard_events e
          where e.billboard_id = b.id and e.viewer_key = v.viewer_key
            and e.kind = 'impression' and e.created_at > v_at - interval '24 hours'
          group by e.billboard_id, e.viewer_key
          having count(*) >= b.freq_cap_daily
        )
    ), chosen as (
      select c.* from candidates c
      where c.tag_match
         or (cardinality(c.target_tags) = 0 and not exists (
           select 1 from candidates targeted
           where targeted.placement = c.placement and targeted.tag_match
         ))
    ), ranked as (
      select c.*,
        power(greatest(random(), 0.000001), 1.0 / c.priority_weight) as rotation_key
      from chosen c
    )
    select r.id, r.placement, r.template, r.body_markdown, r.body_html,
           r.image_url, r.image_alt, r.cta_label, r.cta_url, r.badge_label,
           r.accent_color, r.dismissible, r.priority_weight
    from ranked r
    order by r.rotation_key desc
    limit least(6, greatest(1, coalesce(p_limit, 1)));
end;
$$;
revoke all on function public.serve_billboards(text, text[], text, integer, text, text, timestamptz, text) from public;
grant execute on function public.serve_billboards(text, text[], text, integer, text, text, timestamptz, text)
  to anon, authenticated, service_role;

-- Record a verified impression, CTA click, or dismissal. Clients generate a
-- stable event key so retries are harmless. Clicks and dismissals are recorded
-- asynchronously; dismissal also writes the durable per-viewer suppression row.
drop function if exists public.record_billboard_event(uuid, text, text, uuid, integer, boolean);

create or replace function public.record_billboard_event(
  p_billboard_id uuid,
  p_kind text,
  p_viewer_token text default '',
  p_event_key uuid default null,
  p_dwell_ms integer default 0,
  p_viewable boolean default true,
  p_page_key text default ''
)
returns boolean
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_billboard public.billboards%rowtype;
  v_viewer_key text := bsdc.billboard_viewer_key(p_viewer_token);
  v_uid text := bsdc.current_uid();
  v_key uuid := coalesce(p_event_key, gen_random_uuid());
  v_page_key text := btrim(coalesce(p_page_key, ''));
begin
  if not bsdc.billboard_page_key_valid(v_page_key) then
    raise exception 'invalid billboard page key' using errcode = '22023';
  end if;
  if v_viewer_key is null then
    raise exception 'a valid viewer token or signed-in identity is required' using errcode = '22023';
  end if;
  if p_kind not in ('impression', 'click', 'dismiss') then
    raise exception 'invalid billboard event' using errcode = '22023';
  end if;
  if p_dwell_ms < 0 or p_dwell_ms > 3600000 then
    raise exception 'invalid billboard dwell' using errcode = '22023';
  end if;
  select * into v_billboard from public.billboards b where b.id = p_billboard_id;
  if not found or not v_billboard.is_published or v_billboard.approved_at is null
     or (v_billboard.starts_at is not null and v_billboard.starts_at > now())
     or (v_billboard.ends_at is not null and v_billboard.ends_at <= now()) then
    raise exception 'billboard is not active' using errcode = '22023';
  end if;
  if p_kind = 'impression' and (not p_viewable or p_dwell_ms < 1000) then
    raise exception 'impression was not viewport verified' using errcode = '22023';
  end if;
  if p_kind = 'dismiss' and not v_billboard.dismissible then
    raise exception 'billboard is not dismissible' using errcode = '22023';
  end if;

  insert into public.billboard_events
    (event_key, billboard_id, viewer_key, page_key, uid, kind, placement, dwell_ms, viewable)
  values
    (v_key, p_billboard_id, v_viewer_key, v_page_key, v_uid, p_kind, v_billboard.placement,
     p_dwell_ms, p_viewable)
  on conflict (billboard_id, viewer_key, kind, event_key) do nothing;

  if p_kind = 'dismiss' then
    insert into public.billboard_dismissals (billboard_id, viewer_key, uid)
    values (p_billboard_id, v_viewer_key, v_uid)
    on conflict (billboard_id, viewer_key) do nothing;
  end if;
  return true;
end;
$$;
revoke all on function public.record_billboard_event(uuid, text, text, uuid, integer, boolean, text) from public;
grant execute on function public.record_billboard_event(uuid, text, text, uuid, integer, boolean, text)
  to anon, authenticated, service_role;

-- Staff-only authoring and review. Editable fields are replaced as one validated
-- draft; publication and approval are deliberately separate operations.
create or replace function public.admin_billboard_list(p_limit integer default 100)
returns setof public.billboards
language plpgsql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
begin
  if not bsdc.billboard_can_manage() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return query
    select b.* from public.billboards b
    order by b.created_at desc
    limit least(200, greatest(1, coalesce(p_limit, 100)));
end;
$$;
revoke all on function public.admin_billboard_list(integer) from public;
grant execute on function public.admin_billboard_list(integer) to authenticated, service_role;

create or replace function public.admin_billboard_upsert(p_id uuid, p_data jsonb)
returns uuid
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_existing public.billboards%rowtype;
  v_name text := btrim(coalesce(p_data ->> 'internal_name', ''));
  v_placement text := coalesce(p_data ->> 'placement', '');
  v_template text := coalesce(p_data ->> 'template', 'plain');
  v_markdown text := coalesce(p_data ->> 'body_markdown', '');
  v_html text := coalesce(p_data ->> 'body_html', '');
  v_image text := btrim(coalesce(p_data ->> 'image_url', ''));
  v_alt text := coalesce(p_data ->> 'image_alt', '');
  v_cta_label text := coalesce(p_data ->> 'cta_label', '');
  v_cta_url text := btrim(coalesce(p_data ->> 'cta_url', ''));
  v_badge text := coalesce(p_data ->> 'badge_label', '');
  v_accent text := btrim(coalesce(p_data ->> 'accent_color', ''));
  v_display text := coalesce(p_data ->> 'display_to', 'all');
  v_audience text := coalesce(p_data ->> 'audience_segment', 'all');
  v_weight integer := coalesce((p_data ->> 'priority_weight')::integer, 5);
  v_cap integer := coalesce((p_data ->> 'freq_cap_daily')::integer, 3);
  v_dismissible boolean := coalesce((p_data ->> 'dismissible')::boolean, true);
  v_starts timestamptz;
  v_ends timestamptz;
  v_tags text[] := bsdc.billboard_json_array(p_data, 'target_tags');
  v_paths text[] := bsdc.billboard_json_array(p_data, 'excluded_paths');
  v_platforms text[] := bsdc.billboard_json_array(p_data, 'target_platforms');
  v_id uuid := coalesce(p_id, gen_random_uuid());
begin
  if not bsdc.billboard_can_manage() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_data is null or jsonb_typeof(p_data) <> 'object' then
    raise exception 'invalid billboard draft' using errcode = '22023';
  end if;
  if char_length(v_name) not between 1 and 120 then
    raise exception 'invalid internal name' using errcode = '22023';
  end if;
  if v_placement not in (
    'sidebar_left_1','sidebar_right_1','sidebar_right_2','feed_first','feed_second',
    'post_comments_top','post_footer','mobile_pull','mobile_popup','mobile_slide'
  ) or v_template not in ('plain','hero','inline') then
    raise exception 'invalid billboard placement or template' using errcode = '22023';
  end if;
  if char_length(v_markdown) > 10000 or char_length(v_html) > 20000
     or char_length(v_alt) > 200 or char_length(v_cta_label) > 40
     or char_length(v_cta_url) > 500 or char_length(v_badge) > 40
     or char_length(v_image) > 500 then
    raise exception 'billboard field is too long' using errcode = '22023';
  end if;
  -- Markdown can contain raw HTML just like body_html. Reject executable or
  -- remote-fetch constructs in either field; clients additionally render only
  -- the explicit safe subset rather than trusting this denylist alone.
  if v_markdown ~* '<[[:space:]]*(script|iframe|object|embed|style|link|meta|form|input)([[:space:]/>]|$)|<[^>]*[[:space:]/]on[a-z]+[[:space:]]*=|javascript[[:space:]]*:|vbscript[[:space:]]*:|data[[:space:]]*:|srcdoc[[:space:]]*=|formaction[[:space:]]*=|http[[:space:]]*:|url[[:space:]]*\(|expression[[:space:]]*\(|@import|behavior[[:space:]]*:|-moz-binding'
     or v_html ~* '<[[:space:]]*(script|iframe|object|embed|style|link|meta|form|input)([[:space:]/>]|$)|<[^>]*[[:space:]/]on[a-z]+[[:space:]]*=|javascript[[:space:]]*:|vbscript[[:space:]]*:|data[[:space:]]*:|srcdoc[[:space:]]*=|formaction[[:space:]]*=|http[[:space:]]*:|url[[:space:]]*\(|expression[[:space:]]*\(|@import|behavior[[:space:]]*:|-moz-binding'
     or not bsdc.billboard_html_tags_allowed(v_markdown)
     or not bsdc.billboard_html_tags_allowed(v_html) then
    raise exception 'unsafe billboard markup' using errcode = '22023';
  end if;
  if v_badge not in ('', 'Sponsored', 'Announcement') then
    raise exception 'invalid billboard badge' using errcode = '22023';
  end if;
  if v_image <> '' and (
    strpos(v_image, chr(92)) > 0 or v_image ~ '[[:cntrl:]]' or
    v_image !~* '^https://[^[:space:]]+$' or char_length(v_image) > 500
  ) then
    raise exception 'invalid billboard image' using errcode = '22023';
  end if;
  if v_cta_url <> '' and (
    strpos(v_cta_url, chr(92)) > 0 or v_cta_url ~ '[[:cntrl:]]' or not (
      v_cta_url ~* '^https://[^[:space:]]+$' or
      (v_cta_url ~ '^/' and v_cta_url !~ '^//')
    )
  ) then
    raise exception 'invalid billboard destination' using errcode = '22023';
  end if;
  if v_accent <> '' and v_accent !~ '^#[0-9a-fA-F]{6}$' then
    raise exception 'invalid billboard accent' using errcode = '22023';
  end if;
  if v_display not in ('all','member','guest')
     or v_audience not in ('all','new','lurker','trusted')
     or v_weight not between 1 and 10 or v_cap not between 1 and 20 then
    raise exception 'invalid billboard targeting or frequency' using errcode = '22023';
  end if;
  if cardinality(v_platforms) = 0 or not (v_platforms <@ array['web','android']::text[]) then
    raise exception 'invalid billboard platforms' using errcode = '22023';
  end if;
  if exists (
    select 1 from unnest(v_paths) path
    where path !~ '^/' or path ~ '[\\\\[:cntrl:]]' or path like '%..%'
  ) then
    raise exception 'invalid billboard exclusion path' using errcode = '22023';
  end if;
  begin
    v_starts := nullif(p_data ->> 'starts_at', '')::timestamptz;
    v_ends := nullif(p_data ->> 'ends_at', '')::timestamptz;
  exception when others then
    raise exception 'invalid billboard schedule' using errcode = '22023';
  end;
  if v_ends is not null and v_starts is not null and v_ends <= v_starts then
    raise exception 'billboard end must follow start' using errcode = '22023';
  end if;

  if p_id is not null then
    select * into v_existing from public.billboards b where b.id = p_id;
    if not found then
      raise exception 'billboard not found' using errcode = '22023';
    end if;
  end if;

  insert into public.billboards (
    id, internal_name, placement, template, body_markdown, body_html, image_url,
    image_alt, cta_label, cta_url, badge_label, accent_color, display_to,
    target_tags, audience_segment, target_platforms, excluded_paths, priority_weight,
    freq_cap_daily, starts_at, ends_at, dismissible, created_by
  ) values (
    v_id, v_name, v_placement, v_template, v_markdown, v_html, v_image, v_alt,
    v_cta_label, v_cta_url, v_badge, v_accent, v_display, v_tags, v_audience,
    v_platforms, v_paths, v_weight, v_cap, v_starts, v_ends, v_dismissible,
    bsdc.current_uid()
  )
  on conflict (id) do update set
    internal_name = excluded.internal_name,
    placement = excluded.placement,
    template = excluded.template,
    body_markdown = excluded.body_markdown,
    body_html = excluded.body_html,
    image_url = excluded.image_url,
    image_alt = excluded.image_alt,
    cta_label = excluded.cta_label,
    cta_url = excluded.cta_url,
    badge_label = excluded.badge_label,
    accent_color = excluded.accent_color,
    display_to = excluded.display_to,
    target_tags = excluded.target_tags,
    audience_segment = excluded.audience_segment,
    target_platforms = excluded.target_platforms,
    excluded_paths = excluded.excluded_paths,
    priority_weight = excluded.priority_weight,
    freq_cap_daily = excluded.freq_cap_daily,
    starts_at = excluded.starts_at,
    ends_at = excluded.ends_at,
    dismissible = excluded.dismissible,
    -- Content changes create a new draft; they never silently alter an
    -- already-approved live billboard without another staff review.
    is_published = false,
    approved_at = null,
    approved_by = null,
    updated_at = now();
  return v_id;
end;
$$;
revoke all on function public.admin_billboard_upsert(uuid, jsonb) from public;
grant execute on function public.admin_billboard_upsert(uuid, jsonb) to authenticated, service_role;

create or replace function public.admin_billboard_review(
  p_id uuid,
  p_approved boolean,
  p_published boolean
)
returns boolean
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
begin
  if not bsdc.billboard_can_manage() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_published and not p_approved then
    raise exception 'approval is required before publishing' using errcode = '22023';
  end if;
  update public.billboards b set
    is_published = coalesce(p_published, false),
    approved_at = case when coalesce(p_approved, false) then now() else null end,
    approved_by = case when coalesce(p_approved, false) then bsdc.current_uid() else null end,
    updated_at = now()
  where b.id = p_id;
  if not found then
    raise exception 'billboard not found' using errcode = '22023';
  end if;
  return true;
end;
$$;
revoke all on function public.admin_billboard_review(uuid, boolean, boolean) from public;
grant execute on function public.admin_billboard_review(uuid, boolean, boolean)
  to authenticated, service_role;

create or replace function public.admin_billboard_delete(p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
begin
  if not bsdc.billboard_can_manage() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  delete from public.billboards b where b.id = p_id;
  if not found then
    raise exception 'billboard not found' using errcode = '22023';
  end if;
  return true;
end;
$$;
revoke all on function public.admin_billboard_delete(uuid) from public;
grant execute on function public.admin_billboard_delete(uuid) to authenticated, service_role;

create or replace function public.admin_billboard_metrics()
returns table (
  id uuid,
  internal_name text,
  status text,
  impressions bigint,
  clicks bigint,
  dismissals bigint,
  ctr numeric
)
language plpgsql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
begin
  if not bsdc.billboard_can_manage() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return query
    with metrics as (
      select b.id, b.internal_name, b.is_published, b.approved_at, b.starts_at, b.ends_at,
        count(e.id) filter (where e.kind = 'impression') as impression_count,
        count(e.id) filter (where e.kind = 'click') as click_count,
        count(e.id) filter (where e.kind = 'dismiss') as dismiss_count
      from public.billboards b
      left join public.billboard_events e on e.billboard_id = b.id
      group by b.id
    )
    select m.id, m.internal_name,
      case
        when not m.is_published or m.approved_at is null then 'draft'
        when m.starts_at is not null and m.starts_at > now() then 'scheduled'
        when m.ends_at is not null and m.ends_at <= now() then 'expired'
        else 'active'
      end as status,
      m.impression_count, m.click_count, m.dismiss_count,
      case when m.impression_count = 0 then 0
           else round((m.click_count::numeric / m.impression_count) * 100, 2)
      end as ctr
    from metrics m
    order by m.id;
end;
$$;
revoke all on function public.admin_billboard_metrics() from public;
grant execute on function public.admin_billboard_metrics() to authenticated, service_role;
