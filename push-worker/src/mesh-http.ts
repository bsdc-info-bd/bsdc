/**
 * How the Workers in the notification mesh talk to each other.
 *
 * Every other Worker in the mesh is reached through a Cloudflare service
 * binding (`[[services]]`), never through a public hostname: a Worker-to-Worker
 * call stays inside the account, carries no VAPID key or FCM token over the
 * public internet, and cannot be replayed from outside.
 *
 * Each internal endpoint requires a bearer secret. The mesh prefers its own
 * `PUSH_INTERNAL_SECRET`; when that is not set on a deployment, the existing
 * `PUSH_FLUSH_SECRET` is accepted too, so a deployment that has not yet been
 * given the second secret keeps working rather than going quiet.
 */
import type { Env } from './env';
import { sameSecret } from './support';

export const MESH_APP_HEADER = 'x-bsdc-app';
export const MESH_APP_VALUE = 'push-mesh';

/** The bearer secret a mesh Worker presents to its siblings. */
export function meshSecret(env: Env): string {
  const internal = (env.PUSH_INTERNAL_SECRET ?? '').trim();
  if (internal.length >= 32) return internal;
  return (env.PUSH_FLUSH_SECRET ?? '').trim();
}

/** Whether the mesh has a usable secret at all. */
export function meshSecretConfigured(env: Env): boolean {
  return meshSecret(env).length >= 32;
}

/**
 * Whether a request carries a secret this deployment accepts for an internal
 * endpoint: either the mesh secret or the flush secret, whichever are set.
 */
export function verifyMeshRequest(env: Env, request: Request): boolean {
  const header = request.headers.get('authorization') ?? '';
  if (!header.toLowerCase().startsWith('bearer ')) return false;
  const presented = header.slice(7).trim();
  if (presented.length < 32) return false;
  const internal = (env.PUSH_INTERNAL_SECRET ?? '').trim();
  const flush = (env.PUSH_FLUSH_SECRET ?? '').trim();
  if (internal.length >= 32 && sameSecret(presented, internal)) return true;
  if (flush.length >= 32 && sameSecret(presented, flush)) return true;
  return false;
}

export interface WorkerCall {
  ok: boolean;
  status: number;
  body: Record<string, unknown> | null;
}

export interface WorkerCallOptions {
  timeoutMs?: number;
  method?: 'GET' | 'POST';
}

const DEFAULT_TIMEOUT_MS = 15_000;

/**
 * Calls one internal endpoint on another Worker through its service binding.
 *
 * Never throws: a sibling that is slow, missing or answering garbage is
 * reported as `{ ok: false, status, body }` so the caller can degrade rather
 * than fail a member's notification because a side-worker was unhappy. The
 * body is bounded before parsing, and a response that is not a JSON object is
 * treated as no body at all.
 */
export async function callWorker(
  fetcher: Fetcher,
  path: string,
  secret: string,
  payload: unknown,
  options: WorkerCallOptions = {},
): Promise<WorkerCall> {
  const method = options.method ?? 'POST';
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  try {
    const init: RequestInit = {
      method,
      headers: {
        authorization: `Bearer ${secret}`,
        [MESH_APP_HEADER]: MESH_APP_VALUE,
        ...(method === 'POST' ? { 'content-type': 'application/json' } : {}),
      },
      signal: controller.signal,
    };
    if (method === 'POST') init.body = JSON.stringify(payload ?? {});
    const response = await fetcher.fetch(`https://mesh.internal${path}`, init);
    let body: Record<string, unknown> | null = null;
    try {
      const text = await response.text();
      if (text.length > 0 && text.length <= 2_000_000) {
        const parsed = JSON.parse(text) as unknown;
        if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
          body = parsed as Record<string, unknown>;
        }
      }
    } catch {
      body = null;
    }
    return { ok: response.ok, status: response.status, body };
  } catch {
    return { ok: false, status: 0, body: null };
  } finally {
    clearTimeout(timeout);
  }
}

/** The numbers out of a sibling's JSON answer, ignoring anything else. */
export function numericFields(
  body: Record<string, unknown> | null,
  keys: readonly string[],
): Record<string, number> {
  const out: Record<string, number> = {};
  if (body === null) return out;
  for (const key of keys) {
    const value = body[key];
    if (typeof value === 'number' && Number.isFinite(value)) out[key] = value;
  }
  return out;
}

/** The standard delivery counters every transport Worker answers with. */
export const TRANSPORT_COUNTER_KEYS = [
  'waiting',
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

/** The digest counters the mail Worker answers with. */
export const DIGEST_COUNTER_KEYS = [
  'waiting',
  'due',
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

/**
 * Whether a sibling answered with work still pending or an incomplete result.
 * Older workers did not send `complete`/`configured`, so their numeric counters
 * remain the compatibility signal. A pending row with no terminal outcome is
 * not proof of coverage; neither is an empty JSON object.
 */
export function deliveryRunIncomplete(body: Record<string, unknown> | null): boolean {
  if (body === null) return true;
  if (body['complete'] === false || body['configured'] === false) return true;
  if (
    ['unauthorized', 'retry', 'failed'].some((key) => {
      const value = body[key];
      return typeof value === 'number' && Number.isFinite(value) && value > 0;
    })
  ) {
    return true;
  }

  const rawWaiting = body['waiting'];
  const waiting =
    typeof rawWaiting === 'number' && Number.isFinite(rawWaiting) ? rawWaiting : undefined;
  const terminal = ['sent', 'marked', 'dead', 'invalid', 'skipped'].reduce((sum, key) => {
    const value = body[key];
    return sum + (typeof value === 'number' && Number.isFinite(value) ? value : 0);
  }, 0);
  // A missing waiting field is accepted only when a terminal counter proves
  // that work happened; this preserves older partial-stat responses.
  return terminal === 0 && (waiting === undefined || waiting > 0);
}

/**
 * A due digest with no terminal delivery outcome is not a completed pass. This
 * matters when a digest sibling has no usable transport: an HTTP 200 with zero
 * sends must not suppress the hub's local digest fallback.
 */
export function digestRunIncomplete(body: Record<string, unknown> | null): boolean {
  if (deliveryRunIncomplete(body)) return true;
  if (body === null) return true;
  const due = body['due'];
  const waiting = body['waiting'];
  if (typeof due !== 'number' || due <= 0 || typeof waiting !== 'number' || waiting <= 0) {
    return false;
  }
  const terminal = ['sent', 'marked', 'dead', 'invalid'].reduce((sum, key) => {
    const value = body[key];
    return sum + (typeof value === 'number' && Number.isFinite(value) ? value : 0);
  }, 0);
  return terminal === 0;
}
