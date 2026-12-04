/**
 * `/health` for every Worker, built from one function.
 *
 * The deploy workflow smoke-tests this after each deploy, so it must be cheap,
 * public, and identical in shape across the ten Workers — a monitor that has to
 * special-case each Worker is a monitor nobody reads.
 */
import { HealthSchema, type Health } from '@undal/shared-types';
import { json } from './http.js';

export interface HealthInput {
  readonly worker: string;
  readonly version: string;
  /** Names of the bindings this Worker expects, and whether each is present. */
  readonly bindings: Record<string, unknown>;
  /** Milliseconds since this isolate first served a request. */
  readonly startedAt: number;
  readonly now?: number;
}

/** Build the health payload. Exported so a test can assert it validates. */
export function buildHealth(input: HealthInput): Health {
  const now = input.now ?? Date.now();
  const dependencies: Record<string, 'bound' | 'missing'> = {};
  for (const [name, value] of Object.entries(input.bindings)) {
    dependencies[name] = value === undefined || value === null || value === '' ? 'missing' : 'bound';
  }

  return HealthSchema.parse({
    ok: true,
    worker: input.worker,
    version: input.version,
    uptimeSeconds: Math.max(0, Math.floor((now - input.startedAt) / 1000)),
    checkedAt: new Date(now).toISOString(),
    dependencies,
  });
}

/**
 * The response.
 *
 * `ok: true` means "this Worker is running and can answer", not "everything it
 * depends on is healthy". A Worker that refused to boot because Supabase was
 * slow would make an outage look like a deploy failure — so missing bindings
 * are *reported* in `dependencies` and the deploy's smoke test decides whether
 * that matters for that Worker.
 */
export function healthResponse(input: HealthInput): Response {
  return json(buildHealth(input), { status: 200, cacheSeconds: 0 });
}
