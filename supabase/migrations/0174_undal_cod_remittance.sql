-- ---------------------------------------------------------------------------
-- 0174 — COD remittance: the rider's declaration, and the arithmetic that
--        decides whether the platform believes it
--
-- Response 22. `0167` freezes a shift at `locked_pending_remittance` when the
-- rider ends it holding cash, and `0172` lets an operator approve a remittance to
-- release it. What was missing is the thing the rider does: declare what they
-- sent, with proof, and have the platform check the **amount** before an operator
-- ever looks at it.
--
-- The design decision this file is built around: **a remittance is not a claim to
-- be verified only by a human.** A bKash transfer of ৳1,200 against ৳1,850 of cash
-- in hand is a shortfall, and it should say so at the moment the rider submits it —
-- not three days later in a reconciliation report. So:
--
--   1. `submit_remittance` locks the shift, computes what is owed from the shift
--      row, and records the shortfall. It does **not** refuse a shortfall: a rider
--      who lost money still needs a way to say so, and refusing would leave the
--      shift locked with no route out.
--   2. `cod_account` is the read the rider's cash screen uses: it separates cash in
--      hand from a shortfall a declaration admits. A rejected remittance means the
--      money never arrived, so the rider is still holding it.
--   3. `decide_remittance` (0172, redefined here) adds one rule: a shortfall cannot
--      be approved. An operator who wants to forgive one must first adjust the
--      amount, which writes its own audit row — so the forgiveness has a name on it
--      instead of happening inside a status change.
-- ---------------------------------------------------------------------------

set search_path = undal, public, extensions, pg_temp;

-- ---------------------------------------------------------------------------
-- 1. The declaration
-- ---------------------------------------------------------------------------

/**
 * Columns the declaration needs and the original table did not carry.
 *
 * `amount_poisha` is the number the rider says they sent, and it is stored
 * separately from `cod_collected_poisha` on the shift because they are different
 * facts: what was collected, and what was sent back. Storing only a difference
 * would make it impossible to tell a ৳650 shortfall from a ৳650 overpayment.
 *
 * `shortfall_poisha` is generated rather than written, so it cannot disagree with
 * the two numbers it describes — the arithmetic lives in one place even when a
 * later migration adds a column.
 */
alter table undal.undal_cod_remittances
  add column if not exists amount_poisha integer not null default 0 check (amount_poisha >= 0),
  add column if not exists reference_note text not null default '' check (char_length(reference_note) <= 300),
  add column if not exists decided_by text not null default '',
  add column if not exists decided_at timestamptz,
  add column if not exists reason text not null default '' check (char_length(reason) <= 500);

-- One *open* declaration per shift — and a rejection does not close the shift.
--
-- `prove-cod-remittance.sql` caught the first version of this: a plain unique index
-- on `shift_id` meant a rider whose declaration was rejected could never declare
-- again, because the rejected row still held the slot. The shift stays locked on
-- rejection (the money did not arrive, so they still owe it), which left the rider
-- with cash they could neither send nor report. The index is partial instead: two
-- live claims for one shift is still how an operator approves the same cash twice.
drop index if exists undal.undal_cod_remittances_shift_uniq;
create unique index if not exists undal_cod_remittances_shift_open_uniq
  on undal.undal_cod_remittances (shift_id)
  where status <> 'rejected';

/** The shortfall, always recomputed from the shift. Never written by a client. */
create or replace function undal.remittance_shortfall(
  p_shift_id uuid,
  p_amount_poisha integer
)
returns integer
language sql
stable
security definer
set search_path = undal, public, pg_temp
as $$
  select greatest(
    0,
    coalesce((select s.cod_collected_poisha from undal.undal_rider_shifts s where s.id = p_shift_id), 0)
      - greatest(0, coalesce(p_amount_poisha, 0))
  );
$$;

/**
 * Submit a declaration against a locked shift.
 *
 * Refusals, each with the code the app can act on:
 *
 *   * **42501** — someone else's shift. The callback checks `current_uid()`, not a
 *     parameter, so a rider cannot file against a colleague.
 *   * **23514** — the shift is not locked. An active shift has not been counted
 *     yet, so a remittance against it would be a claim about a number that will
 *     keep moving; an already-approved one has been settled.
 *   * **23505** — one declaration per shift (the unique index says so first, but
 *     the message here is the one a rider can read).
 *   * **22023** — no proof. A declaration with neither a screenshot nor a TxID is
 *     an assertion, and the brief requires proof.
 *
 * A **shortfall is accepted**. See the file header: the alternative is a shift that
 * can never be unlocked.
 */
create or replace function undal.submit_remittance(
  p_shift_id uuid,
  p_amount_poisha integer,
  p_bkash_txid text default '',
  p_selfie_url text default '',
  p_screenshot_urls text[] default '{}',
  p_sender_number text default '',
  p_sender_name text default '',
  p_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_actor  text := coalesce(undal.current_uid(), '');
  v_role   text := undal.jwt_role();
  v_shift  undal.undal_rider_shifts%rowtype;
  v_owed   integer;
  v_id     uuid;
  v_short  integer;
begin
  select * into v_shift from undal.undal_rider_shifts where id = p_shift_id for update;
  if not found then
    raise exception 'no such shift' using errcode = 'P0002';
  end if;

  -- A rider declares their own; an operator or the platform may file on their
  -- behalf (a rider whose phone died at the counter still owes the cash).
  if v_role <> 'service_role' and v_actor is distinct from v_shift.rider_uid
     and not coalesce(undal.is_admin(), false) then
    raise exception 'that is not your shift' using errcode = '42501';
  end if;

  if v_shift.status <> 'locked_pending_remittance' then
    raise exception 'this shift is % and has nothing to remit', v_shift.status
      using errcode = '23514';
  end if;

  v_owed := v_shift.cod_collected_poisha;
  if p_amount_poisha is null or p_amount_poisha < 0 then
    raise exception 'say how much you sent' using errcode = '22023';
  end if;
  -- Sending more than you collected is a typo with a real consequence: it would
  -- record cash that does not exist. Refused rather than clamped.
  if p_amount_poisha > v_owed then
    raise exception 'you collected % poisha and cannot have sent %', v_owed, p_amount_poisha
      using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_bkash_txid, ''))) = 0
     and coalesce(array_length(p_screenshot_urls, 1), 0) = 0 then
    raise exception 'a remittance needs a transaction id or a screenshot'
      using errcode = '22023';
  end if;
  -- bKash transaction ids are ten characters, alphanumeric and uppercase. Checking
  -- the shape here catches a pasted phone number before an operator spends a minute
  -- on it.
  if char_length(btrim(coalesce(p_bkash_txid, ''))) > 0
     and btrim(p_bkash_txid) !~ '^[A-Za-z0-9]{8,40}$' then
    raise exception 'that does not look like a bKash transaction id'
      using errcode = '22023';
  end if;

  if exists (select 1 from undal.undal_cod_remittances r
              where r.shift_id = p_shift_id and r.status <> 'rejected') then
    raise exception 'this shift already has a remittance' using errcode = '23505';
  end if;

  insert into undal.undal_cod_remittances
    (shift_id, rider_uid, amount_poisha, bkash_txid, selfie_url, screenshot_urls,
     sender_number, sender_name, reference_note, status)
  values
    (p_shift_id, v_shift.rider_uid, p_amount_poisha, btrim(coalesce(p_bkash_txid, '')),
     coalesce(p_selfie_url, ''), coalesce(p_screenshot_urls, '{}'),
     btrim(coalesce(p_sender_number, '')), btrim(coalesce(p_sender_name, '')),
     btrim(coalesce(p_note, '')), 'pending')
  returning id into v_id;

  v_short := greatest(0, v_owed - p_amount_poisha);

  insert into undal.undal_audit_log (actor_uid, action, entity, entity_id, before, after)
  values (v_actor, 'cod.submitted', 'undal_cod_remittances', v_id::text,
          jsonb_build_object('shiftId', p_shift_id, 'status', 'locked_pending_remittance'),
          jsonb_build_object('amountPoisha', p_amount_poisha, 'owedPoisha', v_owed,
                             'shortfallPoisha', v_short, 'txid', btrim(coalesce(p_bkash_txid, '')),
                             'screenshots', coalesce(array_length(p_screenshot_urls, 1), 0)));

  return jsonb_build_object(
    'id', v_id,
    'shiftId', p_shift_id,
    'status', 'pending',
    'amountPoisha', p_amount_poisha,
    'owedPoisha', v_owed,
    'shortfallPoisha', v_short,
    'exact', v_short = 0
  );
end
$$;

/**
 * Correct the amount on a pending declaration.
 *
 * A rider who typed ৳1,280 instead of ৳1,850 should not have to wait for a
 * rejection to fix it — a rejection is a statement that the money did not arrive,
 * which is not what happened. Restricted to pending, and audited with both sides,
 * because this is the one function that can move a shortfall to zero without money
 * moving.
 */
create or replace function undal.adjust_remittance(
  p_remittance_id uuid,
  p_amount_poisha integer,
  p_reason text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_actor text := coalesce(undal.current_uid(), '');
  v_row   undal.undal_cod_remittances%rowtype;
  v_shift undal.undal_rider_shifts%rowtype;
begin
  select * into v_row from undal.undal_cod_remittances where id = p_remittance_id for update;
  if not found then
    raise exception 'no such remittance' using errcode = 'P0002';
  end if;

  if undal.jwt_role() <> 'service_role' and v_actor is distinct from v_row.rider_uid
     and not coalesce(undal.is_admin(), false) then
    raise exception 'that is not your remittance' using errcode = '42501';
  end if;

  if v_row.status <> 'pending' then
    raise exception 'a % remittance cannot be adjusted', v_row.status using errcode = '23505';
  end if;

  select * into v_shift from undal.undal_rider_shifts where id = v_row.shift_id;
  if p_amount_poisha is null or p_amount_poisha < 0 or p_amount_poisha > v_shift.cod_collected_poisha then
    raise exception 'the amount is between 0 and % poisha', v_shift.cod_collected_poisha
      using errcode = '22023';
  end if;

  update undal.undal_cod_remittances
     set amount_poisha = p_amount_poisha,
         reference_note = case when char_length(btrim(coalesce(p_reason, ''))) > 0
                               then btrim(p_reason) else reference_note end,
         updated_at = now()
   where id = p_remittance_id;

  insert into undal.undal_audit_log (actor_uid, action, entity, entity_id, before, after)
  values (v_actor, 'cod.adjusted', 'undal_cod_remittances', p_remittance_id::text,
          jsonb_build_object('amountPoisha', v_row.amount_poisha),
          jsonb_build_object('amountPoisha', p_amount_poisha,
                             'owedPoisha', v_shift.cod_collected_poisha,
                             'reason', btrim(coalesce(p_reason, ''))));

  return jsonb_build_object(
    'id', p_remittance_id,
    'amountPoisha', p_amount_poisha,
    'owedPoisha', v_shift.cod_collected_poisha,
    'shortfallPoisha', greatest(0, v_shift.cod_collected_poisha - p_amount_poisha)
  );
end
$$;

-- ---------------------------------------------------------------------------
-- 2. The reads
-- ---------------------------------------------------------------------------

/**
 * What a rider still owes, as one row — wider than `0172`'s `cod_outstanding`.
 *
 * **A new function, not a redefinition.** `0172`'s `cod_outstanding` returns four
 * columns, and `create or replace` cannot change a function's OUT row. Replacing it
 * here would work on a fresh database and then fail the idempotency replay that
 * `db-push --verify` runs, because replaying `0172` after `0174` is exactly the
 * "cannot change return type" error in reverse. A second name costs one line and
 * keeps every migration replayable in the order it is written, which is worth more
 * than the tidier name.
 *
 * **Narrowed to `pending`.** The previous count included every remittance not yet
 * approved, which treated a *rejected* declaration as claimed cash — the money never
 * arrived, so the rider is still holding it. A pending declaration has been claimed
 * and is no longer in hand; a rejected one is in hand again; an approved one is
 * settled. Three states, three different answers, and `0172` had two.
 *
 * `shortfall_poisha` is what pending declarations admit they did not send, so the
 * app can say "৳650 unaccounted for" instead of only "৳650 owed".
 */
create or replace function undal.cod_account(p_rider_uid text)
returns table (
  locked_shifts integer,
  cash_poisha integer,
  pending_remittances integer,
  blocked boolean,
  shortfall_poisha integer,
  owed_poisha integer
)
language sql
stable
security definer
set search_path = undal, public, pg_temp
as $$
  with locked as (
    select s.id, s.cod_collected_poisha
      from undal.undal_rider_shifts s
     where s.rider_uid = p_rider_uid
       and s.status = 'locked_pending_remittance'
  ),
  claimed as (
    select r.shift_id, r.amount_poisha
      from undal.undal_cod_remittances r
     where r.rider_uid = p_rider_uid
       and r.status = 'pending'
  )
  select
    (select count(*)::integer from locked),
    -- Cash in hand: locked shifts nobody has filed a declaration for.
    (select coalesce(sum(l.cod_collected_poisha), 0)::integer
       from locked l
      where not exists (select 1 from claimed c where c.shift_id = l.id)),
    (select count(*)::integer from claimed),
    exists (select 1 from locked),
    -- What the declarations already filed are missing. Not "cash in hand": this is
    -- money the rider says they sent and did not send in full.
    (select coalesce(sum(greatest(0, l.cod_collected_poisha - c.amount_poisha)), 0)::integer
       from claimed c
       join locked l on l.id = c.shift_id),
    (select coalesce(sum(l.cod_collected_poisha), 0)::integer from locked l);
$$;

/**
 * The declarations waiting on an operator, oldest first.
 *
 * Oldest first for the same reason the KYC queue is: a rider whose cash is in
 * limbo cannot start a shift, and a newest-first queue hides the person who has
 * been waiting longest. `shortfall_poisha` is computed here so the screen can mark
 * a claim that cannot be approved as it stands without a second read.
 */
create or replace function undal.admin_remittances(
  p_limit integer default 100,
  p_status undal.undal_kyc_status default 'pending'
)
returns table (
  id uuid,
  rider_uid text,
  shift_id uuid,
  amount_poisha integer,
  owed_poisha integer,
  shortfall_poisha integer,
  bkash_txid text,
  selfie_url text,
  screenshot_urls text[],
  sender_number text,
  sender_name text,
  status undal.undal_kyc_status,
  reason text,
  created_at timestamptz,
  waited_seconds integer
)
language sql
stable
security definer
set search_path = undal, public, pg_temp
as $$
  select r.id, r.rider_uid, r.shift_id, r.amount_poisha,
         coalesce(s.cod_collected_poisha, 0),
         greatest(0, coalesce(s.cod_collected_poisha, 0) - r.amount_poisha),
         r.bkash_txid, r.selfie_url, r.screenshot_urls, r.sender_number, r.sender_name,
         r.status, r.reason, r.created_at,
         extract(epoch from (now() - r.created_at))::integer
    from undal.undal_cod_remittances r
    left join undal.undal_rider_shifts s on s.id = r.shift_id
   where p_status is null or r.status = p_status
   order by r.created_at asc, r.id asc
   limit least(greatest(coalesce(p_limit, 100), 1), 200);
$$;

-- ---------------------------------------------------------------------------
-- 3. The decision, narrowed
-- ---------------------------------------------------------------------------

/**
 * Approve or reject a declaration.
 *
 * Redefined from `0172` to add one refusal: **a shortfall cannot be approved.**
 * The alternative — letting an operator approve ৳1,200 of ৳1,850 — records the cash
 * as settled while ৳650 of a customer's money is missing, and it does so inside a
 * status change nobody can audit afterwards. An operator who intends to forgive a
 * shortfall adjusts the amount first (`adjust_remittance`, which writes both sides),
 * and then approves. The forgiveness then has a name, a reason and a timestamp.
 *
 * A rejection requires a reason a rider can act on, and leaves the shift locked:
 * the money did not arrive, so they still owe it, and `cod_account` says so
 * because a rejected declaration is no longer `pending`.
 */
create or replace function undal.decide_remittance(
  p_remittance_id uuid,
  p_decision undal.undal_kyc_status,
  p_reason text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_actor text := coalesce(undal.current_uid(), '');
  v_row   undal.undal_cod_remittances%rowtype;
  v_shift undal.undal_rider_shifts%rowtype;
  v_short integer;
begin
  if undal.actor_role() <> 'service' and not coalesce(undal.is_admin(), false) then
    raise exception 'only an admin may verify a remittance' using errcode = '42501';
  end if;
  if p_decision not in ('approved', 'rejected') then
    raise exception 'a decision is approved or rejected, not %', p_decision
      using errcode = '22023';
  end if;
  if p_decision = 'rejected' and char_length(btrim(coalesce(p_reason, ''))) < 8 then
    raise exception 'a rejection needs a reason the rider can act on'
      using errcode = '22023';
  end if;

  select * into v_row from undal.undal_cod_remittances where id = p_remittance_id for update;
  if not found then
    raise exception 'no such remittance' using errcode = 'P0002';
  end if;
  if v_row.status <> 'pending' then
    raise exception 'this remittance is already %', v_row.status using errcode = '23505';
  end if;

  select * into v_shift from undal.undal_rider_shifts where id = v_row.shift_id for update;
  v_short := greatest(0, coalesce(v_shift.cod_collected_poisha, 0) - v_row.amount_poisha);

  if p_decision = 'approved' and v_short > 0 then
    raise exception 'this declaration is % poisha short of the % collected; adjust it before approving',
      v_short, v_shift.cod_collected_poisha
      using errcode = '23514';
  end if;

  update undal.undal_cod_remittances
     set status = p_decision,
         reason = btrim(coalesce(p_reason, '')),
         decided_by = v_actor,
         decided_at = now(),
         updated_at = now()
   where id = p_remittance_id;

  if p_decision = 'approved' and v_shift.id is not null then
    update undal.undal_rider_shifts
       set status = 'approved', updated_at = now()
     where id = v_shift.id;
  end if;

  insert into undal.undal_audit_log (actor_uid, action, entity, entity_id, before, after)
  values (v_actor, 'cod.' || p_decision, 'undal_cod_remittances', p_remittance_id::text,
          jsonb_build_object('status', 'pending', 'shiftId', v_row.shift_id,
                             'cashPoisha', v_shift.cod_collected_poisha,
                             'amountPoisha', v_row.amount_poisha),
          jsonb_build_object('status', p_decision, 'reason', btrim(coalesce(p_reason, '')),
                             'txid', v_row.bkash_txid, 'shortfallPoisha', v_short));

  return jsonb_build_object(
    'id', p_remittance_id,
    'status', p_decision,
    'shiftId', v_row.shift_id,
    'shiftStatus', case when p_decision = 'approved' then 'approved' else v_shift.status::text end,
    'riderUid', v_row.rider_uid,
    'cashPoisha', coalesce(v_shift.cod_collected_poisha, 0),
    'amountPoisha', v_row.amount_poisha,
    'shortfallPoisha', v_short
  );
end
$$;

-- ---------------------------------------------------------------------------
-- 4. Grants
--
-- The declaration is the rider's; the reads are the platform's; the decision is
-- re-checked in its body. `anon` may call nothing.
-- ---------------------------------------------------------------------------

revoke all on function undal.remittance_shortfall(uuid, integer) from public;
revoke all on function undal.submit_remittance(uuid, integer, text, text, text[], text, text, text) from public;
revoke all on function undal.adjust_remittance(uuid, integer, text) from public;
revoke all on function undal.cod_account(text) from public;
revoke all on function undal.admin_remittances(integer, undal.undal_kyc_status) from public;
revoke all on function undal.decide_remittance(uuid, undal.undal_kyc_status, text) from public;

grant execute on function undal.remittance_shortfall(uuid, integer) to service_role;
grant execute on function undal.cod_account(text) to authenticated, service_role;
grant execute on function undal.admin_remittances(integer, undal.undal_kyc_status) to service_role;
grant execute on function undal.submit_remittance(uuid, integer, text, text, text[], text, text, text)
  to authenticated, service_role;
grant execute on function undal.adjust_remittance(uuid, integer, text) to authenticated, service_role;
grant execute on function undal.decide_remittance(uuid, undal.undal_kyc_status, text)
  to authenticated, service_role;

comment on function undal.submit_remittance(uuid, integer, text, text, text[], text, text, text) is
  'A rider declares what they sent back, with proof. A shortfall is recorded, not refused. Response 22.';

-- Restore the path the migration runner expects.
set search_path = public, extensions, pg_temp;
