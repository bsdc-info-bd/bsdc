/**
 * Cloudflare Pages Function — /api/seo/indexnow
 *
 * The IndexNow submission door for Bing, Yandex and other participating
 * engines. Two modes, both gated by one secret (`INDEXNOW_SECRET`, falling
 * back to `PUSH_FLUSH_SECRET` so a deployment has a single scheduler secret):
 *
 *   POST { "urls": ["https://www.bsdc.info.bd/p/hello"], "queueIds": [1, 2] }
 *     Submit those URLs now (same-host only, max 500). `queueIds` optionally
 *     marks queue rows sent so they are not submitted twice.
 *
 *   GET ?flush=1
 *     Drain the `indexnow_queue` table (filled by the 0228 triggers whenever
 *     public content is created or updated), submit up to 500 pending URLs,
 *     and mark them sent. Point any scheduler at this URL once a minute —
 *     the same rhythm as the push worker — and new content reaches the
 *     engines within a minute of publishing, with no secret in the browser.
 *
 *   GET (no flush) — reports configuration booleans only; safe to probe.
 *
 * Ownership proof is the key file at `https://<host>/<INDEXNOW_KEY>.txt`
 * (see `public/5f6041ad86678167338c3ddd308d12a3.txt`); the env key and the
 * file name must match or the engines refuse the submission.
 */
import { rpc, siteOrigin, type RpcEnv } from '../../_rpc';
import {
  indexNowSecret,
  isValidIndexNowKey,
  submitIndexNow,
  type IndexNowEnv,
} from '../../_lib/seo';

export interface IndexNowFunctionEnv extends RpcEnv, IndexNowEnv {}

interface QueueRow {
  id: number;
  url: string;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

function authorized(request: Request, env: IndexNowFunctionEnv): boolean {
  const secret = indexNowSecret(env);
  if (secret === '') return false;
  const header = request.headers.get('authorization') ?? '';
  if (header === `Bearer ${secret}`) return true;
  return request.headers.get('x-bsdc-indexnow-secret') === secret;
}

/** Same-host https URLs only — IndexNow refuses everything else anyway. */
export function normalizeIndexNowUrls(raw: unknown, origin: string): string[] {
  if (!Array.isArray(raw)) return [];
  let host = '';
  try {
    host = new URL(origin).hostname;
  } catch {
    return [];
  }
  const clean: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'string') continue;
    const candidate = entry.trim();
    if (candidate.length === 0 || candidate.length > 500) continue;
    try {
      const parsed = new URL(candidate.startsWith('/') ? `${origin}${candidate}` : candidate);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') continue;
      if (parsed.hostname !== host) continue;
      clean.push(parsed.toString());
    } catch {
      // Not a URL — skipped, never fatal.
    }
  }
  return [...new Set(clean)].slice(0, 500);
}

export const onRequestGet: PagesFunction<IndexNowFunctionEnv> = async (context) => {
  const url = new URL(context.request.url);
  const keyConfigured = isValidIndexNowKey((context.env.INDEXNOW_KEY ?? '').trim());
  const secretConfigured = indexNowSecret(context.env) !== '';

  if (url.searchParams.get('flush') !== '1') {
    return json({ keyConfigured, secretConfigured, queue: secretConfigured });
  }
  if (!secretConfigured) return json({ error: 'indexnow-not-configured' }, 503);
  if (!authorized(context.request, context.env)) return json({ error: 'unauthorized' }, 401);

  const origin = siteOrigin(context.env, context.request);
  const pending = (await rpc<QueueRow[]>(context.env, 'indexnow_pending', { p_limit: 500 })) ?? [];
  if (pending.length === 0) return json({ submitted: 0, status: 200 });

  const result = await submitIndexNow(
    context.env,
    origin,
    pending.map((row) => row.url),
  );
  if (result.ok) {
    await rpc(context.env, 'indexnow_mark_sent', {
      p_ids: pending.map((row) => row.id),
      p_ok: true,
    });
  }
  return json(
    { submitted: result.ok ? result.submitted : 0, status: result.status },
    result.ok ? 200 : 502,
  );
};

export const onRequestPost: PagesFunction<IndexNowFunctionEnv> = async (context) => {
  if (indexNowSecret(context.env) === '') {
    return json({ error: 'indexnow-not-configured' }, 503);
  }
  if (!authorized(context.request, context.env)) {
    return json({ error: 'unauthorized' }, 401);
  }

  // Bounded read: the payload is a URL list, so anything past a few
  // kilobytes is malformed by definition. Text + parse with a ceiling is
  // also the shape the parity ratchet requires of new edge files (unbounded
  // raw JSON body reads are baselined legacy drift — see check-parity.mjs).
  const rawBody = await context.request.text().catch(() => '');
  if (rawBody.length > 16_384) {
    return json({ error: 'payload-too-large' }, 413);
  }
  let body: unknown;
  try {
    body = JSON.parse(rawBody) as unknown;
  } catch {
    return json({ error: 'invalid-json' }, 400);
  }
  const payload = (body ?? {}) as { urls?: unknown; queueIds?: unknown };
  const origin = siteOrigin(context.env, context.request);
  const urls = normalizeIndexNowUrls(payload.urls, origin);
  if (urls.length === 0) return json({ error: 'no-valid-urls' }, 400);

  const result = await submitIndexNow(context.env, origin, urls);
  if (result.ok && Array.isArray(payload.queueIds)) {
    const ids = payload.queueIds.filter(
      (value): value is number => typeof value === 'number' && Number.isInteger(value),
    );
    if (ids.length > 0) {
      await rpc(context.env, 'indexnow_mark_sent', { p_ids: ids, p_ok: true });
    }
  }
  return json(
    { submitted: result.ok ? result.submitted : 0, status: result.status },
    result.ok ? 200 : 502,
  );
};
