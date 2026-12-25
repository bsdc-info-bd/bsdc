/**
 * `bsdc-push-digest` and `bsdc-push-mail`: the digest half of the mesh.
 *
 * A member who chose `hourly`, `daily` or `weekly` in Settings → Notifications
 * does not want every like and reply the moment it happens. Their ordinary
 * rows wait, and once a local boundary is reached (`digest.ts`) the whole
 * backlog becomes one banner: "Your daily summary · 7 new notifications · New
 * comment". Order alarms and security notices never wait — the database
 * already lets those through, and the `instant` gate delivers them.
 *
 * `bsdc-push-digest` decides *who* is due, counts what each due member is owed,
 * and asks `bsdc-push-mail` what the banner should say. Delivery is delegated
 * to the transport Workers (`bsdc-push-web`, `bsdc-push-fcm`) through service
 * bindings; with no bindings a single-Worker deployment still digests through
 * `runPush`.
 */
import type { Env } from './env';
import {
  LOOKBACK_HOURS,
  cadenceFor,
  composeDigestWords,
  digestCounts,
  deliveryKeys,
  planDigestWordsShape,
  runFcm,
  runPush,
  runWebPush,
  type DigestWords,
  type RunStats,
} from './engine';
import { fcmCredentials } from './env';
import {
  digestConfigFrom,
  digestDue,
  fetchDigestPrefs,
  isUrgentNotification,
  quietHolds,
  type DigestPrefs,
} from './digest';
import { buildDigestWords, type DigestCadence, type DigestCount } from './notifications';
import { isMessengerRow } from './notification-rows';
import { callRpc, type DeviceRow, type FcmDeviceRow } from './api';
import {
  callWorker,
  deliveryRunIncomplete,
  digestRunIncomplete,
  meshSecret,
  numericFields,
  TRANSPORT_COUNTER_KEYS,
  verifyMeshRequest,
} from './mesh-http';
import { jsonResponse, readJsonBody, type WorkerCounters } from './support';

export interface DigestPassResult {
  waiting: number;
  due: number;
  devices: number;
  sent: number;
  dead: number;
  invalid: number;
  unauthorized: number;
  retry: number;
  failed: number;
  marked: number;
  skipped: number;
  milliseconds: number;
}

function emptyDigestResult(): DigestPassResult {
  return {
    waiting: 0,
    due: 0,
    devices: 0,
    sent: 0,
    dead: 0,
    invalid: 0,
    unauthorized: 0,
    retry: 0,
    failed: 0,
    marked: 0,
    skipped: 0,
    milliseconds: 0,
  };
}

function addTransportCounters(target: DigestPassResult, source: Partial<WorkerCounters>): void {
  for (const key of TRANSPORT_COUNTER_KEYS) {
    const value = source[key];
    if (typeof value === 'number' && Number.isFinite(value)) {
      target[key as keyof DigestPassResult] += value;
    }
  }
}

function addRunStats(target: DigestPassResult, source: RunStats): void {
  target.waiting += source.waiting;
  target.devices += source.devices;
  target.sent += source.sent;
  target.dead += source.dead;
  target.invalid += source.invalid;
  target.unauthorized += source.unauthorized;
  target.retry += source.retry;
  target.failed += source.failed;
  target.marked += source.marked;
  target.skipped += source.skipped;
}

type PendingRow = DeviceRow | FcmDeviceRow;

export interface DueCandidates {
  due: string[];
  waiting: number;
  prefs: Map<string, DigestPrefs>;
  /** A member's ordinary pending rows: what their digest banner summarises. */
  rowsByUid: Map<string, PendingRow[]>;
}

/**
 * Who is due a digest right now.
 *
 * Reads the pending rows once (they carry the member's uid and kind), reads
 * those members' preferences, and answers the subset whose boundary has been
 * reached together with the ordinary rows each of them is owed.
 */
export async function dueMembers(env: Env, now: number): Promise<DueCandidates> {
  const prefs = new Map<string, DigestPrefs>();
  const rowsByUid = new Map<string, PendingRow[]>();
  const secret = (env.PUSH_FLUSH_SECRET ?? '').trim();
  if (secret.length < 32) return { due: [], waiting: 0, prefs, rowsByUid };

  const seen = new Set<string>();
  let waiting = 0;
  const collect = (rows: PendingRow[] | null): void => {
    if (!Array.isArray(rows)) return;
    for (const row of rows) {
      const key = `${row.uid}\u0000${row.notification_id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      waiting += 1;
      // Messenger traffic is immediate and has its own per-conversation
      // collapse key. It must never become part of a daily/weekly summary.
      if (isUrgentNotification({ kind: row.kind, url: row.url ?? '' }) || isMessengerRow(row)) {
        continue;
      }
      const list = rowsByUid.get(row.uid);
      if (list === undefined) rowsByUid.set(row.uid, [row]);
      else list.push(row);
    }
  };
  try {
    collect(
      await callRpc<DeviceRow[] | null>(env, 'push_pending_devices', {
        p_secret: secret,
        p_limit: 500,
        p_lookback_hours: LOOKBACK_HOURS,
      }),
    );
  } catch {
    // A pending read that fails simply contributes no candidates.
  }
  try {
    collect(
      await callRpc<FcmDeviceRow[] | null>(env, 'fcm_pending_devices', {
        p_secret: secret,
        p_limit: 500,
        p_lookback_hours: LOOKBACK_HOURS,
      }),
    );
  } catch {
    // Same: Web Push candidates still count.
  }

  const readPrefs = await fetchDigestPrefs(env, [...rowsByUid.keys()]);
  for (const [uid, value] of readPrefs) prefs.set(uid, value);
  const config = digestConfigFrom(env);
  const due: string[] = [];
  for (const uid of rowsByUid.keys()) {
    const pref = prefs.get(uid);
    if (pref === undefined) continue;
    if (pref.mode !== 'hourly' && pref.mode !== 'daily' && pref.mode !== 'weekly') continue;
    if (quietHolds(pref, now)) continue;
    if (digestDue(pref, now, config)) due.push(uid);
  }
  return { due, waiting, prefs, rowsByUid };
}

/** Asks `bsdc-push-mail` what one member's digest banner says, in both languages. */
export async function composeWords(
  env: Env,
  counts: readonly DigestCount[],
  cadence: DigestCadence,
): Promise<DigestWords | null> {
  const mail = env.PUSH_MAIL;
  if (mail === undefined) return null;
  const secret = meshSecret(env);
  const ask = async (language: 'bn' | 'en'): Promise<DigestWords['bn'] | null> => {
    const call = await callWorker(mail, '/compose', secret, {
      counts: [...counts],
      cadence,
      language,
    });
    if (!call.ok || call.body === null) return null;
    return planDigestWordsShape(call.body);
  };
  const [bn, en] = await Promise.all([ask('bn'), ask('en')]);
  if (bn === null || en === null) return null;
  return { bn, en };
}

/** The banner wording for one member: mail Worker first, local module second. */
export async function wordsForMember(
  env: Env,
  counts: readonly DigestCount[],
  cadence: DigestCadence,
): Promise<DigestWords> {
  const fromMail = await composeWords(env, counts, cadence);
  if (fromMail !== null) return fromMail;
  return composeDigestWords(counts, cadence);
}

/** Delivers one member's digest to whichever transports are bound or configured. */
async function deliverForMember(
  env: Env,
  uid: string,
  words: DigestWords,
  now: number,
  result: DigestPassResult,
): Promise<void> {
  const gate = 'digest' as const;
  const webBinding = env.PUSH_WEB;
  const fcmBinding = env.PUSH_FCM;
  let webAnswered = false;
  let fcmAnswered = false;
  const payload = { limit: 200, gate, uids: [uid], digestWords: words };
  if (webBinding !== undefined) {
    const call = await callWorker(webBinding, '/internal/run', meshSecret(env), payload);
    if (call.ok && call.body !== null) {
      webAnswered = !deliveryRunIncomplete(call.body);
      addTransportCounters(result, numericFields(call.body, TRANSPORT_COUNTER_KEYS));
    }
  }
  if (fcmBinding !== undefined) {
    const call = await callWorker(fcmBinding, '/internal/run', meshSecret(env), payload);
    if (call.ok && call.body !== null) {
      fcmAnswered = !deliveryRunIncomplete(call.body);
      addTransportCounters(result, numericFields(call.body, TRANSPORT_COUNTER_KEYS));
    }
  }
  if (!webAnswered && !fcmAnswered) {
    // No transport delegation succeeded: run the single engine once, which
    // walks both pending routines for this member and nothing else.
    if (deliveryKeys(env) !== null || fcmCredentials(env) !== null) {
      try {
        addRunStats(
          result,
          await runPush(env, { limit: 200, gate, uids: [uid], now, digestWords: words }),
        );
      } catch {
        // Nothing else to try; the next tick tries again.
      }
    }
    return;
  }
  if (!webAnswered && deliveryKeys(env) !== null) {
    try {
      addRunStats(
        result,
        await runWebPush(env, { limit: 200, gate, uids: [uid], now, digestWords: words }),
      );
    } catch {
      // Reported by the next tick.
    }
  }
  if (!fcmAnswered && fcmCredentials(env) !== null) {
    try {
      addRunStats(
        result,
        await runFcm(env, { limit: 200, gate, uids: [uid], now, digestWords: words }),
      );
    } catch {
      // Reported by the next tick.
    }
  }
}

/** One complete digest tick: who is due, what they are owed, then delivery. */
export async function runDigestPass(
  env: Env,
  options: { now?: number } = {},
): Promise<DigestPassResult> {
  const started = Date.now();
  const now = options.now ?? Date.now();
  const result = emptyDigestResult();
  const { due, waiting, prefs, rowsByUid } = await dueMembers(env, now);
  result.waiting = waiting;
  result.due = due.length;

  for (const uid of due) {
    const cadence = cadenceFor(prefs, uid);
    if (cadence === null) continue;
    const rows = rowsByUid.get(uid) ?? [];
    const counts = digestCounts(
      rows.map((row) => ({ kind: row.kind, notification_id: row.notification_id })),
    );
    if (counts.length === 0) continue;
    const words = await wordsForMember(env, counts, cadence);
    await deliverForMember(env, uid, words, now, result);
  }

  result.milliseconds = Date.now() - started;
  return result;
}

/** The digest banner for one member, computed in the mail Worker. */
export interface ComposeRequest {
  counts: DigestCount[];
  cadence: DigestCadence;
  language: 'bn' | 'en';
}

export interface ComposeAnswer {
  title: string;
  body: string;
  url: string;
  tag: string;
  topic: string;
}

/** Pure: what `bsdc-push-mail` answers for one compose request. */
export function composeDigest(request: ComposeRequest): ComposeAnswer {
  const words = buildDigestWords(request.counts, request.cadence, request.language);
  return {
    title: words.title,
    body: words.body,
    url: words.url,
    tag: words.tag,
    topic: words.topic,
  };
}

/** Parses a compose request from an untrusted body. */
export function readComposeRequest(body: Record<string, unknown> | null): ComposeRequest | null {
  if (body === null) return null;
  const cadence = body['cadence'];
  if (cadence !== 'hourly' && cadence !== 'daily' && cadence !== 'weekly') return null;
  const language = body['language'] === 'en' ? 'en' : 'bn';
  const rawCounts = body['counts'];
  if (!Array.isArray(rawCounts)) return null;
  const counts: DigestCount[] = [];
  for (const item of rawCounts.slice(0, 40)) {
    if (item !== null && typeof item === 'object') {
      const kind = (item as Record<string, unknown>)['kind'];
      const count = (item as Record<string, unknown>)['count'];
      if (typeof kind === 'string' && typeof count === 'number' && count > 0) {
        counts.push({ kind: kind as DigestCount['kind'], count: Math.trunc(count) });
      }
    }
  }
  if (counts.length === 0) return null;
  return { counts, cadence, language };
}

/** Whether this deployment has an alarm-driven digest Durable Object bound. */
export function digestAlarmBound(env: Env): boolean {
  return env.DIGEST_ALARM !== undefined;
}

/**
 * Arms the digest alarm Durable Object (when bound): `POST /arm` ensures the
 * next 15-minute boundary is scheduled.
 *
 * The alarm drives the same `runDigestPass` on its own schedule, so digests keep
 * moving even if a hub cron tick is dropped. The hub cron stays the floor: the
 * alarm is an accelerator, never the only trigger. Best effort — a missing
 * binding or an unreachable object leaves the cron path exactly as it was.
 */
export async function armDigestAlarm(env: Env): Promise<boolean> {
  const namespace = env.DIGEST_ALARM;
  if (namespace === undefined) return false;
  try {
    const stub = namespace.get(namespace.idFromName('digest'));
    // A Durable Object stub call is a real fetch; bound it so a wedged object
    // cannot hold the hub's minute tick open.
    const response = await stub.fetch('https://digest.internal/arm', {
      method: 'POST',
      signal: AbortSignal.timeout(5_000),
    });
    await response.body?.cancel().catch(() => undefined);
    return response.ok;
  } catch {
    return false;
  }
}

/** `bsdc-push-mail`'s whole public surface: health and one compose endpoint. */
export async function handleMailRequest(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname === '/health' && request.method === 'GET') {
    return jsonResponse({
      worker: 'bsdc-push-mail',
      status: 'ok',
      secret: meshSecret(env).length >= 32,
    });
  }
  if (url.pathname === '/compose' && request.method === 'POST') {
    if (!verifyMeshRequest(env, request)) return jsonResponse({ error: 'forbidden' }, 403);
    const body = await readJsonBody(request);
    const composed = readComposeRequest(body);
    if (composed === null) return jsonResponse({ error: 'invalid compose request' }, 400);
    return jsonResponse(composeDigest(composed), 200);
  }
  return jsonResponse({ error: 'not found' }, 404);
}

/** `bsdc-push-digest`'s HTTP surface: health and the digest tick. */
export async function handleDigestRequest(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname === '/health' && request.method === 'GET') {
    return jsonResponse({
      worker: 'bsdc-push-digest',
      status: 'ok',
      secret: meshSecret(env).length >= 32,
    });
  }
  if (
    (url.pathname === '/digest' || url.pathname === '/internal/digest') &&
    request.method === 'POST'
  ) {
    if (!verifyMeshRequest(env, request)) return jsonResponse({ error: 'forbidden' }, 403);
    const body = await readJsonBody(request);
    const requestedNow = body?.['now'];
    const now =
      typeof requestedNow === 'number' && Number.isFinite(requestedNow) ? requestedNow : Date.now();
    try {
      const result = await runDigestPass(env, { now });
      return jsonResponse({ ...result, complete: !digestRunIncomplete({ ...result }) }, 200);
    } catch (error) {
      const status =
        error !== null && typeof error === 'object' && 'status' in error
          ? Number((error as { status?: unknown }).status) || 500
          : 500;
      return jsonResponse({ error: status === 500 ? 'unexpected error' : String(error) }, status);
    }
  }
  return jsonResponse({ error: 'not found' }, 404);
}
