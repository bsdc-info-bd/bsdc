-- ---------------------------------------------------------------------------
-- Undal verification proof (Response 44) — 0191, asserted.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 --single-transaction \
--        -f undal/supabase/checks/prove-support-threads.sql
--
-- The claim under test: an order conversation can be *run*, not merely stored.
-- Five properties, each one a support ticket in its absence:
--
--   1. **A retry is the same message.** The client token is unique per order and
--      sender, so a send that times out and is resent is one bubble, and the
--      second call reports `created = false` rather than failing.
--   2. **A stranger reads nothing.** `support_thread_for` refuses anybody who is
--      not on the order — the hole 0189's `support_thread` left to its caller.
--   3. **A quick key belongs to the sender's role.** A rider cannot post support's
--      "a refund has been started" as if they were support.
--   4. **Reading is idempotent.** Marking read twice stamps nothing the second
--      time, and never marks the reader's own messages.
--   5. **An edit keeps the original.** Moderation is append-first; a message that
--      overwrote itself would make a dispute unreadable exactly when it is needed.
-- ---------------------------------------------------------------------------

\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null

create or replace function pg_temp.expect(p_ok boolean, p_message text)
returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then
    raise exception 'undal support-thread proof failed: %', p_message;
  end if;
end
$$;

create or replace function pg_temp.expect_denied(p_sql text, p_message text)
returns void language plpgsql as $$
declare
  v_state text;
begin
  begin
    execute p_sql;
    v_state := null;
  exception when others then
    v_state := sqlstate;
  end;
  if v_state is null then
    raise exception 'undal support-thread proof failed: % (no error raised)', p_message;
  end if;
end
$$;

\o

reset role;
reset request.jwt.claims;

-- ---------------------------------------------------------------------------
-- Fixtures: a customer, their rider, the shop's owner, a second customer, and a
-- support agent. The second customer is the stranger every read is tested against.
-- ---------------------------------------------------------------------------
insert into undal.undal_profiles (uid, role) values
  ('st-customer', 'customer'),
  ('st-other', 'customer'),
  ('st-rider', 'rider'),
  ('st-vendor', 'vendor'),
  ('st-staff', 'admin')
on conflict (uid) do update set role = excluded.role;

insert into undal.undal_staff (uid, role, display_name, active)
values ('st-staff', 'compliance', 'Support Agent', true)
on conflict (uid) do update set active = true;

insert into undal.undal_stores (id, owner_uid, type, status, name, lat, lng, schedule, prep_base_min)
values ('f1a00000-0000-4000-8000-000000000001', 'st-vendor', 'restaurant', 'approved',
        'ST Kitchen', 24.8949, 91.8687, '{}'::jsonb, 20)
on conflict (id) do update set status = 'approved';

delete from undal.undal_support_messages
 where order_id in ('f1b00000-0000-4000-8000-000000000001',
                    'f1b00000-0000-4000-8000-000000000002');
delete from undal.undal_orders
 where id in ('f1b00000-0000-4000-8000-000000000001',
              'f1b00000-0000-4000-8000-000000000002');

insert into undal.undal_orders
  (id, customer_uid, store_id, status, subtotal_poisha, total_poisha, rider_id)
values
  ('f1b00000-0000-4000-8000-000000000001', 'st-customer',
   'f1a00000-0000-4000-8000-000000000001', 'on_the_way', 30000, 30000, 'st-rider'),
  -- A second, finished order: the thread is closed to typing but open to support.
  ('f1b00000-0000-4000-8000-000000000002', 'st-customer',
   'f1a00000-0000-4000-8000-000000000001', 'delivered', 20000, 20000, 'st-rider');

-- ---------------------------------------------------------------------------
-- 1. The role the sender actually holds
-- ---------------------------------------------------------------------------
do $$
declare
  v_order uuid := 'f1b00000-0000-4000-8000-000000000001';
begin
  perform pg_temp.expect(undal.support_role_of(v_order, 'st-customer') = 'customer',
    'the customer was not recognised');
  perform pg_temp.expect(undal.support_role_of(v_order, 'st-rider') = 'rider',
    'the assigned rider was not recognised');
  perform pg_temp.expect(undal.support_role_of(v_order, 'st-vendor') = 'vendor',
    'the shop owner was not recognised');
  perform pg_temp.expect(undal.support_role_of(v_order, 'st-staff') = 'support',
    'an active staff member was not recognised as support');
  perform pg_temp.expect(undal.support_role_of(v_order, 'st-other') is null,
    'a stranger was given a role');
  perform pg_temp.expect(undal.support_role_of(v_order, '') is null,
    'an empty uid was given a role');

  -- Deactivating a staff member closes their threads immediately: an admin flag on a
  -- request is not the same fact as an active staff row.
  update undal.undal_staff set active = false where uid = 'st-staff';
  perform pg_temp.expect(undal.support_role_of(v_order, 'st-staff') is null,
    'a deactivated staff member still reads threads');
  update undal.undal_staff set active = true where uid = 'st-staff';
end
$$;

-- ---------------------------------------------------------------------------
-- 2. A retry is the same message
-- ---------------------------------------------------------------------------
do $$
declare
  v_order uuid := 'f1b00000-0000-4000-8000-000000000001';
  v_first record;
  v_second record;
  v_count int;
begin
  select * into v_first from undal.support_send(
    v_order, 'st-customer', 'bhai kothay?', '', 'tok-retry-1');
  perform pg_temp.expect(v_first.created, 'the first send was not created');
  perform pg_temp.expect(v_first.from_role = 'customer', 'the send lost its role');

  select * into v_second from undal.support_send(
    v_order, 'st-customer', 'bhai kothay?', '', 'tok-retry-1');
  perform pg_temp.expect(not v_second.created, 'a retry reported itself as new');
  perform pg_temp.expect(v_second.message_id = v_first.message_id,
    'a retry produced a second message');

  select count(*) into v_count from undal.undal_support_messages
   where order_id = v_order and client_token = 'tok-retry-1';
  perform pg_temp.expect(v_count = 1, 'the retry token did not dedupe');

  -- A different token is a different message, even with the same body: two identical
  -- sentences are something people legitimately send.
  select * into v_second from undal.support_send(
    v_order, 'st-customer', 'bhai kothay?', '', 'tok-retry-2');
  perform pg_temp.expect(v_second.created, 'a second, distinct send was deduped away');

  -- An empty body and a body over 500 are refused with their own sentences.
  perform pg_temp.expect_denied(
    $sql$ select undal.support_send('f1b00000-0000-4000-8000-000000000001', 'st-customer', '   ') $sql$,
    'an empty message was accepted');
  perform pg_temp.expect_denied(
    $sql$ select undal.support_send('f1b00000-0000-4000-8000-000000000001', 'st-customer',
           repeat('x', 501)) $sql$,
    'a 501-character message was accepted');

  -- And a sender who is not on the order.
  perform pg_temp.expect_denied(
    $sql$ select undal.support_send('f1b00000-0000-4000-8000-000000000001', 'st-other', 'hello') $sql$,
    'a stranger posted to the thread');
end
$$;

-- ---------------------------------------------------------------------------
-- 3. Quick replies belong to a role
-- ---------------------------------------------------------------------------
do $$
declare
  v_order uuid := 'f1b00000-0000-4000-8000-000000000001';
  v_row record;
begin
  -- The rider may use a rider line.
  select * into v_row from undal.support_send(
    v_order, 'st-rider', 'I am at the gate — I will call in a moment.', 'customer.gate', 'tok-qr-1');
  perform pg_temp.expect(v_row.created, 'a rider could not use their own quick reply');

  -- The rider may not use a support line.
  perform pg_temp.expect_denied(
    $sql$ select undal.support_send('f1b00000-0000-4000-8000-000000000001', 'st-rider',
           'A refund has been started.', 'order.refund') $sql$,
    'a rider posted support''s sentence as their own');

  -- An invented key is refused rather than silently stored.
  perform pg_temp.expect_denied(
    $sql$ select undal.support_send('f1b00000-0000-4000-8000-000000000001', 'st-customer',
           'hello', 'not.a.real.key') $sql$,
    'an invented quick key was stored');

  -- The lines a role loads are its own, in order, and only the active ones.
  perform pg_temp.expect(
    (select count(*) from undal.support_quick_replies('rider') r where r.key like 'customer.%') = 3,
    'the rider did not load exactly their three lines');
  perform pg_temp.expect(
    (select count(*) from undal.support_quick_replies('rider') r where r.key like 'order.%') = 0,
    'a rider loaded support''s lines');
end
$$;

-- ---------------------------------------------------------------------------
-- 4. Reads: only the order's people, and reading is idempotent
-- ---------------------------------------------------------------------------
do $$
declare
  v_order uuid := 'f1b00000-0000-4000-8000-000000000001';
  v_marked int;
  v_second int;
  v_mine int;
  v_unread int;
begin
  perform pg_temp.expect_denied(
    $sql$ select * from undal.support_thread_for('f1b00000-0000-4000-8000-000000000001', 'st-other') $sql$,
    'a stranger read the thread');

  -- Three messages exist: two from the customer, one from the rider.
  v_marked := undal.support_mark_read(v_order, 'st-rider');
  perform pg_temp.expect(v_marked = 2, format('the rider marked %s messages, wanted 2', v_marked));

  v_second := undal.support_mark_read(v_order, 'st-rider');
  perform pg_temp.expect(v_second = 0, 'marking read twice stamped messages again');

  -- The rider's own message is never unread to the rider, in either direction.
  select count(*) into v_mine from undal.support_thread_for(v_order, 'st-rider') t
   where t.mine;
  perform pg_temp.expect(v_mine = 1, 'the rider''s own message was not marked mine');

  v_unread := undal.support_unread_total('st-rider');
  perform pg_temp.expect(v_unread = 0, 'the rider has unread messages after reading');

  -- The customer still has the rider's one message unread.
  v_unread := undal.support_unread_total('st-customer');
  perform pg_temp.expect(v_unread = 1, format('the customer had %s unread, wanted 1', v_unread));

  -- The inbox sees one conversation with the last sentence and the badge.
  perform pg_temp.expect(
    (select count(*) from undal.support_inbox('st-customer', 20)) = 1,
    'the inbox did not list the one conversation');
  perform pg_temp.expect(
    (select i.unread from undal.support_inbox('st-customer', 20) i limit 1) = 1,
    'the inbox badge disagreed with the unread total');
  perform pg_temp.expect(
    (select i.last_from_role from undal.support_inbox('st-customer', 20) i limit 1) = 'rider',
    'the inbox did not show the last sender');

  -- A stranger's inbox is empty, not an error: an empty list is the honest answer.
  perform pg_temp.expect(
    (select count(*) from undal.support_inbox('st-other', 20)) = 0,
    'a stranger had conversations');
end
$$;

-- ---------------------------------------------------------------------------
-- 5. A closed order takes no new customer messages but still takes support
-- ---------------------------------------------------------------------------
do $$
declare
  v_closed uuid := 'f1b00000-0000-4000-8000-000000000002';
  v_row record;
begin
  perform undal.support_send(v_closed, 'st-customer', 'it never arrived', '', 'tok-closed-1');

  select * into v_row from undal.support_thread_for(v_closed, 'st-customer');
  perform pg_temp.expect(not v_row.can_reply,
    'a delivered order still offers the customer a text field');

  select * into v_row from undal.support_thread_for(v_closed, 'st-staff');
  perform pg_temp.expect(v_row.can_reply,
    'support was refused a reply on a closed order');

  -- Support replying is the whole point of the closed case.
  select * into v_row from undal.support_send(
    v_closed, 'st-staff', 'We are sorry. A refund has been started.', 'order.refund', 'tok-closed-2');
  perform pg_temp.expect(v_row.created, 'support could not answer a closed order');
  perform pg_temp.expect(v_row.from_role = 'support', 'the staff reply was attributed elsewhere');
end
$$;

-- ---------------------------------------------------------------------------
-- 6. An edit keeps the original
-- ---------------------------------------------------------------------------
do $$
declare
  v_order uuid := 'f1b00000-0000-4000-8000-000000000001';
  v_msg uuid;
  v_edits int;
begin
  select id into v_msg from undal.undal_support_messages
   where order_id = v_order and client_token = 'tok-qr-1';

  -- A vendor is on the order and may not edit a customer's or rider's sentence.
  perform pg_temp.expect_denied(
    $sql$ select undal.support_edit_message(
           (select id from undal.undal_support_messages
             where order_id = 'f1b00000-0000-4000-8000-000000000001'
               and client_token = 'tok-qr-1'),
           'st-vendor', 'changed by the shop') $sql$,
    'a vendor edited a message');

  perform undal.support_edit_message(
    v_msg, 'st-staff', 'I am at the gate.', 'removed the rider''s phone number');

  perform pg_temp.expect(
    (select body from undal.undal_support_messages where id = v_msg) = 'I am at the gate.',
    'the edit did not save');
  perform pg_temp.expect(
    (select edited_at is not null from undal.undal_support_messages where id = v_msg),
    'the edit did not leave a timestamp');

  select count(*) into v_edits from undal.support_edits_for(v_msg, 'st-staff');
  perform pg_temp.expect(v_edits = 1, 'the original was not filed');
  perform pg_temp.expect(
    (select e.old_body from undal.support_edits_for(v_msg, 'st-staff') e limit 1)
      = 'I am at the gate — I will call in a moment.',
    'the filed original is not what the message said');

  -- The history is staff-only, like the edit.
  perform pg_temp.expect_denied(
    $sql$ select * from undal.support_edits_for(
           (select id from undal.undal_support_messages
             where order_id = 'f1b00000-0000-4000-8000-000000000001'
               and client_token = 'tok-qr-1'), 'st-customer') $sql$,
    'a customer read the moderation history');
end
$$;

\echo 'undal support-thread proof: 6 sections passed'
