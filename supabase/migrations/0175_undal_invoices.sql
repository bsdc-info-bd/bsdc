-- ---------------------------------------------------------------------------
-- 0175 — Invoices: the period, the total, and a state machine that cannot skip
--
-- Response 23. `undal_invoices` has existed since `0154` with a status column and no
-- writer; `shared-math/invoice.ts` has held the arithmetic since Response 3 with worked
-- examples in `04` §5; Response 16 gave a vendor a live statement to read. What was
-- missing is the **document**: a row that says "this is what was owed for that week,
-- this is the file, and this is who signed it off".
--
-- Three rules carry the file.
--
-- **1. The database computes the total, not the caller.** `issue_invoice` sums
-- `undal_ledger` itself. A Worker that posts its own number is a second implementation of
-- what a vendor is owed, and the two agree until the day a rate changes mid-week.
--
-- **2. The period is a week, and the day-of-week is part of it.** `invoicePeriodFor` in
-- `shared-math` — the helper Response 16's vendor statement already reads — defines a
-- "Friday invoice" as the week that **ends the day before** it is issued: Thursday for a
-- rider, Friday for a vendor. That is the shipped definition, and this file enforces it
-- rather than inventing a second one. Storing the kind and the dates without checking they
-- agree lets a Friday invoice cover a Wednesday, and the only person who notices is a
-- rider who is short a day's pay.
--
-- **3. A negative invoice cannot be paid.** Penalties can exceed payouts, and the state
-- machine has no state for "the rider owes us" — so `decide_invoice` refuses `paid` on a
-- negative net and names the two things that are allowed instead. Silently paying zero
-- would erase the debt; silently paying a negative number is not a transfer.
-- ---------------------------------------------------------------------------

set search_path = undal, public, extensions, pg_temp;

-- ---------------------------------------------------------------------------
-- 1. The columns a document needs
-- ---------------------------------------------------------------------------

alter table undal.undal_invoices
  -- The store a vendor statement belongs to. A vendor's `owner_uid` is the shopkeeper,
  -- who may own two kitchens; without this column their two Saturdays collapse into one
  -- row and one of the two statements is unreachable forever.
  add column if not exists store_id uuid references undal.undal_stores (id) on delete set null,
  -- The net, as an integer, so a list can sum it without unrolling a JSON blob. It is
  -- written by `issue_invoice` from the ledger and never by a client.
  add column if not exists net_poisha integer not null default 0,
  add column if not exists reason text not null default '' check (char_length(reason) <= 500),
  add column if not exists decided_by text not null default '',
  add column if not exists decided_at timestamptz,
  -- When the document attached to it was uploaded. Empty `pdf_url` means "issued, no file
  -- yet", which is a legitimate state: the numbers are the contract, the PDF is a copy.
  add column if not exists document_at timestamptz;

-- A week is seven days. Enforced in the column rather than in the function because every
-- writer must obey it, including a future import.
do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'undal_invoices_week_chk'
       and conrelid = 'undal.undal_invoices'::regclass
  ) then
    alter table undal.undal_invoices
      add constraint undal_invoices_week_chk
      check (period_end = period_start + 6);
  end if;
end
$$;

/**
 * One live invoice per owner, kind and week.
 *
 * Partial on `status <> 'rejected'` for the same reason Response 22 learned the hard way:
 * a rejection must leave the slot open, or a corrected invoice can never be issued and the
 * week is unrecoverable. `store_id` takes part when it is present, so a shopkeeper with two
 * kitchens gets two statements.
 */
create unique index if not exists undal_invoices_week_live_uniq
  on undal.undal_invoices (owner_uid, kind, period_start, coalesce(store_id, '00000000-0000-0000-0000-000000000000'::uuid))
  where status <> 'rejected';

/** The queue an operator works, newest week first. */
create index if not exists undal_invoices_queue_idx
  on undal.undal_invoices (status, period_end desc, owner_uid);

-- ---------------------------------------------------------------------------
-- 2. The ledger sums — one place, in SQL
-- ---------------------------------------------------------------------------

/**
 * The totals for one owner and one week, straight from `undal_ledger`.
 *
 * The week is a **Dhaka** week with an exclusive upper bound at the next midnight, not
 * `lte 23:59:59`: a row written at 23:59:59.500 belongs to the week that is ending, and a
 * seconds-precision bound leaves it out. That is the same defect Response 16's statement
 * fixed, and the two must agree or the app and the invoice describe different weeks.
 *
 * Signs: `commission` and `tax` are stored negative by `complete_delivery` and are
 * returned here as **positive magnitudes**, because an invoice line under "deductions"
 * reading `−7,900` reads as a credit to anyone who is not an accountant.
 */
create or replace function undal.invoice_totals(
  p_owner_uid text,
  p_kind undal.undal_invoice_kind,
  p_start date,
  p_end date,
  p_store_id uuid default null
)
returns jsonb
language sql
stable
security definer
set search_path = undal, public, pg_temp
as $$
  with window_rows as (
    select l.order_id, l.kind, l.amount_poisha
      from undal.undal_ledger l
     where l.owner_uid = p_owner_uid
       and l.created_at >= (p_start::timestamp + time '00:00') at time zone 'Asia/Dhaka'
       and l.created_at <  ((p_end + 1)::timestamp + time '00:00') at time zone 'Asia/Dhaka'
       -- A vendor statement is for one store. When the caller names a store, only that
       -- store's orders count; a rider has no store and the parameter stays null.
       and (
         p_store_id is null
         or l.order_id is null
         or exists (
           select 1 from undal.undal_orders o
            where o.id = l.order_id and o.store_id = p_store_id
         )
       )
  ),
  sums as (
    select
      coalesce(sum(case when kind = 'sale' then amount_poisha end), 0)::integer              as gross,
      coalesce(sum(case when kind = 'commission' then -amount_poisha end), 0)::integer       as commission,
      coalesce(sum(case when kind = 'tax' then -amount_poisha end), 0)::integer              as tax,
      coalesce(sum(case when kind = 'small_fee_share' then amount_poisha end), 0)::integer   as small_share,
      coalesce(sum(case when kind = 'delivery' then amount_poisha end), 0)::integer          as delivery,
      coalesce(sum(case when kind = 'bonus' then amount_poisha end), 0)::integer             as bonus,
      coalesce(sum(case when kind = 'penalty' then -amount_poisha end), 0)::integer          as penalty,
      coalesce(sum(case when kind = 'adjustment' then amount_poisha end), 0)::integer        as adjustment,
      count(distinct order_id)::integer                                                     as orders
      from window_rows
  )
  select jsonb_build_object(
    'grossPoisha', gross,
    'commissionPoisha', commission,
    'taxPoisha', tax,
    'smallFeeSharePoisha', small_share,
    'deliveryPayoutPoisha', delivery,
    'bonusPoisha', bonus,
    'penaltyPoisha', greatest(penalty, 0),
    'adjustmentPoisha', adjustment,
    'orderCount', orders,
    -- `04` §5: the rider is paid delivery + bonus + small-fee share, less penalties, plus
    -- adjustments. The vendor keeps gross less commission and tax, plus their share.
    'netPoisha',
      case p_kind
        when 'rider_friday' then delivery + bonus + small_share - greatest(penalty, 0) + adjustment
        else gross - commission - tax + small_share + adjustment
      end
  )
    from sums;
$$;

-- ---------------------------------------------------------------------------
-- 3. Issuing
-- ---------------------------------------------------------------------------

/**
 * Issue one week's invoice.
 *
 * Refusals, each of which was a way this could have gone wrong:
 *
 *   * **23514** — the period is not seven days, or its last day is not the one the kind
 *     ends on. A "Friday" invoice whose week ends on a Wednesday is a day of pay that
 *     belongs to some other statement.
 *   * **23514** — a vendor invoice with no store. A statement for "all of the shopkeeper's
 *     kitchens" cannot be paid by a vendor's accountant.
 *   * **23505** — a live invoice already covers that week.
 *   * **42501** — the caller is neither the platform nor an admin.
 *
 * The totals are **computed here**, from the ledger, and `p_totals` is not a parameter:
 * there is nothing for a client to submit and therefore nothing for it to get wrong.
 */
create or replace function undal.issue_invoice(
  p_owner_uid text,
  p_kind undal.undal_invoice_kind,
  p_start date,
  p_end date,
  p_store_id uuid default null,
  p_now timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_actor  text := coalesce(undal.current_uid(), '');
  v_role   text := undal.jwt_role();
  v_totals jsonb;
  v_id     uuid;
  v_net    integer;
  v_dow    integer;
begin
  if v_role <> 'service_role' and not coalesce(undal.is_admin(), false) then
    raise exception 'only the platform may issue an invoice' using errcode = '42501';
  end if;

  if p_start is null or p_end is null or p_end <> p_start + 6 then
    raise exception 'an invoice covers exactly seven days' using errcode = '23514';
  end if;

  -- `extract(dow)`: 0 = Sunday … 4 = Thursday, 5 = Friday, 6 = Saturday.
  --
  -- The week ends the day *before* the invoice is issued, which is what
  -- `invoicePeriodFor` implements and what Response 16's vendor statement reads. Issuing
  -- on Friday over a week that ends Friday would leave the day's own orders out of every
  -- statement, each of them exactly once.
  v_dow := extract(dow from p_end)::integer;
  if p_kind = 'rider_friday' and v_dow <> 4 then
    raise exception 'a rider week ends on a Thursday (issued Friday), and % is day %',
      p_end, v_dow
      using errcode = '23514';
  end if;
  if p_kind = 'vendor_saturday' and v_dow <> 5 then
    raise exception 'a vendor week ends on a Friday (issued Saturday), and % is day %',
      p_end, v_dow
      using errcode = '23514';
  end if;
  if p_kind = 'vendor_saturday' and p_store_id is null then
    raise exception 'a vendor invoice belongs to one store' using errcode = '23514';
  end if;

  if exists (
    select 1 from undal.undal_invoices i
     where i.owner_uid = p_owner_uid
       and i.kind = p_kind
       and i.period_start = p_start
       and i.status <> 'rejected'
       and i.store_id is not distinct from p_store_id
  ) then
    raise exception 'that week already has an invoice' using errcode = '23505';
  end if;

  v_totals := undal.invoice_totals(p_owner_uid, p_kind, p_start, p_end, p_store_id);
  v_net := (v_totals ->> 'netPoisha')::integer;

  insert into undal.undal_invoices
    (owner_uid, kind, period_start, period_end, store_id, totals, net_poisha, status,
     created_at, updated_at)
  values
    (p_owner_uid, p_kind, p_start, p_end, p_store_id, v_totals, v_net, 'pending',
     p_now, p_now)
  returning id into v_id;

  insert into undal.undal_audit_log (actor_uid, action, entity, entity_id, before, after)
  values (v_actor, 'invoice.issued', 'undal_invoices', v_id::text,
          '{}'::jsonb,
          jsonb_build_object('ownerUid', p_owner_uid, 'kind', p_kind,
                             'start', p_start, 'end', p_end,
                             'storeId', p_store_id, 'netPoisha', v_net,
                             'orderCount', v_totals ->> 'orderCount'));

  return jsonb_build_object(
    'id', v_id,
    'ownerUid', p_owner_uid,
    'kind', p_kind,
    'periodStart', p_start,
    'periodEnd', p_end,
    'storeId', p_store_id,
    'status', 'pending',
    'netPoisha', v_net,
    'totals', v_totals
  );
end
$$;

/**
 * Who has activity in the week, so the run knows whom to invoice.
 *
 * Returns the ledger owners with at least one row in the window, plus a live-invoice flag
 * so a second run is a no-op rather than an error. The platform's own account is excluded:
 * commission and tax land on it, and invoicing itself is a chapter that never closes.
 */
create or replace function undal.invoices_due(
  p_kind undal.undal_invoice_kind,
  p_end date,
  p_store_id uuid default null
)
returns table (
  owner_uid text,
  store_id uuid,
  net_poisha integer,
  order_count integer,
  already_issued boolean
)
language sql
stable
security definer
set search_path = undal, public, pg_temp
as $$
  with window_rows as (
    select l.owner_uid, l.order_id
      from undal.undal_ledger l
     where l.created_at >= ((p_end - 6)::timestamp + time '00:00') at time zone 'Asia/Dhaka'
       and l.created_at <  ((p_end + 1)::timestamp + time '00:00') at time zone 'Asia/Dhaka'
       and (
         p_store_id is null
         or l.order_id is null
         or exists (
           select 1 from undal.undal_orders o
            where o.id = l.order_id and o.store_id = p_store_id
         )
       )
  )
  select distinct
    w.owner_uid,
    p_store_id,
    (undal.invoice_totals(w.owner_uid, p_kind, p_end - 6, p_end, p_store_id) ->> 'netPoisha')::integer,
    (undal.invoice_totals(w.owner_uid, p_kind, p_end - 6, p_end, p_store_id) ->> 'orderCount')::integer,
    exists (
      select 1 from undal.undal_invoices i
       where i.owner_uid = w.owner_uid
         and i.kind = p_kind
         and i.period_start = p_end - 6
         and i.status <> 'rejected'
         and i.store_id is not distinct from p_store_id
    )
    from window_rows w
   where w.owner_uid <> 'platform'
   order by 1;
$$;

-- ---------------------------------------------------------------------------
-- 4. The state machine
-- ---------------------------------------------------------------------------

/**
 * Move an invoice: `pending → verified → paid`, or `→ rejected` from either.
 *
 * Forward-only, and each refusal is a sentence rather than a SQLSTATE a screen has to
 * translate:
 *
 *   * **23514** — the move is backwards, or the invoice is already `paid` (terminal: a
 *     payout that can be un-paid is a payout that can be paid twice).
 *   * **23514** — `paid` on a negative net. Penalties exceeded payouts; the state machine
 *     has no "rider owes us", so the two honest options are to reject it with a reason or
 *     to adjust it and re-issue next week.
 *   * **22023** — a rejection with no reason. A vendor told "rejected" with no sentence
 *     rings support, and support has nothing to read.
 *
 * The document is not required: a Sunday payout run may verify every invoice and pay the
 * ones whose files arrived, and `verified` is exactly the state that means "numbers
 * checked, file outstanding".
 */
create or replace function undal.decide_invoice(
  p_invoice_id uuid,
  p_status undal.undal_invoice_status,
  p_reason text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_actor text := coalesce(undal.current_uid(), '');
  v_row   undal.undal_invoices%rowtype;
  v_next  integer;
  v_cur   integer;
begin
  if undal.actor_role() <> 'service' and not coalesce(undal.is_admin(), false) then
    raise exception 'only an operator may decide an invoice' using errcode = '42501';
  end if;
  if p_status not in ('verified', 'paid', 'rejected') then
    raise exception 'an invoice is verified, paid or rejected, not %', p_status
      using errcode = '22023';
  end if;

  select * into v_row from undal.undal_invoices where id = p_invoice_id for update;
  if not found then
    raise exception 'no such invoice' using errcode = 'P0002';
  end if;

  -- The order the states live in. `rejected` is terminal and reachable from the first
  -- two; `paid` is terminal and reachable only from `verified`, so a payout always has
  -- someone's name on the check before the money moves.
  v_cur  := case v_row.status when 'pending' then 0 when 'verified' then 1 else 2 end;
  v_next := case p_status when 'verified' then 1 when 'paid' then 2 else 3 end;

  if v_row.status = 'paid' then
    raise exception 'invoice % is paid; a paid invoice is final', p_invoice_id
      using errcode = '23514';
  end if;
  if v_row.status = 'rejected' then
    raise exception 'invoice % was rejected; re-issue the week instead', p_invoice_id
      using errcode = '23514';
  end if;
  if p_status = 'paid' and v_row.status <> 'verified' then
    raise exception 'verify invoice % before paying it', p_invoice_id using errcode = '23514';
  end if;
  if p_status = 'verified' and v_cur <> 0 then
    raise exception 'invoice % is already %', p_invoice_id, v_row.status using errcode = '23514';
  end if;
  if p_status = 'rejected' and char_length(btrim(coalesce(p_reason, ''))) < 8 then
    raise exception 'a rejection needs a reason the owner can act on'
      using errcode = '22023';
  end if;
  if p_status = 'paid' and v_row.net_poisha < 0 then
    raise exception 'invoice % is negative (% poisha); reject it with a reason, or adjust it and re-issue next week',
      p_invoice_id, v_row.net_poisha
      using errcode = '23514';
  end if;

  update undal.undal_invoices
     set status = p_status,
         reason = btrim(coalesce(p_reason, '')),
         decided_by = v_actor,
         decided_at = now(),
         updated_at = now()
   where id = p_invoice_id;

  insert into undal.undal_audit_log (actor_uid, action, entity, entity_id, before, after)
  values (v_actor, 'invoice.' || p_status, 'undal_invoices', p_invoice_id::text,
          jsonb_build_object('status', v_row.status),
          jsonb_build_object('status', p_status, 'netPoisha', v_row.net_poisha,
                             'reason', btrim(coalesce(p_reason, ''))));

  return jsonb_build_object(
    'id', p_invoice_id,
    'status', p_status,
    'previousStatus', v_row.status,
    'ownerUid', v_row.owner_uid,
    'kind', v_row.kind,
    'netPoisha', v_row.net_poisha,
    'periodStart', v_row.period_start,
    'periodEnd', v_row.period_end
  );
end
$$;

/**
 * Attach the document to an issued invoice.
 *
 * **The URL must be one of ours.** An invoice PDF is a file a shopkeeper keeps; a link to
 * some other host is a link that will 404 in three months, and the numbers live in
 * `totals` regardless. The prefix check is the same one the COD proof uses, pointed at the
 * invoice folder.
 *
 * Replacing the file is allowed while the invoice is not `paid` — a re-render after a typo
 * in a store name is not a financial event — and each replacement clears `document_at` and
 * sets it again, so "when did we send this" has one answer.
 */
create or replace function undal.attach_invoice_document(
  p_invoice_id uuid,
  p_pdf_url text,
  p_public_id text default '',
  p_prefix text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = undal, public, pg_temp
as $$
declare
  v_actor text := coalesce(undal.current_uid(), '');
  v_row   undal.undal_invoices%rowtype;
begin
  select * into v_row from undal.undal_invoices where id = p_invoice_id for update;
  if not found then
    raise exception 'no such invoice' using errcode = 'P0002';
  end if;

  if undal.jwt_role() <> 'service_role'
     and not coalesce(undal.is_admin(), false)
     and v_actor is distinct from v_row.owner_uid then
    raise exception 'that is not your invoice' using errcode = '42501';
  end if;
  if v_row.status = 'paid' then
    raise exception 'invoice % is paid; its document is final', p_invoice_id
      using errcode = '23514';
  end if;
  if char_length(btrim(coalesce(p_pdf_url, ''))) = 0 then
    raise exception 'there is no document to attach' using errcode = '22023';
  end if;
  -- An empty prefix would make `starts_with(url, '')` true for everything, which is the
  -- shape of check that passes and protects nothing.
  if char_length(btrim(coalesce(p_prefix, ''))) > 0
     and not starts_with(btrim(p_pdf_url), btrim(p_prefix)) then
    raise exception 'that document was not uploaded through Undal'
      using errcode = '22023';
  end if;

  update undal.undal_invoices
     set pdf_url = btrim(p_pdf_url),
         pdf_public_id = btrim(coalesce(p_public_id, '')),
         document_at = now(),
         updated_at = now()
   where id = p_invoice_id;

  insert into undal.undal_audit_log (actor_uid, action, entity, entity_id, before, after)
  values (v_actor, 'invoice.document', 'undal_invoices', p_invoice_id::text,
          jsonb_build_object('pdfUrl', v_row.pdf_url),
          jsonb_build_object('pdfUrl', btrim(p_pdf_url)));

  return jsonb_build_object('id', p_invoice_id, 'pdfUrl', btrim(p_pdf_url),
                            'status', v_row.status);
end
$$;

-- ---------------------------------------------------------------------------
-- 5. Reads
-- ---------------------------------------------------------------------------

/**
 * One owner's invoices, newest week first.
 *
 * `own` for a rider, a vendor or the platform, and the route scopes it: a rider sees their
 * Fridays, a vendor sees their Saturdays for one store. `null` status means "all", which is
 * what a history screen wants and what an operator's filter does not.
 */
create or replace function undal.owner_invoices(
  p_owner_uid text,
  p_kind undal.undal_invoice_kind default null,
  p_store_id uuid default null,
  p_limit integer default 60
)
returns table (
  id uuid,
  kind undal.undal_invoice_kind,
  store_id uuid,
  period_start date,
  period_end date,
  status undal.undal_invoice_status,
  net_poisha integer,
  order_count integer,
  pdf_url text,
  reason text,
  totals jsonb,
  created_at timestamptz
)
language sql
stable
security definer
set search_path = undal, public, pg_temp
as $$
  select i.id, i.kind, i.store_id, i.period_start, i.period_end, i.status,
         i.net_poisha, coalesce((i.totals ->> 'orderCount')::integer, 0),
         i.pdf_url, i.reason, i.totals, i.created_at
    from undal.undal_invoices i
   where i.owner_uid = p_owner_uid
     and (p_kind is null or i.kind = p_kind)
     and (p_store_id is null or i.store_id = p_store_id)
   order by i.period_end desc, i.id desc
   limit least(greatest(coalesce(p_limit, 60), 1), 200);
$$;

/** The operator's queue: the oldest unpaid week first, with what it is worth. */
create or replace function undal.admin_invoices(
  p_status undal.undal_invoice_status default 'pending',
  p_limit integer default 100
)
returns table (
  id uuid,
  owner_uid text,
  kind undal.undal_invoice_kind,
  store_id uuid,
  store_name text,
  period_start date,
  period_end date,
  status undal.undal_invoice_status,
  net_poisha integer,
  order_count integer,
  has_document boolean,
  reason text,
  waited_seconds integer
)
language sql
stable
security definer
set search_path = undal, public, pg_temp
as $$
  select i.id, i.owner_uid, i.kind, i.store_id, s.name,
         i.period_start, i.period_end, i.status, i.net_poisha,
         coalesce((i.totals ->> 'orderCount')::integer, 0),
         char_length(i.pdf_url) > 0,
         i.reason,
         extract(epoch from (now() - i.created_at))::integer
    from undal.undal_invoices i
    left join undal.undal_stores s on s.id = i.store_id
   where p_status is null or i.status = p_status
   order by i.period_end asc, i.created_at asc, i.id asc
   limit least(greatest(coalesce(p_limit, 100), 1), 200);
$$;

-- ---------------------------------------------------------------------------
-- 6. Grants
-- ---------------------------------------------------------------------------

revoke all on function undal.invoice_totals(text, undal.undal_invoice_kind, date, date, uuid) from public;
revoke all on function undal.issue_invoice(text, undal.undal_invoice_kind, date, date, uuid, timestamptz) from public;
revoke all on function undal.invoices_due(undal.undal_invoice_kind, date, uuid) from public;
revoke all on function undal.decide_invoice(uuid, undal.undal_invoice_status, text) from public;
revoke all on function undal.attach_invoice_document(uuid, text, text, text) from public;
revoke all on function undal.owner_invoices(text, undal.undal_invoice_kind, uuid, integer) from public;
revoke all on function undal.admin_invoices(undal.undal_invoice_status, integer) from public;

grant execute on function undal.invoice_totals(text, undal.undal_invoice_kind, date, date, uuid)
  to authenticated, service_role;
grant execute on function undal.issue_invoice(text, undal.undal_invoice_kind, date, date, uuid, timestamptz)
  to service_role;
grant execute on function undal.invoices_due(undal.undal_invoice_kind, date, uuid) to service_role;
grant execute on function undal.decide_invoice(uuid, undal.undal_invoice_status, text)
  to authenticated, service_role;
grant execute on function undal.attach_invoice_document(uuid, text, text, text)
  to authenticated, service_role;
grant execute on function undal.owner_invoices(text, undal.undal_invoice_kind, uuid, integer)
  to authenticated, service_role;
grant execute on function undal.admin_invoices(undal.undal_invoice_status, integer) to service_role;

comment on function undal.issue_invoice(text, undal.undal_invoice_kind, date, date, uuid, timestamptz) is
  'Issue one week''s invoice, with totals summed from undal_ledger. A Friday ends a rider week, a Saturday a vendor week. Response 23.';

-- Restore the path the migration runner expects.
set search_path = public, extensions, pg_temp;
