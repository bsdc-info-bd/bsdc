/**
 * Primitive contracts: the shapes every route reuses.
 *
 * These are the only definitions of an id, an amount, a coordinate and a page
 * in the platform. A Worker validating `OrderIdSchema` and an app rendering
 * `z.infer<typeof OrderIdSchema>` are provably talking about the same thing.
 */
import { z } from 'zod';

/** Firebase uid. Opaque to us, but never empty and never whitespace. */
export const UidSchema = z
  .string()
  .trim()
  .min(1, 'a user id is required')
  .max(128, 'a user id is longer than any Firebase uid')
  .regex(/^[A-Za-z0-9_-]+$/, 'a user id contains characters Firebase does not issue');

/** Server-generated identifier (uuid v4 in Postgres). */
export const UuidSchema = z.string().uuid('expected a uuid');

/** Order number shown to humans: `UND-20261204-7F3A`. */
export const OrderNumberSchema = z
  .string()
  .regex(/^UND-\d{8}-[0-9A-F]{4}$/, 'an order number looks like UND-20261204-7F3A');

/**
 * Money, in poisha. Integer, non-negative, and capped at 100 crore BDT
 * (10^11 poisha) — above that the value is a bug, not an order.
 */
export const PoishaSchema = z
  .number()
  .int('money is an integer number of poisha')
  .min(0, 'money cannot be negative')
  .max(100_000_000_000, 'amount exceeds the platform ceiling');

/** A signed amount, for ledger lines and adjustments. */
export const SignedPoishaSchema = z
  .number()
  .int('money is an integer number of poisha')
  .refine((value) => value !== 0, 'a ledger line of zero poisha is not a movement')
  .refine((value) => Math.abs(value) <= 100_000_000_000, 'amount exceeds the platform ceiling');

/** Latitude/longitude in Bangladesh-plausible bounds, but not restricted to them. */
export const LatSchema = z.number().min(-90).max(90);
export const LngSchema = z.number().min(-180).max(180);

export const CoordinateSchema = z.object({
  lat: LatSchema,
  lng: LngSchema,
});
export type Coordinate = z.infer<typeof CoordinateSchema>;

/**
 * A mon–sun schedule. Times are `HH:MM` in Asia/Dhaka; `open` false means the
 * day is closed even if a window is present, so a vendor can disable a day
 * without losing the hours they typed.
 */
export const DayHoursSchema = z
  .object({
    open: z.boolean(),
    from: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'expected HH:MM'),
    to: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'expected HH:MM'),
  })
  .describe('opening hours for one weekday');

export const ScheduleSchema = z
  .object({
    mon: DayHoursSchema,
    tue: DayHoursSchema,
    wed: DayHoursSchema,
    thu: DayHoursSchema,
    fri: DayHoursSchema,
    sat: DayHoursSchema,
    sun: DayHoursSchema,
  })
  .describe('the week, Asia/Dhaka');
export type Schedule = z.infer<typeof ScheduleSchema>;

/** ISO-8601 timestamp with a timezone. Bare dates are a separate schema. */
export const TimestampSchema = z.string().datetime({ offset: true });

/** Cursor pagination, shared by every list endpoint. */
export const PageQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().max(512).optional(),
});
export type PageQuery = z.infer<typeof PageQuerySchema>;

export function pageSchema<T extends z.ZodTypeAny>(item: T) {
  return z.object({
    data: z.array(item),
    nextCursor: z.string().nullable(),
  });
}

/** Error envelope. Every non-2xx response from every Worker is one of these. */
export const ErrorCodeSchema = z.enum([
  'VALIDATION_FAILED',
  'UNAUTHENTICATED',
  'PROFILE_REQUIRED',
  'FORBIDDEN',
  'NOT_FOUND',
  'STATE_CONFLICT',
  'BUSINESS_RULE',
  'RATE_LIMITED',
  'UPSTREAM_DOWN',
  'INTERNAL',
]);
export type ErrorCode = z.infer<typeof ErrorCodeSchema>;

export const ApiErrorSchema = z.object({
  error: z.object({
    code: ErrorCodeSchema,
    message: z.string().min(1),
    requestId: z.string().min(1),
    /** Field-level detail for VALIDATION_FAILED; omitted otherwise. */
    fields: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
  }),
});
export type ApiError = z.infer<typeof ApiErrorSchema>;

/** Phone numbers as Bangladesh writes them: `+8801XXXXXXXXX` or `01XXXXXXXXX`. */
export const PhoneSchema = z
  .string()
  .trim()
  .regex(/^(\+?880|0)1[3-9]\d{8}$/, 'expected a Bangladesh mobile number');
