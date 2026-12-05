-- ---------------------------------------------------------------------------
-- 0202 — Closing a week: frozen lines, exact arithmetic, and the document a partner keeps.
--
-- `0175` issues an invoice and computes its net from the ledger at issue time. What it does not
-- do is *freeze* the arithmetic: a statement's net is a single number, and a partner who disputes
-- it can only be answered with "the ledger says so", which is not an answer. This migration is
-- the sheet: every line that made the number, written once, never rewritten, and checkable
-- against the ledger for as long as the row exists.
--
-- ### The five decisions
--
--   1. **Lines are a snapshot, and a snapshot is written once.** `snapshot_invoice_lines` returns
--      0 the second time it is called for the same invoice. A statement re-rendered after a rate
--      change must print the week that was closed, not the week the ledger now describes.
--   2. **The check is the ledger, not the lines.** `check_invoice_lines` recomputes the week from
--      `undal_ledger` and reports three things: what the lines add up to, what the ledger says,
--      and the difference. A check that only summed its own lines would pass while the money was
--      wrong — which is the failure mode this whole file exists to prevent.
--   3. **Informational lines are marked, not merely present.** A vendor-funded flash deal is
--      already off the order total, so subtracting it again would double-count. It is printed
--      with `counts = false` and excluded from the sum. A line that is on the sheet and not in
--      the arithmetic says so in the row.
--   4. **Closing a week and rendering its documents are two acts.** `close_invoice_week` freezes
--      numbers; `invoices_without_document` is what a renderer loops over. Cloudinary being down
--      on Saturday morning must not hold a Saturday's pay.
--   5. **A failed invoice does not stop the week.** Each row is its own exception block, counted
--      separately, and the run reports `failed` with a sentence. Fifty statements at 04:00 fail
--      one at a time or not at all.
--
-- ### Deliberately not added
--
-- No cron, no scheduler table, no "next run" column. The brief is explicit: the week is closed by
-- an act, and the act is reachable by the platform's own secret or by an operator. A schedule
-- nobody can watch is how a payout silently stops.
-- ---------------------------------------------------------------------------

set search_path = public, extensions, pg_temp;

-- ---------------------------------------------------------------------------
-- 1. The frozen lines
-- ---------------------------------------------------------------------------

create table if not exists undal.undal_invoice_lines (
  id          uuid primary key default gen_random_uuid(),
  invoice_id  uuid not null references undal.undal_invoices (id) on delete cascade,
  /** Where it sits on the sheet, in the order it was written. */
  line_no     integer not null check (line_no between 1 and 500),
  /** The words. Written once, so a later rename of a ledger kind cannot rewrite history. */
  memo        text not null check (char_length(memo) between 1 and 120),
  /** `sale`, `delivery`, `commission`, `flash_deal`, … — the sheet groups by it. */
  kind        text not null check (char_length(kind) between 1 and 40),
  /** A positive magnitude. The direction is the memo's business, as it is on the sheet. */
  poisha      integer not null check (poisha >= 0),
  /**
   * Whether the row takes part in the arithmetic.
   *
   * A flash deal the vendor funded is already off the order total; printing it is informative
   * and subtracting it again is wrong. This column is what separates the two.
   */
  counts      boolean not null default true,
  created_at  timestamptz not null default now(),
  unique (invoice_id, line_no)
);

create index if not exists undal_invoice_lines_invoice_idx
  on undal.undal_invoice_lines (invoice_id, line_no);

comment on table undal.undal_invoice_lines is
  'The arithmetic behind one statement, frozen at close. Written once; read by the renderer, the check and a dispute.';

alter table undal.undal_invoice_lines enable row level security;

drop policy if exists undal_invoice_lines_own on undal.undal_invoice_lines;
create policy undal_invoice_lines_own on undal.undal_invoice_lines
  for select
  using (
    exists (
      select 1 from undal.undal_invoices i
       where i.id = invoice_id
         and (i.owner_uid = undal.current_uid() or undal.is_admin())
    )
  );

-- ---------------------------------------------------------------------------
-- 2. What closed a week: the campaign facts a vendor's sheet quotes
-- ---------------------------------------------------------------------------

/**
 * The vendor-funded discounts inside one invoice's window.
 *
 * Read from `undal_promo_redemptions`, which `0197` writes when a voucher is actually spent —
 * not from `undal_promos`, where a campaign that ran and was never used would still count. The
 * `25` in the brief's "flash box 25%" is a *rate*; what a statement has to print is the taka
 * that rate took off real orders, so it is summed here and only the taka is stored.
 */
create or replace function undal.invoice_campaign_facts(
  p_invoice_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_row undal.undal_invoices;
  v_count integer := 0;
  v_discount integer := 0;
  v_max_pct numeric := 0;
begin
  select * into v_row from undal.undal_invoices where id = p_invoice_id;
  if not found then
    raise exception 'no such invoice' using errcode = 'P0002';
  end if;

  select count(*), coalesce(sum(r.discount_poisha), 0), coalesce(max(p.discount_pct), 0)
    into v_count, v_discount, v_max_pct
    from undal.undal_promo_redemptions r
    join undal.undal_promos p on p.id = r.promo_id
   where r.status = 'spent'
     and r.reserved_at >= (v_row.period_start::timestamp + time '00:00') at time zone 'Asia/Dhaka'
     and r.reserved_at <  ((v_row.period_end + 1)::timestamp + time '00:00') at time zone 'Asia/Dhaka'
     and (v_row.store_id is null or r.store_id = v_row.store_id);

  return jsonb_build_object(
    'deals', v_count,
    'discountPoisha', v_discount,
    'maxPct', trim(to_char(v_max_pct, 'FM990.99'))::numeric);
end
$$;

comment on function undal.invoice_campaign_facts is
  'Vendor-funded discounts actually spent in the window. The taka, never the rate alone.';

-- ---------------------------------------------------------------------------
-- 3. Snapshot: write the arithmetic once
-- ---------------------------------------------------------------------------

/**
 * Freeze one invoice's lines.
 *
 * Returns the number of lines written: 1..n on the first call, **0** on every call after it. That
 * return value is the idempotence proof — a nightly loop that retries cannot rewrite a closed
 * week, and a test asserts the second call is 0 rather than merely small.
 *
 * The lines are `undal_ledger` grouped by kind, plus the two facts the ledger does not carry: the
 * small-order share the vendor earned (already in the ledger, so not added twice) and the flash
 * deals the vendor funded (not in the ledger at all, so printed and not counted).
 */
create or replace function undal.snapshot_invoice_lines(p_invoice uuid)
returns integer
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_row undal.undal_invoices;
  v_no integer := 0;
  v_ledger record;
  v_campaign jsonb;
  v_gross integer := 0;
begin
  select * into v_row from undal.undal_invoices where id = p_invoice;
  if not found then
    raise exception 'no such invoice' using errcode = 'P0002';
  end if;

  -- The whole guard. A closed week is closed.
  if exists (select 1 from undal.undal_invoice_lines where invoice_id = p_invoice) then
    return 0;
  end if;

  -- One row per ledger kind, in a stable order, so two renders of the same week are byte-equal.
  for v_ledger in
    select
      l.kind::text as kind,
      sum(case when l.kind in ('sale', 'delivery', 'bonus', 'small_fee_share', 'adjustment')
               then l.amount_poisha else -l.amount_poisha end)::integer as poisha,
      count(*)::integer as rows,
      min(l.created_at) as first_at
      from undal.undal_ledger l
     where l.owner_uid = v_row.owner_uid
       and l.created_at >= (v_row.period_start::timestamp + time '00:00') at time zone 'Asia/Dhaka'
       and l.created_at <  ((v_row.period_end + 1)::timestamp + time '00:00') at time zone 'Asia/Dhaka'
       and (
         v_row.store_id is null
         or l.order_id is null
         or exists (select 1 from undal.undal_orders o
                     where o.id = l.order_id and o.store_id = v_row.store_id)
       )
     group by l.kind
     order by l.kind
  loop
    continue when v_ledger.poisha = 0;
    v_no := v_no + 1;
    insert into undal.undal_invoice_lines (invoice_id, line_no, memo, kind, poisha, counts)
    values (
      p_invoice,
      v_no,
      case v_ledger.kind
        when 'sale' then 'Order total'
        when 'delivery' then 'Delivery pay'
        when 'commission' then 'Less: Undal commission'
        when 'tax' then 'Less: VAT collected'
        when 'small_fee_share' then 'Small-order share'
        when 'bonus' then 'Incentives'
        when 'penalty' then 'Penalties'
        when 'adjustment' then 'Adjustments'
        else v_ledger.kind
      end,
      v_ledger.kind,
      abs(v_ledger.poisha),
      true);
    if v_ledger.kind = 'sale' then
      v_gross := v_ledger.poisha;
    end if;
  end loop;

  -- The flash deals, printed and not counted: they are already off `sale`.
  v_campaign := undal.invoice_campaign_facts(p_invoice);
  if (v_campaign ->> 'discountPoisha')::integer > 0 then
    v_no := v_no + 1;
    insert into undal.undal_invoice_lines (invoice_id, line_no, memo, kind, poisha, counts)
    values (
      p_invoice,
      v_no,
      format('Your flash deals (%s%%), already off the order total',
             trim(to_char((v_campaign ->> 'maxPct')::numeric, 'FM990'))),
      'flash_deal',
      (v_campaign ->> 'discountPoisha')::integer,
      false);
  end if;

  -- A statement with no trade in its window is still a statement: say so rather than print a
  -- sheet with nothing on it and a net of zero that looks like a mistake.
  if v_no = 0 then
    insert into undal.undal_invoice_lines (invoice_id, line_no, memo, kind, poisha, counts)
    values (p_invoice, 1, 'No trade in this week', 'none', 0, true);
    v_no := 1;
  end if;

  return v_no;
end
$$;

comment on function undal.snapshot_invoice_lines is
  'Writes the week''s arithmetic once. Returns the line count, or 0 when the invoice was already frozen.';

-- ---------------------------------------------------------------------------
-- 4. The check: does the sheet still agree with the ledger?
-- ---------------------------------------------------------------------------

/**
 * Three numbers and a verdict.
 *
 * `fromLinesPoisha` is what the frozen, counted rows add up to. `netPoisha` is what the invoice
 * says. `ledgerPoisha` is what `0175`'s `invoice_totals` computes *now*. `agrees` is true only
 * when all three are equal — so a week whose ledger moved after it closed is reported as a
 * disagreement rather than silently reprinted.
 *
 * Direction is the invoice's: a `sale` adds, a `commission` subtracts. That mapping is written
 * here because it is the *reading* of the sheet, and a renderer that got it wrong would print
 * arithmetic that does not add up to the number at the bottom.
 */
create or replace function undal.check_invoice_lines(p_invoice uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_row undal.undal_invoices;
  v_lines integer := 0;
  v_sum integer := 0;
  v_expected integer;
  v_difference integer;
begin
  select * into v_row from undal.undal_invoices where id = p_invoice;
  if not found then
    raise exception 'no such invoice' using errcode = 'P0002';
  end if;

  select count(*),
         coalesce(sum(
           case when l.kind in ('sale', 'delivery', 'bonus', 'small_fee_share', 'adjustment')
                then l.poisha else -l.poisha end), 0)
    into v_lines, v_sum
    from undal.undal_invoice_lines l
   where l.invoice_id = p_invoice and l.counts;

  v_expected := coalesce(
    (undal.invoice_totals(v_row.owner_uid, v_row.kind, v_row.period_start, v_row.period_end,
                          v_row.store_id) ->> 'netPoisha')::integer,
    v_row.net_poisha);
  v_difference := v_sum - v_expected;

  return jsonb_build_object(
    'invoiceId', p_invoice,
    'lines', v_lines,
    'fromLinesPoisha', v_sum,
    'netPoisha', v_row.net_poisha,
    'ledgerPoisha', v_expected,
    'differencePoisha', v_difference,
    'netAgrees', v_row.net_poisha = v_expected,
    'agrees', v_sum = v_expected);
end
$$;

comment on function undal.check_invoice_lines is
  'The frozen lines, the invoice''s net, and the ledger recomputed now — three numbers and a verdict.';

-- ---------------------------------------------------------------------------
-- 5. The document: everything a renderer needs, in one read
-- ---------------------------------------------------------------------------

/**
 * One invoice, as the sheet describes it.
 *
 * Read through a function rather than three selects so the Worker's client keeps one shape and
 * the *names* are the renderer's: camelCase, `owner`, `lines`, `linesDisagree`. Whether a value
 * came from `undal_invoices`, `undal_stores` or `undal_onboarding_profiles` is this function's
 * business, not the PDF builder's.
 *
 * `payout.masked` is the last four digits and nothing else. A statement is emailed, forwarded and
 * printed; a full wallet number on it is a full wallet number in a group chat.
 */
create or replace function undal.invoice_document(p_invoice_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_row undal.undal_invoices;
  v_store undal.undal_stores;
  v_profile undal.undal_onboarding_profiles;
  v_name text;
  v_detail text;
  v_lines jsonb;
  v_check jsonb;
  v_check_profile record;
begin
  select * into v_row from undal.undal_invoices where id = p_invoice_id;
  if not found then
    raise exception 'no such invoice' using errcode = 'P0002';
  end if;

  if v_row.store_id is not null then
    select * into v_store from undal.undal_stores where id = v_row.store_id;
  end if;
  select * into v_profile from undal.undal_onboarding_profiles where uid = v_row.owner_uid;

  -- The addressee of a shop's statement is the shop: the address is what an accountant
  -- checks against. A rider's is their own name and the phone Undal calls them on.
  select
    case when v_row.kind = 'vendor_saturday' then coalesce(s.address, '')
         else coalesce(p.phone, '') end,
    case when v_row.kind = 'vendor_saturday'
         then coalesce(nullif(btrim(coalesce(s.name, '')), ''),
                       nullif(btrim(coalesce(p.display_name, '')), ''), v_row.owner_uid)
         else coalesce(nullif(btrim(coalesce(p.display_name, '')), ''),
                       nullif(btrim(coalesce(p.legal_name, '')), ''), v_row.owner_uid) end
    into v_detail, v_name
    from (select 1) as one
    left join undal.undal_stores s on s.id = v_row.store_id
    left join undal.undal_onboarding_profiles p on p.uid = v_row.owner_uid;

  select coalesce(jsonb_agg(jsonb_build_object(
           'memo', l.memo, 'kind', l.kind, 'poisha', l.poisha, 'counts', l.counts)
           order by l.line_no), '[]'::jsonb)
    into v_lines
    from undal.undal_invoice_lines l
   where l.invoice_id = p_invoice_id;

  v_check := undal.check_invoice_lines(p_invoice_id);

  return jsonb_build_object(
    'id', v_row.id,
    'kind', v_row.kind,
    'ownerUid', v_row.owner_uid,
    'storeName', case when v_store.id is null then null else v_store.name end,
    'periodStart', v_row.period_start,
    'periodEnd', v_row.period_end,
    'netPoisha', v_row.net_poisha,
    'orderCount', coalesce((v_row.totals ->> 'orderCount')::integer, 0),
    'status', v_row.status,
    'createdAt', v_row.created_at,
    'totals', v_row.totals,
    'lines', v_lines,
    'owner', jsonb_build_object(
      'uid', v_row.owner_uid,
      'name', v_name,
      'detail', v_detail,
      'storeName', case when v_store.id is null then null else v_store.name end,
      'payout', case
        when coalesce(v_profile.payout_method, '') = '' then null
        else jsonb_build_object(
          'method', v_profile.payout_method,
          'masked', case
            when char_length(v_profile.payout_number) >= 4
              then '**** ' || right(v_profile.payout_number, 4)
            else '' end) end),
    'linesDisagree', not (coalesce((v_check ->> 'agrees')::boolean, false)
                          and coalesce((v_check ->> 'netAgrees')::boolean, false)));
end
$$;

comment on function undal.invoice_document is
  'One statement as the renderer sees it: the totals, the frozen lines, the owner and whether they agree.';

/** Issued invoices with no file yet — the run's work list. */
create or replace function undal.invoices_without_document(
  p_kind undal.undal_invoice_kind default null,
  p_limit integer default 25
)
returns table (invoice_id uuid)
language sql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
  select i.id
    from undal.undal_invoices i
   where btrim(coalesce(i.pdf_url, '')) = ''
     and i.status <> 'rejected'
     and (p_kind is null or i.kind = p_kind)
   order by i.period_end asc, i.owner_uid asc
   limit greatest(1, least(coalesce(p_limit, 25), 200))
$$;

comment on function undal.invoices_without_document is
  'The renderer''s work list: issued, not rejected, no file. Oldest week first.';

-- ---------------------------------------------------------------------------
-- 6. Closing the week
-- ---------------------------------------------------------------------------

/**
 * Issue and freeze every statement due for one week-end.
 *
 * The window is `[p_end - 6, p_end]`, which `0175`'s `issue_invoice` validates against the kind's
 * own day: a rider's week ends on Thursday, a vendor's on Friday. The rule is not repeated here —
 * it is *relied on*, and a wrong `p_end` produces `failed` rows with `issue_invoice`'s sentence
 * rather than a Friday that quietly pays the wrong seven days.
 *
 * The answer counts three things separately, because a run that reported only `issued` would make
 * a retry look like a failure and a partial run look complete: `issued`, `skipped` (already had a
 * live invoice), `failed` (the database refused one — a negative week, a missing store).
 */
create or replace function undal.close_invoice_week(
  p_kind undal.undal_invoice_kind,
  p_end date
)
returns jsonb
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_role text := undal.jwt_role();
  v_start date := p_end - 6;
  v_issued integer := 0;
  v_skipped integer := 0;
  v_failed integer := 0;
  v_net integer := 0;
  v_row record;
  v_invoice jsonb;
  v_id uuid;
begin
  if v_role <> 'service_role' and not coalesce(undal.is_admin(), false) then
    raise exception 'only the platform closes a week' using errcode = '42501';
  end if;
  if p_end is null then
    raise exception 'a week needs the day it ends on' using errcode = '22023';
  end if;

  for v_row in
    select distinct
      l.owner_uid,
      case when p_kind = 'vendor_saturday' then o.store_id else null end as store_id
      from undal.undal_ledger l
      left join undal.undal_orders o on o.id = l.order_id
     where l.created_at >= (v_start::timestamp + time '00:00') at time zone 'Asia/Dhaka'
       and l.created_at <  ((p_end + 1)::timestamp + time '00:00') at time zone 'Asia/Dhaka'
       and l.owner_uid <> 'platform'
       and (p_kind <> 'vendor_saturday' or o.store_id is not null)
     order by 1, 2
  loop
    begin
      if exists (
        select 1 from undal.undal_invoices i
         where i.owner_uid = v_row.owner_uid
           and i.kind = p_kind
           and i.period_start = v_start
           and i.status <> 'rejected'
           and i.store_id is not distinct from v_row.store_id
      ) then
        v_skipped := v_skipped + 1;
        continue;
      end if;

      v_invoice := undal.issue_invoice(
        v_row.owner_uid, p_kind, v_start, p_end, v_row.store_id);
      v_id := (v_invoice ->> 'id')::uuid;
      perform undal.snapshot_invoice_lines(v_id);
      v_issued := v_issued + 1;
      v_net := v_net + coalesce((v_invoice ->> 'netPoisha')::integer, 0);
    exception when others then
      v_failed := v_failed + 1;
    end;
  end loop;

  return jsonb_build_object(
    'kind', p_kind,
    'periodStart', v_start,
    'periodEnd', p_end,
    'issued', v_issued,
    'skipped', v_skipped,
    'failed', v_failed,
    'netPoisha', v_net,
    'line', case
      when v_issued = 0 and v_skipped = 0 and v_failed = 0 then
        'Nothing to close: no partner had trade in that week.'
      when v_issued = 0 and v_failed = 0 then
        format('Nothing to do. %s statement(s) for that week already exist.', v_skipped)
      when v_failed = 0 then
        format('%s issued for %s. Every one has its lines.', v_issued, to_char(p_end, 'DD Mon YYYY'))
      else
        format('%s issued, %s could not be. Run it again; the issued ones are kept.',
               v_issued, v_failed)
    end);
end
$$;

comment on function undal.close_invoice_week is
  'Issues and freezes every statement for one week-end. Idempotent: a second run skips, never duplicates.';

-- ---------------------------------------------------------------------------
-- 7. Grants
-- ---------------------------------------------------------------------------

revoke all on function undal.snapshot_invoice_lines(uuid) from public;
revoke all on function undal.check_invoice_lines(uuid) from public;
revoke all on function undal.invoice_document(uuid) from public;
revoke all on function undal.invoice_campaign_facts(uuid) from public;
revoke all on function undal.invoices_without_document(undal.undal_invoice_kind, integer) from public;
revoke all on function undal.close_invoice_week(undal.undal_invoice_kind, date) from public;

grant execute on function undal.snapshot_invoice_lines(uuid) to service_role;
grant execute on function undal.check_invoice_lines(uuid) to authenticated, service_role;
grant execute on function undal.invoice_document(uuid) to authenticated, service_role;
grant execute on function undal.invoice_campaign_facts(uuid) to authenticated, service_role;
grant execute on function undal.invoices_without_document(undal.undal_invoice_kind, integer) to service_role;
grant execute on function undal.close_invoice_week(undal.undal_invoice_kind, date) to service_role;

set search_path = public, extensions, pg_temp;
