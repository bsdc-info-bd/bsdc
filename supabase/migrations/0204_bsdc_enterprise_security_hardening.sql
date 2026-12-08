-- =============================================================================
-- 0204_bsdc_enterprise_security_hardening.sql
--
-- Response 2 — Enterprise zero-trust security hardening for BSDC core:
--   * SEC-01 / SEC-20: Strict Web Push service host allowlist + anti-hijack guard
--                      on `register_push_subscription`.
--   * SEC-02: `record_media_asset` validates `thumb_url` on ImgBB, enforces
--             `bsdc.is_staff()` for `ad-creative`, validates `delete_token` host/shape,
--             and blocks reusing another member's `delete_token`.
--   * SEC-03: Upgrades `bsdc.push_secret_matches` from MD5 to SHA-256 and splits
--             privileged secret scopes (`flush_secret`, `media_purge_secret`,
--             `staff_bootstrap_secret`) with safe rotation fallback ONLY when a
--             dedicated row has not yet been inserted into `bsdc.push_settings`.
--   * SEC-08: Guarded RLS policies on `realtime.messages` for private messenger
--             channels (`room:<conversation_uuid>`).
--   * SEC-13: Single batched `public.record_vitals_batch(jsonb, jsonb)` replacing
--             30-RPC per-request fanout in `/api/vitals`.
--   * SEC-15: `public.clear_my_push_devices()` for real "Sign out everywhere" +
--             Firebase issuer project helper `bsdc.jwt_project_id()`.
--   * SEC-18: Double-submit idempotency (`posts.client_id` read from `p_post->>'client_id'`)
--             preserving the exact 7-argument `public.save_post` signature.
--
-- Strictly isolated from `undal/` (migrations 0154..0203 untouched).
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. SHA-256 secret verification & least-privilege secret separation (SEC-03)
-- ---------------------------------------------------------------------------

create or replace function bsdc.named_secret_matches(
  p_name                 text,
  p_secret               text,
  p_allow_flush_fallback boolean default false
)
returns boolean
language plpgsql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_expected text;
  v_candidate text := coalesce(p_secret, '');
begin
  if char_length(v_candidate) < 32 or char_length(v_candidate) > 512 then
    return false;
  end if;

  select s.value
    into v_expected
    from bsdc.push_settings s
   where s.name = p_name
     and char_length(s.value) >= 32;

  -- Once a dedicated secret row exists, the legacy `flush_secret` is STRICTLY
  -- rejected for that scope. Fallback applies only prior to initial rotation.
  if v_expected is null and p_allow_flush_fallback then
    select s.value
      into v_expected
      from bsdc.push_settings s
     where s.name = 'flush_secret'
       and char_length(s.value) >= 32;
  end if;

  if v_expected is null then
    return false;
  end if;

  return digest(convert_to(v_expected, 'utf8'), 'sha256')
       = digest(convert_to(v_candidate, 'utf8'), 'sha256');
end;
$$;

revoke all on function bsdc.named_secret_matches(text, text, boolean) from public;

create or replace function bsdc.push_secret_matches(p_secret text)
returns boolean
language sql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
  select bsdc.named_secret_matches('flush_secret', p_secret, false);
$$;

revoke all on function bsdc.push_secret_matches(text) from public;

create or replace function bsdc.media_purge_secret_matches(p_secret text)
returns boolean
language sql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
  select bsdc.named_secret_matches('media_purge_secret', p_secret, true);
$$;

revoke all on function bsdc.media_purge_secret_matches(text) from public;

create or replace function bsdc.staff_bootstrap_secret_matches(p_secret text)
returns boolean
language sql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
  select bsdc.named_secret_matches('staff_bootstrap_secret', p_secret, true);
$$;

revoke all on function bsdc.staff_bootstrap_secret_matches(text) from public;

-- Re-bind `bootstrap_staff_identity` to `staff_bootstrap_secret`.
create or replace function public.bootstrap_staff_identity(
  p_secret       text,
  p_uid          text,
  p_display_name text,
  p_role         text,
  p_email        text default ''
)
returns public.profiles
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_row public.profiles;
begin
  if not bsdc.staff_bootstrap_secret_matches(p_secret) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if p_uid is null or length(btrim(p_uid)) < 8 or length(btrim(p_uid)) > 128 then
    raise exception 'a uid is required' using errcode = '22023';
  end if;

  if lower(coalesce(p_role, '')) not in ('moderator', 'manager', 'admin', 'owner') then
    raise exception 'that is not a staff role' using errcode = '22023';
  end if;

  select * into v_row from public.profiles p where p.uid = btrim(p_uid);

  if found then
    return v_row;
  end if;

  insert into public.profiles (uid, display_name, role, status, language, onboarding_complete)
  values (
    btrim(p_uid),
    left(coalesce(nullif(btrim(p_display_name), ''), nullif(split_part(btrim(p_email), '@', 1), ''), 'Staff'), 60),
    lower(p_role)::bsdc_role,
    'active',
    'bn',
    true
  )
  returning * into v_row;

  insert into public.audit_log (actor_uid, action, subject, metadata)
  values (
    null,
    'staff.bootstrapped',
    v_row.uid,
    jsonb_build_object('role', v_row.role, 'email', left(btrim(coalesce(p_email, '')), 160))
  );

  return v_row;
end;
$$;

revoke all on function public.bootstrap_staff_identity(text, text, text, text, text) from public;
grant execute on function public.bootstrap_staff_identity(text, text, text, text, text)
  to anon, authenticated;

-- Re-bind media purge RPCs to `media_purge_secret`.
create or replace function public.media_pending_purge(
  p_secret text,
  p_limit  integer default 100
)
returns table (
  id           uuid,
  owner_uid    text,
  provider     text,
  url          text,
  delete_token text,
  reason       text,
  expires_at   timestamptz,
  created_at   timestamptz
)
language plpgsql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_limit integer := greatest(1, least(coalesce(p_limit, 100), 1000));
begin
  if not bsdc.media_purge_secret_matches(p_secret) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  return query
  with candidate as (
    select
      a.id,
      a.owner_uid,
      a.provider::text as provider,
      a.url,
      a.delete_token,
      a.expires_at,
      a.created_at,
      case
        when a.expires_at is not null and a.expires_at <= now() then 'expired'
        else 'orphaned'
      end as reason,
      not exists (select 1 from bsdc.media_references r where r.asset_id = a.id)
        and not exists (select 1 from bsdc.media_references r2 where r2.url = a.url)
        as unmentioned
    from public.media_assets a
    where a.purged_at is null
      and a.purge_requested_at is null
      and a.delete_token <> ''
      and bsdc.media_host_of(a.url) = a.provider::text
  )
  select
    c.id, c.owner_uid, c.provider, c.url, c.delete_token, c.reason,
    c.expires_at, c.created_at
  from candidate c
  where (
    c.reason = 'expired'
    or (c.reason = 'orphaned' and c.unmentioned and now() - c.created_at > interval '1 day')
  )
  order by c.expires_at nulls last, c.created_at
  limit v_limit;
end;
$$;

revoke all on function public.media_pending_purge(text, integer) from public;
grant execute on function public.media_pending_purge(text, integer) to service_role;

create or replace function public.media_claim_purge(p_secret text, p_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_count integer;
begin
  if not bsdc.media_purge_secret_matches(p_secret) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  update public.media_assets a
     set purge_requested_at = now()
   where a.id = any(coalesce(p_ids, '{}'::uuid[]))
     and a.purged_at is null
     and a.purge_requested_at is null;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.media_claim_purge(text, uuid[]) from public;
grant execute on function public.media_claim_purge(text, uuid[]) to anon, authenticated;

create or replace function public.media_mark_purged(p_secret text, p_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_count integer;
begin
  if not bsdc.media_purge_secret_matches(p_secret) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  update public.media_assets a
     set purged_at = now(),
         purge_requested_at = coalesce(a.purge_requested_at, now())
   where a.id = any(coalesce(p_ids, '{}'::uuid[]))
     and a.purged_at is null;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.media_mark_purged(text, uuid[]) from public;
grant execute on function public.media_mark_purged(text, uuid[]) to anon, authenticated;

create or replace function public.media_release_purge(p_secret text, p_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_count integer;
begin
  if not bsdc.media_purge_secret_matches(p_secret) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  update public.media_assets a
     set purge_requested_at = null
   where a.id = any(coalesce(p_ids, '{}'::uuid[]))
     and a.purged_at is null
     and a.purge_requested_at is not null;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.media_release_purge(text, uuid[]) from public;
grant execute on function public.media_release_purge(text, uuid[]) to anon, authenticated;

create or replace function public.media_sweep_forgotten(p_secret text, p_days integer default 365)
returns integer
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_count integer;
  v_days  integer := greatest(30, least(coalesce(p_days, 365), 3650));
begin
  if not bsdc.media_purge_secret_matches(p_secret) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  delete from public.media_assets a
   where a.purged_at is not null
     and a.purged_at < now() - make_interval(days => v_days);

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.media_sweep_forgotten(text, integer) from public;
grant execute on function public.media_sweep_forgotten(text, integer) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Web Push endpoint host allowlist & anti-hijack guard (SEC-01 / SEC-20)
-- ---------------------------------------------------------------------------

create or replace function bsdc.is_allowed_push_endpoint(p_endpoint text)
returns boolean
language plpgsql
immutable
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_ep        text := btrim(coalesce(p_endpoint, ''));
  v_authority text;
  v_host      text;
  v_path      text;
begin
  if char_length(v_ep) < 20 or char_length(v_ep) > 2048 then
    return false;
  end if;
  -- HTTPS only; forbid whitespace, control chars, and backslashes.
  if v_ep !~ '^https://[^/\s\\]+/.+$' or v_ep ~ '[\x00-\x1f\x7f]' then
    return false;
  end if;

  v_authority := lower(substring(v_ep from '^https://([^/]+)/'));
  v_path := substring(v_ep from '^https://[^/]+(/.*)$');

  -- Forbid userinfo (`@`), explicit ports (`:`), IPv6 brackets, or trailing dot.
  if v_authority = ''
     or position('@' in v_authority) > 0
     or position(':' in v_authority) > 0
     or position('[' in v_authority) > 0
     or right(v_authority, 1) = '.'
     or char_length(coalesce(v_path, '')) < 2 then
    return false;
  end if;

  v_host := v_authority;

  -- Forbid raw IPv4 literals.
  if v_host ~ '^[0-9]+(\.[0-9]+){3}$' then
    return false;
  end if;

  -- Official browser Web Push service hostnames only.
  return v_host in (
           'fcm.googleapis.com',
           'android.googleapis.com',
           'updates.push.services.mozilla.com',
           'push.services.mozilla.com',
           'web.push.apple.com'
         )
      or v_host ~ '^[a-z0-9-]+\.push\.services\.mozilla\.com$'
      or v_host ~ '^[a-z0-9-]+(\.[a-z0-9-]+)?\.push\.apple\.com$'
      or v_host ~ '^[a-z0-9-]+\.notify\.windows\.com$';
end;
$$;

revoke all on function bsdc.is_allowed_push_endpoint(text) from public;
grant execute on function bsdc.is_allowed_push_endpoint(text) to authenticated, service_role;

create or replace function public.register_push_subscription(
  p_endpoint   text,
  p_p256dh     text default '',
  p_auth       text default '',
  p_user_agent text default '',
  p_language   text default 'bn'
)
returns void
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_uid      text := bsdc.current_uid();
  v_lang     text := case when lower(btrim(coalesce(p_language, 'bn'))) = 'en' then 'en' else 'bn' end;
  v_ep       text := btrim(coalesce(p_endpoint, ''));
  v_p256dh   text := left(btrim(coalesce(p_p256dh, '')), 512);
  v_auth     text := left(btrim(coalesce(p_auth, '')), 512);
  v_existing record;
begin
  if v_uid is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if not bsdc.is_allowed_push_endpoint(v_ep) then
    raise exception 'push endpoint host is not permitted' using errcode = '22023';
  end if;

  perform bsdc.ensure_push_profile(v_uid);

  -- Anti-hijack guard: if another active account already owns this live endpoint,
  -- require proof of possession of the browser's exact (p256dh, auth) key material
  -- (legitimate shared-device switch) rather than allowing blind endpoint takeover.
  select ps.uid, ps.dead_at, ps.p256dh, ps.auth
    into v_existing
    from public.push_subscriptions ps
   where ps.endpoint = v_ep
     for update;

  if found
     and v_existing.uid <> v_uid
     and v_existing.dead_at is null
     and not (
       char_length(v_p256dh) >= 20
       and char_length(v_auth) >= 12
       and v_existing.p256dh = v_p256dh
       and v_existing.auth = v_auth
     ) then
    raise exception 'push/endpoint-owned' using errcode = '42501';
  end if;

  insert into public.push_subscriptions (endpoint, uid, p256dh, auth, user_agent, language)
  values (
    v_ep,
    v_uid,
    v_p256dh,
    v_auth,
    left(coalesce(p_user_agent, ''), 400),
    v_lang
  )
  on conflict (endpoint) do update
    set uid            = excluded.uid,
        p256dh         = excluded.p256dh,
        auth           = excluded.auth,
        user_agent     = excluded.user_agent,
        language       = excluded.language,
        dead_at        = null,
        invalid_count  = 0,
        invalid_reason = '';

  -- Reset cursor on ownership transfer so a new user on a shared browser never
  -- inherits an old sequence watermark.
  insert into bsdc.push_content_cursors (endpoint, last_seq)
  values (
    v_ep,
    coalesce((select max(n.seq) from public.notifications n where n.uid = v_uid), 0)
  )
  on conflict (endpoint) do update
    set last_seq = case
      when v_existing.uid is not null and v_existing.uid <> v_uid
        then excluded.last_seq
      else bsdc.push_content_cursors.last_seq
    end;
end;
$$;

revoke all on function public.register_push_subscription(text, text, text, text, text) from public, anon;
grant execute on function public.register_push_subscription(text, text, text, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Hardened `record_media_asset` (SEC-02)
-- ---------------------------------------------------------------------------

create or replace function bsdc.is_valid_imgbb_delete_url(p_token text)
returns boolean
language plpgsql
immutable
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_tok       text := btrim(coalesce(p_token, ''));
  v_authority text;
begin
  if v_tok = '' then
    return true;
  end if;
  if char_length(v_tok) > 512 or v_tok ~ '[\x00-\x1f\x7f\s\\]' then
    return false;
  end if;
  if v_tok !~ '^https://[^/]+/.+$' then
    return false;
  end if;
  v_authority := lower(substring(v_tok from '^https://([^/]+)/'));
  if position('@' in v_authority) > 0 or position(':' in v_authority) > 0 then
    return false;
  end if;
  return v_authority in ('ibb.co', 'i.ibb.co', 'i.ibb.co.com');
end;
$$;

revoke all on function bsdc.is_valid_imgbb_delete_url(text) from public;

create or replace function public.record_media_asset(
  p_provider     text,
  p_kind         text,
  p_url          text,
  p_thumb_url    text default '',
  p_delete_token text default '',
  p_width        integer default null,
  p_height       integer default null,
  p_bytes        bigint default 0,
  p_mime_type    text default '',
  p_expires_at   timestamptz default null,
  p_purpose      text default 'other'
)
returns uuid
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_uid     text := bsdc.current_uid();
  v_id      uuid;
  v_url     text := btrim(coalesce(p_url, ''));
  v_thumb   text := btrim(coalesce(p_thumb_url, ''));
  v_del_tok text := btrim(coalesce(p_delete_token, ''));
  v_bytes   bigint := greatest(coalesce(p_bytes, 0), 0);
  v_purpose text := coalesce(nullif(btrim(coalesce(p_purpose, '')), ''), 'other');
begin
  if v_uid is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  if char_length(v_url) < 8 or char_length(v_url) > 2048 or v_url !~ '^https://' or v_url ~ '[\x00-\x1f\x7f\s\\]' then
    raise exception 'a picture has to be an https address' using errcode = '22023';
  end if;

  if p_provider is distinct from 'imgbb' then
    raise exception 'unknown media provider' using errcode = '22023';
  end if;

  if p_kind is distinct from 'image' then
    raise exception 'unknown media kind' using errcode = '22023';
  end if;

  if bsdc.media_host_of(v_url) <> 'imgbb' then
    raise exception 'a picture has to be hosted on imgbb' using errcode = '22023';
  end if;

  -- SEC-02: Validate thumb_url host on ImgBB when explicitly supplied.
  if v_thumb <> '' then
    if char_length(v_thumb) > 2048
       or v_thumb !~ '^https://'
       or v_thumb ~ '[\x00-\x1f\x7f\s\\]'
       or bsdc.media_host_of(v_thumb) <> 'imgbb' then
      raise exception 'thumbnail has to be hosted on imgbb over https' using errcode = '22023';
    end if;
  end if;

  -- SEC-02: Validate delete_token shape/host and forbid cross-user reuse.
  if v_del_tok <> '' then
    if not bsdc.is_valid_imgbb_delete_url(v_del_tok) then
      raise exception 'invalid media delete url' using errcode = '22023';
    end if;
    if exists (
      select 1
        from public.media_assets existing
       where existing.delete_token = v_del_tok
         and existing.owner_uid <> v_uid
    ) then
      raise exception 'media delete token belongs to another account' using errcode = '42501';
    end if;
  end if;

  if v_purpose not in (
    'avatar', 'cover', 'project-cover', 'project-image', 'post-image',
    'comment-image', 'chat-image', 'product-image', 'ad-creative', 'other'
  ) then
    raise exception 'unknown media purpose' using errcode = '22023';
  end if;

  -- SEC-02: Enforce staff-only `ad-creative` in SQL, not only in the edge proxy.
  if v_purpose = 'ad-creative' and not bsdc.is_staff() then
    raise exception 'staff authority required for ad creatives' using errcode = '42501';
  end if;

  if p_expires_at is not null
     and (p_expires_at <= now() or p_expires_at > now() + interval '400 days') then
    raise exception 'an expiry has to be in the future and inside a year'
      using errcode = '22023';
  end if;

  if (
    select count(*) from public.media_assets a
    where a.owner_uid = v_uid and a.purged_at is null
  ) >= 2000 then
    raise exception 'this account has reached its picture limit'
      using errcode = '54000';
  end if;

  insert into public.media_assets (
    owner_uid, provider, kind, url, thumb_url, delete_token,
    width, height, bytes, mime_type, expires_at, purpose
  )
  values (
    v_uid,
    p_provider::bsdc_media_provider,
    p_kind::bsdc_media_kind,
    v_url,
    coalesce(nullif(v_thumb, ''), v_url),
    v_del_tok,
    p_width,
    p_height,
    v_bytes,
    left(coalesce(p_mime_type, ''), 120),
    p_expires_at,
    v_purpose
  )
  returning id into v_id;

  return v_id;
end;
$$;

revoke all on function public.record_media_asset(
  text, text, text, text, text, integer, integer, bigint, text, timestamptz, text
) from public;
grant execute on function public.record_media_asset(
  text, text, text, text, text, integer, integer, bigint, text, timestamptz, text
) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Single batched vitals & client-error telemetry RPC (SEC-13)
-- ---------------------------------------------------------------------------

create or replace function public.record_vitals_batch(
  p_vitals jsonb default '[]'::jsonb,
  p_errors jsonb default '[]'::jsonb
)
returns integer
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_item     jsonb;
  v_recorded integer := 0;
begin
  if jsonb_typeof(coalesce(p_vitals, '[]'::jsonb)) = 'array' then
    for v_item in
      select value from jsonb_array_elements(p_vitals) limit 20
    loop
      if jsonb_typeof(v_item) = 'object'
         and coalesce(v_item ->> 'value', '') ~ '^[0-9]+(\.[0-9]+)?$' then
        perform public.record_vital(
          left(coalesce(v_item ->> 'route', '/'), 200),
          left(coalesce(v_item ->> 'metric', ''), 16),
          (v_item ->> 'value')::numeric,
          left(coalesce(v_item ->> 'device', 'mobile'), 16),
          left(coalesce(v_item ->> 'connection', ''), 32),
          left(coalesce(v_item ->> 'build', ''), 64),
          left(coalesce(v_item ->> 'app', 'main-site'), 32)
        );
        v_recorded := v_recorded + 1;
      end if;
    end loop;
  end if;

  if jsonb_typeof(coalesce(p_errors, '[]'::jsonb)) = 'array' then
    for v_item in
      select value from jsonb_array_elements(p_errors) limit 10
    loop
      if jsonb_typeof(v_item) = 'object'
         and coalesce(btrim(v_item ->> 'fingerprint'), '') <> '' then
        perform public.record_client_error(
          left(coalesce(v_item ->> 'fingerprint', ''), 120),
          left(coalesce(v_item ->> 'name', 'Error'), 120),
          left(coalesce(v_item ->> 'message', ''), 500),
          left(coalesce(v_item ->> 'route', '/'), 200),
          left(coalesce(v_item ->> 'build', ''), 64),
          left(coalesce(v_item ->> 'app', 'main-site'), 32)
        );
        v_recorded := v_recorded + 1;
      end if;
    end loop;
  end if;

  return v_recorded;
end;
$$;

revoke all on function public.record_vitals_batch(jsonb, jsonb) from public;
grant execute on function public.record_vitals_batch(jsonb, jsonb) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. Real "Sign out everywhere" device cleanup + Firebase issuer helper (SEC-15)
-- ---------------------------------------------------------------------------

create or replace function bsdc.jwt_project_id()
returns text
language sql
stable
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
  select nullif(
    substring(
      coalesce(current_setting('request.jwt.claims', true)::jsonb ->> 'iss', '')
      from '^https://securetoken\.google\.com/([a-z0-9-]+)$'
    ),
    ''
  );
$$;

revoke all on function bsdc.jwt_project_id() from public;
grant execute on function bsdc.jwt_project_id() to authenticated, service_role;

create or replace function public.clear_my_push_devices()
returns jsonb
language plpgsql
security definer
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_uid      text := bsdc.current_uid();
  v_web_del  integer := 0;
  v_fcm_del  integer := 0;
begin
  if v_uid is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  delete from public.push_subscriptions where uid = v_uid;
  get diagnostics v_web_del = row_count;

  delete from public.fcm_tokens where uid = v_uid;
  get diagnostics v_fcm_del = row_count;

  insert into public.audit_log (actor_uid, action, subject, metadata)
  values (
    v_uid,
    'security.sessions_revoked',
    v_uid,
    jsonb_build_object(
      'web_push_cleared', v_web_del,
      'fcm_cleared', v_fcm_del,
      'issuer_project', coalesce(bsdc.jwt_project_id(), 'unknown')
    )
  );

  return jsonb_build_object(
    'web_push_cleared', v_web_del,
    'fcm_cleared', v_fcm_del
  );
end;
$$;

revoke all on function public.clear_my_push_devices() from public, anon;
grant execute on function public.clear_my_push_devices() to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Double-submit idempotency on `posts` / `save_post` (SEC-18)
-- ---------------------------------------------------------------------------

alter table public.posts
  add column if not exists client_id uuid;

create unique index if not exists idx_posts_author_client_id
  on public.posts (author_uid, client_id)
  where client_id is not null;

create or replace function public.save_post(
  p_id uuid default null,
  p_post jsonb default '{}'::jsonb,
  p_slug text default null,
  p_tags text[] default '{}'::text[],
  p_media jsonb default '[]'::jsonb,
  p_mentions text[] default '{}'::text[],
  p_poll jsonb default null
)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = public, bsdc, extensions, pg_temp
as $$
declare
  v_uid         text := bsdc.current_uid();
  v_id          uuid := p_id;
  v_slug        text;
  v_status      bsdc_post_status := coalesce((p_post ->> 'status')::bsdc_post_status, 'draft');
  v_attempt     integer := 0;
  v_stored      jsonb;
  v_incoming    jsonb;
  v_tags        text[];
  v_has_channel boolean := p_post ? 'channel_id';
  v_channel     uuid;
  v_client_id   uuid := null;
  v_block       text;
  v_visibility  bsdc_visibility := coalesce((p_post ->> 'visibility')::bsdc_visibility, 'public');
begin
  -- Optional idempotency UUID supplied by Web/Android composers for new posts.
  if coalesce(btrim(p_post ->> 'client_id'), '') <> '' then
    begin
      v_client_id := (btrim(p_post ->> 'client_id'))::uuid;
    exception
      when invalid_text_representation then
        raise exception 'post/invalid-client-id' using errcode = '22023';
    end;
  end if;

  if p_id is null and v_client_id is not null and v_uid is not null then
    select existing.id, existing.slug
      into v_id, v_slug
      from public.posts existing
     where existing.author_uid = v_uid
       and existing.client_id = v_client_id;
    if found then
      return jsonb_build_object('id', v_id, 'slug', v_slug);
    end if;
  end if;

  select coalesce(array_agg(distinct w order by w), '{}')
    into v_tags
    from unnest(coalesce(p_tags, '{}'::text[])) as w
   where char_length(btrim(w)) >= 2;

  if array_length(v_tags, 1) is not null then
    insert into public.tags (slug, label_en, label_bn)
    select w, initcap(replace(w, '-', ' ')), ''
      from unnest(v_tags) as w
    on conflict (slug) do nothing;
  end if;

  if v_has_channel and coalesce(p_post ->> 'channel_id', '') <> '' then
    begin
      v_channel := (p_post ->> 'channel_id')::uuid;
    exception
      when invalid_text_representation then
        raise exception 'channel/not-found';
    end;
  end if;

  if v_has_channel and v_channel is not null then
    v_block := bsdc.channel_post_block(v_channel);
    if v_block is not null then
      raise exception '%', v_block using errcode = '42501';
    end if;

    if v_visibility = 'private'
       and coalesce((p_post ->> 'status')::bsdc_post_status, 'draft') = 'published' then
      raise exception 'channel/private-post' using errcode = '22023';
    end if;
  end if;

  if p_id is null then
    if coalesce(btrim(p_slug), '') = '' then
      raise exception 'post/slug-missing';
    end if;

    loop
      v_attempt := v_attempt + 1;
      begin
        insert into public.posts (
          author_uid, slug, kind, status, visibility, title, body, excerpt, cover_url,
          language, code, code_language, reading_time, is_sensitive, allow_comments,
          published_at, channel_id, client_id
        )
        values (
          v_uid,
          btrim(p_slug) || case when v_attempt = 1 then '' else '-' || v_attempt::text end,
          coalesce((p_post ->> 'kind')::bsdc_post_kind, 'post'),
          v_status,
          v_visibility,
          coalesce(p_post ->> 'title', ''),
          coalesce(p_post ->> 'body', ''),
          coalesce(p_post ->> 'excerpt', ''),
          coalesce(p_post ->> 'cover_url', ''),
          coalesce(p_post ->> 'language', 'bn'),
          coalesce(p_post ->> 'code', ''),
          coalesce(p_post ->> 'code_language', ''),
          coalesce((p_post ->> 'reading_time')::integer, 1),
          coalesce((p_post ->> 'is_sensitive')::boolean, false),
          coalesce((p_post ->> 'allow_comments')::boolean, true),
          case when v_status = 'published' then now() else null end,
          v_channel,
          v_client_id
        )
        returning id, slug into v_id, v_slug;
        exit;
      exception
        when unique_violation then
          -- Concurrent double-submit on the same client_id returns the first row cleanly.
          if v_client_id is not null and v_uid is not null then
            select existing.id, existing.slug
              into v_id, v_slug
              from public.posts existing
             where existing.author_uid = v_uid
               and existing.client_id = v_client_id;
            if found then
              return jsonb_build_object('id', v_id, 'slug', v_slug);
            end if;
          end if;
          if v_attempt >= 10 then
            raise;
          end if;
      end;
    end loop;
  else
    update public.posts p
       set kind           = coalesce((p_post ->> 'kind')::bsdc_post_kind, p.kind),
           status         = v_status,
           visibility     = case when p_post ? 'visibility' then v_visibility else p.visibility end,
           title          = coalesce(p_post ->> 'title', p.title),
           body           = coalesce(p_post ->> 'body', p.body),
           excerpt        = coalesce(p_post ->> 'excerpt', p.excerpt),
           cover_url      = coalesce(p_post ->> 'cover_url', p.cover_url),
           language       = coalesce(p_post ->> 'language', p.language),
           code           = coalesce(p_post ->> 'code', p.code),
           code_language  = coalesce(p_post ->> 'code_language', p.code_language),
           reading_time   = coalesce((p_post ->> 'reading_time')::integer, p.reading_time),
           is_sensitive   = coalesce((p_post ->> 'is_sensitive')::boolean, p.is_sensitive),
           allow_comments = coalesce((p_post ->> 'allow_comments')::boolean, p.allow_comments),
           published_at   = case
                              when v_status = 'published' then coalesce(p.published_at, now())
                              else null
                            end,
           channel_id     = case when v_has_channel then v_channel else p.channel_id end
     where p.id = v_id
    returning p.slug into v_slug;

    if not found then
      raise exception 'post/not-found';
    end if;
  end if;

  delete from public.post_tags where post_id = v_id;
  insert into public.post_tags (post_id, tag_slug)
  select v_id, w from unnest(v_tags) as w
  on conflict do nothing;

  delete from public.post_media where post_id = v_id;
  insert into public.post_media (post_id, media_id, "position", alt_text)
  select v_id,
         (item ->> 'media_id')::uuid,
         coalesce((item ->> 'position')::integer, (fpos - 1)::integer),
         coalesce(item ->> 'alt_text', '')
    from jsonb_array_elements(coalesce(p_media, '[]'::jsonb)) with ordinality as f(item, fpos)
   where coalesce(item ->> 'media_id', '') <> ''
  on conflict do nothing;

  delete from public.post_mentions where post_id = v_id;
  insert into public.post_mentions (post_id, mentioned_uid)
  select v_id, pr.uid
    from public.profiles pr
   where pr.username = any (coalesce(p_mentions, '{}'::text[]))
  on conflict do nothing;

  if p_poll is not null and jsonb_typeof(p_poll) = 'array' then
    if jsonb_array_length(p_poll) = 0 then
      delete from public.poll_options where post_id = v_id;
    else
      select jsonb_agg(st.label order by st."position")
        into v_stored
        from public.poll_options st
       where st.post_id = v_id;

      select jsonb_agg(o.label order by o.opos)
        into v_incoming
        from jsonb_array_elements_text(p_poll) with ordinality as o(label, opos);

      if v_stored is distinct from v_incoming then
        delete from public.poll_options where post_id = v_id;
        insert into public.poll_options (post_id, "position", label)
        select v_id, (o.opos - 1)::integer, o.label
          from jsonb_array_elements_text(p_poll) with ordinality as o(label, opos);
      end if;
    end if;
  end if;

  return jsonb_build_object('id', v_id, 'slug', v_slug);
end;
$$;

revoke all on function public.save_post(uuid, jsonb, text, text[], jsonb, text[], jsonb) from public;
grant execute on function public.save_post(uuid, jsonb, text, text[], jsonb, text[], jsonb)
  to authenticated;

-- ---------------------------------------------------------------------------
-- 7. Guarded private Supabase Realtime channel authorization (SEC-08)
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

  if p_topic ~ '^user:' then
    return p_topic = ('user:' || v_uid);
  end if;

  if p_topic ~ '^inbox:' then
    return p_topic = ('inbox:' || v_uid)
        or left(p_topic, char_length('inbox:' || v_uid || ':')) = ('inbox:' || v_uid || ':');
  end if;

  return false;
end;
$$;

revoke all on function bsdc.can_access_realtime_topic(text) from public;
grant execute on function bsdc.can_access_realtime_topic(text) to authenticated, service_role;

do $$
begin
  if to_regclass('realtime.messages') is not null then
    execute 'drop policy if exists bsdc_realtime_read on realtime.messages';
    execute $pol$
      create policy bsdc_realtime_read
        on realtime.messages
        for select
        to authenticated
        using (bsdc.can_access_realtime_topic(realtime.topic()))
    $pol$;

    execute 'drop policy if exists bsdc_realtime_write on realtime.messages';
    execute $pol$
      create policy bsdc_realtime_write
        on realtime.messages
        for insert
        to authenticated
        with check (bsdc.can_access_realtime_topic(realtime.topic()))
    $pol$;
  end if;
end;
$$;
