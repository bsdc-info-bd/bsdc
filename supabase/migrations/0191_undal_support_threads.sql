-- ---------------------------------------------------------------------------
-- 0191 — The thread a dispute can be read from
--
-- 0189 built `undal_support_messages` and two functions: post one message, read
-- one order's thread. That is enough to *store* a conversation and not enough to
-- *run* one, and the gap is where real support fails:
--
--   1. **"Has anyone answered me?"** A customer with four live orders cannot tell
--      which thread has a reply without opening all four. An inbox needs, per
--      order, the last message, who sent it, and how many are unread — one query.
--   2. **"Did my message send?"** A rider in a lift taps send, the request times
--      out, the app retries, and the customer sees the same sentence twice. Every
--      send therefore carries a client token and the second one is a no-op.
--   3. **"What do I say?"** Support answers the same nine questions all day. The
--      canned lines are a table, not strings in the app, so they can be corrected
--      without a release — and `quick_key` on the message already records which
--      one was used, which is how a line that does not work gets found.
--   4. **"Who may read this?"** `support_thread` reads an order's messages and
--      trusts its caller. The route checks the caller first, but a route is not a
--      boundary: the function is `service_role`-only, so the check lives in one
--      place and this migration replaces the trust with a predicate.
--
-- Everything here is additive. `post_support_message` keeps its signature because
-- the dispatch worker calls it; `support_send` is the route's entry point and the
-- one that dedupes.
-- ---------------------------------------------------------------------------

set search_path = public, extensions, pg_temp;

-- ---------------------------------------------------------------------------
-- 1. What a message gained
-- ---------------------------------------------------------------------------

alter table undal.undal_support_messages
  -- The sender's own idempotency key. Empty for a message posted through the old
  -- function, which is why the unique index is partial rather than on the column.
  add column if not exists client_token text not null default ''
    check (char_length(client_token) <= 64);

alter table undal.undal_support_messages
  -- When the *other* side first read it. A read receipt per message rather than
  -- per participant: "seen at 8:12" beside one sentence is what a customer trusts,
  -- and it survives a second participant joining the thread.
  add column if not exists read_at timestamptz;

alter table undal.undal_support_messages
  -- Set when support edits a message for moderation. The original body is kept in
  -- `undal_support_edits`, because an edited message that overwrote itself would
  -- make a dispute unreadable in exactly the case somebody needed it.
  add column if not exists edited_at timestamptz;

-- A retry is the same message. Partial so the thousands of existing rows (all
-- with an empty token) do not collide with each other.
create unique index if not exists undal_support_messages_token_once
  on undal.undal_support_messages (order_id, sender_uid, client_token)
  where client_token <> '';

create index if not exists undal_support_messages_unread_idx
  on undal.undal_support_messages (order_id, created_at desc)
  where read_at is null;

comment on column undal.undal_support_messages.client_token is
  'The sender''s retry key. Unique per order and sender, so a timed-out send that is retried is one message.';
comment on column undal.undal_support_messages.read_at is
  'When the other side first read it, or null. Drives the "seen" line and the unread badge.';

-- ---------------------------------------------------------------------------
-- 2. The moderation record
-- ---------------------------------------------------------------------------

/**
 * Every edit support ever made to a message.
 *
 * Append-only, with the body as it was. A message that support removes for abuse
 * is replaced with a tombstone body and the original lives here — the customer
 * still sees that something was said and a moderator can still read it, which is
 * the difference between moderation and deletion.
 */
create table if not exists undal.undal_support_edits (
  id          uuid primary key default gen_random_uuid(),
  message_id  uuid not null references undal.undal_support_messages (id) on delete cascade,
  actor_uid   text not null check (char_length(actor_uid) between 1 and 80),
  old_body    text not null check (char_length(old_body) between 0 and 500),
  new_body    text not null check (char_length(new_body) between 0 and 500),
  reason      text not null default '' check (char_length(reason) <= 200),
  created_at  timestamptz not null default now()
);

create index if not exists undal_support_edits_message_idx
  on undal.undal_support_edits (message_id, created_at desc);

comment on table undal.undal_support_edits is
  'Append-only record of support edits: what a message said before moderation touched it.';

alter table undal.undal_support_edits enable row level security;
-- No policy: read through `support_edits_for`, which is staff-only. The same
-- arrangement as `undal_delivery_secrets` — RLS on, no policy, one definer reader.

-- ---------------------------------------------------------------------------
-- 3. The canned lines
-- ---------------------------------------------------------------------------

/**
 * A sentence support can send without typing it.
 *
 * Scoped by role because the same situation needs different words: a rider asking
 * "are you at the gate?" and support asking "have you checked the gate?" are the
 * same intent and not the same message. `key` is stable across edits — it is what
 * the analytics count and what the app caches — while `body` is free to change.
 */
create table if not exists undal.undal_support_quick_replies (
  id          uuid primary key default gen_random_uuid(),
  role        text not null check (role in ('customer', 'rider', 'vendor', 'support')),
  key         text not null check (key ~ '^[a-z][a-z0-9_.]{2,39}$'),
  body        text not null check (char_length(body) between 4 and 300),
  sort_order  integer not null default 100,
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  constraint undal_support_quick_replies_key_once unique (role, key)
);

create index if not exists undal_support_quick_replies_live_idx
  on undal.undal_support_quick_replies (role, sort_order)
  where active;

-- Deny-all at the table, because the lines are read through `quick_replies()` below,
-- which is `security definer` and filters by role. A table policy here would be a second
-- place that decides who may see a canned line, and the two would drift.
alter table undal.undal_support_quick_replies enable row level security;

comment on table undal.undal_support_quick_replies is
  'Canned lines per role. `key` is what analytics counts; `body` is what may be rewritten.';

/**
 * The lines as a phone loads them.
 *
 * Returns key and body only. `sort_order` is applied here so the app does not need
 * to know the convention, and inactive lines are filtered here rather than in the
 * client, so retiring a bad sentence is one update and not a release.
 */
create or replace function undal.support_quick_replies(p_role text)
returns table (key text, body text)
language sql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
  select r.key, r.body
  from undal.undal_support_quick_replies r
  where r.role = p_role
    and r.active
  order by r.sort_order asc, r.key asc
  limit 20;
$$;

comment on function undal.support_quick_replies is
  'The canned lines for one role, in the order the app shows them. Retiring a line is an update, not a release.';

-- ---------------------------------------------------------------------------
-- 4. Who is on this order
-- ---------------------------------------------------------------------------

/**
 * The role a uid actually holds on an order, or null.
 *
 * The single predicate every read and write in this file goes through. It is a
 * function rather than a fragment copied into four queries because the copies
 * drift: 0189's `post_support_message` knew customer, rider, vendor and staff,
 * and a thread reader that checked three of the four would let a branch owner
 * read a rival's conversation.
 *
 * `support` is staff (`undal_staff.active`), not an admin flag on the request —
 * an administrator who has been deactivated stops reading threads immediately.
 */
create or replace function undal.support_role_of(p_order_id uuid, p_uid text)
returns text
language plpgsql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_customer text;
  v_rider text;
  v_store uuid;
  v_owner text;
begin
  if coalesce(p_uid, '') = '' then
    return null;
  end if;

  select customer_uid, rider_id, store_id
    into v_customer, v_rider, v_store
  from undal.undal_orders where id = p_order_id;
  if v_customer is null then
    return null;
  end if;

  if p_uid = v_customer then
    return 'customer';
  end if;
  if p_uid = coalesce(v_rider, '') then
    return 'rider';
  end if;

  select owner_uid into v_owner from undal.undal_stores where id = v_store;
  if p_uid = coalesce(v_owner, '') then
    return 'vendor';
  end if;

  if exists (select 1 from undal.undal_staff s where s.uid = p_uid and s.active) then
    return 'support';
  end if;

  return null;
end
$$;

comment on function undal.support_role_of is
  'The role a uid holds on an order — customer, rider, vendor, support — or null. The one predicate every thread read and write uses.';

-- ---------------------------------------------------------------------------
-- 5. Sending, with a retry key
-- ---------------------------------------------------------------------------

/**
 * Post a message as the role the sender holds, deduping a retry.
 *
 * Returns the message's id and whether it was newly written. `created = false`
 * means the client token had already been used and this call changed nothing —
 * which is what the app needs to distinguish "sent" from "sent twice".
 *
 * Refuses:
 *   * an empty body (`an empty message is not a message`),
 *   * a body over 500 characters rather than silently truncating (a truncated
 *     instruction to a rider is worse than a refusal),
 *   * a sender who is not on the order (42501),
 *   * a quick key that does not belong to the sender's role, because otherwise a
 *     rider could post support's sentence as their own.
 */
create or replace function undal.support_send(
  p_order_id uuid,
  p_sender_uid text,
  p_body text,
  p_quick_key text default '',
  p_client_token text default ''
)
returns table (message_id uuid, created boolean, from_role text)
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_role text;
  v_body text := btrim(coalesce(p_body, ''));
  v_key text := left(coalesce(p_quick_key, ''), 40);
  v_token text := left(coalesce(p_client_token, ''), 64);
  v_existing uuid;
  v_id uuid;
begin
  v_role := undal.support_role_of(p_order_id, p_sender_uid);
  if v_role is null then
    raise exception 'you are not on this order' using errcode = '42501';
  end if;

  if v_body = '' then
    raise exception 'an empty message is not a message' using errcode = '22023';
  end if;

  if char_length(v_body) > 500 then
    raise exception 'a message is at most 500 characters; this one is %',
      char_length(v_body)
      using errcode = '22023';
  end if;

  if v_key <> '' then
    if not exists (
      select 1 from undal.undal_support_quick_replies q
       where q.role = v_role and q.key = v_key and q.active
    ) then
      raise exception 'that quick reply is not one of yours' using errcode = '22023';
    end if;
  end if;

  if v_token <> '' then
    select m.id into v_existing
      from undal.undal_support_messages m
     where m.order_id = p_order_id
       and m.sender_uid = p_sender_uid
       and m.client_token = v_token;
    if v_existing is not null then
      return query select v_existing, false, v_role;
      return;
    end if;
  end if;

  insert into undal.undal_support_messages
    (order_id, sender_uid, from_role, body, quick_key, client_token)
  values
    (p_order_id, p_sender_uid, v_role, v_body, v_key, v_token)
  returning id into v_id;

  return query select v_id, true, v_role;
end
$$;

comment on function undal.support_send is
  'Post a message as the role the sender holds, deduping a retry by client token. The app''s only write to a thread.';

-- ---------------------------------------------------------------------------
-- 6. Reading: one thread, one inbox
-- ---------------------------------------------------------------------------

/**
 * A thread, only for somebody on the order.
 *
 * Replaces 0189's `support_thread` (same columns, plus the read state), and closes
 * the hole the comment there acknowledged: the old function read any order's
 * messages and relied on the route to have checked first.
 *
 * `can_reply` is false once the order is closed *and* neither side is support: a
 * customer messaging a shop about an order from March is a support ticket, not a
 * chat, and the app shows a "contact support" row instead of a field.
 */
create or replace function undal.support_thread_for(p_order_id uuid, p_uid text)
returns table (
  id uuid,
  sender_uid text,
  from_role text,
  body text,
  quick_key text,
  created_at timestamptz,
  read_at timestamptz,
  edited_at timestamptz,
  mine boolean,
  can_reply boolean
)
language plpgsql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_role text;
  v_status undal.undal_order_status;
begin
  v_role := undal.support_role_of(p_order_id, p_uid);
  if v_role is null then
    raise exception 'you are not on this order' using errcode = '42501';
  end if;

  select status into v_status from undal.undal_orders where id = p_order_id;

  return query
    select
      m.id,
      m.sender_uid,
      m.from_role,
      m.body,
      m.quick_key,
      m.created_at,
      m.read_at,
      m.edited_at,
      m.sender_uid = p_uid,
      -- Support can always reply; the other three while the order is live.
      v_role = 'support'
        or v_status in ('placed', 'confirmed', 'preparing', 'ready', 'picked_up', 'on_the_way')
    from undal.undal_support_messages m
    where m.order_id = p_order_id
    order by m.created_at asc
    limit 200;
end
$$;

comment on function undal.support_thread_for is
  'One order''s thread for somebody on that order — the read the app makes, with its own messages marked.';

/**
 * Every thread a person is in, newest activity first.
 *
 * One row per order with the last sentence, who said it, and the count this person
 * has not read. The unread count excludes the caller's own messages, which is the
 * only definition that makes a badge useful: a customer who has written four
 * paragraphs has read them.
 */
create or replace function undal.support_inbox(p_uid text, p_limit integer default 20)
returns table (
  order_id uuid,
  order_number text,
  order_status undal.undal_order_status,
  store_name text,
  last_body text,
  last_from_role text,
  last_at timestamptz,
  unread integer,
  message_count integer
)
language sql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
  with mine as (
    select
      m.order_id,
      max(m.created_at) as last_at,
      count(*)::integer as message_count,
      count(*) filter (
        where m.read_at is null and m.sender_uid <> p_uid
      )::integer as unread
    from undal.undal_support_messages m
    -- Every order this uid has a message on. Threads nobody has written in yet do
    -- not appear: an inbox of empty conversations is an inbox nobody opens.
    where exists (
      select 1 from undal.undal_support_messages x
       where x.order_id = m.order_id and x.sender_uid = p_uid
    )
    group by m.order_id
  )
  select
    o.id,
    o.order_number,
    o.status,
    coalesce(s.name, ''),
    coalesce(last.body, ''),
    coalesce(last.from_role, ''),
    mine.last_at,
    mine.unread,
    mine.message_count
  from mine
  join undal.undal_orders o on o.id = mine.order_id
  left join undal.undal_stores s on s.id = o.store_id
  left join lateral (
    select b.body, b.from_role
      from undal.undal_support_messages b
     where b.order_id = mine.order_id
     order by b.created_at desc
     limit 1
  ) last on true
  order by mine.last_at desc
  limit greatest(least(coalesce(p_limit, 20), 50), 1);
$$;

comment on function undal.support_inbox is
  'Every thread a person has written in, newest first, with the last sentence and their unread count.';

/**
 * Mark the other side's messages read.
 *
 * Writes `read_at` on messages the caller did *not* send and that are still null,
 * so calling it twice is free and a re-open does not re-stamp history. Returns how
 * many it stamped, which is what the app uses to decide whether the badge is now
 * zero without a second round trip.
 */
create or replace function undal.support_mark_read(p_order_id uuid, p_uid text)
returns integer
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_role text;
  v_count integer;
begin
  v_role := undal.support_role_of(p_order_id, p_uid);
  if v_role is null then
    raise exception 'you are not on this order' using errcode = '42501';
  end if;

  with stamped as (
    update undal.undal_support_messages m
       set read_at = now()
     where m.order_id = p_order_id
       and m.sender_uid <> p_uid
       and m.read_at is null
    returning 1
  )
  select count(*)::integer into v_count from stamped;

  return v_count;
end
$$;

comment on function undal.support_mark_read is
  'Stamp the messages the caller has now seen. Idempotent, and returns how many it stamped.';

/**
 * Unread across every thread, for the tab badge.
 *
 * Separate from the inbox because the badge is drawn on a screen that has not
 * loaded an inbox, and a count over twenty conversations is cheaper than twenty
 * rows the app throws away.
 */
create or replace function undal.support_unread_total(p_uid text)
returns integer
language sql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
  select coalesce(count(*), 0)::integer
  from undal.undal_support_messages m
  where m.sender_uid <> p_uid
    and m.read_at is null
    and exists (
      select 1 from undal.undal_support_messages x
       where x.order_id = m.order_id and x.sender_uid = p_uid
    );
$$;

comment on function undal.support_unread_total is
  'Unread messages across the caller''s threads, for the tab badge that is drawn before an inbox loads.';

-- ---------------------------------------------------------------------------
-- 7. Moderation
-- ---------------------------------------------------------------------------

/**
 * Replace a message's body, keeping what it said.
 *
 * Staff only, and checked in SQL: `support_role_of` is not enough on its own,
 * because a vendor is also "on the order" and must not be able to edit a
 * customer's sentence. The old body goes to `undal_support_edits` first, so the
 * write is either both or neither.
 */
create or replace function undal.support_edit_message(
  p_message_id uuid,
  p_actor_uid text,
  p_new_body text,
  p_reason text default ''
)
returns uuid
language plpgsql
security definer
set search_path = undal, public, extensions, pg_temp
as $$
declare
  v_old text;
  v_order uuid;
  v_body text := btrim(coalesce(p_new_body, ''));
begin
  if not exists (select 1 from undal.undal_staff s where s.uid = p_actor_uid and s.active) then
    raise exception 'only support may edit a message' using errcode = '42501';
  end if;

  if v_body = '' then
    raise exception 'an empty message is not a message' using errcode = '22023';
  end if;
  if char_length(v_body) > 500 then
    raise exception 'a message is at most 500 characters' using errcode = '22023';
  end if;

  select body, order_id into v_old, v_order
    from undal.undal_support_messages where id = p_message_id;
  if v_old is null then
    raise exception 'no such message' using errcode = 'P0002';
  end if;

  insert into undal.undal_support_edits (message_id, actor_uid, old_body, new_body, reason)
  values (p_message_id, p_actor_uid, v_old, v_body, left(coalesce(p_reason, ''), 200));

  update undal.undal_support_messages
     set body = v_body, edited_at = now()
   where id = p_message_id;

  return p_message_id;
end
$$;

comment on function undal.support_edit_message is
  'Support edits a message and the original is filed first — moderation that can still be read afterwards.';

/** The edit history of one message, staff only. */
create or replace function undal.support_edits_for(p_message_id uuid, p_actor_uid text)
returns table (old_body text, new_body text, reason text, created_at timestamptz)
language plpgsql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
begin
  if not exists (select 1 from undal.undal_staff s where s.uid = p_actor_uid and s.active) then
    raise exception 'only support may read an edit history' using errcode = '42501';
  end if;
  return query
    select e.old_body, e.new_body, e.reason, e.created_at
    from undal.undal_support_edits e
    where e.message_id = p_message_id
    order by e.created_at desc;
end
$$;

comment on function undal.support_edits_for is
  'What a message said before each edit. Staff only; the record a dispute is settled from.';

-- ---------------------------------------------------------------------------
-- 8. The lines every support desk actually needs
-- ---------------------------------------------------------------------------

insert into undal.undal_support_quick_replies (role, key, body, sort_order)
values
  ('customer', 'rider.where', 'ভাই, আপনি কোথায় আছেন?', 10),
  ('customer', 'rider.gate', 'আমি গেটের কাছে আছি, কল করুন।', 20),
  ('customer', 'rider.leave', 'দরজায় রেখে যান, ধন্যবাদ।', 30),
  ('customer', 'vendor.out', 'দোকানদার বলেছেন আইটেমটি শেষ।', 40),
  ('rider',  'customer.gate', 'I am at the gate — I will call in a moment.', 10),
  ('rider',  'customer.lift', 'I am coming up. Which floor?', 20),
  ('rider',  'customer.delay', 'Traffic is heavy. Ten more minutes, sorry.', 30),
  ('vendor', 'customer.wait', 'আপনার অর্ডার তৈরি হচ্ছে, ৫ মিনিট লাগবে।', 10),
  ('vendor', 'customer.out', 'এই আইটেমটি আজ শেষ। বিকল্প পাঠাব?', 20),
  ('vendor', 'customer.ready', 'অর্ডার তৈরি, রাইডারের জন্য অপেক্ষা করছি।', 30),
  ('support', 'order.checking', 'We are checking this with the shop now.', 10),
  ('support', 'order.refund', 'A refund has been started and will settle within three working days.', 20),
  ('support', 'order.sorry', 'We are sorry about this. Thank you for telling us.', 30),
  ('support', 'order.call', 'We will call you within ten minutes.', 40)
on conflict (role, key) do update set body = excluded.body, sort_order = excluded.sort_order;

-- ---------------------------------------------------------------------------
-- 9. Grants
-- ---------------------------------------------------------------------------

revoke all on function undal.support_quick_replies(text) from public;
revoke all on function undal.support_role_of(uuid, text) from public;
revoke all on function undal.support_send(uuid, text, text, text, text) from public;
revoke all on function undal.support_thread_for(uuid, text) from public;
revoke all on function undal.support_inbox(text, integer) from public;
revoke all on function undal.support_mark_read(uuid, text) from public;
revoke all on function undal.support_unread_total(text) from public;
revoke all on function undal.support_edit_message(uuid, text, text, text) from public;
revoke all on function undal.support_edits_for(uuid, text) from public;

grant execute on function undal.support_quick_replies(text) to service_role;
grant execute on function undal.support_role_of(uuid, text) to service_role;
grant execute on function undal.support_send(uuid, text, text, text, text) to service_role;
grant execute on function undal.support_thread_for(uuid, text) to service_role;
grant execute on function undal.support_inbox(text, integer) to service_role;
grant execute on function undal.support_mark_read(uuid, text) to service_role;
grant execute on function undal.support_unread_total(text) to service_role;
grant execute on function undal.support_edit_message(uuid, text, text, text) to service_role;
grant execute on function undal.support_edits_for(uuid, text) to service_role;

set search_path = public, extensions, pg_temp;
