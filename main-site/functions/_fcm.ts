/**
 * Shared Firebase JWT verification and FCM HTTP v1 dispatch helper for Pages Functions.
 * Underscore-prefixed so Cloudflare Pages never exposes it as an HTTP endpoint.
 */
import { verifyFirebaseJwt } from './_jwt';
import {
  fetchWithTimeout,
  resolveSupabasePublic,
  rpc,
  supabaseAnonHeaders,
  type RpcEnv,
} from './_rpc';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';

const cachedOAuthTokens = new Map<string, { token: string; expiresAt: number }>();

export interface FcmEnv extends RpcEnv {
  FIREBASE_SERVICE_ACCOUNT_BSDC_BD?: string;
  FB_PROJECT_ID?: string;
  FB_CLIENT_EMAIL?: string;
  FB_PRIVATE_KEY?: string;
  FB2_PROJECT_ID?: string;
  VITE_FB_PROJECT_ID?: string;
  VITE_FB2_PROJECT_ID?: string;
}

export interface FcmPendingRow {
  notification_id: string;
  uid: string;
  token: string;
  platform: 'web' | 'android' | 'ios';
  language: string;
  kind: string;
  body: string;
  actor_name: string;
  actor_avatar: string;
  url: string;
  post_id: string | null;
  conversation_id: string | null;
  created_at: string;
}

export interface FcmFallbackResult {
  configured: boolean;
  waiting: number;
  /** Ordinary rows deferred to the digest Worker rather than sent individually. */
  held: number;
  devices: number;
  sent: number;
  dead: number;
  invalid: number;
  /** FCM answered 401/403: credentials, not the device; rows stay pending. */
  unauthorized: number;
  failed: number;
  marked: number;
}

export interface LocalPushRow {
  uid: string;
  /** Legacy pending rows do not carry this field; they are gated as ordinary. */
  kind?: string;
  url?: string | null;
}

export interface LocalPushGateResult<T> {
  rows: T[];
  held: number;
}

export interface LocalPushGateOptions {
  /**
   * Rich pending rows use the Worker's fail-open availability rule. The legacy
   * `push_pending` shape has no kind or URL, so its caller opts into fail-closed
   * gating instead of risking an individual push for an unknown digest row.
   */
  failOpen?: boolean;
}

const LOCAL_MESSENGER_KINDS = new Set([
  'message',
  'group_message',
  'call',
  'call_missed',
  'reaction_message',
  'read_receipt',
]);
const LOCAL_URGENT_KINDS = new Set([
  'security',
  'moderation',
  'account_warning',
  'system_alert',
  'report',
  'order_alarm',
  'mk_vendor_order',
  'vendor_order_new',
]);
const LOCAL_DIGEST_MODES = new Set(['hourly', 'daily', 'weekly', 'off']);

/** The same immediate-row boundary as the push Worker's messenger pipeline. */
export function isLocalImmediatePush(row: LocalPushRow): boolean {
  const kind = (typeof row.kind === 'string' ? row.kind : '').trim().toLowerCase();
  const url = typeof row.url === 'string' ? row.url : '';
  if (LOCAL_MESSENGER_KINDS.has(kind) || url.startsWith('/messages')) return true;
  return (
    LOCAL_URGENT_KINDS.has(kind) ||
    /[?&]alarm=new(?:&|#|$)/.test(url) ||
    url.startsWith('/u/moderation') ||
    url.startsWith('/settings/security')
  );
}

/**
 * Applies notification preferences before the Pages-only delivery fallback.
 *
 * The Worker remains the canonical digest scheduler. This fallback can send
 * instant/urgent/messenger rows, but must not turn a daily or weekly row into
 * an individual push. If the profile read is unavailable, follow the Worker's
 * availability rule and treat the preference as unknown/instant; a known
 * digest or off choice always wins and leaves the row pending.
 */
export async function filterLocalPushRows<T extends LocalPushRow>(
  env: RpcEnv,
  rows: readonly T[],
  options: LocalPushGateOptions = {},
): Promise<LocalPushGateResult<T>> {
  const failOpen = options.failOpen !== false;
  const ordinary = rows
    .map((row, index) => ({ row, index }))
    .filter(({ row }) => !isLocalImmediatePush(row));
  if (ordinary.length === 0) return { rows: [...rows], held: 0 };

  const ordinaryIndexes = new Set(ordinary.map(({ index }) => index));
  const unavailable = (): LocalPushGateResult<T> =>
    failOpen
      ? { rows: [...rows], held: 0 }
      : {
          rows: rows.filter((_, index) => !ordinaryIndexes.has(index)),
          held: ordinary.length,
        };

  const target = resolveSupabasePublic(env);
  if (target === null) return unavailable();
  const uids = [
    ...new Set(
      ordinary
        .map(({ row }) => row.uid)
        .filter((uid): uid is string => typeof uid === 'string' && uid.length > 0),
    ),
  ];
  if (uids.length === 0) return unavailable();

  const modes = new Map<string, string>();
  for (let start = 0; start < uids.length; start += 100) {
    const chunk = uids.slice(start, start + 100);
    const filter = encodeURIComponent(`in.(${chunk.map((uid) => `"${uid}"`).join(',')})`);
    const url = `${target.base}/rest/v1/profiles?select=${encodeURIComponent('uid,notification_digest_mode')}&uid=${filter}`;
    try {
      const response = await fetchWithTimeout(url, {
        headers: supabaseAnonHeaders(target.key),
      });
      if (!response.ok) {
        void response.body?.cancel().catch(() => undefined);
        // Rich rows follow the Worker's fail-open availability behavior. A
        // legacy row has no eligibility metadata, so fail closed instead.
        if (!failOpen) return unavailable();
        continue;
      }
      const parsed = (await response.json()) as unknown;
      if (!Array.isArray(parsed)) {
        if (!failOpen) return unavailable();
        continue;
      }
      for (const value of parsed) {
        if (value === null || typeof value !== 'object') continue;
        const record = value as Record<string, unknown>;
        const uid = typeof record['uid'] === 'string' ? record['uid'] : '';
        const mode =
          typeof record['notification_digest_mode'] === 'string'
            ? record['notification_digest_mode'].trim().toLowerCase()
            : '';
        if (uid.length > 0) modes.set(uid, mode);
      }
    } catch {
      if (!failOpen) return unavailable();
      // Match fetchDigestPrefs: a failed chunk contributes no preferences;
      // other successfully read chunks still enforce their known modes.
      continue;
    }
  }

  const heldIndexes = new Set<number>();
  for (const { row, index } of ordinary) {
    const mode = modes.get(row.uid) ?? '';
    if (LOCAL_DIGEST_MODES.has(mode) || (!failOpen && mode === '')) heldIndexes.add(index);
  }
  return {
    rows: rows.filter((_, index) => !heldIndexes.has(index)),
    held: heldIndexes.size,
  };
}

function base64UrlToBytes(value: string): Uint8Array {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(padded.padEnd(padded.length + ((4 - (padded.length % 4)) % 4), '='));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeSegment(segment: string): Record<string, unknown> {
  return JSON.parse(new TextDecoder().decode(base64UrlToBytes(segment))) as Record<string, unknown>;
}

function pemToPkcs8(pem: string): ArrayBuffer {
  const body = pem
    .replace(/\\n/g, '\n')
    .replace(/-----[^-]+-----/g, '')
    .replace(/\s+/g, '');
  const bytes = base64UrlToBytes(body.replace(/\+/g, '-').replace(/\//g, '_'));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

/** Verifies a Firebase ID token via the unified hardened `_jwt.ts` verifier (SEC-05). */
export async function verifyFirebaseIdToken(
  token: string,
  allowedProjects: readonly string[],
): Promise<Record<string, unknown>> {
  const verified = await verifyFirebaseJwt(token, allowedProjects);
  return verified.claims;
}

export function resolveFcmCredentials(
  env: FcmEnv,
): { projectId: string; clientEmail: string; privateKey: string } | null {
  const rawJson = (env.FIREBASE_SERVICE_ACCOUNT_BSDC_BD ?? '').trim();
  if (rawJson.startsWith('{')) {
    try {
      const parsed = JSON.parse(rawJson) as Record<string, unknown>;
      const projectId = String(parsed['project_id'] ?? '').trim();
      const clientEmail = String(parsed['client_email'] ?? '').trim();
      const privateKey = String(parsed['private_key'] ?? '').trim();
      if (projectId && clientEmail && privateKey) {
        return { projectId, clientEmail, privateKey };
      }
    } catch {
      // Fall back to split FB_* variables below.
    }
  }
  const projectId = (env.FB_PROJECT_ID ?? env.VITE_FB_PROJECT_ID ?? '').trim();
  const clientEmail = (env.FB_CLIENT_EMAIL ?? '').trim();
  const privateKey = (env.FB_PRIVATE_KEY ?? '').trim();
  if (!projectId || !clientEmail || !privateKey) return null;
  return { projectId, clientEmail, privateKey };
}

async function getOAuthAccessToken(creds: {
  projectId: string;
  clientEmail: string;
  privateKey: string;
}): Promise<string> {
  const keyName = `${creds.projectId}:${creds.clientEmail}`;
  const cached = cachedOAuthTokens.get(keyName);
  if (cached && cached.expiresAt > Date.now()) return cached.token;

  const iat = Math.floor(Date.now() / 1000);
  const encoder = new TextEncoder();
  const header = bytesToBase64Url(encoder.encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
  const claim = bytesToBase64Url(
    encoder.encode(
      JSON.stringify({
        iss: creds.clientEmail,
        scope: FCM_SCOPE,
        aud: TOKEN_URL,
        iat,
        exp: iat + 3600,
      }),
    ),
  );

  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToPkcs8(creds.privateKey),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = new Uint8Array(
    await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, encoder.encode(`${header}.${claim}`)),
  );
  const assertion = `${header}.${claim}.${bytesToBase64Url(signature)}`;

  const response = await fetchWithTimeout(
    TOKEN_URL,
    {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }),
    },
    8_000,
  );
  if (!response.ok) throw new Error(`fcm-token-${response.status}`);
  const payload = (await response.json()) as { access_token?: unknown };
  if (typeof payload.access_token !== 'string' || payload.access_token.length === 0) {
    throw new Error('fcm-token-empty');
  }
  cachedOAuthTokens.set(keyName, {
    token: payload.access_token,
    expiresAt: Date.now() + 50 * 60 * 1000,
  });
  return payload.access_token;
}

const NAMES_EN: Record<string, string> = {
  message: 'New message',
  comment: 'New comment',
  reply: 'New reply',
  reaction: 'New reaction',
  mention: 'You were mentioned',
  mention_group: 'Mentioned in group',
  follow: 'New follower',
  share: 'Shared your post',
  bookmark: 'Saved your post',
  post_published: 'New post',
  moderation: 'Moderation alert',
  order: 'Order update',
  review: 'New review',
  payout: 'Payout update',
  course: 'Course update',
  job: 'New opportunity',
  event: 'Event update',
  certificate: 'Certificate issued',
  group_invite: 'Group invitation',
  feedback: 'Feedback update',
};

const NAMES_BN: Record<string, string> = {
  message: 'নতুন বার্তা',
  comment: 'নতুন মন্তব্য',
  reply: 'নতুন উত্তর',
  reaction: 'নতুন প্রতিক্রিয়া',
  mention: 'আপনাকে উল্লেখ করা হয়েছে',
  mention_group: 'গ্রুপে উল্লেখ',
  follow: 'নতুন অনুসারী',
  share: 'পোস্ট শেয়ার',
  bookmark: 'পোস্ট সংরক্ষণ',
  post_published: 'নতুন পোস্ট',
  moderation: 'মডারেশন সতর্কতা',
  order: 'অর্ডার আপডেট',
  review: 'নতুন রিভিউ',
  payout: 'পেমেন্ট আপডেট',
  course: 'কোর্স আপডেট',
  job: 'নতুন সুযোগ',
  event: 'ইভেন্ট আপডেট',
  certificate: 'সার্টিফিকেট প্রস্তুত',
  group_invite: 'গ্রুপ আমন্ত্রণ',
  feedback: 'মতামত আপডেট',
};

function channelIdFor(kind: string, url: string): string {
  if (
    kind === 'message' ||
    kind === 'group_message' ||
    kind === 'reaction_message' ||
    kind === 'read_receipt' ||
    url.startsWith('/messages')
  ) {
    return 'bsdc_messenger';
  }
  if (kind === 'order' || kind === 'review' || kind === 'payout') return 'bsdc_orders';
  if (
    kind === 'moderation' ||
    kind === 'certificate' ||
    kind === 'course' ||
    kind === 'job' ||
    kind === 'event'
  ) {
    return 'bsdc_verify_alerts';
  }
  if (
    kind === 'follow' ||
    kind === 'reaction' ||
    kind === 'comment' ||
    kind === 'reply' ||
    kind === 'mention' ||
    kind === 'mention_group' ||
    kind === 'bookmark' ||
    kind === 'share' ||
    kind === 'post_published' ||
    kind === 'group_invite' ||
    kind === 'feedback'
  ) {
    return 'bsdc_social';
  }
  return 'bsdc_general';
}

function isNewOrderAlarmRow(kind: string, url: string): boolean {
  return kind === 'order' && /[?&]alarm=new(?:&|$)/.test(url);
}

/** Collapse keys and Web Push topics may only hold URL-safe characters, <= 32. */
function sanitizeCollapseKey(raw: string): string {
  return raw.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32);
}

/**
 * Ephemeral pushes expire immediately (`ttl: 0s`): a call ring or a typing
 * indicator is worthless two minutes later. Mirrors `push-worker/src/fcm-core.ts`.
 */
function isEphemeralPush(words: { kind: string; url: string; tag: string }): boolean {
  const kind = words.kind.toLowerCase();
  if (kind === 'call' || kind === 'call_ring' || kind === 'typing') return true;
  if (/[?&](call|ring)=/.test(words.url)) return true;
  if (/^\/call(\/|\?|$)|\/calls?\//.test(words.url)) return true;
  return words.tag.toLowerCase().startsWith('bsdc-call-');
}

/** Which Worker generated a payload: messenger, digest, or the router. */
function workerSourceFor(words: { kind: string; url: string }): string {
  if (words.kind === 'message' || words.url.startsWith('/messages')) return 'msg-worker';
  return 'push-worker';
}

/**
 * The flat `<string, string>` data map every mesh push carries.
 *
 * Mirrors `buildFlatPushData` in `push-worker/src/fcm-core.ts`: the nine schema
 * keys are always present (`type`, `worker_source`, `title`, `body`,
 * `deep_link`, `channel_id`, `collapse_key`, `timestamp`, `metadata_json`), and
 * the legacy aliases installed clients read (`url`, `path`, `tag`, `topic`,
 * `icon`, `kind`, `sent_at`) ride beside them.
 */
export function buildFlatPushData(
  words: ReturnType<typeof buildWordsForGroup> & { platform?: string },
  options: { notificationId?: string; now?: number } = {},
): Record<string, string> {
  const now = options.now ?? Date.now();
  const timestamp = String(now);
  const kind = words.kind || 'general';
  const rawTopic = words.topic.length > 0 ? words.topic : words.tag;
  const collapseKey = sanitizeCollapseKey(rawTopic);
  const metadata: Record<string, string> = { kind, tag: words.tag, topic: words.topic };
  if (options.notificationId) metadata['notification_id'] = options.notificationId;
  if (words.actorName) metadata['actor_name'] = words.actorName;
  if (words.conversationId) metadata['conversation_id'] = words.conversationId;
  if (words.postId) metadata['post_id'] = words.postId;
  let metadataJson = '{}';
  try {
    metadataJson = JSON.stringify(metadata);
  } catch {
    metadataJson = '{}';
  }
  if (metadataJson.length > 1_200) metadataJson = metadataJson.slice(0, 1_200);

  const data: Record<string, string> = {
    type: kind,
    worker_source: workerSourceFor(words),
    title: words.title,
    body: words.body,
    deep_link: words.url,
    channel_id: words.channelId,
    collapse_key: collapseKey,
    timestamp,
    metadata_json: metadataJson,
    // Legacy aliases kept for installed Android and Web clients.
    url: words.url,
    path: words.url,
    tag: words.tag,
    topic: words.topic,
    icon: '/icons/icon-192.png',
    kind,
    sent_at: timestamp,
    notification_id: options.notificationId ?? words.notificationId,
  };
  if (words.actorName) data['actor_name'] = words.actorName;
  if (words.conversationId) data['conversation_id'] = words.conversationId;
  if (words.postId) data['post_id'] = words.postId;
  if (words.platform === 'android' && words.isOrderAlarm) data['alarm'] = 'order_loop';
  return data;
}

/**
 * The FCM HTTP v1 message object for one device: flat data-only on every
 * platform. There is no `notification`, `android.notification`,
 * `webpush.notification` or `apns.alert` anywhere — each platform block only
 * carries delivery hints and the SDK draws the notification from `data`.
 */
export function buildFcmMessage(
  platform: 'web' | 'android' | 'ios',
  token: string,
  words: ReturnType<typeof buildWordsForGroup>,
  siteBase: string,
): { message: Record<string, unknown>; data: Record<string, string> } {
  const data = buildFlatPushData({ ...words, platform });
  const ephemeral = isEphemeralPush(words);
  const collapseKey = data['collapse_key'] ?? '';
  const link = `${siteBase}${words.url}`;
  let message: Record<string, unknown>;
  if (platform === 'android') {
    message = {
      token,
      data,
      android: {
        priority: 'HIGH',
        ttl: ephemeral ? '0s' : '86400s',
        direct_boot_ok: true,
        ...(collapseKey.length > 0 ? { collapse_key: collapseKey } : {}),
      },
    };
  } else if (platform === 'web') {
    message = {
      token,
      data,
      webpush: {
        headers: {
          Urgency: 'high',
          TTL: ephemeral ? '0' : '86400',
          ...(collapseKey.length > 0 ? { Topic: collapseKey } : {}),
        },
        fcm_options: { link },
      },
    };
  } else {
    message = {
      token,
      data,
      apns: {
        headers: {
          'apns-priority': '10',
          'apns-push-type': 'background',
          ...(ephemeral ? { 'apns-expiration': '0' } : {}),
        },
        payload: {
          aps: {
            'content-available': 1,
            ...(ephemeral ? {} : { 'mutable-content': 1 }),
          },
        },
      },
    };
  }
  return { message, data };
}

export function buildWordsForGroup(rows: readonly FcmPendingRow[]) {
  const newest = rows[rows.length - 1]!;
  const en = newest.language === 'en';
  const kind = newest.kind || 'general';
  const label = (en ? NAMES_EN[kind] : NAMES_BN[kind]) ?? (en ? 'Notification' : 'বিজ্ঞপ্তি');
  const actor = newest.actor_name.trim();
  const preview = newest.body.replace(/\s+/g, ' ').trim().slice(0, 140);
  const url = newest.url.startsWith('/') ? newest.url : '/notifications';
  const topic = newest.conversation_id
    ? `c-${newest.conversation_id}`
    : newest.post_id
      ? `p-${newest.post_id}`
      : `n-${newest.notification_id}`;

  const title =
    kind === 'message' && actor
      ? rows.length > 1
        ? `${actor} (${rows.length}) · BSDC`
        : `${actor} · BSDC`
      : `${label} · BSDC`;
  const body = preview || (actor ? `${actor} — ${label}` : label);
  return {
    title,
    body,
    url,
    tag: `bsdc-${kind}-${topic}`,
    topic,
    kind,
    channelId: channelIdFor(kind, url),
    conversationId: newest.conversation_id ?? '',
    postId: newest.post_id ?? '',
    notificationId: newest.notification_id,
    actorName: actor,
    isOrderAlarm: isNewOrderAlarmRow(kind, url),
  };
}

type FcmOutcome = 'sent' | 'dead' | 'invalid' | 'unauthorized' | 'retry' | 'failed';

function classifyStatus(status: number, bodyText: string): FcmOutcome {
  if (status >= 200 && status < 300) return 'sent';
  if (status === 404 || status === 410) return 'dead';
  if (status === 401 || status === 403) return 'unauthorized';
  if (status === 429 || status >= 500) return 'retry';
  if (status === 400) {
    const upper = bodyText.toUpperCase();
    if (upper.includes('UNREGISTERED')) return 'dead';
    if (upper.includes('INVALID_ARGUMENT') && upper.includes('REGISTRATION')) return 'invalid';
  }
  return 'failed';
}

/** Exponential backoff with jitter, honoring a Retry-After header in seconds. */
function backoffDelayMs(
  attempt: number,
  options: {
    baseDelayMs?: number;
    maxDelayMs?: number;
    jitter?: number;
    retryAfterSeconds?: number;
  } = {},
): number {
  const base = options.baseDelayMs ?? 250;
  const cap = options.maxDelayMs ?? 4_000;
  const jitter = options.jitter ?? 0.5;
  if (options.retryAfterSeconds !== undefined && options.retryAfterSeconds >= 0) {
    return Math.min(cap, Math.round(options.retryAfterSeconds * 1_000));
  }
  const raw = Math.min(cap, base * 2 ** Math.max(0, attempt - 1));
  const floor = raw * (1 - jitter);
  return Math.max(0, Math.round(floor + Math.random() * (raw - floor)));
}

function retryAfterSecondsOf(header: string | null): number | undefined {
  if (header === null) return undefined;
  const trimmed = header.trim();
  if (trimmed.length === 0) return undefined;
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds;
  const at = Date.parse(trimmed);
  if (Number.isFinite(at)) return Math.max(0, Math.ceil((at - Date.now()) / 1000));
  return undefined;
}

/** Fallback FCM delivery executed by Pages Functions when Worker is unavailable. */
export async function fcmFallbackDispatch(
  env: FcmEnv,
  secret: string,
  limit: number,
): Promise<FcmFallbackResult> {
  const creds = resolveFcmCredentials(env);
  if (!creds) {
    return {
      configured: false,
      waiting: 0,
      held: 0,
      devices: 0,
      sent: 0,
      dead: 0,
      invalid: 0,
      unauthorized: 0,
      failed: 0,
      marked: 0,
    };
  }

  const pending = await rpc<FcmPendingRow[] | null>(env, 'fcm_pending_devices', {
    p_secret: secret,
    p_limit: limit,
    p_lookback_hours: 72,
  });
  const pendingRows = Array.isArray(pending) ? pending : [];
  const gated = await filterLocalPushRows(env, pendingRows);
  const rows = gated.rows;
  const waiting = pendingRows.length;
  const held = gated.held;
  if (rows.length === 0) {
    return {
      configured: true,
      waiting,
      held,
      devices: 0,
      sent: 0,
      dead: 0,
      invalid: 0,
      unauthorized: 0,
      failed: 0,
      marked: 0,
    };
  }

  let accessToken: string;
  try {
    accessToken = await getOAuthAccessToken(creds);
  } catch {
    return {
      configured: true,
      waiting,
      held,
      devices: 0,
      sent: 0,
      dead: 0,
      invalid: 0,
      unauthorized: 0,
      failed: rows.length,
      marked: 0,
    };
  }

  const byToken = new Map<string, FcmPendingRow[]>();
  for (const row of rows) {
    if (typeof row.token !== 'string' || row.token.length < 20) continue;
    const list = byToken.get(row.token);
    if (list) list.push(row);
    else byToken.set(row.token, [row]);
  }

  const siteBase = (env.SITE_URL ?? 'https://www.bsdc.info.bd').replace(/\/+$/, '');
  const endpoint = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(creds.projectId)}/messages:send`;

  const reached = new Set<string>();
  const reachedPairs: { id: string; token: string }[] = [];
  const dead = new Set<string>();
  const invalid = new Set<string>();
  let sent = 0;
  let failed = 0;
  let unauthorized = 0;
  let hasPartialFailure = false;

  for (const [token, deviceRows] of byToken.entries()) {
    const first = deviceRows[0]!;
    const alarmGroups: { rows: FcmPendingRow[]; words: ReturnType<typeof buildWordsForGroup> }[] =
      [];
    const regularRows: FcmPendingRow[] = [];

    for (const row of deviceRows) {
      if (isNewOrderAlarmRow(row.kind, row.url)) {
        alarmGroups.push({ rows: [row], words: buildWordsForGroup([row]) });
      } else {
        regularRows.push(row);
      }
    }

    const byTopic = new Map<string, FcmPendingRow[]>();
    for (const row of regularRows) {
      const topic = row.conversation_id
        ? `c-${row.conversation_id}`
        : row.post_id
          ? `p-${row.post_id}`
          : `n-${row.notification_id}`;
      const bucket = byTopic.get(topic);
      if (bucket) bucket.push(row);
      else byTopic.set(topic, [row]);
    }

    const regularGroups =
      regularRows.length === 0
        ? []
        : byTopic.size <= 4
          ? [...byTopic.values()].map((bucket) => ({
              rows: bucket,
              words: buildWordsForGroup(bucket),
            }))
          : [
              {
                rows: regularRows,
                words: {
                  title:
                    first.language === 'en'
                      ? `${regularRows.length} new notifications · BSDC`
                      : `${regularRows.length}টি নতুন বিজ্ঞপ্তি · BSDC`,
                  body:
                    first.actor_name.trim() ||
                    (first.language === 'en' ? 'Open BSDC' : 'বিএসডিসি খুলুন'),
                  url: '/notifications',
                  tag: 'bsdc-summary',
                  topic: 'bsdc-summary',
                  kind: 'general',
                  channelId: 'bsdc_general',
                  conversationId: '',
                  postId: '',
                  notificationId: regularRows[regularRows.length - 1]!.notification_id,
                  actorName: '',
                  isOrderAlarm: false,
                },
              },
            ];

    const groups = [...alarmGroups, ...regularGroups];

    for (const group of groups) {
      const w = group.words;
      // Flat data-only message on every platform (mirrors the mesh SDK).
      const { message } = buildFcmMessage(first.platform, token, w, siteBase);
      const bodyText = JSON.stringify({ message });

      // Send one message, retrying 429/5xx with exponential backoff and jitter
      // (same policy as push-worker/src/fcm-core.ts). 401/403 is authorization,
      // not the device: the row stays pending for the next run.
      let outcome: FcmOutcome = 'failed';
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        let waitMs: number | undefined;
        try {
          const res = await fetchWithTimeout(
            endpoint,
            {
              method: 'POST',
              redirect: 'manual',
              headers: {
                authorization: `Bearer ${accessToken}`,
                'content-type': 'application/json',
              },
              body: bodyText,
            },
            10_000,
          );
          const text = res.ok ? '' : await res.text().catch(() => '');
          if (res.ok) void res.body?.cancel().catch(() => undefined);
          outcome = classifyStatus(res.status, text);
          if (outcome === 'retry') {
            waitMs =
              attempt < 3
                ? backoffDelayMs(attempt, {
                    retryAfterSeconds: retryAfterSecondsOf(res.headers.get('retry-after')),
                  })
                : undefined;
          }
        } catch {
          outcome = 'failed';
        }
        if (outcome !== 'retry') break;
        if (waitMs === undefined || attempt >= 3) break;
        await new Promise((resolve) => setTimeout(resolve, waitMs));
      }

      if (outcome === 'sent') {
        sent += 1;
        for (const row of group.rows) {
          reached.add(row.notification_id);
          reachedPairs.push({ id: row.notification_id, token });
        }
      } else if (outcome === 'dead') {
        dead.add(token);
        break;
      } else if (outcome === 'invalid') {
        invalid.add(token);
        break;
      } else if (outcome === 'unauthorized') {
        unauthorized += 1;
        hasPartialFailure = true;
        break;
      } else {
        failed += 1;
        hasPartialFailure = true;
        break;
      }
    }
  }

  await Promise.all(
    [...dead].map((t) => rpc(env, 'fcm_kill_device', { p_secret: secret, p_token: t })),
  );
  await Promise.all(
    [...invalid].map((t) => rpc(env, 'fcm_flag_invalid_device', { p_secret: secret, p_token: t })),
  );
  const reachedIds = [...reached];
  let marked: number | null = 0;
  if (reachedIds.length > 0) {
    if (hasPartialFailure || pendingRows.length >= limit) {
      const perDeviceMarked = await rpc<number>(env, 'fcm_mark_device_deliveries', {
        p_secret: secret,
        p_pairs: reachedPairs,
      });
      if (typeof perDeviceMarked === 'number') {
        marked = perDeviceMarked;
      } else {
        // Do not hide undelivered sibling devices behind a whole-batch mark.
        failed += 1;
      }
    } else {
      marked = await rpc<number>(env, 'fcm_mark_devices', { p_secret: secret, p_ids: reachedIds });
    }
  }

  return {
    configured: true,
    waiting,
    held,
    devices: byToken.size,
    sent,
    dead: dead.size,
    invalid: invalid.size,
    failed,
    unauthorized,
    marked: typeof marked === 'number' ? marked : 0,
  };
}
