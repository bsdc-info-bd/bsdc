/**
 * The BSDC ↔ Undal shim.
 *
 * BSDC's Pages Functions and Undal's Workers grew up separately, and a client
 * written for one sends two things the other does not understand:
 *
 *   * `Authorization: eyJhbGci…` — a bare Firebase ID token. Undal's kernel reads
 *     `Bearer <token>` and treats anything else as no token at all, so a legacy
 *     app on the new domain gets a `401` it cannot diagnose. The shim adds the
 *     scheme; it never checks the token, because a gateway that verifies is a
 *     second authentication implementation.
 *   * `{ "error": "unauthorized" }` — legacy's error envelope is a **string**.
 *     Undal's is `{ error: { code, message, requestId } }` (03 §1.3). A legacy
 *     client reading `.error` gets `[object Object]` and shows nothing useful.
 *
 * Both directions are opt-in per request (`X-BSDC-Compat: 1`), so a modern client
 * cannot accidentally receive the legacy shape and a legacy client cannot
 * accidentally receive the modern one. That is what "versioned" means here: a
 * negotiated dialect, not a mode the gateway is stuck in.
 */
import type { ErrorCode } from '@undal/shared-types';

export const COMPAT_VERSION = '1';

/** The request header a legacy client sends. Absent means "modern client". */
export const COMPAT_REQUEST_HEADER = 'X-BSDC-Compat';

/** The response header that confirms the shim ran, so a client can log it. */
export const COMPAT_RESPONSE_HEADER = 'X-Undal-Compat';

/** Legacy clients still present the member token under this name. */
const LEGACY_TOKEN_HEADERS = ['X-Access-Token', 'X-Member-Token'] as const;

/** Headers the gateway owns and will not forward inward. */
const HOP_BY_HOP = [
  'connection',
  'keep-alive',
  'transfer-encoding',
  'upgrade',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'host',
  'cf-connecting-ip',
  'cf-ray',
  'cf-ipcountry',
  'cf-visitor',
  'x-forwarded-for',
  'x-forwarded-proto',
] as const;

export function isCompatClient(request: Request): boolean {
  return request.headers.get(COMPAT_REQUEST_HEADER) === COMPAT_VERSION;
}

/**
 * The headers to send upstream.
 *
 * Everything the caller sent is preserved — including `Authorization`, which is the
 * whole point of a pass-through gateway — except hop-by-hop headers, which describe
 * the client's connection to *us* and would be a lie on a connection to somebody
 * else, and the two legacy token names, which become one `Bearer`.
 *
 * A bare token is recognised by its shape: Firebase ID tokens are JWTs, and the
 * absence of the literal string `Bearer` is the entire difference. A token that
 * already carries the scheme is left exactly as sent, so a modern client on a path
 * that happened to be marked compat is not corrupted.
 */
export function upstreamHeaders(request: Request, compat: boolean): Headers {
  const headers = new Headers();

  // Both skip lists are compared in lower case: `Headers` iterates lower-cased names,
  // and a list written the way the header is documented (`X-Access-Token`) matches
  // nothing when compared as-is. That bug forwards the token *twice* — once as the
  // legacy header and once as `Bearer` — which is a leak, not a nit.
  const legacyNames: readonly string[] = LEGACY_TOKEN_HEADERS.map((name) => name.toLowerCase());

  for (const [name, value] of request.headers) {
    const lower = name.toLowerCase();
    if ((HOP_BY_HOP as readonly string[]).includes(lower)) continue;
    if (legacyNames.includes(lower)) continue;
    headers.set(lower, value);
  }

  // The gateway must not be mistaken for the origin: a target that serves CORS from
  // its own allowlist would otherwise echo a preflight answer that named this host.
  headers.delete('origin');
  headers.delete('referer');

  if (!compat) return headers;

  const legacy = LEGACY_TOKEN_HEADERS.map((name) => request.headers.get(name)).find(
    (value) => value !== null && value.trim() !== '',
  );

  const current = request.headers.get('Authorization')?.trim() ?? '';
  const bare = current !== '' && !/^Bearer\s/i.test(current) ? current : '';
  const token = bare !== '' ? bare : (legacy?.trim() ?? '');

  if (token !== '') headers.set('authorization', `Bearer ${token}`);
  return headers;
}

/**
 * Rewrite an error body into the legacy envelope.
 *
 * Only errors are translated. A success body is the target Worker's own JSON and
 * translating it would mean inventing a schema for every response — the shim would
 * grow a case per endpoint and become the second API it exists to avoid. A legacy
 * client already reads success bodies field by field (that is why it half-works),
 * and it reads *errors* by `.error`, which is precisely what changed.
 *
 * The body is read only when the target answered `>= 400`, and only up to a small
 * ceiling: an error body is a paragraph, and a 503 that returned an HTML page from a
 * broken edge should not be buffered into a Worker.
 */
export async function legacyErrorBody(response: Response, code: string): Promise<unknown> {
  const fallback = { error: code.toLowerCase(), status: response.status };
  const type = response.headers.get('Content-Type') ?? '';
  if (!type.includes('application/json')) return fallback;

  let payload: unknown;
  try {
    payload = (await response.clone().json()) as unknown;
  } catch {
    return fallback;
  }

  const envelope = payload as { error?: unknown } | null;
  if (envelope === null || typeof envelope !== 'object' || envelope.error === undefined) {
    return fallback;
  }

  // Already a string: a legacy-shaped error from a Worker that speaks both. Passing
  // it through unchanged is the only answer that cannot double-encode.
  if (typeof envelope.error === 'string') return { error: envelope.error, status: response.status };

  const modern = envelope.error as { code?: unknown; message?: unknown };
  // A modern code is `UNAUTHENTICATED`; the legacy vocabulary is `unauthorized`.
  // Lower-casing alone would hand a client a string its `switch` has never heard of,
  // so the code goes through the same table the fallback does.
  const name = typeof modern.code === 'string' ? legacyCode(modern.code) : code;
  return {
    error: name,
    ...(typeof modern.message === 'string' ? { message: modern.message } : {}),
    status: response.status,
  };
}

/**
 * The codes a legacy client is allowed to branch on.
 *
 * Legacy BSDC code switched on `'unauthorized'`, `'forbidden'`, `'bad-request'` and
 * `'not-found'` — four strings for nine modern codes. The mapping is explicit so
 * that adding a code to `ErrorCode` is a compile error here rather than a silent
 * `undefined` reaching a client that switches on it.
 */
export const LEGACY_CODE_BY_ERROR: Readonly<Record<ErrorCode, string>> = {
  VALIDATION_FAILED: 'bad-request',
  UNAUTHENTICATED: 'unauthorized',
  PROFILE_REQUIRED: 'profile-required',
  FORBIDDEN: 'forbidden',
  NOT_FOUND: 'not-found',
  STATE_CONFLICT: 'conflict',
  BUSINESS_RULE: 'rule-violated',
  RATE_LIMITED: 'rate-limited',
  UPSTREAM_DOWN: 'upstream-down',
  INTERNAL: 'server-error',
};

export function legacyCode(code: string): string {
  const mapped = (LEGACY_CODE_BY_ERROR as Record<string, string | undefined>)[code];
  return mapped ?? 'server-error';
}

/**
 * The legacy word for an HTTP status, for the case where the target answered with
 * something that is not our envelope at all — an HTML error page from a broken edge,
 * or a body that had no `error` key.
 */
export const LEGACY_CODE_BY_STATUS: Readonly<Record<number, string>> = {
  400: 'bad-request',
  401: 'unauthorized',
  403: 'forbidden',
  404: 'not-found',
  409: 'conflict',
  422: 'rule-violated',
  429: 'rate-limited',
  500: 'server-error',
  503: 'upstream-down',
};

export function legacyCodeForStatus(status: number): string {
  return LEGACY_CODE_BY_STATUS[status] ?? 'server-error';
}
