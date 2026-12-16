/** A payload, when one was sent. Supports RFC 8291 JSON and FCM shapes. */
interface RawPushPayload {
  title?: unknown;
  body?: unknown;
  url?: unknown;
  icon?: unknown;
  badge?: unknown;
  tag?: unknown;
  topic?: unknown;
  type?: unknown;
  worker_source?: unknown;
  deep_link?: unknown;
  channel_id?: unknown;
  collapse_key?: unknown;
  timestamp?: unknown;
  metadata_json?: unknown;
  notification?: {
    title?: unknown;
    body?: unknown;
    icon?: unknown;
    tag?: unknown;
    click_action?: unknown;
  };
  data?: {
    title?: unknown;
    body?: unknown;
    url?: unknown;
    path?: unknown;
    link?: unknown;
    deep_link?: unknown;
    icon?: unknown;
    badge?: unknown;
    tag?: unknown;
    topic?: unknown;
    type?: unknown;
    kind?: unknown;
    sent_at?: unknown;
    timestamp?: unknown;
    worker_source?: unknown;
    metadata_json?: unknown;
    channel_id?: unknown;
  };
  fcmOptions?: {
    link?: unknown;
  };
}

interface NormalizedPushPayload {
  title: string;
  body: string;
  url: string;
  tag: string;
  icon: string;
  /** The notification kind (`type`/`kind`) when the payload names one. */
  kind: string;
  /** The collapse topic, when the payload names one. */
  topic: string;
  /** The Android notification channel recorded on the push, when present. */
  channelId: string;
}

/** The nine flat schema keys every server-sent push carries (two Workers share them). */
const FLAT_SCHEMA_KEYS = [
  'type',
  'worker_source',
  'title',
  'body',
  'deep_link',
  'channel_id',
  'collapse_key',
  'timestamp',
  'metadata_json',
] as const;

function normalizeTargetPath(raw: string, origin: string): string {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return '/notifications';
  try {
    const parsed = new URL(trimmed, origin);
    if (parsed.origin === origin) {
      return `${parsed.pathname}${parsed.search}${parsed.hash}`.slice(0, 300);
    }
  } catch {
    // Invalid URL; fall back safely.
  }
  return '/notifications';
}

/**
 * Whether a push event came from Firebase Cloud Messaging.
 *
 * The mesh sends a *flat, data-only* envelope on every platform: the message
 * carries no `notification` block at all, only a string-valued `data` map whose
 * nine schema keys (`type`, `worker_source`, `title`, `body`, `deep_link`,
 * `channel_id`, `collapse_key`, `timestamp`, `metadata_json`) are always
 * present. The legacy aliases (`url`, `tag`, `sent_at`, …) ride beside them for
 * installed clients, and older FCM envelopes with `notification` + `data.url` +
 * `data.sent_at` are still recognized.
 */
export function isFirebasePushPayload(data: { json(): unknown } | null): boolean {
  if (data === null) return false;
  try {
    const raw = data.json();
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return false;
    const payload = raw as RawPushPayload;
    const map = payload.data;
    if (map === undefined || map === null || typeof map !== 'object') return false;
    const flat = map as Record<string, unknown>;
    const hasFlatSchema = FLAT_SCHEMA_KEYS.every((key) => typeof flat[key] === 'string');
    if (hasFlatSchema) return true;
    return (
      payload.notification !== undefined &&
      typeof flat['sent_at'] === 'string' &&
      typeof flat['url'] === 'string'
    );
  } catch {
    return false;
  }
}

export function readPushPayload(
  data: { json(): unknown } | null,
  origin: string,
): NormalizedPushPayload | null {
  if (data === null || typeof data === 'undefined') return null;
  try {
    const parsed = data.json();
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const raw = parsed as RawPushPayload;
    const metadata = parseMetadata(raw.data?.metadata_json);
    const title =
      payloadText(raw.title, 120) ||
      payloadText(raw.data?.title, 120) ||
      payloadText(raw.notification?.title, 120);
    if (title.length === 0) return null;

    const body =
      payloadText(raw.body, 240) ||
      payloadText(raw.data?.body, 240) ||
      payloadText(raw.notification?.body, 240);
    const rawUrl =
      payloadText(raw.url, 500) ||
      payloadText(raw.deep_link, 500) ||
      payloadText(raw.data?.url, 500) ||
      payloadText(raw.data?.deep_link, 500) ||
      payloadText(raw.data?.path, 500) ||
      payloadText(raw.data?.link, 500) ||
      payloadText(raw.fcmOptions?.link, 500) ||
      payloadText(raw.notification?.click_action, 500);
    const tag =
      payloadText(raw.tag, 80) ||
      payloadText(raw.data?.tag, 80) ||
      payloadText(metadata['tag'], 80) ||
      payloadText(raw.notification?.tag, 80);
    const icon =
      payloadText(raw.icon, 500) ||
      payloadText(raw.data?.icon, 500) ||
      payloadText(raw.notification?.icon, 500);
    const kind =
      payloadText(raw.type, 40) ||
      payloadText(raw.data?.type, 40) ||
      payloadText(raw.data?.kind, 40) ||
      payloadText(metadata['kind'], 40);
    const topic =
      payloadText(raw.topic, 80) ||
      payloadText(raw.data?.topic, 80) ||
      payloadText(metadata['topic'], 80);
    const channelId = payloadText(raw.channel_id, 60) || payloadText(raw.data?.channel_id, 60);

    return {
      title,
      body,
      url: normalizeTargetPath(rawUrl, origin),
      tag,
      icon,
      kind,
      topic,
      channelId,
    };
  } catch {
    return null;
  }
}

function payloadText(value: unknown, max: number): string {
  return typeof value === 'string' ? value.slice(0, max).trim() : '';
}

/** The `metadata_json` string from a flat payload, parsed only when valid. */
function parseMetadata(value: unknown): Record<string, unknown> {
  if (typeof value !== 'string' || value.length === 0 || value.length > 1_200) return {};
  try {
    const parsed = JSON.parse(value) as unknown;
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Record<string, unknown>;
  } catch {
    return {};
  }
}
