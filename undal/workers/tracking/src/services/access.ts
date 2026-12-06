/**
 * Which orders a rider is currently carrying.
 *
 * One query, used for two different questions: "may this customer see this rider's
 * position" and "is this rider holding a bag". They are the same set — the orders a
 * rider is assigned to and has not finished — so they get the same function rather
 * than two that can disagree about what "live" means.
 */
import type { SupabaseClient } from '@undal/shared-edge';

/** The statuses in which a rider is physically responsible for an order. */
export const LIVE_RIDER_STATUSES = ['rider_assigned', 'picked_up', 'on_the_way'] as const;

export interface TargetOrder {
  readonly id: string;
  readonly customer_uid: string;
  readonly store_id: string;
  readonly status: string;
}

export async function loadTargets(db: SupabaseClient, riderId: string): Promise<TargetOrder[]> {
  const { data } = await db.select<TargetOrder[]>('undal_orders', {
    columns: 'id,customer_uid,store_id,status',
    filter: {
      rider_id: `eq.${riderId}`,
      status: `in.(${LIVE_RIDER_STATUSES.join(',')})`,
    },
  });
  return data;
}
