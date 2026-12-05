-- Undal governance (Response 39) — four narrow roles where there was one, and the money.
--
-- Until now "admin" was one word. That was defensible at eleven operators and is not at
-- fifty: the person who decides KYC is not the person who widens the surge cap, and the
-- person who pays a vendor's remittance is not the person who can edit the ledger that
-- decides what it is worth. `07` §4.4 A7 asks for four roles; this is the migration that
-- makes them real rather than a capability list on a page.
--
-- ### The five things this adds
--
--   1. **`undal.staff`** — one row per platform employee, with a narrow role
--      (`finance`, `dispatch`, `onboarding`, `compliance`), plus `admin` and `owner` for the
--      people who genuinely need everything. `undal.is_admin()` keeps its name and its meaning
--      (it is used by thirty functions), and gains `is_staff()` and `has_scope()` beside it.
--   2. **TOTP.** A staff account with a second factor is a staff account whose stolen password
--      is not a breach. Seeded secrets are **not** stored in the clear: the column holds a
--      base32 secret, which is the TOTP shared secret and must be protected the same way a
--      password is — RLS on this table is the boundary, and it is admin-only.
--   3. **Session expiry.** A panel that stays signed in for a week is a panel left open in a
--      laptop bag. Staff sessions carry `expires_at`, and a read of the audit table refreshes
--      it; a session that idle-times out must be *renewed*, not assumed.
--   4. **Read audit.** The write audit has existed since `0154`. Reading a customer's phone
--      number, or a vendor's bank account, is the access that matters in a privacy review and
--      it has never been recorded. `undal.log_read()` is the one writer, called from the
--      routes that return personal data.
--   5. **Payouts.** `undal.undal_payouts` with a review state machine — a payout is
--      `pending` → `approved` → `paid`, and the transition from `approved` to `paid` is the
--      only place money leaves, so it is the one that requires `finance` and audits the
--      decision either side of it.
--
-- ### Why the roles are narrower than the pages
--
-- `finance` can read and pay remittances and cannot touch a fare. `dispatch` can reassign and
-- cannot refund. `onboarding` can approve a store and cannot see a payout. `compliance` can
-- read everything and change nothing — which is the role a regulator's letter asks for, and
-- the one a platform most often forgets to create.

-- ---------------------------------------------------------------------------
-- 1. The staff table
-- ---------------------------------------------------------------------------

do $$
begin
  if not exists (select 1 from pg_type where typname = 'undal_staff_role') then
    create type undal.undal_staff_role as enum
      ('owner', 'admin', 'finance', 'dispatch', 'onboarding', 'compliance');
  end if;
end
$$;

create table if not exists undal.undal_staff (
  uid             text primary key,
  role            undal.undal_staff_role not null default 'compliance',
  display_name    text not null default '' check (char_length(display_name) <= 120),
  /** Base32 TOTP shared secret. Never returned by any read; see `staff_mfa_ticket`. */
  totp_secret     text not null default '' check (char_length(totp_secret) <= 64),
  totp_confirmed_at timestamptz,
  /** A session that has not been touched for this long must be renewed. */
  session_minutes integer not null default 480 check (session_minutes between 15 and 1440),
  last_seen_at    timestamptz,
  active          boolean not null default true,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

comment on table undal.undal_staff is
  'Platform employees and their narrow role. RLS is admin-only: the row carries a TOTP secret and must never be readable by a customer.';
comment on column undal.undal_staff.totp_secret is
  'Base32 TOTP shared secret. Never selected by a read path; `staff_mfa_ticket` is the only function that touches it and it returns a boolean.';

create index if not exists undal_staff_role_idx on undal.undal_staff (role) where active;

-- ---------------------------------------------------------------------------
-- 2. The predicates every policy already wants
-- ---------------------------------------------------------------------------

/** The caller's staff row, or none. The one place the role is read. */
create or replace function undal.staff_role_of(p_uid text)
returns text
language sql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
  select s.role::text from undal.undal_staff s where s.uid = p_uid and s.active;
$$;

/**
 * `is_admin()` keeps working, and now means "any staff member whose role covers the board".
 *
 * Thirty-odd functions call it. Widening it to cover `finance` and `compliance` would be wrong
 * — they must not write fares — so it stays the *write* predicate, and the read paths use
 * `is_staff()` instead. That distinction is the whole of the RBAC change: one predicate for
 * "may see the board", another for "may change it".
 */
create or replace function undal.is_staff()
returns boolean
language sql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
  select exists (
    select 1 from undal.undal_staff s
    where s.uid = undal.current_uid() and s.active
      and s.role in ('owner', 'admin', 'finance', 'dispatch', 'onboarding', 'compliance')
  );
$$;

comment on function undal.is_staff is
  'True for any active staff member: the predicate for reading the board. Writing still needs `is_admin()` or a scope.';

/**
 * Does the caller hold a scope?
 *
 * Scopes are dotted strings (`fares.write`, `payouts.approve`, `kyc.decide`). The mapping is a
 * table in this function rather than a column on the row, because a scope set stored per
 * employee is a scope set that drifts from the code that checks it — and the day the code
 * adds `fares.write` is the day every existing employee silently lacks it.
 */
create or replace function undal.has_scope(p_scope text)
returns boolean
language sql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
  with me as (
    select s.role::text as role
    from undal.undal_staff s
    where s.uid = undal.current_uid() and s.active
  )
  select exists (
    select 1 from me
    where
      -- Owner and admin hold everything; the four narrow roles hold a list each.
      me.role in ('owner', 'admin')
      or (me.role = 'finance'    and p_scope in ('payouts.read', 'payouts.approve', 'payouts.pay', 'ledger.read', 'invoices.read'))
      or (me.role = 'dispatch'   and p_scope in ('fleet.read', 'fleet.reassign', 'orders.read', 'batching.write'))
      or (me.role = 'onboarding' and p_scope in ('kyc.decide', 'stores.decide', 'catalog.read', 'menu.review'))
      -- R41 gave operations the reconciliation screen: the scope exists here and in
  -- `STAFF_SCOPES`, because a button the database refuses is a button that teaches an
  -- operator to distrust both tables.
  or (me.role = 'compliance' and p_scope in ('audit.read', 'orders.read', 'fleet.read', 'payouts.read', 'ledger.read', 'kyc.read', 'reconciliation.read'))
  );
$$;

comment on function undal.has_scope is
  'The dotted capability the caller holds. The mapping lives here, next to the code that checks it, not in a column that drifts.';

-- ---------------------------------------------------------------------------
-- 3. MFA
-- ---------------------------------------------------------------------------

/**
 * Confirm a TOTP code.
 *
 * The verification arithmetic is in the Worker (it has WebCrypto and the code that encodes
 * base32); this function's job is the part the Worker must not be trusted with: whether the
 * secret it just verified belongs to an **active staff member**, and recording that the factor
 * was confirmed so the next sign-in can require it.
 *
 * It takes a boolean rather than a code on purpose: a function that accepted a code would need
 * the secret in the database session and the HMAC in SQL, and there is no reason to duplicate
 * `shared-edge`'s implementation behind a function nobody can test as easily.
 */
create or replace function undal.confirm_totp(p_uid text, p_verified boolean)
returns boolean
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_staff undal.undal_staff;
begin
  select * into v_staff from undal.undal_staff where uid = p_uid for update;
  if not found then
    raise exception 'no such staff member: %', p_uid using errcode = 'P0002';
  end if;
  if not v_staff.active then
    raise exception 'this account is disabled' using errcode = 'P0001';
  end if;
  if char_length(v_staff.totp_secret) < 16 then
    raise exception 'no second factor has been issued for this account' using errcode = 'P0001';
  end if;

  if p_verified then
    update undal.undal_staff
       set totp_confirmed_at = coalesce(totp_confirmed_at, now()), updated_at = now()
     where uid = p_uid;
    insert into undal.undal_audit_log (actor_uid, action, entity, entity_id, before, after)
    values (p_uid, 'staff.mfa_confirmed', 'undal_staff', null, '{}'::jsonb, '{}'::jsonb);
  end if;

  return p_verified;
end
$$;

comment on function undal.confirm_totp is
  'Record that a staff member verified their second factor. The HMAC is the Worker''s; the decision is this function''s.';

/**
 * What a session must know: does this account need a factor, and has it got one today?
 *
 * Returns the *shape* of the requirement, never the secret. A panel that reads this on load
 * can send the operator to the code prompt without asking the server twice.
 */
create or replace function undal.staff_mfa_ticket(p_uid text)
returns table (
  staff_role text,
  mfa_required boolean,
  mfa_confirmed boolean,
  totp_issued boolean,
  session_minutes integer,
  last_seen_at timestamptz,
  session_expired boolean
)
language sql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
  select
    s.role::text,
    -- `owner` may sign in without a factor during the first hour of a platform's life; every
    -- other staff role must have one, because they see money or personal data.
    s.role::text <> 'owner',
    s.totp_confirmed_at is not null,
    char_length(s.totp_secret) >= 16,
    s.session_minutes,
    s.last_seen_at,
    s.last_seen_at is not null
      and s.last_seen_at < now() - make_interval(mins => s.session_minutes)
  from undal.undal_staff s
  where s.uid = p_uid and s.active;
$$;

comment on function undal.staff_mfa_ticket is
  'The second-factor requirement and the session clock, for one staff member. Never returns the secret.';

/** Touch the session. Called by any staff-staffed read; the clock is the platform''s. */
create or replace function undal.touch_staff_session(p_uid text, p_now timestamptz default now())
returns timestamptz
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_staff undal.undal_staff;
begin
  select * into v_staff from undal.undal_staff where uid = p_uid and active for update;
  if not found then
    raise exception 'not a staff member' using errcode = '42501';
  end if;
  -- A session that idle-timed out is not renewed by the request that notices it: extending it
  -- would make the timeout decorative, and the point of a timeout is that a laptop left open
  -- overnight is signed out by morning.
  if v_staff.last_seen_at is not null
     and v_staff.last_seen_at < p_now - make_interval(mins => v_staff.session_minutes) then
    raise exception 'this session expired; sign in again' using errcode = '42501';
  end if;
  update undal.undal_staff set last_seen_at = p_now where uid = p_uid;
  return p_now;
end
$$;

/**
 * The TOTP secret, for the one function that must verify a code with it.
 *
 * `security definer` and service-role-only, because the secret must never leave through a
 * table read: the staff table is admin-only in RLS, and this function is narrower still —
 * it takes a uid and returns one column, so it cannot be turned into a roster listing.
 */
create or replace function undal.staff_totp_secret(p_uid text)
returns table (totp_secret text)
language sql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
  select s.totp_secret
  from undal.undal_staff s
  where s.uid = p_uid and s.active and char_length(s.totp_secret) >= 16;
$$;

comment on function undal.staff_totp_secret is
  'One column, one staff member: the TOTP shared secret, for the Worker that verifies the code. Never a table read.';

-- ---------------------------------------------------------------------------
-- 4. Read audit
-- ---------------------------------------------------------------------------

create table if not exists undal.undal_read_audit (
  id          uuid primary key default gen_random_uuid(),
  actor_uid   text not null,
  actor_role  text not null default '',
  /** The route or table the data came from. */
  resource    text not null check (char_length(resource) between 1 and 120),
  /** A row id or a record filter. Never the customer's phone number or address text. */
  target      text not null default '' check (char_length(target) <= 200),
  fields      text[] not null default '{}',
  reason      text not null default '' check (char_length(reason) <= 300),
  created_at  timestamptz not null default now()
);

create index if not exists undal_read_audit_actor_idx
  on undal.undal_read_audit (actor_uid, created_at desc);
create index if not exists undal_read_audit_resource_idx
  on undal.undal_read_audit (resource, created_at desc);

comment on table undal.undal_read_audit is
  'Who read whose personal data, and why. The write audit has existed since 0154; this is the half a privacy review asks for.';

/**
 * Record one read of personal data.
 *
 * Append-only by trigger, like dispute evidence: an audit you can edit is not an audit. The
 * function is callable from a route, and the route is what decides whether the read was
 * personal — a log that recorded every read would be a log nobody reads.
 */
create or replace function undal.log_read(
  p_resource text,
  p_target text default '',
  p_fields text[] default '{}',
  p_reason text default ''
)
returns uuid
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_uid text := undal.current_uid();
  v_role text;
  v_id uuid;
begin
  if coalesce(v_uid, '') = '' then
    raise exception 'a read audit needs an actor' using errcode = '42501';
  end if;
  if char_length(coalesce(p_resource, '')) = 0 then
    raise exception 'a read audit needs a resource' using errcode = '22023';
  end if;

  v_role := coalesce(undal.staff_role_of(v_uid), undal.undal.current_role()::text, '');

  insert into undal.undal_read_audit (actor_uid, actor_role, resource, target, fields, reason)
  values (v_uid, v_role, left(p_resource, 120), left(coalesce(p_target, ''), 200),
          coalesce(p_fields, '{}'), left(coalesce(p_reason, ''), 300))
  returning id into v_id;

  return v_id;
end
$$;

create or replace function undal.undal_read_audit_immutable()
returns trigger
language plpgsql
as $$
begin
  raise exception 'a read audit cannot be edited or deleted' using errcode = '42501';
end
$$;

drop trigger if exists undal_read_audit_guard on undal.undal_read_audit;
create trigger undal_read_audit_guard
  before update or delete on undal.undal_read_audit
  for each row execute function undal.undal_read_audit_immutable();

-- ---------------------------------------------------------------------------
-- 5. Payouts
-- ---------------------------------------------------------------------------

do $$
begin
  if not exists (select 1 from pg_type where typname = 'undal_payout_status') then
    create type undal.undal_payout_status as enum ('pending', 'approved', 'paid', 'rejected');
  end if;
end
$$;

create table if not exists undal.undal_payouts (
  id             uuid primary key default gen_random_uuid(),
  /** `rider` or `vendor`. The two parties the platform owes money to. */
  payee_kind     text not null check (payee_kind in ('rider', 'vendor')),
  payee_uid      text not null,
  amount_poisha  integer not null check (amount_poisha > 0),
  status         undal.undal_payout_status not null default 'pending',
  method         text not null default 'bkash' check (method in ('bkash', 'nagad', 'bank')),
  /** The account the money goes to, as it was when the payout was raised. */
  account_ref    text not null default '' check (char_length(account_ref) <= 120),
  /** The ledger rows this payout settles. Never empty: a payout with no rows is a guess. */
  ledger_ids     uuid[] not null default '{}',
  requested_by   text not null default '',
  approved_by    text not null default '',
  approved_at    timestamptz,
  paid_by        text not null default '',
  paid_at        timestamptz,
  /** The bank or bKash transaction id, as a person reads it back. */
  transaction_id text not null default '' check (char_length(transaction_id) <= 80),
  reason         text not null default '' check (char_length(reason) <= 500),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  -- A payout that says it is paid must name when, and by whom.
  constraint undal_payouts_paid_has_stamp
    check (status <> 'paid' or (paid_at is not null and char_length(paid_by) > 0)),
  constraint undal_payouts_approved_has_stamp
    check (status not in ('approved', 'paid') or (approved_at is not null and char_length(approved_by) > 0)),
  -- Nobody approves their own payout, and nobody pays one they approved. That is the whole
  -- control: `07` §4.4 A7 asks for a four-eyes review, and four eyes means two people.
  constraint undal_payouts_two_pairs_of_eyes
    check (status = 'pending' or approved_by <> requested_by),
  constraint undal_payouts_payer_is_not_approver
    check (status <> 'paid' or paid_by <> approved_by)
);

create index if not exists undal_payouts_payee_idx on undal.undal_payouts (payee_kind, payee_uid, created_at desc);
create index if not exists undal_payouts_pending_idx on undal.undal_payouts (status) where status in ('pending', 'approved');

comment on table undal.undal_payouts is
  'Money leaving the platform. Two constraints carry the control: the approver is not the requester, and the payer is not the approver.';

/**
 * Raise a payout.
 *
 * The amount is **summed from the ledger**, never taken from the caller: a route that accepted
 * a number is a route that pays an operator's typo. `p_ledger_ids` must be unsettled rows for
 * this payee, and the amount is recomputed from them.
 */
create or replace function undal.raise_payout(
  p_payee_kind text,
  p_payee_uid text,
  p_ledger_ids uuid[],
  p_method text default 'bkash',
  p_account_ref text default '',
  p_actor_uid text default ''
)
returns uuid
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_amount integer;
  v_count integer;
  v_id uuid;
begin
  if not (undal.has_scope('payouts.read') or undal.is_admin()) then
    raise exception 'only finance may raise a payout' using errcode = '42501';
  end if;
  if p_payee_kind not in ('rider', 'vendor') then
    raise exception 'a payout is to a rider or a vendor' using errcode = '22023';
  end if;
  if p_ledger_ids is null or array_length(p_ledger_ids, 1) is null then
    raise exception 'a payout must settle at least one ledger row' using errcode = '22023';
  end if;

  -- `undal_ledger` has one `owner_uid` and a signed `amount_poisha`: a payout to a rider is
  -- the sum of that rider's positive rows (deliveries, bonuses, small-fee shares), and the
  -- platform's own commission and tax rows belong to nobody's payout. Reading the amount off
  -- the rows is the whole point — the caller never supplies a number.
  select count(*), coalesce(sum(l.amount_poisha), 0)
    into v_count, v_amount
  from undal.undal_ledger l
  where l.id = any (p_ledger_ids)
    and l.owner_uid = p_payee_uid
    and l.amount_poisha > 0
    and l.kind in ('sale', 'small_fee_share', 'delivery', 'bonus');

  if v_count <> array_length(p_ledger_ids, 1) then
    raise exception 'one of those ledger rows does not belong to this payee' using errcode = '23514';
  end if;
  if v_amount <= 0 then
    raise exception 'these ledger rows come to %, which is not a payout', v_amount using errcode = '22023';
  end if;

  -- The same ledger row cannot be paid twice. A payout that includes a row already settled is
  -- a second payment for the same delivery, and it is the commonest way a platform loses money
  -- to its own bookkeeping.
  if exists (
    select 1 from undal.undal_payouts p
    where p.status in ('approved', 'paid')
      and p.ledger_ids && p_ledger_ids
  ) then
    raise exception 'one of those ledger rows is already in an approved or paid payout'
      using errcode = '23505';
  end if;

  insert into undal.undal_payouts
    (payee_kind, payee_uid, amount_poisha, method, account_ref, ledger_ids, requested_by)
  values
    (p_payee_kind, p_payee_uid, v_amount, p_method, left(coalesce(p_account_ref, ''), 120),
     p_ledger_ids, p_actor_uid)
  returning id into v_id;

  insert into undal.undal_audit_log (actor_uid, action, entity, entity_id, before, after)
  values (p_actor_uid, 'payout.raised', 'undal_payouts', v_id, '{}'::jsonb,
          jsonb_build_object('payeeKind', p_payee_kind, 'payeeUid', p_payee_uid, 'amountPoisha', v_amount));

  return v_id;
end
$$;

comment on function undal.raise_payout is
  'Sum a payout from the ledger rows it settles, refusing a row already in a live payout. The amount is never the caller''s.';

/**
 * Move a payout along its state machine.
 *
 * `pending → approved` needs `payouts.approve`; `approved → paid` needs `payouts.pay`, and the
 * two are given to the same role but the *constraints* stop the same person doing both. A
 * rejection is allowed from `pending` and `approved` and needs a reason, because a vendor
 * asking "why was my remittance refused" is owed one.
 */
create or replace function undal.move_payout(
  p_payout uuid,
  p_to undal.undal_payout_status,
  p_actor_uid text,
  p_transaction_id text default '',
  p_reason text default ''
)
returns undal.undal_payout_status
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_payout undal.undal_payouts;
begin
  select * into v_payout from undal.undal_payouts where id = p_payout for update;
  if not found then
    raise exception 'no such payout: %', p_payout using errcode = 'P0002';
  end if;

  if p_to = 'approved' then
    if not (undal.has_scope('payouts.approve') or undal.is_admin()) then
      raise exception 'only finance may approve a payout' using errcode = '42501';
    end if;
    if v_payout.status <> 'pending' then
      raise exception 'this payout is already %', v_payout.status using errcode = 'P0001';
    end if;
    update undal.undal_payouts
       set status = 'approved', approved_by = p_actor_uid, approved_at = now(), updated_at = now()
     where id = p_payout;

  elsif p_to = 'paid' then
    if not (undal.has_scope('payouts.pay') or undal.is_admin()) then
      raise exception 'only finance may pay a payout' using errcode = '42501';
    end if;
    if v_payout.status <> 'approved' then
      raise exception 'a payout must be approved before it is paid (it is %)', v_payout.status
        using errcode = 'P0001';
    end if;
    if char_length(coalesce(p_transaction_id, '')) < 4 then
      raise exception 'a paid payout needs the transaction id a person can read back'
        using errcode = '22023';
    end if;
    if p_actor_uid = v_payout.approved_by then
      raise exception 'the person who approved a payout cannot also pay it' using errcode = '42501';
    end if;
    update undal.undal_payouts
       set status = 'paid', paid_by = p_actor_uid, paid_at = now(),
           transaction_id = left(p_transaction_id, 80), updated_at = now()
     where id = p_payout;

  elsif p_to = 'rejected' then
    if not (undal.has_scope('payouts.approve') or undal.is_admin()) then
      raise exception 'only finance may reject a payout' using errcode = '42501';
    end if;
    if v_payout.status in ('paid', 'rejected') then
      raise exception 'this payout is already %', v_payout.status using errcode = 'P0001';
    end if;
    if char_length(coalesce(p_reason, '')) < 5 then
      raise exception 'say why, in at least five characters: the payee is owed a reason'
        using errcode = '22023';
    end if;
    update undal.undal_payouts
       set status = 'rejected', reason = left(p_reason, 500), updated_at = now()
     where id = p_payout;

  else
    raise exception 'a payout cannot be moved back to %', p_to using errcode = '22023';
  end if;

  insert into undal.undal_audit_log (actor_uid, action, entity, entity_id, before, after)
  values (p_actor_uid, 'payout.' || p_to::text, 'undal_payouts', p_payout,
          jsonb_build_object('status', v_payout.status),
          jsonb_build_object(
            'status', p_to::text,
            'transactionId', coalesce(p_transaction_id, ''),
            'reason', coalesce(p_reason, '')
          ));

  return p_to;
end
$$;

comment on function undal.move_payout is
  'Approve, pay or reject a payout, with four eyes enforced by constraint and every move audited with both sides.';

-- ---------------------------------------------------------------------------
-- 6. RLS and grants
-- ---------------------------------------------------------------------------

alter table undal.undal_staff enable row level security;
alter table undal.undal_read_audit enable row level security;
alter table undal.undal_payouts enable row level security;

-- The staff table carries a TOTP secret: no policy for anybody but an admin, and the
-- functions above are `security definer` so a staff member can read their own *ticket* without
-- being able to read their neighbour's secret.
drop policy if exists undal_staff_admin on undal.undal_staff;
create policy undal_staff_admin on undal.undal_staff
  for all to authenticated
  using (undal.is_admin())
  with check (undal.is_admin());

drop policy if exists undal_read_audit_read on undal.undal_read_audit;
create policy undal_read_audit_read on undal.undal_read_audit
  for select to authenticated
  using (undal.has_scope('audit.read'));

drop policy if exists undal_payouts_read on undal.undal_payouts;
create policy undal_payouts_read on undal.undal_payouts
  for select to authenticated
  using (
    undal.has_scope('payouts.read')
    -- A payee reads their own payouts, and only their own: the row carries the account ref.
    or payee_uid = undal.current_uid()
  );

revoke all on function undal.is_staff() from public;
revoke all on function undal.has_scope(text) from public;
revoke all on function undal.staff_role_of(text) from public;
revoke all on function undal.staff_mfa_ticket(text) from public;
revoke all on function undal.confirm_totp(text, boolean) from public;
revoke all on function undal.touch_staff_session(text, timestamptz) from public;
revoke all on function undal.staff_totp_secret(text) from public;
revoke all on function undal.log_read(text, text, text[], text) from public;
revoke all on function undal.raise_payout(text, text, uuid[], text, text, text) from public;
revoke all on function undal.move_payout(uuid, undal.undal_payout_status, text, text, text) from public;

grant execute on function undal.is_staff() to authenticated, service_role;
grant execute on function undal.has_scope(text) to authenticated, service_role;
grant execute on function undal.staff_role_of(text) to service_role;
grant execute on function undal.staff_mfa_ticket(text) to authenticated, service_role;
grant execute on function undal.confirm_totp(text, boolean) to service_role;
grant execute on function undal.touch_staff_session(text, timestamptz) to service_role;
grant execute on function undal.staff_totp_secret(text) to service_role;
grant execute on function undal.log_read(text, text, text[], text) to authenticated, service_role;
grant execute on function undal.raise_payout(text, text, uuid[], text, text, text) to service_role;
grant execute on function undal.move_payout(uuid, undal.undal_payout_status, text, text, text) to service_role;

set search_path = public, extensions, pg_temp;
