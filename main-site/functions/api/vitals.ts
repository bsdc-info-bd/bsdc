import { isObject, readJsonObject } from '../_body';
import { checkRateLimit, clientIpOf } from '../_rate-limit';
import { rpc, type RpcEnv } from '../_rpc';

/**
 * Cloudflare Pages Function — POST /api/vitals
 *
 * Anonymous telemetry beacon endpoint. Always answers 204 so beacons never retry
 * storms, throttled per isolate per IP (30/min), and dispatched in a SINGLE
 * batched `record_vitals_batch` RPC instead of up to 30 fanout calls (SEC-13).
 */
interface Measurement {
  route?: unknown;
  metric?: unknown;
  value?: unknown;
  device?: unknown;
  connection?: unknown;
  build?: unknown;
}

interface ClientError {
  fingerprint?: unknown;
  name?: unknown;
  message?: unknown;
  route?: unknown;
  build?: unknown;
}

const MAX_BODY = 8 * 1024;
const text = (value: unknown, limit: number): string =>
  typeof value === 'string' ? value.slice(0, limit) : '';

const accepted = (): Response => new Response(null, { status: 204 });

export const onRequestPost: PagesFunction<RpcEnv> = async (context) => {
  const verdict = checkRateLimit('vitals', clientIpOf(context.request), 30, 60_000);
  if (!verdict.allowed) return accepted();

  let payload: { measurements?: unknown; errors?: unknown };
  try {
    payload = await readJsonObject(context.request, MAX_BODY);
  } catch {
    return accepted();
  }

  const measurements = Array.isArray(payload.measurements)
    ? (payload.measurements as Measurement[]).slice(0, 20)
    : [];
  const errors = Array.isArray(payload.errors)
    ? (payload.errors as ClientError[]).slice(0, 10)
    : [];

  const vitals: Record<string, unknown>[] = [];
  for (const item of measurements) {
    if (!isObject(item)) continue;
    const value = typeof item.value === 'number' ? item.value : Number.NaN;
    if (!Number.isFinite(value) || value < 0) continue;
    vitals.push({
      route: text(item.route, 200),
      metric: text(item.metric, 8),
      value,
      device: text(item.device, 10) || 'mobile',
      connection: text(item.connection, 12),
      build: text(item.build, 40),
      app: 'main-site',
    });
  }

  const clientErrors: Record<string, unknown>[] = [];
  for (const item of errors) {
    if (!isObject(item)) continue;
    const fingerprint = text(item.fingerprint, 64);
    if (fingerprint === '') continue;
    clientErrors.push({
      fingerprint,
      name: text(item.name, 80) || 'Error',
      message: text(item.message, 300),
      route: text(item.route, 200) || '/',
      build: text(item.build, 40),
      app: 'main-site',
    });
  }

  if (vitals.length > 0 || clientErrors.length > 0) {
    context.waitUntil(
      rpc(context.env, 'record_vitals_batch', {
        p_vitals: vitals,
        p_errors: clientErrors,
      }),
    );
  }

  return accepted();
};
