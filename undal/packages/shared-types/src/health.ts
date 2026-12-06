/**
 * The `/health` contract every Worker answers.
 *
 * It is deliberately boring and deliberately public: the deploy workflow smoke
 * tests it after every deploy, the admin panel shows it, and a failing health
 * check is the one signal that must never be ambiguous. It reports what the
 * Worker *knows about itself*, never a secret and never a dependency's error
 * text (which can contain a connection string).
 */
import { z } from 'zod';
import { TimestampSchema } from './primitives.js';

export const HealthSchema = z.object({
  ok: z.literal(true),
  worker: z.string().min(1),
  version: z.string().min(1),
  /** Seconds since the isolate started serving; 0 on a cold start. */
  uptimeSeconds: z.number().min(0),
  checkedAt: TimestampSchema,
  /** Names of dependencies this Worker expects, and whether they are bound. */
  dependencies: z.record(z.enum(['bound', 'missing'])).default({}),
});
export type Health = z.infer<typeof HealthSchema>;
