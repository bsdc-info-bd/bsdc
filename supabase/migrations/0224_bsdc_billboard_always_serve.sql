-- Billboards and ads are part of the page: delivery is stable and nothing is
-- dismissable.
--
-- 1. serve_billboards re-serves units already verified in the current page
--    session, so client poll refetches are idempotent and billboards no longer
--    disappear mid-page once their first impression is recorded.
-- 2. Legacy per-viewer dismissal rows no longer suppress delivery, the event
--    RPC rejects dismissal events outright, and stored dismissals are cleared:
--    a reader who hid a unit under the old policy sees every unit again.
-- 3. The fresh-unit page budget still caps a session at three units and the
--    per-viewer daily frequency cap still applies to every delivery.

drop function if exists public.serve_billboards(text, text[], text, integer, text, text, timestamptz, text);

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
        -- Billboards are part of the page: nothing is dismissable, so legacy
        -- dismissal rows never suppress delivery. A unit already verified in
        -- this page session is served again, which keeps poll refetches
        -- idempotent and live slots stable; fresh units join only while the
        -- session still has page budget.
        and (
          v_page_key = ''
          or exists (
            select 1 from public.billboard_events e
            where e.billboard_id = b.id and e.viewer_key = v.viewer_key
              and e.page_key = v_page_key and e.kind = 'impression'
              and e.created_at >= v_at - interval '24 hours'
          )
          or (
            select count(distinct e.billboard_id)
            from public.billboard_events e
            where e.viewer_key = v.viewer_key and e.page_key = v_page_key
              and e.kind = 'impression' and e.created_at >= v_at - interval '24 hours'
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

drop function if exists public.record_billboard_event(uuid, text, text, uuid, integer, boolean, text);

-- Record a verified impression or CTA click. Clients generate a stable event
-- key so retries are harmless and clicks are recorded asynchronously.
-- Billboards are part of the page: dismissal events are rejected outright.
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
  if p_kind = 'dismiss' then
    raise exception 'billboards are part of the page and cannot be dismissed' using errcode = '22023';
  end if;

  insert into public.billboard_events
    (event_key, billboard_id, viewer_key, page_key, uid, kind, placement, dwell_ms, viewable)
  values
    (v_key, p_billboard_id, v_viewer_key, v_page_key, v_uid, p_kind, v_billboard.placement,
     p_dwell_ms, p_viewable)
  on conflict (billboard_id, viewer_key, kind, event_key) do nothing;

  return true;
end;
$$;
revoke all on function public.record_billboard_event(uuid, text, text, uuid, integer, boolean, text) from public;
grant execute on function public.record_billboard_event(uuid, text, text, uuid, integer, boolean, text)
  to anon, authenticated, service_role;

-- Legacy suppression rows are cleared once: every unit is deliverable again to
-- every viewer under the non-removable policy.
delete from public.billboard_dismissals;
