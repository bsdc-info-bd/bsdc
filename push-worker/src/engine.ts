/**
 * The delivery engine: what the hub runs directly and what the two transport
 * Workers (`bsdc-push-web`, `bsdc-push-fcm`) run when the hub delegates.
 *
 * One pass reads what is pending for Web Push (`push_pending_devices`) and
 * Firebase Cloud Messaging (`fcm_pending_devices`), groups per device by topic,
 * sends encrypted Web Push and high-priority FCM notifications, and marks what
 * was delivered.
 *
 * The engine can serve one of three gates:
 *
 *   - `off`     deliver everything pending. This is the pre-mesh behaviour and
 *               what the hub uses when it runs the engine itself (`MESH_DIRECT=1`,
 *               or a deployment with no service bindings yet).
 *   - `instant` deliver only rows belonging to members on instant delivery, plus
 *               the urgent kinds (order alarms, security and moderation notices)
 *               that bypass quiet hours and digests in the database too. Members
 *               on `hourly`, `daily` or `weekly` leave their ordinary rows for
 *               `bsdc-push-digest`; a member whose preferences cannot be read is
 *               treated as instant, because an unreadable preference must never
 *               be the reason a notification is late.
 *   - `digest`  deliver only rows for members whose digest is due on this tick,
 *               optionally limited to a list of uids, and collapse each device's
 *               rows into one banner.
 *
 * The membership and marking rules are the database's, not this file's: every
 * database call is a secret-gated function, and a row is marked only for the
 * device a push service actually accepted it for.
 */
import { callRpc, DatabaseUnavailable, type DeviceRow, type FcmDeviceRow } from './api';
import {
  digestConfigFrom,
  digestDue,
  fetchDigestPrefs,
  isUrgentNotification,
  type DigestPrefs,
} from './digest';
import { deliver, shouldRetry, type DeliveryKeys, type DeliveryOutcome } from './deliver';
import { fcmCredentials, siteOrigin, vapidSubject, type Env } from './env';
import { isMessengerRow } from './notification-rows';
import {
  getFcmAccessToken,
  isEphemeralPush,
  isNewOrderAlarm,
  resolveAndroidChannelId,
  sanitizeCollapseKey,
  sendFcmBatch,
  tokenCacheFromEnv,
  workerSourceFor,
} from './fcm';
import {
  buildDigestWords,
  summarise,
  wordsFor,
  cleanPreview,
  type DigestCadence,
  type DigestCount,
  type NotificationKind,
  type NotificationSource,
  type PushWords,
} from './notifications';

/** How many push services are talked to at once. */
export const CONCURRENCY = 10;
/** How far back a notification is worth waking somebody for. */
export const LOOKBACK_HOURS = 72;
/** The most one run will pick up when the caller does not say. */
export const DEFAULT_LIMIT = 200;

/** Which pending rows a pass may deliver. */
export type EngineGate = 'off' | 'instant' | 'digest';

export interface RunStats {
  waiting: number;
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

export function emptyStats(): RunStats {
  return {
    waiting: 0,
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

/** Adds every delivery counter from `source` into `target`. */
export function addInto(target: RunStats, source: Partial<RunStats>): void {
  target.waiting += source.waiting ?? 0;
  target.devices += source.devices ?? 0;
  target.sent += source.sent ?? 0;
  target.dead += source.dead ?? 0;
  target.invalid += source.invalid ?? 0;
  target.unauthorized += source.unauthorized ?? 0;
  target.retry += source.retry ?? 0;
  target.failed += source.failed ?? 0;
  target.marked += source.marked ?? 0;
  target.skipped += source.skipped ?? 0;
}

/** Runs work in bounded waves, so a subrequest limit is never approached. */
async function inWaves<T>(
  items: readonly T[],
  size: number,
  run: (item: T) => Promise<void>,
): Promise<void> {
  for (let start = 0; start < items.length; start += size) {
    await Promise.all(items.slice(start, start + size).map(run));
  }
}

/** The signing material, or null when the deployment is not configured for it. */
export function deliveryKeys(env: Env): DeliveryKeys | null {
  const privateKey = (env.PUSH_VAPID_PRIVATE_KEY ?? '').trim();
  const publicKey = (env.PUSH_VAPID_PUBLIC_KEY ?? '').trim();
  if (privateKey.length === 0 || publicKey.length === 0) return null;
  return { privateKey, publicKey, subject: vapidSubject(env.PUSH_VAPID_SUBJECT) };
}

/** The flat Web Push payload: the same schema keys the FCM data map carries. */
export function webPushPayload(words: PushWords, now: number): Record<string, unknown> {
  const kind = words.kind ?? 'general';
  const channelId = resolveAndroidChannelId(words);
  const collapseKey = sanitizeCollapseKey(words.topic.length > 0 ? words.topic : words.tag);
  const timestamp = String(now);
  const metadata = JSON.stringify({
    kind,
    tag: words.tag,
    topic: words.topic,
    ...(words.conversationId ? { conversation_id: words.conversationId } : {}),
  });
  return {
    type: kind,
    worker_source: workerSourceFor(words),
    title: words.title,
    body: words.body,
    deep_link: words.url,
    channel_id: channelId,
    collapse_key: collapseKey,
    timestamp,
    metadata_json: metadata.slice(0, 1_200),
    // Legacy keys the push-only service worker already reads.
    url: words.url,
    tag: words.tag,
    topic: words.topic,
    icon: '/icons/icon-192.png',
    badge: '/icons/maskable-512.png',
    ts: now,
  };
}

/** One notification row as the words module wants it. */
export function toSource(
  row: Pick<
    DeviceRow,
    'notification_id' | 'kind' | 'actor_name' | 'body' | 'url' | 'conversation_id' | 'post_id'
  >,
  language: 'bn' | 'en',
): NotificationSource {
  return {
    id: row.notification_id,
    kind: row.kind as NotificationKind,
    actorName: row.actor_name,
    preview: cleanPreview(row.body),
    url: row.url,
    language,
    ...(row.conversation_id !== null ? { conversationId: row.conversation_id } : {}),
    ...(row.post_id !== null ? { postId: row.post_id } : {}),
  };
}

export interface PlannedPush<T extends DeviceRow | FcmDeviceRow> {
  words: PushWords;
  rows: T[];
}

/**
 * Groups pending rows per device by topic (`c-<conv>`, `p-<post>`, `n-<id>`).
 * Up to 4 distinct topics stay separate so a direct message keeps its thread
 * URL, messenger channel, and inline reply action instead of being swallowed
 * into a low-priority generic summary beside a post like or reaction. Five or
 * more topics collapse cleanly into a single digest notification.
 */
export function planDeviceDeliveries<
  T extends Pick<
    DeviceRow,
    'notification_id' | 'kind' | 'actor_name' | 'body' | 'url' | 'conversation_id' | 'post_id'
  >,
>(rows: readonly T[], language: 'bn' | 'en'): PlannedPush<T & DeviceRow>[] {
  if (rows.length === 0) return [];

  // Never collapse a brand-new order alarm (`?alarm=new`) into a generic summary
  // digest: each new order must arrive with `data.alarm = "order_loop"` intact.
  const alarmPlans: PlannedPush<T & DeviceRow>[] = [];
  const regularRows: T[] = [];
  for (const row of rows) {
    if (isNewOrderAlarm({ kind: row.kind, url: row.url })) {
      const src = toSource(row, language);
      const words = summarise([src], language);
      if (words !== null) {
        alarmPlans.push({ words, rows: [row] as (T & DeviceRow)[] });
      }
    } else {
      regularRows.push(row);
    }
  }

  if (regularRows.length === 0) return alarmPlans;

  const byTopic = new Map<string, { rows: T[]; sources: NotificationSource[] }>();
  for (const row of regularRows) {
    const src = toSource(row, language);
    const topic = wordsFor(src).topic;
    const bucket = byTopic.get(topic);
    if (bucket === undefined) {
      byTopic.set(topic, { rows: [row], sources: [src] });
    } else {
      bucket.rows.push(row);
      bucket.sources.push(src);
    }
  }

  if (byTopic.size <= 4) {
    const out: PlannedPush<T & DeviceRow>[] = [...alarmPlans];
    for (const bucket of byTopic.values()) {
      const words = summarise(bucket.sources, language);
      if (words !== null) out.push({ words, rows: bucket.rows as (T & DeviceRow)[] });
    }
    return out;
  }

  const allSources = regularRows.map((row) => toSource(row, language));
  const summary = summarise(allSources, language);
  return summary === null
    ? alarmPlans
    : [...alarmPlans, { words: summary, rows: regularRows as (T & DeviceRow)[] }];
}

export interface GateResult<T> {
  rows: T[];
  held: number;
  prefs: Map<string, DigestPrefs>;
}

/** Counts rows by kind, busiest first: what a digest banner speaks about. */
export function digestCounts(
  rows: readonly { kind: string; notification_id?: string }[],
): DigestCount[] {
  const seen = new Set<string>();
  const counts = new Map<NotificationKind, number>();
  for (const row of rows) {
    if (typeof row.notification_id === 'string') {
      const key = `${row.kind}\u0000${row.notification_id}`;
      if (seen.has(key)) continue;
      seen.add(key);
    }
    const kind = row.kind as NotificationKind;
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([kind, count]) => ({ kind, count }))
    .sort((a, b) => b.count - a.count);
}

/** The digest cadence of a member, or null when they are not on a digest. */
export function cadenceFor(prefs: Map<string, DigestPrefs>, uid: string): DigestCadence | null {
  const mode = prefs.get(uid)?.mode;
  return mode === 'hourly' || mode === 'daily' || mode === 'weekly' ? mode : null;
}

/** Both language renderings of one digest banner, composed once per cadence. */
export type DigestWords = { bn: PushWords; en: PushWords };

/** The wording for a member's digest, in both languages. */
export function composeDigestWords(
  counts: readonly DigestCount[],
  cadence: DigestCadence,
): DigestWords {
  return {
    bn: buildDigestWords(counts, cadence, 'bn'),
    en: buildDigestWords(counts, cadence, 'en'),
  };
}

/** Validates digest wording handed over by the digest Worker. */
export function parseDigestWords(raw: unknown): DigestWords | null {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const one = (value: unknown): PushWords | null => {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
    const item = value as Record<string, unknown>;
    const strings = ['title', 'body', 'url', 'tag', 'topic'] as const;
    for (const key of strings) {
      if (typeof item[key] !== 'string' || item[key].length > 400) return null;
    }
    const url = item['url'] as string;
    if (!url.startsWith('/') || url.startsWith('//')) return null;
    return {
      title: item['title'] as string,
      body: item['body'] as string,
      url,
      tag: item['tag'] as string,
      topic: item['topic'] as string,
      digest: true,
    };
  };
  const bn = one(record['bn']);
  const en = one(record['en']);
  if (bn === null || en === null) return null;
  return { bn, en };
}

/** Validates one composed banner (a `/compose` answer) as PushWords. */
export function planDigestWordsShape(raw: unknown): PushWords | null {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const item = raw as Record<string, unknown>;
  for (const key of ['title', 'body', 'url', 'tag', 'topic'] as const) {
    if (typeof item[key] !== 'string' || item[key].length > 400) return null;
  }
  const url = item['url'] as string;
  if (!url.startsWith('/') || url.startsWith('//')) return null;
  return {
    title: item['title'] as string,
    body: item['body'] as string,
    url,
    tag: item['tag'] as string,
    topic: item['topic'] as string,
    digest: true,
  };
}

/**
 * Filters pending rows to the ones this pass may deliver.
 *
 *   - `off`     everything
 *   - `instant` urgent rows and instant-mode members; held = digest members' rows
 *   - `digest`  urgent rows are held (instant owns them); a digest-mode member's
 *               ordinary rows pass only when their boundary is reached, and only
 *               when their uid is in `uids` if that list was given
 */
export async function applyGate<T extends DeviceRow | FcmDeviceRow>(
  env: Env,
  rows: readonly T[],
  gate: EngineGate,
  options: { now?: number; uids?: readonly string[] } = {},
): Promise<GateResult<T>> {
  const none = new Map<string, DigestPrefs>();
  if (gate === 'off' || rows.length === 0) return { rows: [...rows], held: 0, prefs: none };
  const now = options.now ?? Date.now();
  let prefs: Map<string, DigestPrefs>;
  try {
    prefs = await fetchDigestPrefs(
      env,
      rows.map((row) => row.uid),
    );
  } catch {
    // Unreadable preferences never hold a notification back. An instant pass
    // delivers; a digest pass has nothing it can prove is due.
    return gate === 'instant'
      ? { rows: [...rows], held: 0, prefs: none }
      : { rows: [], held: rows.length, prefs: none };
  }
  const config = digestConfigFrom(env);
  const allowedUids =
    gate === 'digest' && options.uids !== undefined && options.uids.length > 0
      ? new Set(options.uids)
      : null;
  const out: T[] = [];
  let held = 0;
  for (const row of rows) {
    const urgent = isUrgentNotification({ kind: row.kind, url: row.url ?? '' });
    const pref = prefs.get(row.uid);
    if (gate === 'instant') {
      // Messenger rows are immediate even when their owner chose a digest.
      // The messenger delegate, when present, removes them from this pass via
      // the row filter; when it is absent or failed, this pass is the fallback.
      if (urgent || isMessengerRow(row) || pref === undefined || pref.mode === 'instant') {
        out.push(row);
      } else {
        held += 1;
      }
      continue;
    }
    // gate === 'digest'
    if (allowedUids !== null && !allowedUids.has(row.uid)) {
      held += 1;
      continue;
    }
    if (urgent || isMessengerRow(row) || pref === undefined) {
      // Instant ownership includes messenger traffic as well as urgent rows.
      // dueMembers excludes it from digest candidates, and this transport-level
      // guard is essential too: a due member's pending query can still contain
      // a messenger row that must not be collapsed into a digest banner.
      held += 1;
      continue;
    }
    if (
      (pref.mode === 'hourly' || pref.mode === 'daily' || pref.mode === 'weekly') &&
      digestDue(pref, now, config)
    ) {
      out.push(row);
    } else {
      held += 1;
    }
  }
  return { rows: out, held, prefs };
}

/** One banner per device for a digest pass, whatever the device's topics. */
export function planDigestDelivery<T extends DeviceRow | FcmDeviceRow>(
  rows: readonly T[],
  prefs: Map<string, DigestPrefs>,
  language: 'bn' | 'en',
  provided?: DigestWords | null,
): PlannedPush<T & DeviceRow> | null {
  const first = rows[0];
  if (first === undefined) return null;
  const words =
    provided !== undefined && provided !== null
      ? provided[language]
      : buildDigestWords(digestCounts(rows), cadenceFor(prefs, first.uid) ?? 'daily', language);
  return { words, rows: rows as (T & DeviceRow)[] };
}

export interface EngineOptions {
  limit?: number;
  gate?: EngineGate;
  /** Only these members are considered by a digest pass. */
  uids?: readonly string[];
  /** Test seam: a fixed time. */
  now?: number;
  /** The digest banner wording, when the digest Worker composed it. */
  digestWords?: DigestWords | null;
  /**
   * Narrows pending rows before anything is sent — the messenger pipeline
   * keeps its own kinds; the hub's instant pass skips them when `msg-worker`
   * already delivered them.
   */
  filter?: { keep: (row: { kind: string; url?: string | null }) => boolean };
}

function requireSecret(env: Env): string {
  const secret = (env.PUSH_FLUSH_SECRET ?? '').trim();
  if (secret.length < 32) {
    throw new DatabaseUnavailable(503, 'PUSH_FLUSH_SECRET is not set to a long enough value');
  }
  return secret;
}

/** Lease window for an atomic device claim (0232): comfortably longer than
 *  one pass's waves, short enough that a crashed pass frees its devices
 *  within minutes instead of the whole 72-hour lookback. */
const CLAIM_LEASE_SECONDS = 300;

/**
 * Atomic claim first, legacy pending read as the fallback (0232).
 *
 * `push_claim_devices`/`fcm_claim_devices` lease each (notification, device)
 * pair to this pass, so two overlapping passes (cron + wake flush, or the
 * GitHub fallback tick) can never deliver the same device twice. A database
 * that has not had 0232 applied answers 404 for the claim routine; the
 * pre-0232 pending read keeps those deployments delivering until the
 * migration lands. Rows the cadence gate then holds simply let their lease
 * lapse — the next pass re-claims them.
 */
async function claimOrPending<T>(
  env: Env,
  claimName: string,
  pendingName: string,
  secret: string,
  limit: number,
): Promise<T[]> {
  try {
    const claimed = await callRpc<T[] | null>(env, claimName, {
      p_secret: secret,
      p_limit: limit,
      p_lookback_hours: LOOKBACK_HOURS,
      p_lease_seconds: CLAIM_LEASE_SECONDS,
    });
    return Array.isArray(claimed) ? claimed : [];
  } catch (error) {
    if (error instanceof DatabaseUnavailable && error.status === 404) {
      const pending = await callRpc<T[] | null>(env, pendingName, {
        p_secret: secret,
        p_limit: limit,
        p_lookback_hours: LOOKBACK_HOURS,
      });
      return Array.isArray(pending) ? pending : [];
    }
    throw error;
  }
}

/**
 * Release the leases of rows the cadence gate held back (0232 §5). Without
 * this, an instant pass that claims and holds a digest-mode member's row
 * would starve the digest pass later in the same tick for the whole lease.
 * Fail-soft: a missed release only delays re-claiming until lease expiry.
 */
async function releaseHeldClaims(
  env: Env,
  claimName: string,
  secret: string,
  claimed: readonly { claim_id?: string }[],
  kept: readonly { claim_id?: string }[],
): Promise<void> {
  if (claimed.length === 0) return;
  const keptIds = new Set(kept.map((row) => row.claim_id).filter((id) => id !== undefined));
  const heldIds = claimed
    .map((row) => row.claim_id)
    .filter((id): id is string => id !== undefined && !keptIds.has(id));
  if (heldIds.length === 0) return;
  await callRpc(env, claimName, { p_secret: secret, p_claim_ids: heldIds }).catch(() => null);
}

/** The Web Push half: RFC 8291-encrypted payloads to browser subscriptions. */
export async function runWebPush(env: Env, options: EngineOptions = {}): Promise<RunStats> {
  const started = Date.now();
  const stats = emptyStats();
  const secret = requireSecret(env);
  const keys = deliveryKeys(env);
  if (keys === null) {
    throw new DatabaseUnavailable(503, 'the VAPID key pair is not configured');
  }
  const limit = options.limit ?? DEFAULT_LIMIT;
  const gate = options.gate ?? 'off';

  const rawRows = await claimOrPending<DeviceRow>(
    env,
    'push_claim_devices',
    'push_pending_devices',
    secret,
    limit,
  );
  const filteredRows =
    options.filter === undefined ? rawRows : rawRows.filter((row) => options.filter!.keep(row));
  stats.waiting += filteredRows.length;
  const gated = await applyGate(env, filteredRows, gate, {
    ...(options.uids !== undefined ? { uids: options.uids } : {}),
    ...(options.now !== undefined ? { now: options.now } : {}),
  });
  const rows = gated.rows;
  stats.skipped += gated.held;
  await releaseHeldClaims(env, 'push_release_claims', secret, filteredRows, rows);

  if (rows.length > 0) {
    const byEndpoint = new Map<string, DeviceRow[]>();
    for (const row of rows) {
      if (typeof row.endpoint !== 'string' || row.endpoint.length < 20) {
        stats.skipped += 1;
        continue;
      }
      const list = byEndpoint.get(row.endpoint);
      if (list === undefined) byEndpoint.set(row.endpoint, [row]);
      else list.push(row);
    }
    stats.devices += byEndpoint.size;

    const reached = new Set<string>();
    const reachedPairs: { id: string; endpoint: string }[] = [];
    const dead = new Set<string>();
    const invalid = new Set<string>();
    let webPartial = false;

    await inWaves([...byEndpoint.entries()], CONCURRENCY, async ([endpoint, deviceRows]) => {
      const first = deviceRows[0];
      if (first === undefined) return;
      const language: 'bn' | 'en' = first.language === 'en' ? 'en' : 'bn';
      const digestPlan =
        gate === 'digest'
          ? planDigestDelivery(deviceRows, gated.prefs, language, options.digestWords ?? null)
          : null;
      const plans = digestPlan !== null ? [digestPlan] : planDeviceDeliveries(deviceRows, language);
      if (plans.length === 0) {
        stats.skipped += deviceRows.length;
        return;
      }

      for (const plan of plans) {
        const { words } = plan;
        const payload = webPushPayload(words, Date.now());
        const ephemeral = isEphemeralPush(words);

        const outcome: DeliveryOutcome = await deliver({
          target: { endpoint, p256dh: first.p256dh ?? '', auth: first.auth ?? '' },
          keys,
          payload,
          topic: words.topic,
          // Web Push urgency is always `high`: the brief asks for it, and a
          // summary the member chose to receive is still worth waking for.
          urgency: 'high',
          ...(ephemeral ? { ttlSeconds: 0 } : {}),
        });

        switch (outcome) {
          case 'sent':
            stats.sent += 1;
            for (const row of plan.rows) {
              reached.add(row.notification_id);
              reachedPairs.push({ id: row.notification_id, endpoint });
            }
            break;
          case 'dead':
            stats.dead += 1;
            dead.add(endpoint);
            return;
          case 'invalid':
            stats.invalid += 1;
            invalid.add(endpoint);
            return;
          case 'unauthorized':
            stats.unauthorized += 1;
            webPartial = true;
            break;
          case 'retry':
            stats.retry += 1;
            webPartial = true;
            break;
          default:
            stats.failed += 1;
            webPartial = true;
            break;
        }

        if (shouldRetry(outcome)) return;
      }
    });

    await Promise.all(
      [...dead].map((endpoint) =>
        callRpc(env, 'push_kill_device', { p_secret: secret, p_endpoint: endpoint }).catch(
          () => null,
        ),
      ),
    );

    await Promise.all(
      [...invalid].map((endpoint) =>
        callRpc(env, 'push_flag_invalid_device', {
          p_secret: secret,
          p_endpoint: endpoint,
        }).catch(() => null),
      ),
    );

    const ids = [...reached];
    if (ids.length > 0) {
      if (webPartial || filteredRows.length >= limit) {
        // A partial or full batch may still have another device or row pending.
        // Never replace a failed per-device receipt with a whole-notification
        // mark: that would hide the remaining rows from the next pass.
        const marked = await callRpc<number | null>(env, 'push_mark_device_deliveries', {
          p_secret: secret,
          p_pairs: reachedPairs,
        });
        if (typeof marked === 'number') stats.marked += marked;
        else stats.failed += 1;
      } else {
        const marked = await callRpc<number | null>(env, 'push_mark_devices', {
          p_secret: secret,
          p_ids: ids,
        });
        if (typeof marked === 'number') stats.marked += marked;
        else stats.failed += 1;
      }
    }
  }

  stats.milliseconds = Date.now() - started;
  return stats;
}

/** The FCM half: pure data-only HIGH-priority Android payloads and web wrappers. */
export async function runFcm(env: Env, options: EngineOptions = {}): Promise<RunStats> {
  const started = Date.now();
  const stats = emptyStats();
  const secret = requireSecret(env);
  const fcm = fcmCredentials(env);
  if (fcm === null) {
    throw new DatabaseUnavailable(503, 'Firebase service-account credentials are not configured');
  }
  const limit = options.limit ?? DEFAULT_LIMIT;
  const gate = options.gate ?? 'off';

  let rawRows: FcmDeviceRow[] = [];
  try {
    rawRows = await claimOrPending<FcmDeviceRow>(
      env,
      'fcm_claim_devices',
      'fcm_pending_devices',
      secret,
      limit,
    );
  } catch (error) {
    // A database that has not had 0085 applied yet answers 404 for the FCM
    // routines; treat that as nothing pending rather than a failure.
    if (!(error instanceof DatabaseUnavailable && error.status === 404)) {
      throw error;
    }
  }

  const filteredRows =
    options.filter === undefined ? rawRows : rawRows.filter((row) => options.filter!.keep(row));
  stats.waiting += filteredRows.length;
  const gated = await applyGate(env, filteredRows, gate, {
    ...(options.uids !== undefined ? { uids: options.uids } : {}),
    ...(options.now !== undefined ? { now: options.now } : {}),
  });
  const fcmRows = gated.rows;
  stats.skipped += gated.held;
  await releaseHeldClaims(env, 'fcm_release_claims', secret, filteredRows, fcmRows);

  if (fcmRows.length > 0) {
    const byToken = new Map<string, FcmDeviceRow[]>();
    for (const row of fcmRows) {
      if (typeof row.token !== 'string' || row.token.length < 20) {
        stats.skipped += 1;
        continue;
      }
      const list = byToken.get(row.token);
      if (list === undefined) byToken.set(row.token, [row]);
      else list.push(row);
    }
    stats.devices += byToken.size;

    const tokenCache = tokenCacheFromEnv(env);
    let accessToken: string | undefined;
    try {
      accessToken = await getFcmAccessToken(fcm, fetch, Date.now(), tokenCache);
    } catch {
      accessToken = undefined;
    }

    const fcmReached = new Set<string>();
    const fcmReachedPairs: { id: string; token: string }[] = [];
    const fcmDead = new Set<string>();
    const fcmInvalid = new Set<string>();
    const siteUrl = siteOrigin(env.SITE_URL);
    let fcmPartial = false;

    // Build every device's message first, then dispatch the whole batch
    // through `sendFcmBatch` (bounded concurrency, 429/5xx backoff + jitter).
    type QueueItem = {
      token: string;
      plan: PlannedPush<FcmDeviceRow>;
      platform: FcmDeviceRow['platform'];
    };
    const queue: QueueItem[] = [];
    for (const [token, deviceRows] of byToken.entries()) {
      const first = deviceRows[0];
      if (first === undefined) continue;
      const language: 'bn' | 'en' = first.language === 'en' ? 'en' : 'bn';
      const digestPlan =
        gate === 'digest'
          ? planDigestDelivery(deviceRows, gated.prefs, language, options.digestWords ?? null)
          : null;
      const plans = digestPlan !== null ? [digestPlan] : planDeviceDeliveries(deviceRows, language);
      if (plans.length === 0) {
        stats.skipped += deviceRows.length;
        continue;
      }
      for (const plan of plans) queue.push({ token, plan, platform: first.platform });
    }

    const messages = queue.map((item) => {
      const newest = item.plan.rows[item.plan.rows.length - 1] ?? item.plan.rows[0];
      return {
        credentials: fcm,
        token: item.token,
        group: item.token,
        platform: item.platform,
        words: item.plan.words,
        siteUrl,
        ...(newest?.notification_id ? { notificationId: newest.notification_id } : {}),
        ...(newest?.actor_name ? { actorName: newest.actor_name } : {}),
        ...(item.plan.words.conversationId
          ? { conversationId: item.plan.words.conversationId }
          : newest?.conversation_id
            ? { conversationId: newest.conversation_id }
            : {}),
        ...(newest?.post_id ? { postId: newest.post_id } : {}),
        ...(accessToken !== undefined ? { accessToken } : {}),
        tokenCache,
      };
    });

    const outcomes: (DeliveryOutcome | null)[] =
      accessToken === undefined
        ? queue.map(() => 'unauthorized' as const)
        : await sendFcmBatch(messages, {
            concurrency: CONCURRENCY,
            accessToken,
            tokenCache,
          });

    const deadTokens = new Set<string>();
    const invalidTokens = new Set<string>();
    queue.forEach((item, index) => {
      const outcome = outcomes[index];
      if (outcome === null || outcome === undefined) return;
      switch (outcome) {
        case 'sent':
          stats.sent += 1;
          for (const row of item.plan.rows) {
            fcmReached.add(row.notification_id);
            fcmReachedPairs.push({ id: row.notification_id, token: item.token });
          }
          break;
        case 'dead':
          stats.dead += 1;
          deadTokens.add(item.token);
          break;
        case 'invalid':
          stats.invalid += 1;
          invalidTokens.add(item.token);
          break;
        case 'unauthorized':
          stats.unauthorized += 1;
          fcmPartial = true;
          break;
        case 'retry':
          stats.retry += 1;
          fcmPartial = true;
          break;
        default:
          stats.failed += 1;
          fcmPartial = true;
          break;
      }
    });
    for (const token of deadTokens) fcmDead.add(token);
    for (const token of invalidTokens) fcmInvalid.add(token);

    await Promise.all(
      [...fcmDead].map((token) =>
        callRpc(env, 'fcm_kill_device', { p_secret: secret, p_token: token }).catch(() => null),
      ),
    );

    await Promise.all(
      [...fcmInvalid].map((token) =>
        callRpc(env, 'fcm_flag_invalid_device', { p_secret: secret, p_token: token }).catch(
          () => null,
        ),
      ),
    );

    const fcmIds = [...fcmReached];
    if (fcmIds.length > 0) {
      if (fcmPartial || filteredRows.length >= limit) {
        // As with Web Push, a failed per-device receipt must leave the remaining
        // devices pending rather than marking the whole notification delivered.
        const marked = await callRpc<number | null>(env, 'fcm_mark_device_deliveries', {
          p_secret: secret,
          p_pairs: fcmReachedPairs,
        });
        if (typeof marked === 'number') stats.marked += marked;
        else stats.failed += 1;
      } else {
        const marked = await callRpc<number | null>(env, 'fcm_mark_devices', {
          p_secret: secret,
          p_ids: fcmIds,
        });
        if (typeof marked === 'number') stats.marked += marked;
        else stats.failed += 1;
      }
    }
  }

  stats.milliseconds = Date.now() - started;
  return stats;
}

/** Both halves in one run: the hub's direct path. */
export async function runPush(env: Env, options: EngineOptions = {}): Promise<RunStats> {
  const started = Date.now();
  requireSecret(env);
  const keys = deliveryKeys(env);
  const fcm = fcmCredentials(env);
  if (keys === null && fcm === null) {
    throw new DatabaseUnavailable(503, 'the VAPID key pair is not configured');
  }
  const gate = options.gate ?? 'off';
  const limit = options.limit ?? DEFAULT_LIMIT;
  const pass: EngineOptions = {
    limit,
    gate,
    ...(options.uids !== undefined ? { uids: options.uids } : {}),
    ...(options.now !== undefined ? { now: options.now } : {}),
    ...(options.digestWords !== undefined ? { digestWords: options.digestWords } : {}),
    ...(options.filter !== undefined ? { filter: options.filter } : {}),
  };
  const stats = emptyStats();
  if (keys !== null) addInto(stats, await runWebPush(env, pass));
  if (fcm !== null) addInto(stats, await runFcm(env, pass));
  stats.milliseconds = Date.now() - started;
  return stats;
}
