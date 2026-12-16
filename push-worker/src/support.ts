/**
 * The small pieces every worker in the mesh shares: how a secret is compared,
 * how a bearer token is read, how a run is bounded, and how JSON is answered.
 *
 * None of these decides anything about a notification. They exist so the five
 * Workers answer a bad caller the same way, and so a response never carries a
 * secret, a payload or a token.
 */

/** The most one run will pick up. A backlog drains over several runs. */
export const MAX_PER_RUN = 400;

/** Equal in the same time whether the strings match or not. */
export function sameSecret(presented: string, expected: string): boolean {
  if (expected.length === 0 || presented.length !== expected.length) return false;
  let difference = 0;
  for (let index = 0; index < expected.length; index += 1) {
    difference |= presented.charCodeAt(index) ^ expected.charCodeAt(index);
  }
  return difference === 0;
}

/** The bearer token a request carries, or '' when it carries none. */
export function bearerOf(request: Request): string {
  const header = request.headers.get('authorization') ?? '';
  return header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : '';
}

/** The number of notifications this run may pick up. */
export function runLimit(requested: unknown): number {
  const value =
    typeof requested === 'number' ? requested : Number.parseInt(String(requested ?? ''), 10);
  if (!Number.isFinite(value)) return MAX_PER_RUN / 2;
  return Math.min(Math.max(1, Math.trunc(value)), MAX_PER_RUN);
}

/** A JSON response that is never cached and never sniffed. */
export function jsonResponse(
  body: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      ...extraHeaders,
    },
  });
}

/**
 * Reads a bounded JSON object body.
 *
 * The Workers runtime's built-in JSON body parser throws on malformed input
 * and reads without a ceiling, so an internal endpoint reads the text itself,
 * refuses anything oversized, and answers `null` for a body it cannot use
 * rather than letting the failure become a 500.
 */
export async function readJsonBody(request: Request): Promise<Record<string, unknown> | null> {
  let text: string;
  try {
    text = await request.text();
  } catch {
    return null;
  }
  if (text.length === 0 || text.length > 1_500_000) return null;
  try {
    const parsed = JSON.parse(text) as unknown;
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** The numeric delivery counters a worker reports, all optional on the wire. */
export interface WorkerCounters {
  waiting?: number;
  devices?: number;
  sent?: number;
  dead?: number;
  invalid?: number;
  unauthorized?: number;
  retry?: number;
  failed?: number;
  marked?: number;
  skipped?: number;
}

export const COUNTER_KEYS = [
  'devices',
  'sent',
  'dead',
  'invalid',
  'unauthorized',
  'retry',
  'failed',
  'marked',
  'skipped',
] as const;

/** Adds the counters one worker reported into a running total. */
export function mergeCounters(
  target: Record<string, number>,
  source: WorkerCounters | null | undefined,
): void {
  if (source === null || source === undefined) return;
  for (const key of COUNTER_KEYS) {
    const value = source[key];
    if (typeof value === 'number' && Number.isFinite(value)) {
      target[key] = (target[key] ?? 0) + value;
    }
  }
}
