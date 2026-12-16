-- ---------------------------------------------------------------------------
-- launch-signals.sql — the read-only half of the launch check (Response 29).
--
-- `undal/scripts/launch-check.mjs` runs this against the production database and
-- reads each row as one line of the launch report. It is a **read**: nothing here
-- writes, so it is safe to run against the database that is serving customers.
-- The proofs write fixtures inside a transaction and belong on a scratch
-- instance; `11-release-runbook.md` §2 says so twice, and this file is the reason
-- the launch does not need them.
--
-- Every row answers one number and a sentence that explains it. The thresholds
-- live in `packages/shared-config/src/launch.ts`, so a launch report, a monitoring
-- alert and a test cannot disagree about what "too many" means.
--
--   psql "$SUPABASE_DB_URL" -At -F'|' -f undal/supabase/checks/launch-signals.sql
--
-- Output columns: signal | value | detail
-- ---------------------------------------------------------------------------

set search_path = undal, public, extensions, pg_temp;

-- 1. Is the schema this tree's schema? `db-push --verify` is the precise answer and it
--    runs before the launch; this is the same question asked from inside the database,
--    because the failure it catches is "the launch ran against the wrong project".
select 'undal_tables' as signal,
       (select count(*) from information_schema.tables
         where table_schema = 'undal' and table_type = 'BASE TABLE')::text as value,
       'tables in the undal schema' as detail;

-- 2. Orders placed in the last hour, and how many of them nobody accepted. A vendor who
--    never opened the board is the platform's most common first-day failure, and it
--    shows here before it shows in a refund.
select 'orders_last_hour' as signal,
       count(*)::text as value,
       'placed in the last 60 minutes' as detail
from undal.undal_orders
where created_at > now() - interval '1 hour';

select 'unaccepted_orders' as signal,
       count(*)::text as value,
       'still placed after accept_by passed — the sweep is not running, or nobody has a phone' as detail
from undal.undal_orders
where status = 'placed'
  and accept_by < now();

-- 3. How many vendors the platform believes are reachable. Zero at 8 pm is an outage;
--    zero at 4 am is a Tuesday, which is why this is `watch` and not `stop`.
select 'vendors_online' as signal,
       count(*)::text as value,
       'presence rows in state online' as detail
from undal.undal_presence
where state = 'online';

-- 3b. The outbox — R41's reliability spine, and the one place a delivery can be *lost* rather
--     than delayed. A pending row that has waited is a backoff working; a `dead` row is a
--     message the platform gave up on, and zero is the only acceptable number. The count of the
--     waiting rows is here so the launch report can say "the queue is moving" rather than
--     "nothing is dead", which are different claims.
select 'outbox_dead' as signal,
       count(*)::text as value,
       'deliveries the platform gave up on — a dead letter is the only state the outbox cannot recover from' as detail
from undal.undal_outbox
where status = 'dead';

select 'outbox_pending' as signal,
       greatest(coalesce(extract(epoch from now() - min(next_attempt_at))::integer, 0), 0)::text as value,
       'seconds the oldest waiting delivery has waited — five minutes is a page, not a backlog' as detail
from undal.undal_outbox
where status = 'pending';

-- 4. Push delivery — the most common silent failure after a release. A Worker with a
--    stale service account answers 200 to every send and records `failed`, so the
--    platform looks healthy while no kitchen is told anything.
select 'pushes_last_hour' as signal,
       count(*)::text as value,
       'sends attempted in the last hour' as detail
from undal.undal_notifications
where created_at > now() - interval '1 hour';

select 'push_failures_last_hour' as signal,
       count(*)::text as value,
       'sends that did not reach a device in the last hour' as detail
from undal.undal_notifications
where status <> 'sent'
  and created_at > now() - interval '1 hour';

-- 5. Money in flight. Cash a rider has declared and nobody has approved, and invoices
--    issued and not yet paid: an unpaid Friday is a support queue that starts on Tuesday.
select 'cod_in_hand_poisha' as signal,
       coalesce((
         select sum(s.cod_collected_poisha)
         from undal.undal_rider_shifts s
         where s.status = 'locked_pending_remittance'
       ), 0)::text as value,
       'cash on a locked shift, waiting for an operator to approve a remittance' as detail;

select 'invoices_awaiting' as signal,
       count(*)::text as value,
       'issued and not yet verified or paid' as detail
from undal.undal_invoices
where status in ('pending', 'verified');

-- 6. The storefront a customer actually sees: approved stores, and how many of them have
--    something to sell. An approved store with no menu is a page that renders its
--    designed empty state, and a launch with zero of them is a catalogue, not a shop.
select 'approved_stores' as signal,
       count(*)::text as value,
       'stores visible in the catalogue' as detail
from undal.undal_stores
where status = 'approved';

select 'approved_stores_with_menu' as signal,
       count(distinct m.store_id)::text as value,
       'approved stores with at least one available item' as detail
from undal.undal_menu_items m
join undal.undal_stores s on s.id = m.store_id
where s.status = 'approved'
  and m.available;

-- 7. The ledger must balance for every delivered order: the four shares sum to the order
--    total (16 §2.4). One unbalanced order is somebody being paid the wrong number, and
--    finding it here costs one query instead of one Saturday statement.
select 'unbalanced_ledger_orders' as signal,
       count(*)::text as value,
       'delivered orders whose ledger rows do not sum to total_poisha' as detail
from (
  select o.id
  from undal.undal_orders o
  left join undal.undal_ledger l on l.order_id = o.id
  where o.status = 'delivered'
  group by o.id, o.total_poisha
  having count(l.id) = 0 or coalesce(sum(l.amount_poisha), 0) <> o.total_poisha
) unbalanced;

-- 8. The order state machine's own invariants, from the history table the platform writes
--    on every transition: an order that reached `delivered` without ever being `picked_up`
--    is one the machine allowed a shortcut through.
select 'delivered_without_pickup' as signal,
       count(*)::text as value,
       'delivered orders whose history never recorded picked_up' as detail
from undal.undal_orders o
where o.status = 'delivered'
  and not exists (
    select 1 from undal.undal_order_status_history h
    where h.order_id = o.id and h.to_status = 'picked_up'
  );
