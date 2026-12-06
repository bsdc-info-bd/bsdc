/**
 * Kitchen → dispatch.
 *
 * When a vendor marks an order `ready`, the bag exists and somebody has to carry it.
 * Until Response 15 nothing did: `POST /assign` on `dispatch.api` had been built in
 * Response 7 and guarded by `X-Internal-Secret`, but no caller existed, so an order
 * could reach `ready` and sit there forever. This is the caller.
 *
 * Three properties are load-bearing:
 *
 *  1. **Dispatch is never allowed to fail the vendor's action.** The kitchen has
 *     confirmed the food is ready; that fact is already committed. If `dispatch.api`
 *     is down, returning 500 would leave a cook staring at a screen and tapping again,
 *     and the second tap would be a no-op transition. So the response reports
 *     `dispatched: false` and the sweep — which finds `ready` orders with no live offer
 *     every sixty seconds — does the same job a minute later. A lost minute is
 *     recoverable; a lost transition is not.
 *  2. **The secret is the only credential.** `dispatch.api` cannot verify a Firebase
 *     token for a service caller, so the shared secret is the guard, and it must never
 *     be logged or echoed.
 *  3. **The outcome is observable.** `POST /vendor/orders/:id/ready` returns
 *     `{ order, dispatched }` so a support agent can tell "the rider was offered it"
 *     from "the offer is coming from the sweep".
 */
import type { Deps } from '../deps.js';

/** What the caller learns. `skipped` is the honest third answer, never an error. */
export type DispatchOutcome =
  | { readonly dispatched: true; readonly riderId: string; readonly assignmentId: string }
  | { readonly dispatched: false; readonly reason: 'no_rider' | 'unavailable' | 'no_secret' };

/** The subset of the dispatch Worker's answer this Worker reads. */
interface AssignReply {
  readonly riderId?: string;
  readonly assignmentId?: string;
}

export interface DispatchInput {
  readonly orderId: string;
}

/**
 * Offer an order to a rider.
 *
 * `X-Internal-Secret` is the same `UNDAL_INTERNAL_SECRET` that `shared-edge` uses for
 * every service call — one name, everywhere, which is why a rotation cannot half-work.
 */
export async function assignOrder(deps: Deps, input: DispatchInput): Promise<DispatchOutcome> {
  const binding = deps.env.DISPATCH;
  const secret = deps.env.UNDAL_INTERNAL_SECRET;

  // A Worker deployed without the binding is a configuration error, not a runtime one.
  // Dispatch is a *fallback-able* dependency: the sweep will pick the order up, so the
  // vendor is told the truth rather than a 500.
  if (!binding) return { dispatched: false, reason: 'unavailable' };
  if (!secret) return { dispatched: false, reason: 'no_secret' };

  let response: Response;
  try {
    response = await binding.fetch('https://dispatch.internal/assign', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Internal-Secret': secret,
      },
      body: JSON.stringify({ orderId: input.orderId }),
    });
  } catch {
    return { dispatched: false, reason: 'unavailable' };
  }

  // `409`/`422` mean the platform looked and found nobody: no online rider, or every
  // candidate excluded. That is a normal outcome of a quiet afternoon in Sylhet, and
  // it is *not* an error the vendor should see as a red banner.
  if (response.status === 409 || response.status === 422) {
    return { dispatched: false, reason: 'no_rider' };
  }
  if (!response.ok) return { dispatched: false, reason: 'unavailable' };

  const body = (await response.json().catch(() => null)) as AssignReply | null;
  if (!body?.riderId || !body.assignmentId) {
    // A 2xx we cannot read is treated as "unavailable": the sweep is the safety net,
    // and claiming a rider was offered a bag they were not is the one thing worse
    // than saying so.
    return { dispatched: false, reason: 'unavailable' };
  }

  return { dispatched: true, riderId: body.riderId, assignmentId: body.assignmentId };
}
