/**
 * The FCM v1 signer — a Google service-account JWT, and the access token it buys.
 *
 * FCM's v1 API does not accept a server key. It accepts `Authorization: Bearer
 * <OAuth2 access token>`, and the only way to get one without a paid service is to
 * sign a JWT with the service account's private key and exchange it at Google's
 * token endpoint. That exchange is what this file does — and it is the piece the
 * blueprint left as "Service Account signer", which is a sentence, not a design.
 *
 * Three decisions, each of which is a way the naive version is wrong:
 *
 *   * **Cache the access token, not the JWT.** Google's tokens last 3600 s. Minting
 *     one per notification would be 3600× the necessary token-endpoint traffic and
 *     a guaranteed 429 at the first busy dinner service.
 *   * **Renew early, by a margin, and collapse concurrent renewals.** A token that
 *     expires at 12:00:00 is useless at 11:59:59 to a request that is about to be
 *     retried three times. `EXPIRY_MARGIN_MS` and a single in-flight promise mean
 *     one renewal serves every request in that isolate.
 *   * **Never let the cache outlive the isolate's trust.** The key is a secret in
 *     the Worker's environment, not a file; if it is absent the Worker must fail
 *     loudly at the first send rather than silently report "0 sent".
 *
 * The private key is PKCS#8 PEM, as Google issues it. Workers have no Node
 * `crypto.createSign`, so the import is `crypto.subtle.importKey('pkcs8', …)`,
 * which needs the PEM's base64 body and nothing else. The `\n` escaping that
 * GitHub Actions requires for the secret is the one thing that reliably breaks
 * this, so it is normalised once, here.
 */

/** Google's OAuth2 token endpoint. Fixed; there is no other. */
export const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';

/** The scope FCM v1 needs. Nothing broader: this key cannot touch a bucket. */
export const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';

/** Google's tokens live 3600 s. Renew this long before that. */
export const EXPIRY_MARGIN_MS = 5 * 60 * 1000;

/** The assertion's own lifetime. Google allows up to 3600 s; an hour is plenty. */
export const ASSERTION_TTL_SECONDS = 3600;

export interface ServiceAccount {
  readonly clientEmail: string;
  /** PKCS#8 PEM, with or without escaped newlines. */
  readonly privateKey: string;
  readonly projectId: string;
}

export interface AccessToken {
  readonly token: string;
  /** Epoch ms after which this token must not be used. */
  readonly expiresAt: number;
}

export interface FcmSignerOptions {
  readonly account: ServiceAccount;
  /** Injected so the signer is testable without a network. */
  readonly fetchToken?: (request: TokenRequest) => Promise<TokenResponse>;
  readonly now?: () => number;
}

export interface TokenRequest {
  readonly assertion: string;
}

export interface TokenResponse {
  readonly access_token: string;
  readonly expires_in: number;
  readonly token_type: string;
}

export interface FcmSigner {
  /** A valid access token, renewed and cached. */
  readonly accessToken: () => Promise<AccessToken>;
  /** The signed assertion, exposed for tests and for a forced re-mint. */
  readonly assertion: (issuedAt: number) => Promise<string>;
  /** Drop the cache. Used after a 401 from FCM. */
  readonly invalidate: () => void;
}

/**
 * Normalise a PEM that arrived through an environment variable.
 *
 * A GitHub Actions secret cannot hold a real newline, so the key is stored as one
 * line with literal `\n`. Node's crypto accepts either; WebCrypto accepts neither.
 * This is the single place that difference is handled, and it is why a key that
 * "works in the emulator" can still fail in production.
 */
export function normalisePem(pem: string): string {
  const withNewlines = pem.includes('\\n') ? pem.replace(/\\n/g, '\n') : pem;
  return withNewlines.trim();
}

/** Strip the PEM armour and decode to bytes. */
export function pemToPkcs8(pem: string): ArrayBuffer {
  const normalised = normalisePem(pem);
  const body = normalised
    .replace(/-----BEGIN [A-Z ]+-----/g, '')
    .replace(/-----END [A-Z ]+-----/g, '')
    .replace(/\s+/g, '');
  if (body.length === 0) {
    throw new Error('the service account private key is empty after PEM parsing');
  }
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes.buffer;
}

function base64url(bytes: ArrayBuffer | Uint8Array): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = '';
  for (const byte of view) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function encodeJson(value: unknown): string {
  return base64url(new TextEncoder().encode(JSON.stringify(value)));
}

/**
 * Build the signer.
 *
 * The key is imported lazily and once: `importKey` is not free on a cold start, and
 * a Worker that sends ten notifications in a burst should import once.
 */
export function createFcmSigner(options: FcmSignerOptions): FcmSigner {
  const now = options.now ?? (() => Date.now());
  const fetchToken = options.fetchToken ?? defaultFetchToken;

  let cached: AccessToken | null = null;
  let inflight: Promise<AccessToken> | null = null;
  let key: Promise<CryptoKey> | null = null;

  function importKey(): Promise<CryptoKey> {
    key ??= crypto.subtle.importKey(
      'pkcs8',
      pemToPkcs8(options.account.privateKey),
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['sign'],
    );
    return key;
  }

  async function assertion(issuedAt: number): Promise<string> {
    const issuedAtSeconds = Math.floor(issuedAt / 1000);
    const header = { alg: 'RS256', typ: 'JWT' };
    const claim = {
      iss: options.account.clientEmail,
      scope: FCM_SCOPE,
      aud: TOKEN_ENDPOINT,
      // `iat` is deliberately one minute in the past: a Worker isolate whose clock
      // is a few seconds ahead of Google's would otherwise have its assertion
      // rejected as "used before issue time", which is a confusing 400.
      iat: issuedAtSeconds - 60,
      exp: issuedAtSeconds + ASSERTION_TTL_SECONDS,
    };

    const signingInput = `${encodeJson(header)}.${encodeJson(claim)}`;
    const signature = await crypto.subtle.sign(
      'RSASSA-PKCS1-v1_5',
      await importKey(),
      new TextEncoder().encode(signingInput),
    );
    return `${signingInput}.${base64url(signature)}`;
  }

  async function renew(): Promise<AccessToken> {
    const minted = await assertion(now());
    const response = await fetchToken({ assertion: minted });
    if (!response.access_token) {
      throw new Error('Google returned no access token for the FCM signer');
    }
    const lifetimeMs = Math.max(0, response.expires_in) * 1000;
    return {
      token: response.access_token,
      expiresAt: now() + lifetimeMs - EXPIRY_MARGIN_MS,
    };
  }

  return {
    async accessToken(): Promise<AccessToken> {
      if (cached !== null && now() < cached.expiresAt) return cached;

      // Collapse a burst into one renewal. Ten notifications arriving in the same
      // tick must not open ten token requests.
      inflight ??= renew()
        .then((token) => {
          cached = token;
          inflight = null;
          return token;
        })
        .catch((error: unknown) => {
          inflight = null;
          throw error;
        });

      return inflight;
    },

    assertion,

    invalidate(): void {
      cached = null;
    },
  };
}

/** The real exchange: a signed JWT for an OAuth2 access token. */
async function defaultFetchToken(request: TokenRequest): Promise<TokenResponse> {
  const body = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion: request.assertion,
  });

  const response = await fetch(TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });

  const text = await response.text();
  if (!response.ok) {
    // The body names the failure ("invalid_grant" for a wrong key or clock skew);
    // a bare status would make this indistinguishable from an outage.
    throw new Error(`Google token exchange failed (${response.status}): ${text.slice(0, 300)}`);
  }
  return JSON.parse(text) as TokenResponse;
}
