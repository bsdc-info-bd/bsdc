-- ===========================================================================
-- 0166 — Notifications: one phone belongs to one account, and sends are recorded
-- ===========================================================================
--
-- `undal_push_tokens` has existed since 0154 with a primary key of `(uid, token)`
-- and no writer. The writer is this response, and writing it exposes the one thing
-- the key gets wrong.
--
-- **Two rows for one phone.** A device token is issued by FCM to *the app
-- installation*, not to the account. So the same phone signing in as A then as B
-- produces two rows with the same token, and every notification addressed to
-- either uid is delivered to that phone — including the one addressed to the
-- account that just signed out. On a shared handset in a family shop that is one
-- vendor reading another's orders, and on a refurbished phone it is a stranger's
-- delivery address.
--
-- The fix is a partial unique index on the token alone. Enforced in the database
-- rather than the Worker because the Worker is not the only writer that will ever
-- exist, and "the last sign-in wins" is a fact about the platform, not a fact about
-- one code path.
--
-- The second table is the delivery record. `POST /send` reports `{ messageId }`
-- today, and a message id that nobody stored answers no question anyone asks at
-- 2am. `undal_notifications` stores what was sent, what the outcome was, and how
-- many attempts it took — including the *unregistered* case, which is the only way
-- to answer "did this rider stop receiving pushes, and when".

begin;

set local search_path = public, undal, extensions, pg_temp;

-- ---------------------------------------------------------------------------
-- 1. Tokens that survive a sign-out correctly
-- ---------------------------------------------------------------------------

alter table undal.undal_push_tokens
  add column if not exists created_at timestamptz not null default now();

comment on column undal.undal_push_tokens.created_at is
  'First time this token was seen. Distinct from updated_at, which moves on every heartbeat of the app.';

-- The token belongs to the installation, so it may belong to exactly one account.
-- Replacing the row on sign-in is `upsert_push_token()`, below; this index is what
-- makes a buggy caller fail loudly instead of silently double-delivering.
create unique index if not exists undal_push_tokens_token_once
  on undal.undal_push_tokens (token);

-- The dispatcher asks "which tokens does this uid have"; the sweep asks "which
-- are stale". Both want the same index shape.
create index if not exists undal_push_tokens_uid_idx
  on undal.undal_push_tokens (uid, updated_at desc);

-- ---------------------------------------------------------------------------
-- 2. Registering a device
-- ---------------------------------------------------------------------------

/**
 * Register a token for an account, taking it away from whoever had it.
 *
 * The delete-then-insert is not laziness: an `on conflict` cannot express "remove
 * the same token from another uid", and doing it in one function means the window
 * in which the token has no owner is inside a transaction rather than visible.
 *
 * Returns the number of *other* accounts that lost the token, so the Worker can log
 * a shared-handset sign-in without investigating it as an anomaly.
 */
create or replace function undal.register_push_token(
  p_uid text,
  p_token text,
  p_platform text default 'android',
  p_now timestamptz default now()
)
returns integer
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_revoked integer := 0;
begin
  if p_uid is null or btrim(p_uid) = '' then
    raise exception 'a token needs an account' using errcode = 'P0001';
  end if;
  if p_token is null or char_length(btrim(p_token)) < 10 then
    raise exception 'that is not an FCM token' using errcode = 'P0001';
  end if;
  if p_platform not in ('android', 'web', 'ios') then
    raise exception 'unknown platform: %', p_platform using errcode = 'P0001';
  end if;

  delete from undal.undal_push_tokens t
   where t.token = p_token
     and t.uid <> p_uid;
  get diagnostics v_revoked = row_count;

  insert into undal.undal_push_tokens (uid, token, platform, updated_at, created_at)
  values (p_uid, p_token, p_platform, p_now, p_now)
  on conflict (uid, token) do update
     set platform = excluded.platform,
         updated_at = excluded.updated_at;

  return v_revoked;
end
$$;

/**
 * Forget a token — the sign-out path, and the FCM "unregistered" cleanup.
 *
 * Deliberately callable by the owning uid as well as the platform: a user who signs
 * out must be able to stop their phone receiving the platform's pushes, and making
 * that a support ticket is how a privacy complaint starts.
 */
create or replace function undal.forget_push_token(p_token text)
returns boolean
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_role text := undal.jwt_role();
  v_removed integer := 0;
begin
  if v_role = 'service_role' then
    delete from undal.undal_push_tokens where token = p_token;
  else
    delete from undal.undal_push_tokens
     where token = p_token
       and uid = undal.current_uid();
  end if;
  get diagnostics v_removed = row_count;
  return v_removed > 0;
end
$$;

-- ---------------------------------------------------------------------------
-- 3. The delivery record
-- ---------------------------------------------------------------------------

create table if not exists undal.undal_notifications (
  id            uuid primary key default gen_random_uuid(),
  uid           text not null,
  type          text not null check (char_length(type) between 1 and 40),
  -- Denormalised on purpose: a notification is about an order, and the order may
  -- be deleted by retention long before the delivery record is.
  order_id      uuid,
  -- The FCM message name, when the send succeeded. Null on failure.
  message_id    text not null default '',
  status        text not null check (status in ('sent', 'unregistered', 'failed')),
  attempts      integer not null default 0 check (attempts >= 0),
  -- Truncated: an FCM error body is not a document, and 300 chars is enough to
  -- tell "invalid argument" from "quota exceeded".
  detail        text not null default '' check (char_length(detail) <= 300),
  created_at    timestamptz not null default now()
);

create index if not exists undal_notifications_uid_idx
  on undal.undal_notifications (uid, created_at desc);

-- The question "is this user's phone reachable at all" is a query over failures.
create index if not exists undal_notifications_failures_idx
  on undal.undal_notifications (uid, created_at desc)
  where status <> 'sent';

comment on table undal.undal_notifications is
  'Delivery record for every push. Append-only; no client grant. Response 12.';

/**
 * Record an attempt.
 *
 * Called once per send, not once per retry: `attempts` is part of the row. A row
 * per retry would triple the table for a 503 that resolved itself.
 */
create or replace function undal.record_notification(
  p_uid text,
  p_type text,
  p_status text,
  p_order_id uuid default null,
  p_message_id text default '',
  p_attempts integer default 1,
  p_detail text default '',
  p_now timestamptz default now()
)
returns uuid
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_id uuid;
begin
  if p_status not in ('sent', 'unregistered', 'failed') then
    raise exception 'unknown delivery status: %', p_status using errcode = 'P0001';
  end if;

  insert into undal.undal_notifications
    (uid, type, order_id, message_id, status, attempts, detail, created_at)
  values
    (p_uid, p_type, p_order_id, coalesce(p_message_id, ''), p_status,
     greatest(p_attempts, 0), left(coalesce(p_detail, ''), 300), p_now)
  returning id into v_id;

  return v_id;
end
$$;

-- ---------------------------------------------------------------------------
-- 4. Who to push to
-- ---------------------------------------------------------------------------

/**
 * The tokens for one account, freshest first.
 *
 * A phone that has not opened the app in 60 days is very likely uninstalled, and
 * sending to it costs an FCM call and a row in the failures index every time.
 * `p_max_age_days` is the cutoff; the default of 60 is a product decision, stated
 * here rather than buried in a Worker constant.
 */
create or replace function undal.push_targets(
  p_uid text,
  p_max_age_days integer default 60
)
returns table (token text, platform text, updated_at timestamptz)
language sql
stable
security definer
set search_path = undal, public, pg_temp
as $$
  select t.token, t.platform, t.updated_at
    from undal.undal_push_tokens t
   where t.uid = p_uid
     and t.updated_at > now() - make_interval(days => greatest(p_max_age_days, 1))
   order by t.updated_at desc;
$$;

/**
 * The tokens for everyone with a role — the broadcast path.
 *
 * Gated to the platform, because a vendor who could broadcast to `rider` could put
 * a message on every rider's phone in the city.
 */
create or replace function undal.broadcast_targets(p_role text)
returns table (uid text, token text, platform text)
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
begin
  if undal.jwt_role() <> 'service_role' then
    raise exception 'only the platform may broadcast' using errcode = '42501';
  end if;

  return query
  select t.uid, t.token, t.platform
    from undal.undal_push_tokens t
    join undal.undal_profiles p on p.uid = t.uid
   where p.role = p_role
     and t.updated_at > now() - interval '60 days'
   order by t.updated_at desc;
end
$$;

-- ---------------------------------------------------------------------------
-- 5. Grants
-- ---------------------------------------------------------------------------

revoke all on function undal.register_push_token(text, text, text, timestamptz) from public;
revoke all on function undal.forget_push_token(text) from public;
revoke all on function undal.record_notification(text, text, text, uuid, text, integer, text, timestamptz) from public;
revoke all on function undal.push_targets(text, integer) from public;
revoke all on function undal.broadcast_targets(text) from public;

grant execute on function undal.register_push_token(text, text, text, timestamptz) to authenticated, service_role;
grant execute on function undal.forget_push_token(text) to authenticated, service_role;
grant execute on function undal.record_notification(text, text, text, uuid, text, integer, text, timestamptz) to service_role;
grant execute on function undal.push_targets(text, integer) to service_role;
grant execute on function undal.broadcast_targets(text) to service_role;

-- The delivery record is the platform's ledger of what it said. No client writes,
-- and no client reads another account's — RLS plus a select grant for the owner.
alter table undal.undal_notifications enable row level security;

drop policy if exists undal_notifications_select on undal.undal_notifications;
create policy undal_notifications_select on undal.undal_notifications for select
  using (uid = undal.current_uid() or undal.is_admin());

revoke insert, update, delete, truncate on undal.undal_notifications from anon, authenticated;
grant select on undal.undal_notifications to authenticated;

commit;

set search_path = public, extensions, pg_temp;
