#!/usr/bin/env node
/**
 * Make sure a D1 database exists, and tell the caller its id.
 *
 * A D1 `database_id` cannot be written down before the database is created — it is
 * assigned by Cloudflare — so the id cannot live in `wrangler.toml` until something
 * has run `wrangler d1 create` once. The repository used to carry an all-zero
 * placeholder and refuse to deploy, which left every new account with a Worker that
 * could not be deployed until somebody did an undocumented manual step.
 *
 * This does the step. In order:
 *
 *   1. **An explicit id wins.** `$D1_DATABASE_ID` (the `D1_TRACKING_DATABASE_ID`
 *      Actions secret, once an operator has pinned one) is used as-is and nothing
 *      is created or listed. A rotation or a deliberate rebuild is then a secret
 *      change, not a code change.
 *   2. **Otherwise the database is looked up by name.** Re-running a deploy must not
 *      fail because the database already exists, and must not create a second one
 *      with a suffixed name.
 *   3. **Otherwise it is created.** One database, named in `wrangler.toml`.
 *
 *   node undal/scripts/ensure-d1.mjs --name undal-tracking [--location apac]
 *
 * Writes `database-id=<uuid>` to `$GITHUB_OUTPUT` when that variable is set, and
 * always prints the id on stdout, so the workflow and a human get the same answer.
 *
 * Nothing here is secret: an account id is in every dashboard URL and a D1 id is a
 * public identifier. The token is read from the environment and never printed.
 */

import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';

const API = 'https://api.cloudflare.com/client/v4';

/** Exit with a message a reviewer can act on, not a stack trace. */
function fail(title, detail) {
  console.error(`::error title=${title}::${detail}`);
  process.exit(1);
}

function arg(name, fallback = undefined) {
  const i = process.argv.indexOf(`--${name}`);
  if (i !== -1 && process.argv[i + 1]) return process.argv[i + 1];
  const inline = process.argv.find((a) => a.startsWith(`--${name}=`));
  if (inline) return inline.slice(name.length + 3);
  return fallback;
}

const token = (process.env.CLOUDFLARE_WORKERS_API_TOKEN || process.env.CLOUDFLARE_API_TOKEN || '').trim();
const account = (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
const name = arg('name');
const location = arg('location');
const writeConfig = arg('write-config');
// A pin covers one database, so it is passed explicitly rather than through a single
// environment variable that would wrongly apply to every D1 binding in the tree.
const pin = (arg('pin') || '').trim();
const explicitId = pin || (process.env.D1_DATABASE_ID || '').trim();

if (!name) fail('No database name', 'pass --name, e.g. --name undal-tracking');

/* -------------------------------------------------------------------------- */
/* An operator-pinned id short-circuits everything.                            */
/* -------------------------------------------------------------------------- */

const validId = (value) => /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value) &&
  value !== '00000000-0000-0000-0000-000000000000';

if (explicitId) {
  if (!validId(explicitId)) fail('Invalid D1 pin', 'Set a real D1 database UUID, or remove the pin to resolve by name.');
  console.log(`d1: using the pinned database id for ${name} (${pin ? '--pin' : 'D1_DATABASE_ID'})`);
  emit(explicitId, 'pinned');
  process.exit(0);
}

if (!token) {
  fail(
    'No Cloudflare token',
    'neither CLOUDFLARE_WORKERS_API_TOKEN nor CLOUDFLARE_API_TOKEN is set, so the ' +
      `${name} database cannot be looked up or created.`,
  );
}
if (!account) fail('No Cloudflare account', 'CLOUDFLARE_ACCOUNT_ID is not set.');

/* -------------------------------------------------------------------------- */
/* Look up, then create.                                                       */
/* -------------------------------------------------------------------------- */

async function call(method, path, body) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  let json = {};
  try {
    json = await res.json();
  } catch {
    // A non-JSON body is reported below with the status, which is the useful part.
  }

  if (res.status === 401 || res.status === 403) {
    fail(
      'Token cannot manage D1',
      `Cloudflare answered ${res.status} for ${method} ${path}. Grant this token ` +
        'D1:Edit on the account — a Pages-only token deploys Pages but not D1.',
    );
  }
  if (!res.ok || json.success === false) {
    const detail = (json.errors || []).map((e) => `${e.code}: ${e.message}`).join('; ');
    fail('D1 request failed', `${method} ${path} returned ${res.status}. ${detail}`);
  }
  return json.result;
}

const listed = await call('GET', `/accounts/${account}/d1/database`);
const existing = (listed || []).find((db) => db.name === name);

let id;
let source;
if (existing) {
  id = existing.uuid;
  source = 'found';
  console.log(`d1: ${name} already exists (created ${existing.created_at ?? 'earlier'})`);
} else {
  console.log(`d1: ${name} does not exist; creating it${location ? ` in ${location}` : ''}`);
  const created = await call(
    'POST',
    `/accounts/${account}/d1/database`,
    location ? { name, primary_location_hint: location } : { name },
  );
  id = created.uuid;
  source = 'created';
}

if (!validId(id || '')) {
  fail('D1 returned no id', `Cloudflare accepted the request for ${name} but returned no uuid.`);
}

emit(id, source);

function emit(uuid, how) {
  console.log(`d1: ${name} id ${uuid} (${how})`);

  // Rewrite the binding in place when asked. The id belongs to an account, so the
  // repository cannot commit one that is true everywhere; the deploy writes the id
  // it discovered into the config it checked out, and the file is identical on every
  // run after the first.
  if (writeConfig) {
    const text = readFileSync(writeConfig, 'utf8');
    const pattern = /^database_id\s*=.*$/m;
    if (!pattern.test(text)) {
      fail('Config has no database_id', `${writeConfig} has no database_id line to set.`);
    }
    const updated = text.replace(pattern, `database_id = "${uuid}"`);
    if (updated !== text) writeFileSync(writeConfig, updated);
    console.log(`d1: ${writeConfig} database_id set (${updated === text ? 'unchanged' : 'updated'})`);
  }
  if (process.env.GITHUB_OUTPUT) {
    // A multi-line-safe append; the id is a single token so the heredoc is belt
    // and braces, but it also stops an id containing a newline from splitting.
    appendFileSync(process.env.GITHUB_OUTPUT, `database-id=${uuid}\ndatabase-source=${how}\n`);
  }
  if (process.env.UNDAL_D1_OUT) writeFileSync(process.env.UNDAL_D1_OUT, `${uuid}\n`);
}
