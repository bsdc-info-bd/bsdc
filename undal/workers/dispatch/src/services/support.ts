/**
 * The order thread — R44.
 *
 * Nine functions, one conversation. The rule that shapes all of them: **the
 * database decides who is allowed to act, this file decides what a screen is told.**
 * `support_role_of` knows customer, rider, vendor and staff; every function below
 * calls it through an RPC rather than re-implementing the predicate, because four
 * copies of "is this person on the order" is how one of them ends up checking three
 * of the four and leaking a rival's thread.
 *
 * ### What returns what
 *
 *  * `threadFor` returns `{ messages, canReply, role }`. `canReply` is the server's
 *    verdict: a customer answering an order from March gets a support row instead of
 *    a text field, and the app should not have to guess that from a status.
 *  * `inboxFor` returns one row per conversation with the last sentence and an
 *    unread count. It never returns an empty thread — an inbox of conversations
 *    nobody wrote in is an inbox nobody opens.
 *  * `send` returns `{ messageId, created }`. `created: false` is a retry of a send
 *    that already landed, and the app must treat it as success, not as a duplicate.
 *
 * ### Two shapes of `db.rpc`
 *
 * Table-returning functions come back as arrays; `support_send` is declared
 * `returns table` too, but PostgREST hands a one-row table back as an array as well,
 * so both are read with `[0]`. The single jsonb-returning function in this tree
 * (`store_state_of`, R43) is the exception, and that difference is why every unwrap
 * here is explicit rather than a shared helper that assumes one of them.
 */
import type { SupabaseClient } from '@undal/shared-edge';

/** A message as the screen draws it. */
export interface ThreadMessage {
  readonly id: string;
  readonly senderUid: string;
  readonly fromRole: 'customer' | 'rider' | 'vendor' | 'support';
  readonly body: string;
  readonly quickKey: string;
  readonly createdAt: string;
  readonly readAt: string | null;
  readonly editedAt: string | null;
  /** True when the caller is the sender, so the app can align the bubble. */
  readonly mine: boolean;
}

export interface ThreadView {
  readonly orderId: string;
  readonly messages: ReadonlyArray<ThreadMessage>;
  readonly canReply: boolean;
  readonly role: 'customer' | 'rider' | 'vendor' | 'support';
  /** The role the *other* side has, so the header can say "with the rider". */
  readonly counterpart: string;
}

export interface InboxRow {
  readonly orderId: string;
  readonly orderNumber: string;
  readonly orderStatus: string;
  readonly storeName: string;
  readonly lastBody: string;
  readonly lastFromRole: string;
  readonly lastAt: string;
  readonly unread: number;
  readonly messageCount: number;
}

export interface SendResult {
  readonly messageId: string;
  readonly created: boolean;
  readonly fromRole: string;
}

interface RawMessage {
  id: string;
  sender_uid: string;
  from_role: 'customer' | 'rider' | 'vendor' | 'support';
  body: string;
  quick_key: string | null;
  created_at: string;
  read_at: string | null;
  edited_at: string | null;
  mine: boolean;
  can_reply: boolean;
}

interface RawInbox {
  order_id: string;
  order_number: string;
  order_status: string;
  store_name: string;
  last_body: string;
  last_from_role: string;
  last_at: string;
  unread: number | string;
  message_count: number | string;
}

interface RawSend {
  message_id: string;
  created: boolean;
  from_role: string;
}

interface RawQuick {
  key: string;
  body: string;
}

/** What the other side of the conversation is called on a screen. */
const COUNTERPART: Record<string, string> = {
  customer: 'the customer',
  rider: 'the rider',
  vendor: 'the shop',
  support: 'Undal support',
};

/**
 * One order's thread, for somebody who is on it.
 *
 * Two reads rather than one: the RPC returns the messages, and the role comes from
 * the same predicate in a second call. That is deliberate — `support_thread_for`
 * answers "can I reply", which is the customer's question, and this answers "who am
 * I talking to", which is the header's. Folding them into one function would mean a
 * thread that could not be cached per role.
 */
export async function threadFor(
  db: SupabaseClient,
  orderId: string,
  uid: string,
): Promise<ThreadView> {
  const rows = await db.rpc<RawMessage[]>('support_thread_for', {
    p_order_id: orderId,
    p_uid: uid,
  });
  const raw = rows ?? [];
  const messages = raw.map((row) => ({
    id: row.id,
    senderUid: row.sender_uid,
    fromRole: row.from_role,
    body: row.body,
    quickKey: row.quick_key ?? '',
    createdAt: row.created_at,
    readAt: row.read_at,
    editedAt: row.edited_at,
    mine: row.mine === true,
  }));

  // `can_reply` is a property of the order, not of any one message, so an empty
  // thread has no row to read it from — ask the predicate directly instead of
  // inferring "no messages therefore cannot reply", which would freeze the first
  // message of every conversation.
  const role = await roleOf(db, orderId, uid);
  const canReply = raw.length > 0 ? raw[0]!.can_reply === true : await canReplyNow(db, orderId, role);

  return {
    orderId,
    messages,
    canReply,
    role,
    counterpart: COUNTERPART[otherSide(role)] ?? 'Undal',
  };
}

/** The role the caller holds, through the same SQL predicate. */
async function roleOf(
  db: SupabaseClient,
  orderId: string,
  uid: string,
): Promise<'customer' | 'rider' | 'vendor' | 'support'> {
  const role = await db.rpc<string | null>('support_role_of', {
    p_order_id: orderId,
    p_uid: uid,
  });
  if (role === 'customer' || role === 'rider' || role === 'vendor' || role === 'support') {
    return role;
  }
  // A caller who is not on the order reaches here only if the route let them, which
  // it does not. Refusing loudly beats guessing "customer" and drawing the wrong
  // header over somebody else's conversation.
  throw new Error('you are not on this order');
}

/**
 * `can_reply` for a thread with no messages.
 *
 * Support may always reply; the other three while the order is live. Asked of the
 * thread RPC with a synthetic empty result is impossible, so it is asked of the
 * order row — one column, and the same list the SQL uses.
 */
async function canReplyNow(db: SupabaseClient, orderId: string, role: string): Promise<boolean> {
  if (role === 'support') return true;
  const { data } = await db.select<Array<{ status: string }>>('undal_orders', {
    columns: 'status',
    filter: { id: `eq.${orderId}` },
    limit: 1,
  });
  const status = data?.[0]?.status ?? '';
  return ['placed', 'confirmed', 'preparing', 'ready', 'picked_up', 'on_the_way'].includes(status);
}

/** Who the caller is *not*, for a two-party header. A fan-out thread has no single answer. */
function otherSide(role: string): string {
  return role === 'customer' ? 'vendor' : 'customer';
}

/** The caller's conversations, newest activity first. */
export async function inboxFor(
  db: SupabaseClient,
  uid: string,
  limit: number,
): Promise<ReadonlyArray<InboxRow>> {
  const rows = await db.rpc<RawInbox[]>('support_inbox', { p_uid: uid, p_limit: limit });
  return (rows ?? []).map((row) => ({
    orderId: row.order_id,
    orderNumber: row.order_number ?? '',
    orderStatus: row.order_status ?? '',
    storeName: row.store_name ?? '',
    lastBody: row.last_body ?? '',
    lastFromRole: row.last_from_role ?? '',
    lastAt: row.last_at,
    // PostgREST returns bigint as a string. `count(*)::integer` is an integer, but
    // the coercion is here so a future change to bigint cannot silently produce
    // `"3"` in a badge and render it as a string on Android.
    unread: Number(row.unread ?? 0),
    messageCount: Number(row.message_count ?? 0),
  }));
}

/**
 * Send, deduping a retry.
 *
 * The token is the client's and must be stable across retries of *one* send. A
 * token reused for a second message would silently swallow it, so the route caps
 * it and the app mints a fresh one per tap — the service cannot tell the
 * difference, and pretending it could is how "my message did not send" bugs are
 * born.
 */
export async function send(
  db: SupabaseClient,
  input: {
    readonly orderId: string;
    readonly uid: string;
    readonly body: string;
    readonly quickKey?: string;
    readonly clientToken?: string;
  },
): Promise<SendResult> {
  const rows = await db.rpc<RawSend[]>('support_send', {
    p_order_id: input.orderId,
    p_sender_uid: input.uid,
    p_body: input.body,
    p_quick_key: input.quickKey ?? '',
    p_client_token: input.clientToken ?? '',
  });
  const row = (rows ?? [])[0];
  if (!row) {
    // The function always returns a row; an empty table means the RPC body was not
    // the one this tree expects, and a silent success would leave a message the
    // customer never sees.
    throw new Error('support_send returned no row');
  }
  return { messageId: row.message_id, created: row.created === true, fromRole: row.from_role };
}

/** The canned lines for a role. */
export async function quickReplies(
  db: SupabaseClient,
  role: string,
): Promise<ReadonlyArray<{ key: string; body: string }>> {
  const rows = await db.rpc<RawQuick[]>('support_quick_replies', { p_role: role });
  return (rows ?? []).map((row) => ({ key: row.key, body: row.body }));
}

/** Mark what the caller has seen. Returns the number stamped. */
export async function markRead(
  db: SupabaseClient,
  orderId: string,
  uid: string,
): Promise<number> {
  const count = await db.rpc<number>('support_mark_read', {
    p_order_id: orderId,
    p_uid: uid,
  });
  return Number(count ?? 0);
}

/** Unread across every thread, for the tab badge. */
export async function unreadTotal(db: SupabaseClient, uid: string): Promise<number> {
  const count = await db.rpc<number>('support_unread_total', { p_uid: uid });
  return Number(count ?? 0);
}

/** Support edits a message; the original is filed first, in SQL. */
export async function editMessage(
  db: SupabaseClient,
  input: {
    readonly messageId: string;
    readonly uid: string;
    readonly body: string;
    readonly reason?: string;
  },
): Promise<string> {
  const id = await db.rpc<string>('support_edit_message', {
    p_message_id: input.messageId,
    p_actor_uid: input.uid,
    p_new_body: input.body,
    p_reason: input.reason ?? '',
  });
  return String(id);
}

/** What a message said before each edit. Staff only, enforced in SQL. */
export async function editHistory(
  db: SupabaseClient,
  messageId: string,
  uid: string,
): Promise<ReadonlyArray<{ oldBody: string; newBody: string; reason: string; createdAt: string }>> {
  const rows = await db.rpc<
    Array<{ old_body: string; new_body: string; reason: string; created_at: string }>
  >('support_edits_for', { p_message_id: messageId, p_actor_uid: uid });
  return (rows ?? []).map((row) => ({
    oldBody: row.old_body,
    newBody: row.new_body,
    reason: row.reason ?? '',
    createdAt: row.created_at,
  }));
}
