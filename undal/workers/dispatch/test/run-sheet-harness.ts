/**
 * The harness the run-sheet suites share — R47, `0210`.
 *
 * Split out of `run-sheet.test.ts` for the file-size gate, and split *here* rather than copied:
 * the fixture legs, the refusal reader and the fetch stub are the three things two suites must
 * agree on exactly, and two copies of a fixture is how one suite starts proving a different
 * product than the other.
 *
 * Two shapes a test needs beyond "this function answers this":
 *
 *   * `tables` answers a PostgREST **select**, which is how a test says "this rider has an
 *     accepted batch" without a database. The default is an empty array, so a suite that never
 *     mentions a table gets "no rows" rather than a crash;
 *   * an `rpc` value may be a **function of the call number**, because `myRunSheet` calls
 *     `run_sheet_of` twice — once before the repair and once after — and the whole point of that
 *     test is that the two answers differ.
 */
import { vi } from 'vitest';
import { SupabaseClient } from '@undal/shared-edge';
import type { Env } from '../src/env.js';
import { depsFrom } from '../src/deps.js';
import { runSheetRoutes } from '../src/routes/run-sheet.js';

interface Call {
  method: string;
  url: string;
  body: unknown;
}

export const calls: Call[] = [];

/**
 * The fetch stub.
 *
 * Two shapes a test needs beyond "this function answers this":
 *
 *   * `tables` answers a PostgREST **select**, which is how a test says "this rider has an
 *     accepted batch" without a database. The default is an empty array, so a test that does not
 *     mention a table gets "no rows" rather than a crash;
 *   * an `rpc` value may be a **function of the call number**, because `myRunSheet` calls
 *     `run_sheet_of` twice — once before the repair and once after — and the whole point of the
 *     test is that the two answers differ.
 */
export function stub(options: {
  rpc?: Record<string, unknown>;
  tables?: Record<string, unknown>;
  failures?: Record<string, { status: number; message: string; hint?: string }>;
}): void {
  calls.length = 0;
  const seen: Record<string, number> = {};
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
            JSON.stringify({
              message: failure.message,
              details: failure.message,
              hint: failure.hint ?? '',
              code: 'P0001',
            }),
            { status: failure.status },
          );
        }
        const value = options.rpc?.[name];
        seen[name] = (seen[name] ?? 0) + 1;
        const payload =
          typeof value === 'function'
            ? (value as (call: number) => unknown)(seen[name] ?? 1)
            : (value ?? null);
        return new Response(JSON.stringify(payload), { status: 200 });
      }
      if (url.includes('/rest/v1/')) {
        const table = url.split('/rest/v1/')[1]?.split('?')[0] ?? '';
        return new Response(JSON.stringify(options.tables?.[table] ?? []), { status: 200 });
      }
      return new Response(JSON.stringify([]), { status: 200 });
    }),
  );
}

export const db = () =>
  new SupabaseClient(
    { url: 'https://supabase.test', serviceKey: 'k' },
    { mode: 'service', schema: 'undal' },
  );

export const env = (): Env =>
  ({
    SUPABASE_URL: 'https://supabase.test',
    SUPABASE_SERVICE_ROLE_KEY: 'k',
    FIREBASE_PROJECT_ID: 'undal-test',
    UNDAL_INTERNAL_SECRET: 'dispatch-secret',
  }) as Env;

export function routes() {
  return runSheetRoutes(
    depsFrom(env(), db(), { verify: async () => null, loadRole: async () => null } as never, () =>
      Date.parse('2026-12-07T12:00:00.000Z'),
    ),
  );
}

export function context(options: {
  uid?: string;
  role?: 'customer' | 'rider' | 'vendor' | 'admin';
  params?: Record<string, string>;
  secret?: string | null;
  method?: string;
}) {
  const url = new URL('https://dispatch.test/');
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (options.secret !== null) headers['X-Internal-Secret'] = options.secret ?? 'dispatch-secret';
  return {
    request: new Request(url, { method: options.method ?? 'POST', headers }),
    url,
    params: options.params ?? {},
    requestId: 'req-test',
    auth:
      options.uid === undefined
        ? null
        : ({ uid: options.uid, role: options.role ?? 'rider', token: 't', claims: {} } as never),
  } as never;
}

export const BATCH = 'f1000000-0000-4000-8000-000000000001';
export const NEAR = 'f2000000-0000-4000-8000-000000000001';
export const MID = 'f2000000-0000-4000-8000-000000000002';
export const FAR = 'f2000000-0000-4000-8000-000000000003';

/**
 * The four legs `0210` writes for the fixture both proofs share.
 *
 * `batch_id` is on every row because `run_sheet_of` returns it and `myRunSheet` groups by it — a
 * fixture without it silently produced a sheet with no batch, which only a test that reads the
 * batch back can catch.
 */
export const LEGS = [
  { batch_id: BATCH, seq: 1, planned_seq: 1, is_next: true, order_id: NEAR, kind: 'pickup', stop_position: 3, state: 'pending',
    leg_km: '0.000', leg_minutes: '3.0', arrive_by_minutes: '3.0', stop_lat: 24.8949,
    stop_lng: 91.8687, completed_at: null },
  { batch_id: BATCH, seq: 2, planned_seq: 2, is_next: false, order_id: NEAR, kind: 'dropoff', stop_position: 3, state: 'pending',
    leg_km: '0.852', leg_minutes: '5.6', arrive_by_minutes: '8.6', stop_lat: 24.9,
    stop_lng: 91.875, completed_at: null },
  { batch_id: BATCH, seq: 3, planned_seq: 3, is_next: false, order_id: MID, kind: 'dropoff', stop_position: 2, state: 'pending',
    leg_km: '1.221', leg_minutes: '6.7', arrive_by_minutes: '15.3', stop_lat: 24.91,
    stop_lng: 91.88, completed_at: null },
  { batch_id: BATCH, seq: 4, planned_seq: 4, is_next: false, order_id: FAR, kind: 'dropoff', stop_position: 1, state: 'pending',
    leg_km: '2.442', leg_minutes: '10.3', arrive_by_minutes: '25.6', stop_lat: 24.93,
    stop_lng: 91.89, completed_at: null },
];

export async function refusal(run: Promise<Response>): Promise<{
  status: number;
  message: string;
  fields: ReadonlyArray<{ path: string; message: string }>;
}> {
  try {
    await run;
  } catch (error) {
    const e = error as {
      status?: number;
      message?: string;
      fields?: ReadonlyArray<{ path: string; message: string }>;
    };
    return { status: Number(e.status ?? 500), message: String(e.message ?? ''), fields: e.fields ?? [] };
  }
  return { status: 200, message: '', fields: [] };
}

