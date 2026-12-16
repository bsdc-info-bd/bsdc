/**
 * Delivery telemetry that never slows a send down.
 *
 * Every pass reports one line of counters: when a Workers Analytics Engine
 * dataset (`PUSH_ANALYTICS`) is bound, a data point is written through
 * `ctx.waitUntil()` so the run answers without waiting on it; without a dataset
 * the line is a single `console.warn` through `waitUntil` as well. Nothing here
 * ever carries a token, a subscription endpoint or a notification body — the
 * counters are numbers and the worker role is a fixed string.
 */
import type { Env } from './env';
import type { RunStats } from './engine';

const WORKER_ROLES = new Set(['hub', 'web', 'fcm', 'digest', 'mail', 'msg', 'load-1', 'load-2']);

export interface TelemetryContext {
  waitUntil(promise: Promise<unknown>): void;
}

/** The role string this deployment reports, normalised to a known value. */
export function telemetryRole(env: Env): string {
  const raw = (env.MESH_ROLE ?? 'hub').trim().toLowerCase();
  return WORKER_ROLES.has(raw) ? raw : 'hub';
}

/** Writes one delivery data point for a finished pass, fire-and-forget. */
export function reportDelivery(
  env: Env,
  ctx: TelemetryContext | undefined,
  stats: RunStats,
  extra: { gate?: string; source?: string } = {},
): void {
  const role = telemetryRole(env);
  const dataset = env.PUSH_ANALYTICS;
  const line = `push metric: worker=${role} waiting=${stats.waiting} devices=${stats.devices} sent=${stats.sent} dead=${stats.dead} invalid=${stats.invalid} unauthorized=${stats.unauthorized} retry=${stats.retry} failed=${stats.failed} marked=${stats.marked} skipped=${stats.skipped} ms=${stats.milliseconds}`;
  const work = (async () => {
    if (dataset !== undefined && typeof dataset.writeDataPoint === 'function') {
      try {
        dataset.writeDataPoint({
          indexes: [role],
          blobs: [role, extra.gate ?? 'off', extra.source ?? 'run'],
          doubles: [
            stats.waiting,
            stats.devices,
            stats.sent,
            stats.dead,
            stats.invalid,
            stats.unauthorized,
            stats.retry,
            stats.failed,
            stats.marked,
            stats.skipped,
            stats.milliseconds,
          ],
        });
      } catch {
        // Analytics is best effort; a broken sink must never fail a delivery.
      }
    }
    if (stats.waiting > 0 || stats.sent > 0) console.warn(line);
  })();
  if (ctx !== undefined && typeof ctx.waitUntil === 'function') {
    try {
      ctx.waitUntil(work);
      return;
    } catch {
      // Fall through to awaiting nothing: `work` is already running.
    }
  }
  void work.catch(() => undefined);
}
