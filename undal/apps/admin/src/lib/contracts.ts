import { z } from 'zod';

const nonnegative = z.number().nonnegative().finite();
export const RbacSchema = z.object({ uid: z.string().min(1), role: z.string().nullable(), capabilities: z.array(z.string()) });
export const StaffSchema = z.object({
  staff: z.object({ uid: z.string().min(1), role: z.string(), displayName: z.string(), mfaRequired: z.boolean(), mfaConfirmed: z.boolean(), totpIssued: z.boolean(), sessionExpired: z.boolean(), scopes: z.array(z.string()) }),
  can: z.union([z.literal('all'), z.array(z.string())]), mfaPrompt: z.boolean(),
});
export const OverviewSchema = z.object({
  generatedAt: z.string().datetime({ offset: true }), windowStart: z.string().datetime({ offset: true }), timeZone: z.string(),
  kpis: z.object({ ordersToday: nonnegative, gmvTodayPoisha: nonnegative, deliveredToday: nonnegative, onTimeToday: nonnegative,
    liveByStatus: z.record(nonnegative), pendingStores: nonnegative, pendingKyc: nonnegative, openDisputes: nonnegative, ridersOnShift: nonnegative, exceptions: nonnegative }),
  exceptionQueue: z.array(z.object({ order_id: z.string(), order_number: z.string(), store_name: z.string(), status: z.string(), reason: z.string(), minutes_waiting: nonnegative, total_poisha: nonnegative })),
});
export const TowerSchema = z.object({
  generatedAt: z.string().datetime({ offset: true }), counts: z.record(nonnegative),
  // The preview does not need customer, rider, payment, or delivery address fields.
  orders: z.array(z.object({ id: z.string(), orderNumber: z.string(), status: z.string(), storeName: z.string(),
    totalPoisha: nonnegative, minutesStill: nonnegative, overdueAccept: z.boolean() })),
});
export type Overview = z.infer<typeof OverviewSchema>;
export type Tower = z.infer<typeof TowerSchema>;
export type Staff = z.infer<typeof StaffSchema>;
