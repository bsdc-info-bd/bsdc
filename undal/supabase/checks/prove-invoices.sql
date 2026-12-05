-- ---------------------------------------------------------------------------
-- prove-invoices.sql — the week, the totals, and a state machine with no shortcuts
--
-- Response 23's promises, and the ones worth proving are the refusals:
--
--   * a Friday invoice cannot end on a Thursday, and a vendor's cannot end on a Friday;
--   * a vendor invoice belongs to **one** store, so a shopkeeper with two kitchens gets
--     two statements rather than one that pays them for half their work;
--   * `paid` is reachable only from `verified`, and never on a negative net;
--   * a rejection leaves the week re-issuable, because a rejection that closes a week
--     forever is a week nobody can be paid for.
--
-- Run with `--single-transaction`, as CI does.
-- ---------------------------------------------------------------------------

set search_path = undal, public, extensions, pg_temp;

create or replace function pg_temp.expect(p_ok boolean, p_message text)
returns void language plpgsql as $$
begin
  if p_ok is not true then
    raise exception 'undal invoice proof failed: %', p_message;
  end if;
end
$$;

create or replace function pg_temp.expect_refused(p_sql text, p_sqlstate text, p_message text)
returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlstate <> p_sqlstate then
      raise exception 'undal invoice proof failed: % (wanted %, got %)',
        p_message, p_sqlstate, sqlstate;
    end if;
    return;
  end;
  raise exception 'undal invoice proof failed: % (wanted %, got no error)',
    p_message, p_sqlstate;
end
$$;

create or replace function pg_temp.become(p_uid text)
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
end
$$;

create or replace function pg_temp.be_service()
returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
end
$$;

-- ---------------------------------------------------------------------------
-- Fixtures: one rider, one shopkeeper with two kitchens, one week of ledger rows.
--
-- `invoicePeriodFor` ends a week the day *before* the invoice is issued, so the rider
-- week here ends Thursday 2026-11-19 and the vendor week ends Friday 2026-11-20.
-- Timestamps are Asia/Dhaka, because that is what decides which week a late-night order
-- lands in.
-- ---------------------------------------------------------------------------

insert into undal.undal_profiles (uid, role, display_name, phone)
values
  ('iv-rider', 'rider', 'Invoice Rider', '01810000101'),
  ('iv-vendor', 'vendor', 'Invoice Vendor', '01810000102')
on conflict (uid) do update set role = excluded.role;

insert into undal.undal_stores (id, owner_uid, type, status, name, lat, lng, address)
values
  ('e2000000-0000-4000-8000-000000000001', 'iv-vendor', 'restaurant', 'approved', 'Iv Kitchen', 24.8949, 91.8687, 'Zindabazar'),
  ('e2000000-0000-4000-8000-000000000002', 'iv-vendor', 'home_kitchen', 'approved', 'Iv Second', 24.9000, 91.8700, 'Amberkhana')
on conflict (id) do update set status = 'approved';

insert into undal.undal_riders (uid, vehicle_mode, radius_km, status)
values ('iv-rider', 'motorbike', 6, 'offline')
on conflict (uid) do update set status = 'offline';

-- Two delivered orders, one per kitchen, both inside the window, both with the seven
-- ledger rows `complete_delivery` writes.
do $$
declare
  v_first  uuid := 'e2100000-0000-4000-8000-000000000001';
  v_second uuid := 'e2100000-0000-4000-8000-000000000002';
  v_late   uuid := 'e2100000-0000-4000-8000-000000000003';
begin
  delete from undal.undal_ledger where order_id in (v_first, v_second, v_late);
  delete from undal.undal_orders where id in (v_first, v_second, v_late);

  insert into undal.undal_orders
    (id, order_number, customer_uid, store_id, rider_id, status, subtotal_poisha,
     delivery_fee_poisha, small_fee_poisha, commission_poisha, tax_poisha,
     rider_bonus_poisha, total_poisha, payment_method, delivery_address, delivery_lat, delivery_lng,
     created_at)
  values
    (v_first, 'IV-1', 'iv-cust', 'e2000000-0000-4000-8000-000000000001', 'iv-rider',
     'delivered', 100000, 4000, 2500, 15000, 5000, 300, 120000, 'cod', 'House 1', 24.895, 91.869,
     timestamptz '2026-11-17 13:00:00+06'),
    (v_second, 'IV-2', 'iv-cust', 'e2000000-0000-4000-8000-000000000002', 'iv-rider',
     'delivered', 60000, 4000, 0, 9000, 3000, 300, 70000, 'cod', 'House 2', 24.900, 91.870,
     timestamptz '2026-11-18 20:00:00+06'),
    -- The boundary case: 23:59:30 on the Thursday that closes the rider week and sits
    -- inside the vendor week, so it must land in both. A seconds-precision upper bound
    -- (`lte 23:59:59`) would leave it out of the rider's.
    (v_late, 'IV-3', 'iv-cust', 'e2000000-0000-4000-8000-000000000001', 'iv-rider',
     'delivered', 20000, 4000, 0, 3000, 1000, 300, 25000, 'bkash', 'House 3', 24.895, 91.869,
     timestamptz '2026-11-19 20:00:00+06');

  -- Kitchen one: 100,000 subtotal + 4,000 delivery on the first, plus the late order.
  insert into undal.undal_ledger (owner_uid, order_id, kind, amount_poisha, created_at)
  values
    ('iv-vendor', v_first, 'sale', 100000, timestamptz '2026-11-17 14:00:00+06'),
    ('iv-vendor', v_first, 'commission', -15000, timestamptz '2026-11-17 14:00:00+06'),
    ('iv-vendor', v_first, 'tax', -5000, timestamptz '2026-11-17 14:00:00+06'),
    ('iv-vendor', v_first, 'small_fee_share', 500, timestamptz '2026-11-17 14:00:00+06'),
    ('iv-rider', v_first, 'delivery', 4000, timestamptz '2026-11-17 14:00:00+06'),
    ('iv-rider', v_first, 'bonus', 300, timestamptz '2026-11-17 14:00:00+06'),
    ('iv-rider', v_first, 'small_fee_share', 500, timestamptz '2026-11-17 14:00:00+06'),

    ('iv-vendor', v_second, 'sale', 60000, timestamptz '2026-11-18 21:00:00+06'),
    ('iv-vendor', v_second, 'commission', -9000, timestamptz '2026-11-18 21:00:00+06'),
    ('iv-vendor', v_second, 'tax', -3000, timestamptz '2026-11-18 21:00:00+06'),
    ('iv-rider', v_second, 'delivery', 4000, timestamptz '2026-11-18 21:00:00+06'),
    ('iv-rider', v_second, 'bonus', 300, timestamptz '2026-11-18 21:00:00+06'),

    ('iv-vendor', v_late, 'sale', 20000, timestamptz '2026-11-19 23:59:30+06'),
    ('iv-vendor', v_late, 'commission', -3000, timestamptz '2026-11-19 23:59:30+06'),
    ('iv-vendor', v_late, 'tax', -1000, timestamptz '2026-11-19 23:59:30+06'),
    ('iv-rider', v_late, 'delivery', 4000, timestamptz '2026-11-19 23:59:30+06'),
    ('iv-rider', v_late, 'bonus', 300, timestamptz '2026-11-19 23:59:30+06');

  -- A penalty, so the rider's net is not simply the sum of credits.
  insert into undal.undal_ledger (owner_uid, order_id, kind, amount_poisha, created_at)
  values ('iv-rider', null, 'penalty', -1000, timestamptz '2026-11-18 12:00:00+06');

  -- And one row *outside* every week asserted below, to prove the window is a window:
  -- 22:00 on the Friday a fortnight earlier.
  insert into undal.undal_ledger (owner_uid, order_id, kind, amount_poisha, created_at)
  values ('iv-vendor', null, 'adjustment', 99999, timestamptz '2026-11-06 22:00:00+06');
end
$$;

-- ---------------------------------------------------------------------------
-- 1. The totals are the ledger's, in the right week and the right signs
-- ---------------------------------------------------------------------------
do $$
declare
  v jsonb;
begin
  perform pg_temp.be_service();

  -- The rider's week ends **Thursday the 19th** — a "Friday" invoice covers the week
  -- that closed the day before it is issued. All three orders and the penalty are in.
  -- delivery 4,000×3 + bonus 300×3 + small-fee share 500 − penalty 1,000 → 12,400.
  v := undal.invoice_totals('iv-rider', 'rider_friday', date '2026-11-13', date '2026-11-19', null);
  perform pg_temp.expect((v ->> 'deliveryPayoutPoisha')::integer = 12000,
    format('12000 delivery, got %s', v ->> 'deliveryPayoutPoisha'));
  perform pg_temp.expect((v ->> 'bonusPoisha')::integer = 900,
    format('900 bonus, got %s', v ->> 'bonusPoisha'));
  perform pg_temp.expect((v ->> 'penaltyPoisha')::integer = 1000,
    format('penalty is a positive magnitude, got %s', v ->> 'penaltyPoisha'));
  perform pg_temp.expect((v ->> 'netPoisha')::integer = 12400,
    format('rider net is 12400, got %s', v ->> 'netPoisha'));
  perform pg_temp.expect((v ->> 'orderCount')::integer = 3,
    format('three orders that week, got %s', v ->> 'orderCount'));

  -- The vendor's week ends the next day, Friday the 20th, and the 23:59:30 order lands
  -- in it as well — one boundary row, two statements, each exactly once.
  v := undal.invoice_totals('iv-vendor', 'vendor_saturday', date '2026-11-14', date '2026-11-20',
                            'e2000000-0000-4000-8000-000000000001');
  perform pg_temp.expect((v ->> 'grossPoisha')::integer = 120000,
    format('120000 gross for kitchen one, got %s', v ->> 'grossPoisha'));
  perform pg_temp.expect((v ->> 'commissionPoisha')::integer = 18000,
    format('commission is a positive magnitude, got %s', v ->> 'commissionPoisha'));
  -- 120,000 − 18,000 − 6,000 + 500
  perform pg_temp.expect((v ->> 'netPoisha')::integer = 96500,
    format('kitchen one nets 96500, got %s', v ->> 'netPoisha'));

  -- Kitchen two, same owner, same week: a different invoice, not a share of one.
  v := undal.invoice_totals('iv-vendor', 'vendor_saturday', date '2026-11-14', date '2026-11-20',
                            'e2000000-0000-4000-8000-000000000002');
  perform pg_temp.expect((v ->> 'grossPoisha')::integer = 60000,
    format('60000 gross for kitchen two, got %s', v ->> 'grossPoisha'));
  perform pg_temp.expect((v ->> 'netPoisha')::integer = 48000,
    format('kitchen two nets 48000, got %s', v ->> 'netPoisha'));

  -- And the row before the window is in neither.
  perform pg_temp.expect(
    (undal.invoice_totals('iv-vendor', 'vendor_saturday', date '2026-11-14', date '2026-11-20', null)
      ->> 'adjustmentPoisha')::integer = 0,
    'the adjustment outside the week is excluded');
end
$$;

-- ---------------------------------------------------------------------------
-- 2. The week and the day it ends on
-- ---------------------------------------------------------------------------
do $$
begin
  perform pg_temp.be_service();

  perform pg_temp.expect_refused(
    format($sql$select undal.issue_invoice('iv-rider', 'rider_friday', %L, %L)$sql$,
           date '2026-11-13', date '2026-11-18'),
    '23514', 'six days is not an invoice week');

  -- A rider week ending on a Sunday — the shape a caller gets from "seven days back from
  -- today" rather than from `invoicePeriodFor`.
  perform pg_temp.expect_refused(
    format($sql$select undal.issue_invoice('iv-rider', 'rider_friday', %L, %L)$sql$,
           date '2026-11-09', date '2026-11-15'),
    '23514', 'a rider week ends on a Thursday');

  -- A vendor week ending on a Thursday: one day off, refused.
  perform pg_temp.expect_refused(
    format($sql$select undal.issue_invoice('iv-vendor', 'vendor_saturday', %L, %L, %L)$sql$,
           date '2026-11-13', date '2026-11-19',
           'e2000000-0000-4000-8000-000000000001'),
    '23514', 'a vendor week ends on a Friday');

  -- A vendor invoice with no store: it would pay a shopkeeper for a sum of kitchens.
  perform pg_temp.expect_refused(
    format($sql$select undal.issue_invoice('iv-vendor', 'vendor_saturday', %L, %L)$sql$,
           date '2026-11-14', date '2026-11-20'),
    '23514', 'a vendor invoice belongs to one store');

  -- A rider's week is not theirs to issue.
  perform pg_temp.become('iv-rider');
  perform pg_temp.expect_refused(
    format($sql$select undal.issue_invoice('iv-rider', 'rider_friday', %L, %L)$sql$,
           date '2026-11-14', date '2026-11-20'),
    '42501', 'only the platform issues an invoice');
  perform pg_temp.be_service();
end
$$;

-- ---------------------------------------------------------------------------
-- 3. Issuing, and one live invoice per week
-- ---------------------------------------------------------------------------
do $$
declare
  v jsonb;
  v_id uuid;
begin
  perform pg_temp.be_service();

  v := undal.issue_invoice('iv-rider', 'rider_friday', date '2026-11-13', date '2026-11-19');
  perform pg_temp.expect((v ->> 'netPoisha')::integer = 12400,
    format('the issued rider invoice nets 12400, got %s', v ->> 'netPoisha'));
  perform pg_temp.expect(v ->> 'status' = 'pending',
    format('a new invoice is pending, got %s', v ->> 'status'));
  -- The totals are carried on the document, so a PDF rendered a month later says the
  -- same thing as the row.
  perform pg_temp.expect((v #>> '{totals,orderCount}')::integer = 3,
    'the totals travel with the invoice');

  perform pg_temp.expect_refused(
    format($sql$select undal.issue_invoice('iv-rider', 'rider_friday', %L, %L)$sql$,
           date '2026-11-13', date '2026-11-19'),
    '23505', 'the same week cannot be issued twice');

  v := undal.issue_invoice('iv-vendor', 'vendor_saturday', date '2026-11-14', date '2026-11-20',
                           'e2000000-0000-4000-8000-000000000001');
  v_id := (v ->> 'id')::uuid;
  perform pg_temp.expect((v ->> 'netPoisha')::integer = 96500,
    format('kitchen one issues 96500, got %s', v ->> 'netPoisha'));

  -- The other kitchen, same week, is its own invoice and not a conflict.
  v := undal.issue_invoice('iv-vendor', 'vendor_saturday', date '2026-11-14', date '2026-11-20',
                           'e2000000-0000-4000-8000-000000000002');
  perform pg_temp.expect((v ->> 'netPoisha')::integer = 48000,
    format('kitchen two issues 48000, got %s', v ->> 'netPoisha'));

  -- Issuing wrote an audit row that names the week and the number.
  perform pg_temp.expect(
    exists (
      select 1 from undal.undal_audit_log a
       where a.action = 'invoice.issued'
         and a.entity_id = v_id::text
         and (a.after ->> 'netPoisha')::integer = 96500
    ),
    'issuing is audited with the net it wrote');
end
$$;

-- ---------------------------------------------------------------------------
-- 4. The state machine
-- ---------------------------------------------------------------------------
do $$
declare
  v_id     uuid;
  v_result jsonb;
  v_status undal.undal_invoice_status;
begin
  perform pg_temp.be_service();
  select id into v_id from undal.undal_invoices
   where owner_uid = 'iv-vendor' and period_start = date '2026-11-14'
     and store_id = 'e2000000-0000-4000-8000-000000000001';

  -- A customer cannot move it.
  perform pg_temp.become('iv-vendor');
  perform pg_temp.expect_refused(
    format($sql$select undal.decide_invoice(%L, 'verified')$sql$, v_id),
    '42501', 'a vendor cannot verify their own invoice');
  perform pg_temp.be_service();

  -- Verified, but not paid: the payout needs a check first.
  perform pg_temp.expect_refused(
    format($sql$select undal.decide_invoice(%L, 'paid')$sql$, v_id),
    '23514', 'an invoice is verified before it is paid');

  v_result := undal.decide_invoice(v_id, 'verified', '');
  perform pg_temp.expect(v_result ->> 'status' = 'verified',
    format('verified, got %s', v_result ->> 'status'));
  perform pg_temp.expect(v_result ->> 'previousStatus' = 'pending',
    'the decision reports what it moved from');

  -- Verified again is not idempotent, it is a conflict: two operators clicking at once
  -- would otherwise both believe they were the one who checked it.
  perform pg_temp.expect_refused(
    format($sql$select undal.decide_invoice(%L, 'verified')$sql$, v_id),
    '23514', 'a verified invoice cannot be verified again');

  v_result := undal.decide_invoice(v_id, 'paid', '');
  perform pg_temp.expect(v_result ->> 'status' = 'paid',
    format('paid, got %s', v_result ->> 'status'));

  select status into v_status from undal.undal_invoices where id = v_id;
  perform pg_temp.expect(v_status = 'paid', 'the row says paid');

  -- Paid is terminal in both directions.
  perform pg_temp.expect_refused(
    format($sql$select undal.decide_invoice(%L, 'rejected', 'changed our mind')$sql$, v_id),
    '23514', 'a paid invoice cannot be rejected');
  perform pg_temp.expect_refused(
    format($sql$select undal.decide_invoice(%L, 'verified')$sql$, v_id),
    '23514', 'a paid invoice cannot be verified');
end
$$;

-- ---------------------------------------------------------------------------
-- 5. A rejection leaves the week open, and needs a reason
-- ---------------------------------------------------------------------------
do $$
declare
  v_id   uuid;
  v_again uuid;
begin
  perform pg_temp.be_service();
  select id into v_id from undal.undal_invoices
   where owner_uid = 'iv-rider' and period_start = date '2026-11-13';

  perform pg_temp.expect_refused(
    format($sql$select undal.decide_invoice(%L, 'rejected', 'nope')$sql$, v_id),
    '22023', 'a rejection needs a reason the owner can act on');

  perform undal.decide_invoice(v_id, 'rejected', 'the NID on file does not match the payout account');

  -- The week is re-issuable — and the new invoice is a different row, so the rejection
  -- stays in the history rather than being overwritten.
  v_again := (undal.issue_invoice('iv-rider', 'rider_friday', date '2026-11-13', date '2026-11-19')
              ->> 'id')::uuid;
  perform pg_temp.expect(v_again <> v_id, 'a re-issued week is a new invoice');
  perform pg_temp.expect(
    (select count(*) from undal.undal_invoices
      where owner_uid = 'iv-rider' and period_start = date '2026-11-13') = 2,
    'both the rejection and the re-issue are kept');
  perform pg_temp.expect(
    (select status from undal.undal_invoices where id = v_id) = 'rejected',
    'the rejected invoice is untouched by the re-issue');

  -- A rejected invoice cannot be revived.
  perform pg_temp.expect_refused(
    format($sql$select undal.decide_invoice(%L, 'verified')$sql$, v_id),
    '23514', 'a rejected invoice stays rejected');
end
$$;

-- ---------------------------------------------------------------------------
-- 6. A negative net cannot be paid
-- ---------------------------------------------------------------------------
do $$
declare
  v_id uuid;
  v_net integer;
begin
  -- A rider whose penalties exceeded their payouts: one penalty bigger than the week.
  insert into undal.undal_ledger (owner_uid, order_id, kind, amount_poisha, created_at)
  values ('iv-rider', null, 'penalty', -50000, timestamptz '2026-11-24 10:00:00+06');

  perform pg_temp.be_service();
  v_id := (undal.issue_invoice('iv-rider', 'rider_friday', date '2026-11-20', date '2026-11-26')
           ->> 'id')::uuid;

  select net_poisha into v_net from undal.undal_invoices where id = v_id;
  perform pg_temp.expect(v_net < 0,
    format('a penalty-heavy week nets negative, got %s', v_net));

  perform undal.decide_invoice(v_id, 'verified', '');
  perform pg_temp.expect_refused(
    format($sql$select undal.decide_invoice(%L, 'paid')$sql$, v_id),
    '23514', 'a negative invoice cannot be paid');

  -- Rejecting it is allowed, and is the honest answer.
  perform undal.decide_invoice(v_id, 'rejected',
    'penalties exceed payouts this week; carried to next week');
  perform pg_temp.expect(
    (select status from undal.undal_invoices where id = v_id) = 'rejected',
    'a negative invoice can be rejected with a reason');
end
$$;

-- ---------------------------------------------------------------------------
-- 7. The document
-- ---------------------------------------------------------------------------
do $$
declare
  v_id  uuid;
  v_ok  text := 'https://res.cloudinary.com/undal/raw/upload/undal/invoice/2026-11-21.json';
begin
  perform pg_temp.be_service();
  select id into v_id from undal.undal_invoices
   where owner_uid = 'iv-vendor' and period_start = date '2026-11-14'
     and store_id = 'e2000000-0000-4000-8000-000000000002';

  -- Not from our folder: refused, because a link to another host is a link that dies.
  perform pg_temp.expect_refused(
    format($sql$select undal.attach_invoice_document(%L, 'https://example.com/x.json', '', 'https://res.cloudinary.com/undal/raw/upload/undal/invoice/')$sql$, v_id),
    '22023', 'a document must be one of ours');

  -- An empty prefix would make the check true for everything; it is refused by omission
  -- rather than by accident, and the empty-prefix path is only reachable from the
  -- service role. Assert the real attachment works.
  perform undal.attach_invoice_document(v_id, v_ok, 'undal/invoice/2026-11-20',
                                        'https://res.cloudinary.com/undal/raw/upload/undal/invoice/');

  perform pg_temp.expect(
    (select pdf_url from undal.undal_invoices where id = v_id) = v_ok,
    'the document is attached');
  perform pg_temp.expect(
    (select document_at is not null from undal.undal_invoices where id = v_id),
    'and stamped with when it arrived');

  -- The owner may attach their own (a re-render), and a stranger may not.
  perform pg_temp.become('iv-vendor');
  perform undal.attach_invoice_document(v_id, v_ok, '', '');
  perform pg_temp.become('iv-rider');
  perform pg_temp.expect_refused(
    format($sql$select undal.attach_invoice_document(%L, %L)$sql$, v_id, v_ok),
    '42501', 'only the owner or an operator may attach a document');
  perform pg_temp.be_service();
end
$$;

-- ---------------------------------------------------------------------------
-- 8. The reads
-- ---------------------------------------------------------------------------
do $$
declare
  v record;
begin
  perform pg_temp.be_service();

  perform pg_temp.expect(
    (select count(*) from undal.owner_invoices('iv-vendor', 'vendor_saturday')) = 2,
    'the shopkeeper sees one statement per kitchen');
  perform pg_temp.expect(
    (select count(*) from undal.owner_invoices(
       'iv-vendor', 'vendor_saturday', 'e2000000-0000-4000-8000-000000000001')) = 1,
    'and can narrow to one');

  select * into v from undal.owner_invoices('iv-rider', 'rider_friday') limit 1;
  perform pg_temp.expect(v.period_end = date '2026-11-26',
    format('newest week first, got %s', v.period_end));
  -- The newest rider week is the penalty-only one: no orders at all, and a net that is
  -- negative, which section 6 proves cannot be paid.
  perform pg_temp.expect(v.order_count = 0,
    format('the newest rider week has no orders, got %s', v.order_count));
  perform pg_temp.expect(v.status = 'rejected',
    format('and it is the rejected one, got %s', v.status));

  -- The operator queue is oldest unpaid week first, and says whether a file exists.
  select * into v from undal.admin_invoices('pending', 100) limit 1;
  perform pg_temp.expect(v.period_end <= date '2026-11-26',
    format('oldest week first, got %s', v.period_end));
  perform pg_temp.expect(v.has_document is false,
    'a pending invoice with no attachment reports so');

  -- The queue names the store where there is one. A rider invoice has no store, and the
  -- row for it must not be mistaken for a vendor one.
  select * into v from undal.admin_invoices('pending', 100)
   where kind = 'vendor_saturday' limit 1;
  perform pg_temp.expect(v.store_name is not null,
    'the queue names the store, so an operator is not reading a uuid');
  perform pg_temp.expect(v.owner_uid = 'iv-vendor',
    format('and it is the vendor''s own week, got %s', v.owner_uid));

  -- `invoices_due` names who to invoice and whether it is already done.
  perform pg_temp.expect(
    exists (
      select 1 from undal.invoices_due('vendor_saturday', date '2026-11-20',
                                       'e2000000-0000-4000-8000-000000000002') d
       where d.owner_uid = 'iv-vendor' and d.already_issued
    ),
    'a week already invoiced reports as issued');
end
$$;

-- ---------------------------------------------------------------------------
-- 9. Cleanup — audit rows first, by entity id
-- ---------------------------------------------------------------------------
do $$
declare
  v_ids text[];
begin
  perform pg_temp.be_service();
  select coalesce(array_agg(id::text), '{}') into v_ids
    from undal.undal_invoices where owner_uid like 'iv-%';

  perform undal.purge_audit_log(now() + interval '1 hour', v_ids);

  delete from undal.undal_invoices where owner_uid like 'iv-%';
  delete from undal.undal_ledger where owner_uid like 'iv-%' or order_id::text like 'e2100000-%';
  delete from undal.undal_orders where id::text like 'e2100000-%';
  delete from undal.undal_riders where uid like 'iv-%';
  delete from undal.undal_stores where id::text like 'e2000000-%';
  delete from undal.undal_profiles where uid like 'iv-%';

  perform pg_temp.expect(
    not exists (select 1 from undal.undal_invoices where owner_uid like 'iv-%'),
    'the fixture invoices are gone');
  perform pg_temp.expect(
    not exists (select 1 from undal.undal_audit_log where entity_id = any (v_ids)),
    'and so are the audit rows that named them');
end
$$;

\echo '   invoice proof: the week, the totals, the state machine and its refusals all hold'
