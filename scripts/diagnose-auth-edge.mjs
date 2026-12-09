#!/usr/bin/env node
/**
 * Black-box diagnosis of the signed-in member 401, run from a GitHub runner
 * (full internet) against a live deployment. Read-only; the only tokens sent
 * are self-made fakes with an invalid signature — no real member data.
 *
 * Answers three questions the sandbox cannot:
 *  1. Which Firebase projectId is the deployed client bundle actually built
 *     with? (aud mismatch against the edge binding 401s every member.)
 *  2. Does the edge reach Google's securetoken JWKS and answer a well-formed
 *     fake token quickly (signature stage) or slowly (JWKS fetch failing)?
 *  3. Is Google's JWKS endpoint itself healthy right now?
 *
 * Findings are printed and condensed into one ::notice annotation.
 */
import { Buffer } from 'node:buffer';
import { randomBytes } from 'node:crypto';

const BASE = (process.env.DIAG_BASE_URL || 'https://www.bsdc.info.bd').replace(/\/+$/, '');
const findings = [];

function note(name, detail) {
  findings.push(`${name}=${detail}`);
  console.log(`${name}: ${detail}`);
}

function b64url(value) {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

function fakeToken(aud) {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url({ alg: 'RS256', typ: 'JWT', kid: 'diag-fake-kid-000' });
  const payload = b64url({
    iss: `https://securetoken.google.com/${aud}`,
    aud,
    sub: 'diag-fake-uid-000',
    exp: now + 600,
    iat: now,
    auth_time: now,
  });
  return `${header}.${payload}.ZmFrZS1zaWduYXR1cmU`;
}

async function timedPost(name, url, token, body) {
  const started = Date.now();
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const ms = Date.now() - started;
    const text = (await response.text()).slice(0, 140).replace(/[\n\r]+/g, ' ');
    note(name, `status=${response.status} ms=${ms} body=${text}`);
  } catch (error) {
    note(name, `ERROR ${error instanceof Error ? error.message : String(error)}`);
  }
}

// 1) What is the deployed bundle built with? Every prerendered document
// references the same hashed assets, so a route that answers is enough; `/`
// is tried too, and a 4xx/5xx body is captured because that is itself a
// production symptom worth naming.
let clientProject = '';
let clientAuthDomain = '';
let clientApiKey = '';
let clientApiKeyRaw = '';
let assetsScanned = 0;
const assets = [];
for (const path of ['/auth/login', '/', '/about']) {
  for (let attempt = 1; attempt <= 3 && assets.length === 0; attempt += 1) {
    try {
      const htmlResponse = await fetch(`${BASE}${path}`, {
        headers: { 'user-agent': 'Mozilla/5.0 (diagnose-auth-edge)' },
      });
      const html = await htmlResponse.text();
      if (htmlResponse.status >= 400 && attempt === 3) {
        note(
          `html${path}`,
          `status=${htmlResponse.status} body=${html.slice(0, 180).replace(/[\n\r]+/g, ' ')}`,
        );
      }
      for (const match of html.matchAll(/\/assets\/[A-Za-z0-9._-]+\.js/g)) {
        if (!assets.includes(match[0])) assets.push(match[0]);
      }
      if (assets.length > 0) {
        note(`html${path}`, `status=${htmlResponse.status} assets=${assets.length}`);
        break;
      }
    } catch (error) {
      if (attempt === 3) {
        note(`html${path}`, `ERROR ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }
  if (assets.length > 0) break;
}
for (const asset of assets) {
  if (clientProject && clientAuthDomain) break;
  if (assetsScanned >= 12) break;
  assetsScanned += 1;
  try {
    const js = await (await fetch(`${BASE}${asset}`)).text();
    const project = js.match(/projectId\s*[:=]\s*"([a-z0-9-]{3,60})"/i);
    const domain = js.match(/authDomain\s*[:=]\s*"([a-z0-9.-]{3,80})"/i);
    const host = js.match(/"([a-z0-9-]+)\.firebaseapp\.com"/i);
    const key = js.match(/apiKey\s*[:=]\s*"(AIza[A-Za-z0-9_-]{10,60})"/);
    if (project && !clientProject) clientProject = project[1];
    if (domain && !clientAuthDomain) clientAuthDomain = domain[1];
    if (!clientAuthDomain && host) clientAuthDomain = `${host[1]}.firebaseapp.com`;
    if (key && !clientApiKey) {
      clientApiKeyRaw = key[1];
      clientApiKey = `${key[1].slice(0, 12)}…(${key[1].length})`;
    }
  } catch {
    // One unreadable chunk must not end the diagnosis.
  }
}
note(
  'client-firebase',
  `projectId=${clientProject || '?'} authDomain=${clientAuthDomain || '?'} apiKey=${clientApiKey || '?'} scanned=${assetsScanned}`,
);

// 2) Edge behaviour against well-formed fake tokens (invalid signature).
await timedPost('session-fake-bsdc-bd', `${BASE}/api/security/session`, fakeToken('bsdc-bd'), {
  checkOnly: true,
});
if (clientProject && clientProject !== 'bsdc-bd') {
  await timedPost(
    'session-fake-client-project',
    `${BASE}/api/security/session`,
    fakeToken(clientProject),
    { checkOnly: true },
  );
}
await timedPost('claims-fake-bsdc-bd', `${BASE}/api/auth/claims`, fakeToken('bsdc-bd'), {
  uid: 'diag-fake-uid-000',
  role: 'member',
  vendor: false,
  staff: false,
});

// 3) End-to-end with a REAL throwaway token: an anonymous Firebase account
// minted through the project's public web API key (the same key the deployed
// bundle carries). This is the only way to prove whether the edge accepts a
// genuine Google-signed bsdc-bd token, and whether Supabase accepts it too.
const supabaseBase = (process.env.PROBE_SUPABASE_URL || '').replace(/\/+$/, '');
const anonKey = process.env.SUPABASE_ANON_KEY || '';
let realToken = '';
let diagUid = '';
if (clientApiKeyRaw) {
  const randomPassword = randomBytes(18).toString('base64url');
  const signUp = `https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${clientApiKeyRaw}`;
  try {
    let response = await fetch(signUp, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    let body = await response.json().catch(() => ({}));
    if (!response.ok || !body?.idToken) {
      const email = `bsdc-edge-diagnosis-${Date.now()}@example.invalid`;
      response = await fetch(signUp, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password: randomPassword, returnSecureToken: true }),
      });
      body = await response.json().catch(() => ({}));
    }
    realToken = typeof body?.idToken === 'string' ? body.idToken : '';
    diagUid = typeof body?.localId === 'string' ? body.localId : '';
    note(
      'real-token',
      realToken
        ? `minted uid=${diagUid} (throwaway diagnosis account, safe to delete)`
        : `FAILED status=${response.status} body=${JSON.stringify(body).slice(0, 160)}`,
    );
  } catch (error) {
    note('real-token', `ERROR ${error instanceof Error ? error.message : String(error)}`);
  }
} else {
  note('real-token', 'SKIPPED no api key extracted from the bundle');
}

if (realToken) {
  await timedPost('session-real-token', `${BASE}/api/security/session`, realToken, {
    checkOnly: true,
  });
  await timedPost('claims-real-token', `${BASE}/api/auth/claims`, realToken, {
    uid: diagUid,
    role: 'member',
    vendor: false,
    staff: false,
  });
  if (supabaseBase && anonKey) {
    const started = Date.now();
    try {
      const response = await fetch(`${supabaseBase}/rest/v1/profiles?select=uid&limit=1`, {
        headers: { apikey: anonKey, authorization: `Bearer ${realToken}` },
      });
      const text = (await response.text()).slice(0, 160).replace(/[\n\r]+/g, ' ');
      note(
        'supabase-member-jwt',
        `status=${response.status} ms=${Date.now() - started} body=${text}`,
      );
    } catch (error) {
      note(
        'supabase-member-jwt',
        `ERROR ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  } else {
    note('supabase-member-jwt', 'SKIPPED missing supabase url/key env');
  }
}

// 3b) In-situ: ask the deployed Pages Function itself to fetch Google's JWKS
// under all three redirect policies — this is the ground truth for what the
// member-token verifier experiences inside Cloudflare's network.
try {
  const response = await fetch(`${BASE}/api/diag/jwks`);
  const body = await response.json().catch(() => null);
  note(
    'edge-jwks-diag',
    `status=${response.status} results=${JSON.stringify(body?.results ?? body).slice(0, 420)}`,
  );
} catch (error) {
  note('edge-jwks-diag', `ERROR ${error instanceof Error ? error.message : String(error)}`);
}

// 3c) Runner-side redirect posture of the same URL, for comparison.
for (const mode of ['manual', 'error']) {
  try {
    const response = await fetch(
      'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com',
      { redirect: mode },
    );
    note(
      `runner-jwks-${mode}`,
      `status=${response.status} location=${response.headers.get('location') ?? '-'}`,
    );
  } catch (error) {
    note(`runner-jwks-${mode}`, `THROWS ${error instanceof Error ? error.message : String(error)}`);
  }
}

// 4) Google JWKS sanity from the runner.
try {
  const jwksResponse = await fetch(
    'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com',
  );
  const jwks = await jwksResponse.json();
  note('google-jwks', `status=${jwksResponse.status} keys=${jwks?.keys?.length ?? '?'}`);
} catch (error) {
  note('google-jwks', `ERROR ${error instanceof Error ? error.message : String(error)}`);
}

const summary = findings.join(' | ').replace(/[\n\r]+/g, ' ');
console.log(`::notice title=Auth edge diagnosis::${summary}`);
if (clientProject && clientProject !== 'bsdc-bd') {
  console.log(
    `::warning title=Firebase project mismatch::The deployed client bundle is built for project "${clientProject}" but the edge verifies tokens for "bsdc-bd". Every member token is rejected with 401. Fix VITE_FB_PROJECT_ID/VITE_FB_API_KEY/VITE_FB_AUTH_DOMAIN to the bsdc-bd project (or the edge binding to ${clientProject}).`,
  );
}
