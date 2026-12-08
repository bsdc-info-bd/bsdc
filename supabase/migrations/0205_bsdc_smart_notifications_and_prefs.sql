-- 0205: BSDC Smart Notifications, Quiet Hours & Expanded Private Realtime Auth
-- (Response 4 — Strictly BSDC-only; does NOT touch undal/ or 0154..0203.)
--
-- Summary:
--   1. Adds Quiet Hours, urgent bypass flags, and notification digest mode
--      columns on `public.profiles` with strict CHECK constraints.
--   2. Adds `bsdc.is_in_quiet_hours()` (handles overnight wraparound like
--      22:00 -> 07:00, same-day windows like 13:00 -> 15:00, and safe IANA
--      timezone validation with `Asia/Dhaka` fallback).
--   3. Adds `bsdc.notification_should_push()` respecting Quiet Hours while
--      allowing urgent order alarms (`alarm=new` / vendor order notifications)
--      and security/moderation alerts when their bypass switches are enabled.
--   4. Updates `public.push_pending_devices()` and `public.fcm_pending_devices()`
--      (preserving exact 3-arg signatures & return types) to honor Quiet Hours.
--   5. Adds authenticated RPCs `public.my_quiet_hours()` and
--      `public.update_quiet_hours(...)` (mirrors JSONB keys into
--      `profiles.notifications` for backwards compatibility).
--   6. Expands `bsdc.can_access_realtime_topic()` (SEC-08) to authorize private
--      channels for `notifications:<uid>[:*]`, `mk-orders:<uid>`,
--      `mk-vendor-orders:<uid>`, `mk-addresses:<uid>`, `mk-my-orders:<uid>`,
--      and `feed:global`.

-- ---------------------------------------------------------------------------
-- 1. Quiet Hours & digest preference columns on public.profiles
-- ---------------------------------------------------------------------------

alter table public.profiles
  add column if not exists quiet_hours_enabled boolean not null default false,
  add column if not exists quiet_hours_start text not null default '22:00',
  add column if not exists quiet_hours_end text not null default '07:00',
  add column if not exists quiet_hours_tz text not null default 'Asia/Dhaka',
  add column if not exists bypass_order_alarm boolean not null default true,
  add column if not exists bypass_security boolean not null default true,
  add column if not exists notification_digest_mode text not null default 'instant';

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'profiles_quiet_hours_start_fmt'
       and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_quiet_hours_start_fmt
      check (quiet_hours_start ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');
  end if;

  if not exists (
    select 1 from pg_constraint
     where conname = 'profiles_quiet_hours_end_fmt'
       and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_quiet_hours_end_fmt
      check (quiet_hours_end ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');
  end if;

  if not exists (
    select 1 from pg_constraint
     where conname = 'profiles_quiet_hours_tz_len'
       and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_quiet_hours_tz_len
      check (char_length(quiet_hours_tz) between 2 and 64);
  end if;

  if not exists (
    select 1 from pg_constraint
     where conname = 'profiles_notification_digest_mode_chk'
       and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_notification_digest_mode_chk
      check (notification_digest_mode in ('instant', 'hourly', 'daily', 'weekly', 'off'));
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Quiet Hours evaluation & urgent bypass helpers
-- ---------------------------------------------------------------------------

create or replace function bsdc.safe_timezone_name(p_tz text)
returns text
language plpgsql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_clean text := btrim(coalesce(p_tz, ''));
begin
  if v_clean = '' or char_length(v_clean) > 64 then
    return 'Asia/Dhaka';
  end if;
  if exists (select 1 from pg_timezone_names where name = v_clean) then
    return v_clean;
  end if;
  return 'Asia/Dhaka';
end;
$$;

revoke all on function bsdc.safe_timezone_name(text) from public;
grant execute on function bsdc.safe_timezone_name(text) to authenticated, service_role;

create or replace function bsdc.is_in_quiet_hours(
  p_enabled boolean,
  p_start   text,
  p_end     text,
  p_tz      text,
  p_at      timestamptz default now()
)
returns boolean
language plpgsql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_tz         text;
  v_local_time time;
  v_start_time time;
  v_end_time   time;
begin
  if not coalesce(p_enabled, false) then
    return false;
  end if;

  if p_start is null or p_end is null
     or p_start !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
     or p_end   !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
    return false;
  end if;

  v_start_time := p_start::time;
  v_end_time   := p_end::time;

  -- Identical start & end disables window rather than muting 24/7 by accident.
  if v_start_time = v_end_time then
    return false;
  end if;

  v_tz := bsdc.safe_timezone_name(p_tz);
  v_local_time := (coalesce(p_at, now()) at time zone v_tz)::time;

  if v_start_time < v_end_time then
    -- Same-day window (e.g. 13:00 -> 15:00)
    return v_local_time >= v_start_time and v_local_time < v_end_time;
  else
    -- Overnight wraparound window (e.g. 22:00 -> 07:00)
    return v_local_time >= v_start_time or v_local_time < v_end_time;
  end if;
end;
$$;

revoke all on function bsdc.is_in_quiet_hours(boolean, text, text, text, timestamptz) from public;
grant execute on function bsdc.is_in_quiet_hours(boolean, text, text, text, timestamptz)
  to authenticated, service_role;

create or replace function bsdc.notification_should_push(
  p_uid        text,
  p_kind       text,
  p_target_url text,
  p_at         timestamptz default now()
)
returns boolean
language plpgsql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_profile       record;
  v_url           text := coalesce(p_target_url, '');
  v_kind          text := lower(coalesce(p_kind, ''));
  v_is_order_ring boolean;
  v_is_security   boolean;
begin
  select
    quiet_hours_enabled,
    quiet_hours_start,
    quiet_hours_end,
    quiet_hours_tz,
    bypass_order_alarm,
    bypass_security,
    notification_digest_mode
  into v_profile
  from public.profiles
  where uid = p_uid;

  if not found then
    return false;
  end if;

  v_is_order_ring :=
    v_url ~ '[?&]alarm=new(&|#|$)'
    or v_kind in ('order_alarm', 'mk_vendor_order', 'vendor_order_new');

  v_is_security :=
    v_kind in ('security', 'moderation', 'account_warning', 'system_alert', 'report')
    or v_url like '/u/moderation%'
    or v_url like '/settings/security%';

  -- Explicit digest 'off' still respects urgent security & vendor order alarms.
  if v_profile.notification_digest_mode = 'off' then
    if v_is_order_ring and coalesce(v_profile.bypass_order_alarm, true) then
      return true;
    end if;
    if v_is_security and coalesce(v_profile.bypass_security, true) then
      return true;
    end if;
    return false;
  end if;

  if not bsdc.is_in_quiet_hours(
    v_profile.quiet_hours_enabled,
    v_profile.quiet_hours_start,
    v_profile.quiet_hours_end,
    v_profile.quiet_hours_tz,
    p_at
  ) then
    return true;
  end if;

  if v_is_order_ring and coalesce(v_profile.bypass_order_alarm, true) then
    return true;
  end if;

  if v_is_security and coalesce(v_profile.bypass_security, true) then
    return true;
  end if;

  return false;
end;
$$;

revoke all on function bsdc.notification_should_push(text, text, text, timestamptz) from public;
grant execute on function bsdc.notification_should_push(text, text, text, timestamptz)
  to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. Authenticated RPCs for Quiet Hours & digest mode (Web + Android parity)
-- ---------------------------------------------------------------------------

create or replace function public.my_quiet_hours()
returns table (
  quiet_hours_enabled      boolean,
  quiet_hours_start        text,
  quiet_hours_end          text,
  quiet_hours_tz           text,
  bypass_order_alarm       boolean,
  bypass_security          boolean,
  notification_digest_mode text
)
language plpgsql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_uid text := bsdc.current_uid();
begin
  if v_uid is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  return query
    select
      p.quiet_hours_enabled,
      p.quiet_hours_start,
      p.quiet_hours_end,
      p.quiet_hours_tz,
      p.bypass_order_alarm,
      p.bypass_security,
      p.notification_digest_mode
    from public.profiles p
    where p.uid = v_uid;
end;
$$;

revoke all on function public.my_quiet_hours() from public;
grant execute on function public.my_quiet_hours() to authenticated;

create or replace function public.update_quiet_hours(
  p_enabled            boolean default null,
  p_start              text default null,
  p_end                text default null,
  p_tz                 text default null,
  p_bypass_order_alarm boolean default null,
  p_bypass_security    boolean default null,
  p_digest_mode        text default null
)
returns table (
  quiet_hours_enabled      boolean,
  quiet_hours_start        text,
  quiet_hours_end          text,
  quiet_hours_tz           text,
  bypass_order_alarm       boolean,
  bypass_security          boolean,
  notification_digest_mode text
)
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_uid    text := bsdc.current_uid();
  v_start  text := nullif(btrim(coalesce(p_start, '')), '');
  v_end    text := nullif(btrim(coalesce(p_end, '')), '');
  v_tz     text := nullif(btrim(coalesce(p_tz, '')), '');
  v_digest text := nullif(lower(btrim(coalesce(p_digest_mode, ''))), '');
begin
  if v_uid is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  if v_start is not null and v_start !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
    raise exception 'quiet_hours/invalid-start' using errcode = '22023';
  end if;

  if v_end is not null and v_end !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
    raise exception 'quiet_hours/invalid-end' using errcode = '22023';
  end if;

  if v_tz is not null then
    if not exists (select 1 from pg_timezone_names where name = v_tz) then
      raise exception 'quiet_hours/invalid-timezone' using errcode = '22023';
    end if;
  end if;

  if v_digest is not null
     and v_digest not in ('instant', 'hourly', 'daily', 'weekly', 'off') then
    raise exception 'quiet_hours/invalid-digest-mode' using errcode = '22023';
  end if;

  return query
    update public.profiles p
       set quiet_hours_enabled      = coalesce(p_enabled, p.quiet_hours_enabled),
           quiet_hours_start        = coalesce(v_start, p.quiet_hours_start),
           quiet_hours_end          = coalesce(v_end, p.quiet_hours_end),
           quiet_hours_tz           = coalesce(v_tz, p.quiet_hours_tz),
           bypass_order_alarm       = coalesce(p_bypass_order_alarm, p.bypass_order_alarm),
           bypass_security          = coalesce(p_bypass_security, p.bypass_security),
           notification_digest_mode = coalesce(v_digest, p.notification_digest_mode),
           notifications            = coalesce(p.notifications, '{}'::jsonb) || jsonb_build_object(
             'quiet_hours_enabled', coalesce(p_enabled, p.quiet_hours_enabled),
             'quiet_hours_start', coalesce(v_start, p.quiet_hours_start),
             'quiet_hours_end', coalesce(v_end, p.quiet_hours_end),
             'quiet_hours_tz', coalesce(v_tz, p.quiet_hours_tz),
             'bypass_order_alarm', coalesce(p_bypass_order_alarm, p.bypass_order_alarm),
             'bypass_security', coalesce(p_bypass_security, p.bypass_security),
             'notification_digest_mode', coalesce(v_digest, p.notification_digest_mode)
           )
     where p.uid = v_uid
    returning
      p.quiet_hours_enabled,
      p.quiet_hours_start,
      p.quiet_hours_end,
      p.quiet_hours_tz,
      p.bypass_order_alarm,
      p.bypass_security,
      p.notification_digest_mode;
end;
$$;

revoke all on function public.update_quiet_hours(boolean, text, text, text, boolean, boolean, text)
  from public;
grant execute on function public.update_quiet_hours(boolean, text, text, text, boolean, boolean, text)
  to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Server-side Quiet Hours gating in Web Push & FCM pending dispatch RPCs
-- ---------------------------------------------------------------------------

create or replace function public.push_pending_devices(
  p_secret         text,
  p_limit          integer default 200,
  p_lookback_hours integer default 72
)
returns table (
  notification_id uuid,
  uid             text,
  endpoint        text,
  p256dh          text,
  auth            text,
  language        text,
  kind            text,
  body            text,
  actor_name      text,
  actor_avatar    text,
  url             text,
  post_id         uuid,
  conversation_id uuid,
  created_at      timestamptz
)
language plpgsql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_lookback integer := greatest(1, least(coalesce(p_lookback_hours, 72), 24 * 14));
  v_limit    integer := greatest(1, least(coalesce(p_limit, 200), 500));
begin
  if not bsdc.push_secret_matches(p_secret) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  return query
    select
      n.id,
      n.uid,
      s.endpoint,
      s.p256dh,
      s.auth,
      s.language,
      n.kind::text,
      left(coalesce(n.body, ''), 280),
      coalesce(actor.display_name, ''),
      coalesce(actor.avatar_url, ''),
      case
        when nullif(n.target_url, '') is not null and n.target_url ~ '^/[^/\\]'
          then n.target_url
        when n.kind = 'follow' and actor.username is not null
          then '/@' || actor.username
        else bsdc.notification_target(n.kind, n.post_id, n.conversation_id, post.slug)
      end,
      n.post_id,
      n.conversation_id,
      n.created_at
    from public.notifications n
    join public.push_subscriptions s
      on s.uid = n.uid
     and s.dead_at is null
    left join public.profiles actor on actor.uid = n.actor_uid
    left join public.posts post on post.id = n.post_id
    join public.profiles recipient on recipient.uid = n.uid
   where n.pushed_at is null
     and recipient.status = 'active'
     and n.created_at > now() - make_interval(hours => v_lookback)
     and n.created_at <= now()
     and bsdc.notification_should_push(n.uid, n.kind::text, n.target_url, now())
     and not exists (
       select 1
         from bsdc.push_device_deliveries d
        where d.notification_id = n.id
          and d.endpoint = s.endpoint
     )
   order by n.created_at asc, s.endpoint asc
   limit v_limit;
end;
$$;

revoke all on function public.push_pending_devices(text, integer, integer) from public;
grant execute on function public.push_pending_devices(text, integer, integer) to anon, authenticated;

create or replace function public.fcm_pending_devices(
  p_secret         text,
  p_limit          integer default 200,
  p_lookback_hours integer default 72
)
returns table (
  notification_id uuid,
  uid             text,
  token           text,
  platform        text,
  language        text,
  kind            text,
  body            text,
  actor_name      text,
  actor_avatar    text,
  url             text,
  post_id         uuid,
  conversation_id uuid,
  created_at      timestamptz
)
language plpgsql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_lookback integer := greatest(1, least(coalesce(p_lookback_hours, 72), 24 * 14));
  v_limit    integer := greatest(1, least(coalesce(p_limit, 200), 500));
begin
  if not bsdc.push_secret_matches(p_secret) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  return query
    select
      n.id,
      n.uid,
      t.token,
      t.platform,
      t.language,
      n.kind::text,
      left(coalesce(n.body, ''), 280),
      coalesce(actor.display_name, ''),
      coalesce(actor.avatar_url, ''),
      case
        when nullif(n.target_url, '') is not null and n.target_url ~ '^/[^/\\]'
          then n.target_url
        when n.kind = 'follow' and actor.username is not null
          then '/@' || actor.username
        else bsdc.notification_target(n.kind, n.post_id, n.conversation_id, post.slug)
      end,
      n.post_id,
      n.conversation_id,
      n.created_at
    from public.notifications n
    join public.fcm_tokens t
      on t.uid = n.uid
     and t.dead_at is null
    left join public.profiles actor on actor.uid = n.actor_uid
    left join public.posts post on post.id = n.post_id
    join public.profiles recipient on recipient.uid = n.uid
   where n.fcm_pushed_at is null
     and recipient.status = 'active'
     and n.created_at > now() - make_interval(hours => v_lookback)
     and n.created_at <= now()
     and bsdc.notification_should_push(n.uid, n.kind::text, n.target_url, now())
     and not exists (
       select 1
         from bsdc.fcm_device_deliveries d
        where d.notification_id = n.id
          and d.token_hash = t.token_hash
     )
   order by n.created_at asc, t.token_hash asc
   limit v_limit;
end;
$$;

revoke all on function public.fcm_pending_devices(text, integer, integer) from public;
grant execute on function public.fcm_pending_devices(text, integer, integer) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. Expand private Supabase Realtime channel authorization (SEC-08 cutover)
-- ---------------------------------------------------------------------------

create or replace function bsdc.can_access_realtime_topic(p_topic text)
returns boolean
language plpgsql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_uid   text := bsdc.current_uid();
  v_raw   text;
  v_cid   uuid;
begin
  if v_uid is null or p_topic is null then
    return false;
  end if;

  -- Direct / group conversation channels (and recovery aliases)
  if p_topic ~ '^(conversation|messenger):[0-9a-fA-F-]{36}(:recovery:[a-zA-Z0-9_-]+:[0-9]+)?$' then
    v_raw := substring(p_topic from '^(?:conversation|messenger):([0-9a-fA-F-]{36})');
    begin
      v_cid := v_raw::uuid;
    exception
      when invalid_text_representation then
        return false;
    end;
    return exists (
      select 1
        from public.conversation_members cm
       where cm.conversation_id = v_cid
         and cm.uid = v_uid
         and cm.left_at is null
    );
  end if;

  -- Strictly owner-scoped user, inbox, notification & marketplace order streams
  if p_topic ~ '^user:' then
    return p_topic = ('user:' || v_uid);
  end if;

  if p_topic ~ '^inbox:' then
    return p_topic = ('inbox:' || v_uid)
        or left(p_topic, char_length('inbox:' || v_uid || ':')) = ('inbox:' || v_uid || ':');
  end if;

  if p_topic ~ '^notifications:' then
    return p_topic = ('notifications:' || v_uid)
        or left(p_topic, char_length('notifications:' || v_uid || ':')) = ('notifications:' || v_uid || ':');
  end if;

  if p_topic ~ '^mk-(addresses|my-orders|vendor-orders|orders):' then
    return p_topic in (
      'mk-addresses:' || v_uid,
      'mk-my-orders:' || v_uid,
      'mk-vendor-orders:' || v_uid,
      'mk-orders:' || v_uid
    );
  end if;

  -- Authenticated public feed broadcast counters (read/subscribe for signed-in members)
  if p_topic = 'feed:global' then
    return true;
  end if;

  return false;
end;
$$;

revoke all on function bsdc.can_access_realtime_topic(text) from public;
grant execute on function bsdc.can_access_realtime_topic(text) to authenticated, service_role;
