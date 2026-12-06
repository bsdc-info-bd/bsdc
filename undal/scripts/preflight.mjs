#!/usr/bin/env node
/**
 * Before a deploy, does this tree have everything the deploy will need?
 *
 * `undal-deploy.yml` refuses to publish without the Firebase project and API key, and its
 * "App Links are publishable" step refuses a bad `assetlinks.json`. Both are correct and
 * both happen *after* a build. This runs the same checks against the environment and the
 * built output, so the failure is one line on a laptop instead of six minutes of CI, and
 * so the answer to "is production configured?" is a command rather than a rumour.
 *
 * Three severities, and the distinction is the point:
 *
 *   * **fatal** — the release cannot work. Sign-in with no Firebase project, a Worker with
 *     no Supabase URL, a Pages deploy with no token.
 *   * **degraded** — a real feature is missing but the storefront is up. App Link
 *     fingerprints, the tile URL, the Apple team id. A deploy proceeds and says so.
 *   * **ok** — present, and not echoed. A preflight that prints secrets is a preflight
 *     nobody runs in a shared terminal.
 *
 *   node scripts/preflight.mjs               # human output, exit 1 on a fatal
 *   node scripts/preflight.mjs --json
 *   node scripts/preflight.mjs --env-file .env.production
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');

/** @typedef {'fatal'|'degraded'|'ok'} Severity */
/** @typedef {{ name: string, severity: Severity, detail: string }} Check */

/**
 * The manifest of everything a deploy reads.
 *
 * `shape` is a regular expression the value must match — not to validate a secret, but to
 * catch the failure that actually happens: a secret pasted with a trailing newline, or an
 * env var set to the literal string `undefined` by a workflow that referenced the wrong
 * context.
 */
export const REQUIRED = [
  { name: 'SUPABASE_URL', severity: 'fatal', shape: /^https:\/\/[a-z0-9-]+\.supabase\.co$/, why: 'every Worker reads the database through it' },
  { name: 'SUPABASE_ANON_KEY', severity: 'fatal', shape: /^ey[A-Za-z0-9._-]{20,}$/, why: 'clients authenticate with it' },
  { name: 'FIREBASE_PROJECT_ID', severity: 'fatal', shape: /^[a-z0-9-]{4,30}$/, why: 'sign-in cannot work without it' },
  { name: 'FIREBASE_API_KEY', severity: 'fatal', shape: /^AIza[A-Za-z0-9_-]{30,}$/, why: 'the web sign-in form calls it' },
  { name: 'CLOUDFLARE_API_TOKEN', severity: 'fatal', shape: /^[A-Za-z0-9_-]{30,}$/, why: 'nothing deploys without it' },
  { name: 'CLOUDFLARE_ACCOUNT_ID', severity: 'fatal', shape: /^[a-f0-9]{32}$/, why: 'the API needs the account, not just the token' },
  { name: 'UNDAL_INTERNAL_SECRET', severity: 'fatal', shape: /^.{32,}$/, why: 'every service-to-service call is a 403 without it' },
  { name: 'UNDAL_PUBLIC_DOMAIN', severity: 'degraded', shape: /^[a-z0-9.-]+\.[a-z]{2,}$/, why: 'the site falls back to the free pages.dev host' },
  { name: 'UNDAL_ANDROID_SHA256', severity: 'degraded', shape: /^[0-9A-F:]{95}$/m, why: 'App Links verify on no install' },
  { name: 'UNDAL_APPLE_TEAM_ID', severity: 'degraded', shape: /^[A-Z0-9]{10}$/, why: 'iOS universal links do not verify' },
  { name: 'UNDAL_TILE_URL', severity: 'degraded', shape: /^https:\/\//, why: 'the command map draws on a plain surface' },
];

/**
 * Values that look set and are not.
 *
 * `undefined`, `null`, and the empty string are what a workflow writes when it references a
 * secret that does not exist — and `if [ -n "$X" ]` passes for the first two.
 */
const NOT_A_VALUE = new Set(['undefined', 'null', 'None', 'UNSET', 'changeme', 'placeholder']);

/**
 * @param {Record<string, string|undefined>} env
 * @param {typeof REQUIRED} [manifest]
 * @returns {Check[]}
 */
export function inspect(env, manifest = REQUIRED) {
  /** @type {Check[]} */
  const checks = [];

  for (const entry of manifest) {
    const raw = env[entry.name];
    const value = typeof raw === 'string' ? raw.trim() : '';

    if (value === '') {
      checks.push({
        name: entry.name,
        severity: /** @type {Severity} */ (entry.severity),
        detail: `not set — ${entry.why}`,
      });
      continue;
    }
    if (NOT_A_VALUE.has(value)) {
      checks.push({
        name: entry.name,
        severity: /** @type {Severity} */ (entry.severity),
        detail: `is the literal "${value}" — a workflow referenced a secret that does not exist`,
      });
      continue;
    }
    if (!entry.shape.test(value)) {
      checks.push({
        name: entry.name,
        severity: 'fatal',
        detail: `has the wrong shape (${value.length} chars) — ${entry.why}`,
      });
      continue;
    }
    // Never the value: a preflight is run in shared terminals and pasted into issues.
    checks.push({ name: entry.name, severity: 'ok', detail: `set (${value.length} chars)` });
  }

  return checks;
}

/**
 * The built output a Pages deploy will actually publish.
 *
 * @param {string} [dist]
 * @returns {Check[]}
 */
export function inspectBuild(dist = join(ROOT, 'apps', 'site', 'dist')) {
  /** @type {Check[]} */
  const checks = [];

  if (!existsSync(dist)) {
    checks.push({ name: 'site dist', severity: 'fatal', detail: `${dist} does not exist; run npm run build` });
    return checks;
  }

  for (const file of ['index.html', 'en/index.html', 'robots.txt', 'sitemap.xml', '_headers']) {
    checks.push(
      existsSync(join(dist, file))
        ? { name: file, severity: 'ok', detail: 'present' }
        : { name: file, severity: 'fatal', detail: 'missing from the build' },
    );
  }

  const links = join(dist, '.well-known', 'assetlinks.json');
  if (!existsSync(links)) {
    checks.push({ name: 'assetlinks.json', severity: 'fatal', detail: 'missing; Android verifies nothing' });
  } else {
    /** @type {any} */
    let parsed = null;
    try {
      parsed = JSON.parse(readFileSync(links, 'utf8'));
    } catch {
      checks.push({ name: 'assetlinks.json', severity: 'fatal', detail: 'is not JSON; Android ignores it' });
    }
    if (parsed !== null) {
      const statements = Array.isArray(parsed) ? parsed : [];
      const fingerprints = statements.flatMap((entry) => entry?.target?.sha256_cert_fingerprints ?? []);
      checks.push(
        fingerprints.length >= 2
          ? { name: 'assetlinks fingerprints', severity: 'ok', detail: `${fingerprints.length} present` }
          : {
              name: 'assetlinks fingerprints',
              severity: 'degraded',
              detail:
                `${fingerprints.length} present; two are required — the upload key and Play ` +
                'App Signing’s, or a store install does not verify',
            },
      );
    }
  }

  const headers = join(dist, '_headers');
  if (existsSync(headers)) {
    const text = readFileSync(headers, 'utf8');
    checks.push(
      text.includes('apple-app-site-association')
        ? { name: '_headers well-known rule', severity: 'ok', detail: 'serves the association as JSON' }
        : {
            name: '_headers well-known rule',
            severity: 'degraded',
            detail: 'no rule for apple-app-site-association; iOS reads it as octet-stream and refuses it',
          },
    );
  }

  return checks;
}

/**
 * @param {Check[]} checks
 * @returns {{ fatal: Check[], degraded: Check[], ok: Check[] }}
 */
export function summarise(checks) {
  return {
    fatal: checks.filter((check) => check.severity === 'fatal'),
    degraded: checks.filter((check) => check.severity === 'degraded'),
    ok: checks.filter((check) => check.severity === 'ok'),
  };
}

if (process.argv[1]?.endsWith('preflight.mjs')) {
  const envIndex = process.argv.indexOf('--env-file');
  let env = /** @type {Record<string, string|undefined>} */ ({ ...process.env });

  if (envIndex !== -1) {
    const file = process.argv[envIndex + 1] ?? '';
    if (!existsSync(file)) {
      console.error(`✗ ${file} does not exist`);
      process.exit(1);
    }
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line);
      if (match?.[1] !== undefined) {
        env[match[1]] = (match[2] ?? '').replace(/^["']|["']$/g, '');
      }
    }
  }

  const checks = [...inspect(env), ...inspectBuild()];
  const { fatal, degraded, ok } = summarise(checks);

  if (process.argv.includes('--json')) {
    console.log(JSON.stringify({ checks, fatal: fatal.length, degraded: degraded.length }, null, 2));
  }

  /**
   * @param {Severity} severity
   * @returns {string}
   */
  const mark = (severity) => (severity === 'ok' ? '✓' : severity === 'degraded' ? '!' : '✗');
  for (const check of [...fatal, ...degraded, ...ok]) {
    console.log(`${mark(check.severity)} ${check.name}: ${check.detail}`);
  }

  if (fatal.length > 0) {
    console.error(`\n✗ ${fatal.length} fatal, ${degraded.length} degraded, ${ok.length} ok — do not deploy`);
    process.exit(1);
  }
  console.log(
    `\n✓ ${ok.length} ok, ${degraded.length} degraded — deployable` +
      (degraded.length > 0 ? ' (the degraded ones are listed above)' : ''),
  );
}
