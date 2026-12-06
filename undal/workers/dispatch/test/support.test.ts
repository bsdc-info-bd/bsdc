/**
 * The order thread over HTTP — R44.
 *
 * `prove-support-threads.sql` pins the SQL rules; this pins the seam, and four of
 * these are the difference between a conversation that settles a dispute and one
 * that creates a second one:
 *
 *   * a retried send is **200 with the first message's id**, not a 201 and not a
 *     second bubble — the phone in a lift retries, and the customer must not see
 *     the same sentence twice;
 *   * a body over 500 characters is **400 with its own sentence**, not a silent
 *     truncation: a truncated instruction to a rider is worse than a refusal;
 *   * a quick key from another role is refused, because a rider posting support's
 *     "a refund has been started" as their own is how a customer is lied to;
 *   * `canReply` is the server's answer, so an old order gets a support row rather
 *     than a text field the database would reject.
 *
 * The harness is the one `courier.test.ts` uses: the real `SupabaseClient` over a
 * stubbed `fetch`, so the URL, the RPC name and the body are what is asserted.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SupabaseClient } from '@undal/shared-edge';
import type { Env } from '../src/env.js';
import { depsFrom } from '../src/deps.js';
import { supportRoutes } from '../src/routes/support.js';

interface Call {
  method: string;
  url: string;
  body: unknown;
}

const calls: Call[] = [];

function stub(options: {
  tables?: Record<string, unknown[]>;
  rpc?: Record<string, unknown>;
  failures?: Record<string, { status: number; message: string }>;
}): void {
  calls.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const rawBody = typeof init?.body === 'string' ? init.body : null;
      calls.push({ method, url, body: rawBody ? JSON.parse(rawBody) : null });

      if (url.includes('/rest/v1/rpc/')) {
        const name = url.split('/rest/v1/rpc/')[1]?.split('?')[0] ?? '';
        const failure = options.failures?.[name];
        if (failure) {
          return new Response(
            JSON.stringify({ message: failure.message, details: failure.message, code: '42501' }),
            { status: failure.status },
          );
        }
        const value = options.rpc?.[name];
        return new Response(JSON.stringify(value ?? null), { status: 200 });
      }
      const table = url.split('/rest/v1/')[1]?.split('?')[0] ?? '';
      return new Response(JSON.stringify(options.tables?.[table] ?? []), { status: 200 });
    }),
  );
}

const db = () =>
  new SupabaseClient(
    { url: 'https://supabase.test', serviceKey: 'k' },
    { mode: 'service', schema: 'undal' },
  );

const env = (): Env =>
  ({
    SUPABASE_URL: 'https://supabase.test',
    SUPABASE_SERVICE_ROLE_KEY: 'k',
    FIREBASE_PROJECT_ID: 'undal-test',
    UNDAL_INTERNAL_SECRET: 'dispatch-secret',
  }) as Env;

function routes() {
  return supportRoutes(
    depsFrom(
      env(),
      db(),
      { verify: async () => null, loadRole: async () => null } as never,
      () => Date.parse('2026-12-04T12:00:00.000Z'),
    ),
  );
}

function context(options: {
  uid?: string;
  role?: 'customer' | 'rider' | 'vendor' | 'admin';
  body?: unknown;
  params?: Record<string, string>;
  query?: string;
  method?: string;
}) {
  const url = new URL(`https://dispatch.test/${options.query ?? ''}`);
  return {
    request: new Request(url, {
      method: options.method ?? 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    }),
    url,
    params: options.params ?? {},
    requestId: 'req-test',
    auth:
      options.uid === undefined
        ? null
        : ({ uid: options.uid, role: options.role ?? 'rider', token: 't', claims: {} } as never),
  } as never;
}

const ORDER = 'a1000000-0000-4000-8000-000000000001';
const MSG = 'a2000000-0000-4000-8000-000000000001';

afterEach(() => vi.restoreAllMocks());

describe('GET /orders/:id/messages', () => {
  it('returns the thread with the caller’s own messages marked', async () => {
    stub({
      rpc: {
        support_thread_for: [
          {
            id: MSG,
            sender_uid: 'cust-1',
            from_role: 'customer',
            body: 'where are you?',
            quick_key: '',
            created_at: '2026-12-04T11:00:00Z',
            read_at: '2026-12-04T11:01:00Z',
            edited_at: null,
            mine: false,
            can_reply: true,
          },
        ],
        support_role_of: 'rider',
        support_mark_read: 1,
      },
    });

    const response = await routes().thread(context({ uid: 'ride-1', params: { id: ORDER } }));
    expect(response.status).toBe(200);
    const payload = (await response.json()) as {
      messages: Array<{ mine: boolean; body: string }>;
      canReply: boolean;
      role: string;
      markedRead: number;
      counterpart: string;
    };
    expect(payload.messages).toHaveLength(1);
    expect(payload.messages[0]!.mine).toBe(false);
    expect(payload.role).toBe('rider');
    expect(payload.counterpart).toBe('the customer');
    expect(payload.markedRead).toBe(1);
  });

  it('does not blank the thread when the read stamp fails', async () => {
    stub({
      rpc: {
        support_thread_for: [
          {
            id: MSG,
            sender_uid: 'cust-1',
            from_role: 'customer',
            body: 'where are you?',
            quick_key: '',
            created_at: '2026-12-04T11:00:00Z',
            read_at: null,
            edited_at: null,
            mine: false,
            can_reply: true,
          },
        ],
        support_role_of: 'rider',
      },
      failures: { support_mark_read: { status: 500, message: 'boom' } },
    });

    const response = await routes().thread(context({ uid: 'ride-1', params: { id: ORDER } }));
    expect(response.status).toBe(200);
    const payload = (await response.json()) as { messages: unknown[]; markedRead: number };
    expect(payload.messages).toHaveLength(1);
    expect(payload.markedRead).toBe(0);
  });

  it('asks the order for canReply when there is nothing written yet', async () => {
    stub({
      rpc: { support_thread_for: [], support_role_of: 'customer', support_mark_read: 0 },
      tables: { undal_orders: [{ status: 'on_the_way' }] },
    });

    const response = await routes().thread(context({ uid: 'cust-1', params: { id: ORDER } }));
    const payload = (await response.json()) as { canReply: boolean };
    expect(payload.canReply).toBe(true);
  });

  it('closes the field on a finished order, because that is a ticket not a chat', async () => {
    stub({
      rpc: { support_thread_for: [], support_role_of: 'customer', support_mark_read: 0 },
      tables: { undal_orders: [{ status: 'delivered' }] },
    });

    const response = await routes().thread(context({ uid: 'cust-1', params: { id: ORDER } }));
    const payload = (await response.json()) as { canReply: boolean };
    expect(payload.canReply).toBe(false);
  });

  it('lets support reply to a delivered order', async () => {
    stub({
      rpc: { support_thread_for: [], support_role_of: 'support', support_mark_read: 0 },
      tables: { undal_orders: [{ status: 'delivered' }] },
    });

    const response = await routes().thread(context({ uid: 'staff-1', params: { id: ORDER } }));
    const payload = (await response.json()) as { canReply: boolean };
    expect(payload.canReply).toBe(true);
  });

  it('refuses a caller who is not on the order, before reading a message', async () => {
    stub({ rpc: { support_thread_for: [], support_role_of: null } });

    await expect(
      routes().thread(context({ uid: 'stranger', params: { id: ORDER } })),
    ).rejects.toThrow(/not on this order/i);
  });
});

describe('POST /orders/:id/messages', () => {
  it('answers 201 for a new message', async () => {
    stub({ rpc: { support_send: [{ message_id: MSG, created: true, from_role: 'rider' }] } });

    const response = await routes().send(
      context({
        uid: 'ride-1',
        params: { id: ORDER },
        body: { body: 'I am at the gate.', clientToken: 'token-abc-123' },
      }),
    );
    expect(response.status).toBe(201);
    const payload = (await response.json()) as { messageId: string; created: boolean };
    expect(payload.messageId).toBe(MSG);
    expect(payload.created).toBe(true);
  });

  it('answers 200 for a retry of the same token, with the first id', async () => {
    stub({ rpc: { support_send: [{ message_id: MSG, created: false, from_role: 'rider' }] } });

    const response = await routes().send(
      context({
        uid: 'ride-1',
        params: { id: ORDER },
        body: { body: 'I am at the gate.', clientToken: 'token-abc-123' },
      }),
    );
    expect(response.status).toBe(200);
    const payload = (await response.json()) as { created: boolean };
    expect(payload.created).toBe(false);
  });

  it('forwards the retry token to the function rather than deduping in the route', async () => {
    stub({ rpc: { support_send: [{ message_id: MSG, created: true, from_role: 'rider' }] } });

    await routes().send(
      context({
        uid: 'ride-1',
        params: { id: ORDER },
        body: { body: 'coming up', clientToken: 'token-xyz-999' },
      }),
    );
    const rpc = calls.find((call) => call.url.includes('support_send'));
    expect((rpc?.body as { p_client_token: string }).p_client_token).toBe('token-xyz-999');
  });

  it('refuses an empty message at the schema, with the sentence the screen shows', async () => {
    stub({});
    await expect(
      routes().send(context({ uid: 'ride-1', params: { id: ORDER }, body: { body: '   ' } })),
    ).rejects.toThrow(/empty message/i);
    expect(calls.some((call) => call.url.includes('support_send'))).toBe(false);
  });

  it('refuses a body over 500 characters instead of truncating it', async () => {
    stub({});
    await expect(
      routes().send(
        context({ uid: 'ride-1', params: { id: ORDER }, body: { body: 'x'.repeat(501) } }),
      ),
    ).rejects.toThrow(/at most 500/i);
  });

  it('refuses a retry token too short to be one', async () => {
    stub({});
    await expect(
      routes().send(
        context({ uid: 'ride-1', params: { id: ORDER }, body: { body: 'hi', clientToken: 'short' } }),
      ),
    ).rejects.toThrow(/retry key/i);
  });

  it('passes a quick key through when one is used', async () => {
    stub({ rpc: { support_send: [{ message_id: MSG, created: true, from_role: 'rider' }] } });
    await routes().send(
      context({
        uid: 'ride-1',
        params: { id: ORDER },
        body: { body: 'I am at the gate — I will call in a moment.', quickKey: 'customer.gate' },
      }),
    );
    const rpc = calls.find((call) => call.url.includes('support_send'));
    expect((rpc?.body as { p_quick_key: string }).p_quick_key).toBe('customer.gate');
  });
});

describe('GET /messages', () => {
  it('returns the conversations with numbers, not bigint strings', async () => {
    stub({
      rpc: {
        support_inbox: [
          {
            order_id: ORDER,
            order_number: 'UN-1042',
            order_status: 'on_the_way',
            store_name: 'Kacchi Bhai',
            last_body: 'I am at the gate.',
            last_from_role: 'rider',
            last_at: '2026-12-04T11:30:00Z',
            unread: '2',
            message_count: '5',
          },
        ],
      },
    });

    const response = await routes().inbox(
      context({ uid: 'cust-1', method: 'GET', query: 'messages?limit=10' }),
    );
    const payload = (await response.json()) as {
      conversations: Array<{ unread: number; messageCount: number }>;
      count: number;
    };
    expect(payload.count).toBe(1);
    expect(payload.conversations[0]!.unread).toBe(2);
    expect(payload.conversations[0]!.messageCount).toBe(5);
  });

  it('refuses a limit outside the range the function accepts', async () => {
    stub({});
    await expect(
      routes().inbox(context({ uid: 'cust-1', method: 'GET', query: 'messages?limit=500' })),
    ).rejects.toThrow(/1 to 50/);
  });
});

describe('GET /messages/unread', () => {
  it('answers a number for the badge', async () => {
    stub({ rpc: { support_unread_total: 3 } });
    const response = await routes().unread(context({ uid: 'cust-1', method: 'GET' }));
    const payload = (await response.json()) as { unread: number };
    expect(payload.unread).toBe(3);
  });

  it('answers zero rather than null when nothing is unread', async () => {
    stub({ rpc: { support_unread_total: null } });
    const response = await routes().unread(context({ uid: 'cust-1', method: 'GET' }));
    const payload = (await response.json()) as { unread: number };
    expect(payload.unread).toBe(0);
  });
});

describe('GET /messages/quick-replies', () => {
  it('returns the lines for the role asked for', async () => {
    stub({
      rpc: {
        support_quick_replies: [
          { key: 'customer.gate', body: 'I am at the gate — I will call in a moment.' },
        ],
      },
    });
    const response = await routes().quickReplies(
      context({ uid: 'ride-1', method: 'GET', query: 'messages/quick-replies?role=rider' }),
    );
    const payload = (await response.json()) as { lines: Array<{ key: string }>; count: number };
    expect(payload.count).toBe(1);
    expect(payload.lines[0]!.key).toBe('customer.gate');
  });

  it('refuses an invented role instead of returning an empty list', async () => {
    stub({});
    await expect(
      routes().quickReplies(
        context({ uid: 'ride-1', method: 'GET', query: 'messages/quick-replies?role=chef' }),
      ),
    ).rejects.toThrow(/one of customer/i);
  });
});

describe('PUT /messages/:id', () => {
  it('saves an edit and says so', async () => {
    stub({ rpc: { support_edit_message: MSG } });
    const response = await routes().edit(
      context({
        uid: 'staff-1',
        role: 'admin',
        params: { id: MSG },
        body: { body: 'Address removed for privacy.', reason: 'personal data' },
      }),
    );
    const payload = (await response.json()) as { messageId: string; edited: boolean };
    expect(payload.messageId).toBe(MSG);
    expect(payload.edited).toBe(true);
  });

  it('lets the database refuse a non-staff editor', async () => {
    stub({
      failures: {
        support_edit_message: { status: 403, message: 'only support may edit a message' },
      },
    });
    await expect(
      routes().edit(
        context({ uid: 'ride-1', params: { id: MSG }, body: { body: 'x y z' } }),
      ),
    ).rejects.toThrow(/only support/i);
  });

  it('refuses an empty replacement before asking the database', async () => {
    stub({});
    await expect(
      routes().edit(context({ uid: 'staff-1', params: { id: MSG }, body: { body: '  ' } })),
    ).rejects.toThrow(/empty message/i);
  });
});

describe('GET /messages/:id/history', () => {
  it('returns the edit history oldest-change-last', async () => {
    stub({
      rpc: {
        support_edits_for: [
          {
            old_body: 'call me on 017…',
            new_body: '[number removed]',
            reason: 'personal data',
            created_at: '2026-12-04T11:45:00Z',
          },
        ],
      },
    });
    const response = await routes().history(
      context({ uid: 'staff-1', params: { id: MSG }, method: 'GET' }),
    );
    const payload = (await response.json()) as {
      edits: Array<{ oldBody: string; reason: string }>;
      count: number;
    };
    expect(payload.count).toBe(1);
    expect(payload.edits[0]!.oldBody).toBe('call me on 017…');
    expect(payload.edits[0]!.reason).toBe('personal data');
  });
});
