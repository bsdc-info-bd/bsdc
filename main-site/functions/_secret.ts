/**
 * Constant-time secret verification and scoped secret resolution (SEC-02/03/20).
 *
 * Uses SHA-256 digests so comparison timing reveals neither length nor prefix
 * overlap between presented and expected credentials.
 */

const textEncoder = new TextEncoder();

export async function sameSecret(presented: string, expected: string): Promise<boolean> {
  if (expected.length === 0) return false;
  const [leftBuf, rightBuf] = await Promise.all([
    crypto.subtle.digest('SHA-256', textEncoder.encode(presented)),
    crypto.subtle.digest('SHA-256', textEncoder.encode(expected)),
  ]);
  const left = new Uint8Array(leftBuf);
  const right = new Uint8Array(rightBuf);
  let diff = 0;
  for (let i = 0; i < left.length; i += 1) {
    diff |= (left[i] ?? 0) ^ (right[i] ?? 0);
  }
  return diff === 0;
}

export function bearerTokenOf(request: Request): string | null {
  const header = request.headers.get('authorization') ?? '';
  if (!header.toLowerCase().startsWith('bearer ')) return null;
  const token = header.slice(7).trim();
  return token.length > 0 ? token : null;
}

/**
 * Returns the dedicated secret binding when provisioned; falls back to the
 * legacy `PUSH_FLUSH_SECRET` ONLY when the dedicated binding is unset, so
 * operators can rotate Cloudflare Pages & Supabase secrets without downtime.
 */
export function resolveScopedSecret(
  dedicated: string | undefined,
  legacyFlushFallback: string | undefined,
): string {
  const primary = (dedicated ?? '').trim();
  if (primary.length > 0) return primary;
  return (legacyFlushFallback ?? '').trim();
}
