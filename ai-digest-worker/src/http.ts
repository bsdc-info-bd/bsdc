/** Small shared HTTP helpers: constant-time secret compare + status RPC. */
import type { Env } from './env';

/** Constant-time equality for same-length strings; length is not secret. */
export function sameSecret(presented: string, expected: string): boolean {
  if (presented.length !== expected.length || presented.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < presented.length; i += 1) {
    diff |= presented.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

export async function callRpcForStatus<T>(
  env: Env,
  name: string,
  args: Record<string, unknown>,
): Promise<T> {
  const base = (env.SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
  const key = (env.SUPABASE_ANON_KEY ?? '').trim();
  if (base === '' || key === '') throw new Error('Supabase not configured');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetch(`${base}/rest/v1/rpc/${name}`, {
      method: 'POST',
      headers: {
        apikey: key,
        ...(key.startsWith('sb_') ? {} : { authorization: `Bearer ${key}` }),
        'content-type': 'application/json',
        'x-bsdc-app': 'ai-tips-worker',
      },
      body: JSON.stringify(args),
      signal: controller.signal,
    });
    if (!response.ok) {
      await response.text().catch(() => '');
      throw new Error(`the database answered ${response.status}`);
    }
    const text = await response.text();
    return (text === '' ? null : (JSON.parse(text) as T)) as T;
  } finally {
    clearTimeout(timer);
  }
}
