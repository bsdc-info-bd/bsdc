/**
 * The rider's money over HTTP — R44, `0196`.
 *
 * The three assertions that matter are about who may see and do what:
 *
 *   * a rider's statement comes back for **the session's uid**, never for an id in the URL;
 *   * a dispute under ten characters is refused **before the round trip**, because "unfair"
 *     is not an argument and the rider should be told so while they are still typing;
 *   * a hand-raised penalty needs a written explanation and a positive amount — the two
 *     fields an operator is most likely to leave to the database, which then answers with a
 *     constraint name instead of a sentence.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SupabaseClient } from '@undal/shared-edge';
import type { Env } from '../src/env.js';
import { depsFrom } from '../src/deps.js';
import { riderMoneyRoutes } from '../src/routes/rider-money.js';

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
            JSON.stringify({ message: failure.message, details: failure.message, code: 'P0001' }),
            { status: failure.status },
          );
        }
        return new Response(JSON.stringify(options.rpc?.[name] ?? null), { status: 200 });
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
  return riderMoneyRoutes(
    depsFrom(env(), db(), { verify: async () => null, loadRole: async () => null } as never, () =>
      Date.parse('2026-12-04T12:00:00.000Z'),
    ),
  );
}

function context(options: {
  uid?: string;
  role?: 'customer' | 'rider' | 'vendor' | 'admin';
  body?: unknown;
  params?: Record<string, string>;
  method?: string;
}) {
  const url = new URL('https://dispatch.test/');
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

const PENALTY = 'f5000000-0000-4000-8000-000000000001';

function statementBody(overrides: Record<string, unknown> = {}) {
  return {
    balancePoisha: 184200,
    weekStart: '2026-12-01',
    weekEarnedPoisha: 96000,
    weekCapPoisha: 32000,
    weekPenalisedPoisha: 12000,
    openPenalties: 1,
    penalties: [
      {
        id: PENALTY,
        rule: 'failed_delivery',
        amountPoisha: 12000,
        status: 'active',
        reason: 'order x was cancelled after the food left the shop',
        sentence: 'The order could not be delivered and was cancelled after the food left the shop.',
        weekStart: '2026-12-01',
        orderId: null,
        appealable: true,
        createdAt: '2026-12-03T18:00:00.000Z',
      },
    ],
    disputes: [],
    payouts: [{ id: 'p1', amountPoisha: 150000, memo: 'friday payout', at: '2026-11-27T10:00:00.000Z' }],
    line: 'One penalty against you. You can dispute it.',
    ...overrides,
  };
}

/**
 * The handlers throw `HttpError` rather than returning a response — the worker's router is
 * what turns one into a status — so a refusal is asserted with this, unlike the core suites
 * whose harness returns a `Response` on every path.
 */
async function refusal(run: Promise<Response>): Promise<{ status: number; message: string }> {
  try {
    await run;
  } catch (error) {
    const e = error as { status?: number; message?: string };
    return { status: Number(e.status ?? 500), message: String(e.message ?? '') };
  }
  return { status: 200, message: '' };
}

afterEach(() => vi.restoreAllMocks());

describe('GET /me/earnings', () => {
  it('reads the statement for the session’s uid, never a parameter', async () => {
    stub({ rpc: { rider_statement: statementBody() } });
    const response = await routes().earnings(context({ uid: 'ride-1', method: 'GET' }));
    expect(response.status).toBe(200);
    const payload = (await response.json()) as {
      balancePoisha: number;
      weekCapPoisha: number;
      weekPenalisedPoisha: number;
      penalties: Array<{ rule: string; sentence: string }>;
      line: string;
    };
    expect(payload.balancePoisha).toBe(184200);
    expect(payload.weekCapPoisha).toBe(32000);
    expect(payload.penalties[0]!.sentence).toContain('could not be delivered');
    expect(payload.line).toContain('dispute');

    const sent = calls.find((row) => row.url.includes('rider_statement'));
    expect((sent?.body as { p_uid: string } | null)?.p_uid).toBe('ride-1');
    expect(response.headers.get('cache-control')).toContain('no-store');
  });

  it('says nothing is wrong when there are no penalties', async () => {
    stub({
      rpc: {
        rider_statement: statementBody({
          openPenalties: 0,
          penalties: [],
          weekPenalisedPoisha: 0,
          line: 'No penalties against you right now.',
        }),
      },
    });
    const response = await routes().earnings(context({ uid: 'ride-1', method: 'GET' }));
    const payload = (await response.json()) as { openPenalties: number; line: string };
    expect(payload.openPenalties).toBe(0);
    expect(payload.line).toBe('No penalties against you right now.');
  });
});

describe('GET /penalty-rules', () => {
  it('returns the catalogue with ranges and the automatic flag', async () => {
    stub({
      tables: {
        undal_penalty_rules: [
          {
            code: 'failed_delivery',
            title: 'Delivery could not be completed',
            sentence: 'The order could not be delivered.',
            min_poisha: 5000,
            max_poisha: 20000,
            automatic: true,
            appealable: true,
          },
          {
            code: 'other',
            title: 'Something else, explained',
            sentence: 'A penalty that does not fit a standard reason.',
            min_poisha: 0,
            max_poisha: 30000,
            automatic: false,
            appealable: true,
          },
        ],
      },
    });

    const response = await routes().rules(context({ uid: 'ride-1', method: 'GET' }));
    expect(response.status).toBe(200);
    const payload = (await response.json()) as {
      count: number;
      rules: Array<{ code: string; maxPoisha: number; automatic: boolean }>;
    };
    expect(payload.count).toBe(2);
    expect(payload.rules[0]!.automatic).toBe(true);
    expect(payload.rules[1]!.code).toBe('other');
  });
});

describe('POST /penalties/:id/dispute', () => {
  it('accepts a written argument and returns the support promise', async () => {
    stub({
      rpc: {
        dispute_penalty: {
          disputeId: 'd1',
          penaltyId: PENALTY,
          status: 'disputed',
          line: 'Support will read this and answer within two working days.',
        },
      },
    });

    const response = await routes().dispute(
      context({
        uid: 'ride-1',
        params: { id: PENALTY },
        body: { body: 'The customer was not at the address and did not answer for ten minutes.' },
      }),
    );
    expect(response.status).toBe(201);
    const payload = (await response.json()) as { status: string; line: string };
    expect(payload.status).toBe('disputed');
    expect(payload.line).toContain('two working days');

    const sent = calls.find((row) => row.url.includes('dispute_penalty'));
    expect((sent?.body as { p_actor: string } | null)?.p_actor).toBe('ride-1');
  });

  it('refuses "unfair" before the round trip', async () => {
    stub({ rpc: {} });
    const result = await refusal(
      routes().dispute(context({ uid: 'ride-1', params: { id: PENALTY }, body: { body: 'unfair' } })),
    );
    expect(result.status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it('turns the database’s window refusal into its sentence', async () => {
    stub({
      failures: { dispute_penalty: { status: 400, message: 'the dispute window has closed' } },
    });
    const result = await refusal(
      routes().dispute(
        context({
          uid: 'ride-1',
          params: { id: PENALTY },
          body: { body: 'I was stuck at the gate for twenty minutes.' },
        }),
      ),
    );
    expect(result.status).toBe(409);
    expect(result.message).toContain('window has closed');
  });
});

describe('GET /admin/disputes', () => {
  it('joins the penalty to each dispute in one pass', async () => {
    stub({
      tables: {
        undal_penalty_disputes: [
          {
            id: 'd1',
            penalty_id: PENALTY,
            rider_uid: 'ride-1',
            body: 'I called three times, nobody answered.',
            created_at: '2026-12-03T19:00:00.000Z',
          },
        ],
        undal_rider_penalties: [
          { id: PENALTY, rule_code: 'failed_delivery', amount_poisha: 12000 },
        ],
      },
    });

    const response = await routes().queue(context({ uid: 'staff-1', role: 'admin', method: 'GET' }));
    expect(response.status).toBe(200);
    const payload = (await response.json()) as {
      count: number;
      disputes: Array<{ rule: string; amountPoisha: number }>;
      line: string;
    };
    expect(payload.count).toBe(1);
    expect(payload.disputes[0]!.rule).toBe('failed_delivery');
    expect(payload.disputes[0]!.amountPoisha).toBe(12000);
    expect(payload.line).toContain('oldest first');
  });
});

describe('POST /admin/disputes/:id/decide', () => {
  it('waives and returns the new balance', async () => {
    stub({
      rpc: {
        decide_penalty_dispute: {
          penaltyId: PENALTY,
          status: 'waived',
          balancePoisha: 196200,
          line: 'The penalty has been removed from your balance.',
        },
      },
    });

    const response = await routes().decide(
      context({
        uid: 'staff-1',
        role: 'admin',
        params: { id: 'd1' },
        body: { waive: true, note: 'the address was wrong on the order' },
      }),
    );
    expect(response.status).toBe(200);
    const payload = (await response.json()) as { status: string; balancePoisha: number };
    expect(payload.status).toBe('waived');
    expect(payload.balancePoisha).toBe(196200);
  });

  it('refuses a decision with no note', async () => {
    stub({ rpc: {} });
    const result = await refusal(
      routes().decide(
        context({ uid: 'staff-1', role: 'admin', params: { id: 'd1' }, body: { waive: false, note: '' } }),
      ),
    );
    expect(result.status).toBe(400);
    expect(calls).toHaveLength(0);
  });
});

describe('POST /admin/penalties', () => {
  it('records an operator penalty with its written explanation', async () => {
    stub({
      rpc: {
        raise_penalty: {
          penaltyId: PENALTY,
          amountPoisha: 8000,
          weekCapPoisha: 32000,
          weekPenaltiesPoisha: 20000,
          balancePoisha: 176200,
          line: 'The customer reported food that was spilled, crushed or open on arrival.',
        },
      },
    });

    const response = await routes().raise(
      context({
        uid: 'staff-1',
        role: 'admin',
        body: {
          riderUid: 'ride-1',
          rule: 'food_damaged',
          amountPoisha: 8000,
          reason: 'the bag was open and the curry had leaked over the rice',
        },
      }),
    );
    expect(response.status).toBe(201);
    const payload = (await response.json()) as { weekPenaltiesPoisha: number; line: string };
    expect(payload.weekPenaltiesPoisha).toBe(20000);
    expect(payload.line).toContain('spilled');

    const sent = calls.find((row) => row.url.includes('raise_penalty'));
    expect((sent?.body as { p_raised_by: string } | null)?.p_raised_by).toBe('staff-1');
    expect((sent?.body as { p_rule: string } | null)?.p_rule).toBe('food_damaged');
  });

  it('refuses a reason too short to be an explanation', async () => {
    stub({ rpc: {} });
    const result = await refusal(
      routes().raise(
        context({
          uid: 'staff-1',
          role: 'admin',
          body: { riderUid: 'ride-1', rule: 'food_damaged', amountPoisha: 8000, reason: 'damaged' },
        }),
      ),
    );
    expect(result.status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it('refuses a zero amount and a bad rule code before the round trip', async () => {
    stub({ rpc: {} });
    const zero = await refusal(routes().raise(
      context({
        uid: 'staff-1',
        role: 'admin',
        body: {
          riderUid: 'ride-1',
          rule: 'food_damaged',
          amountPoisha: 0,
          reason: 'the bag was open and everything spilled',
        },
      })),
    );
    expect(zero.status).toBe(400);

    const badRule = await refusal(routes().raise(
      context({
        uid: 'staff-1',
        role: 'admin',
        body: {
          riderUid: 'ride-1',
          rule: 'NOT-A-RULE',
          amountPoisha: 8000,
          reason: 'the bag was open and everything spilled',
        },
      })),
    );
    expect(badRule.status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it('surfaces the week cap as the sentence it is', async () => {
    stub({
      failures: {
        raise_penalty: {
          status: 400,
          message: "this week's penalties already total 30000, and the cap is 32000 (a third of 96000)",
        },
      },
    });
    const result = await refusal(
      routes().raise(
        context({
          uid: 'staff-1',
          role: 'admin',
          body: {
            riderUid: 'ride-1',
            rule: 'food_damaged',
            amountPoisha: 8000,
            reason: 'the bag was open and everything spilled',
          },
        }),
      ),
    );
    expect(result.message).toContain('cap is 32000');
  });
});
