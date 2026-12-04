/**
 * Sending: one account, all their devices, and a record of what happened.
 *
 * The shape of a send is fixed by three facts about push that are easy to get
 * wrong and expensive to learn:
 *
 *   * **An account has more than one device.** A vendor with a phone and a tablet
 *     gets the offer on both, and the one they answer on wins. Sending to only the
 *     newest token is how an offer is missed because the phone was in a drawer.
 *   * **One device failing is not the send failing.** If a phone returns
 *     UNREGISTERED, the other device may still have received it. The result is a
 *     tally, not a boolean, and `delivered: 0` is the only failure.
 *   * **A dead token is deleted, the record is kept.** `undal_push_tokens` loses the
 *     row so the next send is cheaper; `undal_notifications` keeps the fact so
 *     support can answer "when did this stop working".
 *
 * The data payload is the contract. It is `Record<string, string>` because FCM v1
 * requires strings, and everything the client needs to route the message lives in
 * it — never in a `notification` block, which the OS would render for an app that
 * cannot act on it.
 */
import { badRequest, type FcmSigner, type SupabaseClient } from '@undal/shared-edge';
import { sendMessage, type FcmMessageInput, type SendOutcome } from '@undal/shared-edge';
import type { NotificationType } from '@undal/shared-edge';

export interface PushTarget {
  token: string;
  platform: string;
  updated_at: string;
}

export interface SendRequest {
  readonly uid: string;
  readonly type: NotificationType;
  /** Strings only. Anything else is coerced by the caller, not here. */
  readonly data: Readonly<Record<string, unknown>>;
}

export interface SendResult {
  /** How many devices accepted the message. */
  readonly delivered: number;
  /** Devices FCM said no longer exist; their rows were deleted. */
  readonly unregistered: number;
  /** Devices that failed for a retryable or permanent reason. */
  readonly failed: number;
  /** FCM message names, one per successful send. */
  readonly messageIds: string[];
  /** True when at least one device was reached. */
  readonly ok: boolean;
}

export interface SendDeps {
  readonly service: SupabaseClient;
  readonly signer: FcmSigner | null;
  readonly projectId: string;
  readonly now: number;
  /** Injected in tests. */
  readonly fetchMessage?: Parameters<typeof sendMessage>[1]['fetchMessage'];
  readonly sleep?: (ms: number) => Promise<void>;
  readonly baseDelayMs?: number;
}

/**
 * FCM data values must be strings; everything else is JSON.
 *
 * Objects and arrays are stringified rather than dropped. A client that receives
 * `{"items":"[{\"id\":1}]"}` can parse it; a client that receives `{}` has lost the
 * message's content and the failure is invisible until someone reports it.
 */
export function normaliseData(data: Readonly<Record<string, unknown>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(data)) {
    if (value === null || value === undefined) continue;
    if (typeof value === 'string') {
      out[key] = value;
    } else if (typeof value === 'number' || typeof value === 'boolean') {
      out[key] = String(value);
    } else {
      out[key] = JSON.stringify(value);
    }
  }
  return out;
}

export async function loadTargets(db: SupabaseClient, uid: string): Promise<PushTarget[]> {
  const rows = await db.rpc<PushTarget[]>('push_targets', { p_uid: uid, p_max_age_days: 60 });
  return rows ?? [];
}

/**
 * Send one notification to every device the account has.
 *
 * Returns a tally. `ok` is true when at least one device accepted it — not "no
 * errors", because a tablet that has been wiped must not make a successful phone
 * delivery look like a failure.
 */
export async function sendToUser(deps: SendDeps, request: SendRequest): Promise<SendResult> {
  if (deps.signer === null) {
    // Deliberately not a silent success. A Worker with no service account is a
    // misconfiguration, and the caller must see it rather than a cheerful `ok`.
    throw badRequest('this Worker has no FCM service account configured');
  }

  const targets = await loadTargets(deps.service, request.uid);
  if (targets.length === 0) {
    // Nobody to send to is not an error: it is a user who has not installed the app
    // or has turned notifications off. Record it once, so the fleet's reach is
    // measurable, and answer `ok: false` with `delivered: 0`.
    await record(deps.service, {
      uid: request.uid,
      type: request.type,
      status: 'failed',
      detail: 'no registered devices',
      attempts: 0,
    });
    return { delivered: 0, unregistered: 0, failed: 0, messageIds: [], ok: false };
  }

  const data = normaliseData(request.data);
  let delivered = 0;
  let unregistered = 0;
  let failed = 0;
  const messageIds: string[] = [];

  // Sequential, not `Promise.all`: sending to five devices in parallel is five
  // simultaneous token exchanges on a cold isolate, and the per-send latency is
  // already dominated by the network. A tick that sends twenty notifications should
  // not open a hundred sockets.
  for (const target of targets) {
    const input: FcmMessageInput = { token: target.token, type: request.type, data };
    const outcome = await sendMessage(input, {
      projectId: deps.projectId,
      signer: deps.signer,
      ...(deps.fetchMessage ? { fetchMessage: deps.fetchMessage } : {}),
      ...(deps.sleep ? { sleep: deps.sleep } : {}),
      ...(deps.baseDelayMs ? { baseDelayMs: deps.baseDelayMs } : {}),
    });

    if (outcome.status === 'sent') {
      delivered += 1;
      messageIds.push(outcome.messageId);
      await record(deps.service, {
        uid: request.uid,
        type: request.type,
        status: 'sent',
        messageId: outcome.messageId,
        attempts: 1,
        orderId: typeof request.data['orderId'] === 'string' ? request.data['orderId'] : null,
      });
      continue;
    }

    if (outcome.status === 'unregistered') {
      unregistered += 1;
      // The row goes; the fact stays. Deleting first means the next send is cheap
      // even if the record below fails.
      await forgetToken(deps.service, target.token);
      await record(deps.service, {
        uid: request.uid,
        type: request.type,
        status: 'unregistered',
        attempts: 1,
        detail: outcome.detail,
      });
      continue;
    }

    failed += 1;
    await record(deps.service, {
      uid: request.uid,
      type: request.type,
      status: 'failed',
      attempts: 3,
      detail: outcome.detail,
    });
  }

  return {
    delivered,
    unregistered,
    failed,
    messageIds,
    ok: delivered > 0,
  };
}

/** The best outcome across a set of per-device sends. Used by the broadcast path. */
export function tally(outcomes: readonly SendOutcome[]): { delivered: number; unregistered: number; failed: number } {
  return {
    delivered: outcomes.filter((outcome) => outcome.status === 'sent').length,
    unregistered: outcomes.filter((outcome) => outcome.status === 'unregistered').length,
    failed: outcomes.filter((outcome) => outcome.status === 'failed').length,
  };
}

async function forgetToken(db: SupabaseClient, token: string): Promise<void> {
  try {
    await db.rpc('forget_push_token', { p_token: token });
  } catch {
    // The row is dead either way; the next attempt will find it again. Failing the
    // whole send because a cleanup could not run would turn a tidiness problem into
    // a delivery problem.
  }
}

interface RecordInput {
  readonly uid: string;
  readonly type: string;
  readonly status: 'sent' | 'unregistered' | 'failed';
  readonly orderId?: string | null;
  readonly messageId?: string;
  readonly attempts?: number;
  readonly detail?: string;
}

/**
 * Write the delivery record.
 *
 * Best-effort by design: the push has already been delivered or not, and a failed
 * audit insert must not turn a successful send into a 500 the caller retries —
 * which would send the notification twice.
 */
async function record(db: SupabaseClient, input: RecordInput): Promise<void> {
  try {
    await db.rpc('record_notification', {
      p_uid: input.uid,
      p_type: input.type,
      p_status: input.status,
      p_order_id: input.orderId ?? null,
      p_message_id: input.messageId ?? '',
      p_attempts: input.attempts ?? 1,
      p_detail: input.detail ?? '',
    });
  } catch {
    // See above.
  }
}
