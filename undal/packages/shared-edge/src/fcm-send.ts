/**
 * The FCM v1 send — one message, and the retry policy that surrounds it.
 *
 * The brief says two things about delivery: "3× exponential backoff" and
 * "`registration-token-not-registered` → delete token". Both are in here, and both
 * are subtler than they read:
 *
 *   * **A retry must not be spent on a permanent failure.** A 400 with
 *     `INVALID_ARGUMENT` will fail identically three times, and three retries of a
 *     malformed message is three seconds of a Worker's life for nothing. Only 5xx
 *     and 429 are retried.
 *   * **An unregistered token is not an error, it is a cleanup.** The phone was
 *     uninstalled or the token rotated; retrying cannot help and the row should go.
 *     Reporting it as a failure would make a healthy fleet look broken.
 *
 * The message shape is data-only, always. `notification` is never included: the
 * brief is explicit, and the reason is practical — a notification payload is
 * rendered by the OS even when the app is closed, so a vendor would see a banner
 * for an order they cannot act on. A data payload wakes the client's service
 * worker, which is the only thing that can render an actionable screen.
 */
import type { AccessToken, FcmSigner } from './fcm.js';

/** Every type the platform sends. `@undal/shared-types` is the source of truth. */
/**
 * The vocabulary moved to `@undal/shared-types` in Response 14.
 *
 * It is a wire contract shared by Workers *and* the Android client, and this
 * package could not be the owner of something `shared-config` also needed without
 * `shared-config` depending on the Worker kernel — backwards. Re-exported here so
 * every existing `from '@undal/shared-edge'` import keeps working.
 */
import type { NotificationType } from '@undal/shared-types';
import { channelFor, collapseKeyFor } from './fcm-channels.js';

export {
  NOTIFICATION_TYPES,
  NotificationTypeSchema,
  isNotificationType,
  type NotificationType,
} from '@undal/shared-types';

/**
 * Android priority by type.
 *
 * `high` wakes the device from Doze and is the right choice for everything with a
 * clock on it. `normal` is for things a user can read in ten minutes — an invoice
 * ready, a KYC decision — and using `high` for those is how a platform gets muted.
 */
const HIGH_PRIORITY_TYPES: ReadonlySet<NotificationType> = new Set<NotificationType>([
  'dispatch_offer',
  'rider_assigned',
  'picked_up',
  'on_the_way',
  'cancelled',
  'cod_lock_required',
  'checkin_prompt',
  'order_placed',
  'order_confirmed',
]);

export function androidPriorityFor(type: NotificationType): 'high' | 'normal' {
  return HIGH_PRIORITY_TYPES.has(type) ? 'high' : 'normal';
}

export interface FcmMessageInput {
  readonly token: string;
  readonly type: NotificationType;
  /** Strings only. FCM requires a `Record<string, string>` for data messages. */
  readonly data: Readonly<Record<string, string>>;
  /**
   * The recipient's uid. Optional only so the message-shape tests from R14 keep compiling;
   * every real caller passes it. It is what makes an offer collapse *per rider* instead
   * of stacking two banners for a rider who may only hold one live offer.
   */
  readonly recipientUid?: string;
}

export interface FcmMessage {
  readonly message: {
    readonly token: string;
    readonly data: Record<string, string>;
    readonly android: {
      readonly priority: 'high' | 'normal';
      readonly ttl: string;
      /** The channel the client posts into. Created at first launch; see `fcm-channels`. */
      readonly notification: { readonly channel_id: string };
      /** Present only when a second message must replace the first on the device. */
      readonly collapse_key?: string;
    };
    readonly apns: {
      readonly headers: Record<string, string>;
      readonly payload: { readonly aps: Record<string, unknown> };
    };
    readonly webpush: {
      readonly headers: Record<string, string>;
    };
  };
}

/**
 * Time-to-live, per type.
 *
 * A dispatch offer that arrives after the order was reassigned is worse than no
 * offer: the rider taps Accept and gets a 409, which reads as a broken app. FCM's
 * TTL is what stops it being delivered at all. Everything else gets an hour, and a
 * cancelled order gets ten minutes — the customer has already been told by the
 * screen in front of them.
 */
export function ttlSecondsFor(type: NotificationType): number {
  if (type === 'dispatch_offer') return 60;
  if (type === 'cancelled') return 600;
  return 3600;
}

/**
 * Build the message.
 *
 * The `data` payload always carries `type` as well as its own fields, so a client
 * that receives a message after a cold start has everything it needs in one place.
 */
export function buildMessage(input: FcmMessageInput): FcmMessage {
  const priority = androidPriorityFor(input.type);
  // The channel travels in the data payload as well as in `android.notification`, because
  // the client posts the notification itself (the payload is data-only) and must not have
  // to duplicate this table to know where it goes.
  const channel = channelFor(input.type);
  const data: Record<string, string> = {
    ...input.data,
    type: input.type,
    channelId: channel.id,
  };
  const collapseKey =
    input.recipientUid === undefined
      ? null
      : collapseKeyFor({ type: input.type, recipientUid: input.recipientUid });

  return {
    message: {
      token: input.token,
      data,
      android: {
        priority,
        // `ttl` is a duration string in seconds, and it is what keeps a stale
        // offer from arriving after it expired.
        ttl: `${ttlSecondsFor(input.type)}s`,
        notification: { channel_id: channel.id },
        ...(collapseKey === null ? {} : { collapse_key: collapseKey }),
      },
      apns: {
        headers: {
          'apns-priority': priority === 'high' ? '10' : '5',
          // `content-available` is what makes iOS treat this as a data message and
          // hand it to the app rather than the notification centre.
          'apns-push-type': 'background',
        },
        payload: { aps: { 'content-available': 1 } },
      },
      webpush: {
        headers: {
          // A day is the longest a browser keeps a message for a closed tab; the
          // per-type TTL above is what actually bounds usefulness.
          TTL: String(ttlSecondsFor(input.type)),
          Urgency: priority === 'high' ? 'high' : 'normal',
        },
      },
    },
  };
}

/* ------------------------------------------------------------------------- */
/* Sending, retrying, and knowing when to stop                                */
/* ------------------------------------------------------------------------- */

export type SendOutcome =
  | { readonly status: 'sent'; readonly messageId: string }
  | { readonly status: 'unregistered'; readonly detail: string }
  | { readonly status: 'failed'; readonly detail: string; readonly retryable: boolean };

export interface SendOptions {
  readonly projectId: string;
  readonly signer: FcmSigner;
  /** Injected so tests can drive the retry policy without sleeping. */
  readonly fetchMessage?: (request: FcmRequest) => Promise<FcmResponse>;
  readonly now?: () => number;
  /** Base delay for the exponential backoff. 250 ms × 2ⁿ. */
  readonly baseDelayMs?: number;
  readonly maxAttempts?: number;
  readonly sleep?: (ms: number) => Promise<void>;
}

export interface FcmRequest {
  readonly url: string;
  readonly accessToken: string;
  readonly body: FcmMessage;
}

export interface FcmResponse {
  readonly status: number;
  readonly body: string;
}

/** This is the only error status that means "delete the token". */
export const UNREGISTERED_STATUS = 'UNREGISTERED';

/**
 * Read FCM's error body.
 *
 * FCM v1 puts the useful part in `error.details[].errorCode`, and the HTTP status
 * alone cannot distinguish a dead token from a throttled project — both are
 * possible with a 404 and a 429 respectively.
 */
export function classifyError(status: number, body: string): SendOutcome {
  const unregistered =
    body.includes(UNREGISTERED_STATUS) ||
    body.includes('registration-token-not-registered') ||
    body.includes('NOT_FOUND') ||
    status === 404;

  if (unregistered) {
    return { status: 'unregistered', detail: body.slice(0, 300) };
  }
  // 5xx and 429 are the retryable class. Everything else is the caller's fault.
  const retryable = status >= 500 || status === 429;
  return { status: 'failed', detail: body.slice(0, 300), retryable };
}

function fcmUrl(projectId: string): string {
  return `https://fcm.googleapis.com/v1/projects/${projectId}/messages:send`;
}

/**
 * Send one message, with the brief's 3× exponential backoff.
 *
 * A 401 means the cached access token is stale — Google revoked it, or the clock
 * moved — so the signer is invalidated and the attempt is retried once without
 * counting against the budget. That is the one case where "retry the exact same
 * thing" is right.
 */
export async function sendMessage(
  input: FcmMessageInput,
  options: SendOptions,
): Promise<SendOutcome> {
  const fetchMessage = options.fetchMessage ?? defaultFetchMessage;
  const maxAttempts = options.maxAttempts ?? 3;
  const baseDelayMs = options.baseDelayMs ?? 250;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  const message = buildMessage(input);
  let lastFailure: SendOutcome = { status: 'failed', detail: 'no attempt was made', retryable: false };

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    let access: AccessToken;
    try {
      access = await options.signer.accessToken();
    } catch (error) {
      // A token exchange failure is Google being down or the key being wrong. The
      // latter is permanent, but there is no way to tell them apart from here, and
      // retrying twice more costs a second.
      return {
        status: 'failed',
        detail: `access token: ${(error as Error).message}`.slice(0, 300),
        retryable: false,
      };
    }

    const response = await fetchMessage({
      url: fcmUrl(options.projectId),
      accessToken: access.token,
      body: message,
    });

    if (response.status >= 200 && response.status < 300) {
      return { status: 'sent', messageId: extractMessageId(response.body) };
    }

    if (response.status === 401) {
      // Stale token: drop the cache and try again, exactly once, outside the budget.
      options.signer.invalidate();
      const retry = await fetchMessage({
        url: fcmUrl(options.projectId),
        accessToken: (await options.signer.accessToken()).token,
        body: message,
      });
      if (retry.status >= 200 && retry.status < 300) {
        return { status: 'sent', messageId: extractMessageId(retry.body) };
      }
      lastFailure = classifyError(retry.status, retry.body);
    } else {
      lastFailure = classifyError(response.status, response.body);
    }

    // An unregistered token is final: no amount of backoff installs the app again.
    if (lastFailure.status === 'unregistered') return lastFailure;
    if (lastFailure.status === 'failed' && !lastFailure.retryable) return lastFailure;

    if (attempt < maxAttempts - 1) {
      await sleep(baseDelayMs * 2 ** attempt);
    }
  }

  return lastFailure;
}

function extractMessageId(body: string): string {
  try {
    const parsed = JSON.parse(body) as { name?: string };
    return parsed.name ?? '';
  } catch {
    return '';
  }
}

async function defaultFetchMessage(request: FcmRequest): Promise<FcmResponse> {
  const response = await fetch(request.url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${request.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(request.body),
  });
  return { status: response.status, body: await response.text() };
}
