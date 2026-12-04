/**
 * Token registration and broadcast.
 *
 * A token is registered by the app on every launch, not once. FCM rotates tokens
 * (on reinstall, on restore, occasionally on its own), and an app that registers
 * only at first sign-in is an app whose pushes stop working after a restore with no
 * error anywhere. So `/tokens` is an upsert called often, and the database's
 * `register_push_token()` is what makes "often" cheap and "the phone changed hands"
 * correct.
 */
import { badRequest, forbidden, type SupabaseClient } from '@undal/shared-edge';
import type { Env } from '../env.js';
import type { FcmSigner } from '@undal/shared-edge';
import { sendMessage } from '@undal/shared-edge';
import { normaliseData, tally } from './dispatch.js';
import type { NotificationType } from '@undal/shared-edge';

export interface RegisterInput {
  readonly uid: string;
  readonly token: string;
  readonly platform: 'android' | 'web' | 'ios';
}

export interface RegisterResult {
  readonly ok: true;
  /** Accounts that lost this token, because the handset changed hands. */
  readonly revoked: number;
}

/**
 * Register, and report whether another account was displaced.
 *
 * `revoked > 0` is not an error and not an anomaly — a family shop with one phone
 * is a normal Undal customer. It is worth reporting so a support agent reading the
 * log can answer "why did vendor A stop getting pushes" without guessing.
 */
export async function registerToken(
  db: SupabaseClient,
  input: RegisterInput,
): Promise<RegisterResult> {
  const revoked = await db.rpc<number>('register_push_token', {
    p_uid: input.uid,
    p_token: input.token,
    p_platform: input.platform,
  });
  return { ok: true, revoked: typeof revoked === 'number' ? revoked : 0 };
}

export async function forgetToken(db: SupabaseClient, token: string): Promise<{ ok: true }> {
  await db.rpc('forget_push_token', { p_token: token });
  return { ok: true };
}

/* ------------------------------------------------------------------------- */
/* Broadcast                                                                  */
/* ------------------------------------------------------------------------- */

export interface BroadcastInput {
  readonly role: 'customer' | 'vendor' | 'rider' | 'admin';
  readonly type: NotificationType;
  readonly data: Readonly<Record<string, unknown>>;
}

export interface BroadcastResult {
  readonly sent: number;
  readonly failed: number;
  /** Accounts, not devices: two devices that both failed counted once. */
  readonly users: number;
  readonly skipped: number;
}

interface BroadcastTarget {
  uid: string;
  token: string;
  platform: string;
}

/**
 * Send to every device of every account with a role.
 *
 * Bounded on purpose. A broadcast to 40,000 customers in one Worker invocation
 * cannot finish inside a request: Cloudflare caps subrequests, and the caller would
 * time out having sent to a third of them. `MAX_BROADCAST_USERS` and a `truncated`
 * flag make that honest — the response says how many were *not* reached, so an
 * admin can send the next batch rather than believing everyone was told.
 */
export const MAX_BROADCAST_USERS = 500;

export async function broadcast(
  deps: { readonly service: SupabaseClient; readonly signer: FcmSigner | null; readonly projectId: string },
  env: Env,
  input: BroadcastInput,
): Promise<BroadcastResult & { truncated: boolean; limit: number }> {
  if (deps.signer === null) throw badRequest('this Worker has no FCM service account configured');

  const rows = await deps.service.rpc<BroadcastTarget[]>('broadcast_targets', { p_role: input.role });
  const targets = rows ?? [];

  // One message per *user*, on their oldest-registered device first? No — all of
  // them. But the user cap is applied at the user level, so a user with three
  // devices does not consume three slots.
  const byUser = new Map<string, BroadcastTarget[]>();
  for (const target of targets) {
    const list = byUser.get(target.uid) ?? [];
    list.push(target);
    byUser.set(target.uid, list);
  }

  const uids = [...byUser.keys()].slice(0, MAX_BROADCAST_USERS);
  const truncated = byUser.size > uids.length;
  const data = normaliseData(input.data);

  let sent = 0;
  let failed = 0;
  const outcomes = [];

  for (const uid of uids) {
    for (const target of byUser.get(uid) ?? []) {
      outcomes.push(
        await sendMessage(
          { token: target.token, type: input.type, data },
          { projectId: deps.projectId, signer: deps.signer },
        ),
      );
    }
  }

  const counted = tally(outcomes);
  sent = counted.delivered;
  failed = counted.failed + counted.unregistered;

  // One record per user, not per device: the question a broadcast answers is "who
  // heard it", and 500 accounts × 2 devices would otherwise be 1000 rows for one
  // event.
  for (const uid of uids) {
    const own = outcomes.splice(0, (byUser.get(uid) ?? []).length);
    const perUser = tally(own);
    await deps.service
      .rpc('record_notification', {
        p_uid: uid,
        p_type: input.type,
        p_status: perUser.delivered > 0 ? 'sent' : perUser.unregistered > 0 ? 'unregistered' : 'failed',
        p_order_id: null,
        p_message_id: '',
        p_attempts: 1,
        p_detail: `broadcast:${input.role}`,
      })
      .catch(() => undefined);
  }

  void env;
  return {
    sent,
    failed,
    users: uids.length,
    skipped: truncated ? byUser.size - uids.length : 0,
    truncated,
    limit: MAX_BROADCAST_USERS,
  };
}

/** Only an admin may broadcast; the route's role gate is the first half. */
export function assertCanBroadcast(role: string | null): void {
  if (role !== 'admin') throw forbidden('only an admin can broadcast');
}
