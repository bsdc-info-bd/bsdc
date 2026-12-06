/**
 * The notification vocabulary.
 *
 * These thirteen strings are a wire contract: a Worker puts one in `data.type`, an
 * Android service worker switches on it to decide what to render and what sound to
 * loop. They live in the types package — not in the FCM sender and not in the
 * config package — because both of those need them and neither should own them.
 */
import { z } from 'zod';

export const NotificationTypeSchema = z.enum([
  'order_placed',
  'order_confirmed',
  'dispatch_offer',
  'rider_assigned',
  'picked_up',
  'on_the_way',
  'delivered',
  'cancelled',
  'cod_lock_required',
  'invoice_ready',
  'kyc_decision',
  'dispute_update',
  'checkin_prompt',
]);

export type NotificationType = z.infer<typeof NotificationTypeSchema>;

export const NOTIFICATION_TYPES = NotificationTypeSchema.options;

export function isNotificationType(value: unknown): value is NotificationType {
  return typeof value === 'string' && (NOTIFICATION_TYPES as readonly string[]).includes(value);
}
