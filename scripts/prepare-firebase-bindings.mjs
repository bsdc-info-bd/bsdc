#!/usr/bin/env node
// Turns the deployment credential into server-only Pages bindings. Never print
// the JSON, parse errors, or key material; write outside the checkout with 0600.
import { createPrivateKey, generateKeyPairSync } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';

function validatedCredential(raw, expectedProject, project, secretName) {
  let credential;
  try {
    credential = JSON.parse(raw);
  } catch {
    throw new Error(`${secretName} must contain valid service-account JSON.`);
  }
  if (
    !credential ||
    credential.type !== 'service_account' ||
    credential.project_id !== project ||
    expectedProject !== credential.project_id
  ) {
    throw new Error(`The service account and Firebase project ID must both belong to ${project}.`);
  }
  if (
    typeof credential.client_email !== 'string' ||
    !credential.client_email.endsWith(`@${project}.iam.gserviceaccount.com`) ||
    typeof credential.private_key !== 'string'
  ) {
    throw new Error('The Firebase service account is missing its email or private key.');
  }
  try {
    const key = createPrivateKey(credential.private_key);
    if (key.asymmetricKeyType !== 'rsa') throw new Error('not RSA');
  } catch {
    throw new Error('The Firebase service account private key must be a valid RSA PEM key.');
  }
  return credential;
}

export function bindingsFromCredential(raw, expectedProject) {
  const credential = validatedCredential(
    raw,
    expectedProject,
    'bsdc-bd',
    'FIREBASE_SERVICE_ACCOUNT_BSDC_BD',
  );
  return {
    FB_PROJECT_ID: credential.project_id,
    FB_CLIENT_EMAIL: credential.client_email,
    FB_PRIVATE_KEY: credential.private_key,
  };
}

export function corporateBindingsFromCredential(raw, expectedProject) {
  const credential = validatedCredential(
    raw,
    expectedProject,
    'bsdc-second',
    'FIREBASE_SERVICE_ACCOUNT_BSDC_SECOND',
  );
  return {
    FB2_PROJECT_ID: credential.project_id,
    FB2_CLIENT_EMAIL: credential.client_email,
    FB2_PRIVATE_KEY: credential.private_key,
  };
}

function firstNonEmpty(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim() !== '') return value.trim();
  }
  return '';
}

/**
 * Optional runtime-only Pages Function bindings synced when present in CI.
 * Empty values are omitted so existing Cloudflare Pages secrets are never overwritten.
 */
export function runtimeServiceBindings(source = process.env) {
  const extra = {};
  const imgbbKey = firstNonEmpty(source.IMGBB_API_KEY, source.BSDC_IMGBB_API_KEY);
  if (imgbbKey !== '') extra.IMGBB_API_KEY = imgbbKey;

  const supabaseUrl = firstNonEmpty(source.SUPABASE_URL, source.VITE_SUPABASE_URL);
  if (supabaseUrl !== '') extra.SUPABASE_URL = supabaseUrl;

  const supabaseAnonKey = firstNonEmpty(
    source.SUPABASE_ANON_KEY,
    source.SUPABASE_PUBLISHABLE_KEY,
    source.VITE_SUPABASE_PUBLISHABLE_KEY,
  );
  if (supabaseAnonKey !== '') extra.SUPABASE_ANON_KEY = supabaseAnonKey;

  const flushSecret = firstNonEmpty(source.PUSH_FLUSH_SECRET);
  if (flushSecret.length >= 32) extra.PUSH_FLUSH_SECRET = flushSecret;

  const pushWorkerUrl = firstNonEmpty(source.PUSH_WORKER_URL);
  if (pushWorkerUrl.startsWith('https://')) extra.PUSH_WORKER_URL = pushWorkerUrl;

  const pushPublicKey = firstNonEmpty(
    source.PUSH_VAPID_PUBLIC_KEY,
    source.VITE_PUSH_VAPID_PUBLIC_KEY,
  );
  if (pushPublicKey !== '') extra.PUSH_VAPID_PUBLIC_KEY = pushPublicKey;

  const pushPrivateKey = firstNonEmpty(source.PUSH_VAPID_PRIVATE_KEY);
  if (pushPrivateKey !== '') extra.PUSH_VAPID_PRIVATE_KEY = pushPrivateKey;

  const pushSubject = firstNonEmpty(source.PUSH_VAPID_SUBJECT);
  if (pushSubject !== '') extra.PUSH_VAPID_SUBJECT = pushSubject;

  const edgeIpSecret = firstNonEmpty(source.EDGE_IP_SIGNING_SECRET);
  if (edgeIpSecret.length >= 32) extra.EDGE_IP_SIGNING_SECRET = edgeIpSecret;

  return extra;
}

/**
 * Runtime bindings for the standalone `bsdc-push` Cloudflare Worker. Empty
 * values are omitted so existing Cloudflare Worker secrets are preserved.
 */
export function pushWorkerBindings(source = process.env) {
  const out = {};
  const supabaseUrl = firstNonEmpty(source.SUPABASE_URL, source.VITE_SUPABASE_URL);
  if (supabaseUrl !== '') out.SUPABASE_URL = supabaseUrl;

  const supabaseAnonKey = firstNonEmpty(
    source.SUPABASE_ANON_KEY,
    source.SUPABASE_PUBLISHABLE_KEY,
    source.VITE_SUPABASE_PUBLISHABLE_KEY,
  );
  if (supabaseAnonKey !== '') out.SUPABASE_ANON_KEY = supabaseAnonKey;

  const flushSecret = firstNonEmpty(source.PUSH_FLUSH_SECRET);
  if (flushSecret.length >= 32) out.PUSH_FLUSH_SECRET = flushSecret;

  // Shared bearer for the notification mesh (hub <-> transports <-> digest <->
  // mail <-> msg <-> load shards). Optional: when absent every Worker falls back
  // to PUSH_FLUSH_SECRET, which all eight receive, so the mesh is authenticated
  // without a second GitHub secret.
  const internalSecret = firstNonEmpty(source.PUSH_INTERNAL_SECRET);
  if (internalSecret.length >= 32) out.PUSH_INTERNAL_SECRET = internalSecret;

  const pushPublicKey = firstNonEmpty(
    source.PUSH_VAPID_PUBLIC_KEY,
    source.VITE_PUSH_VAPID_PUBLIC_KEY,
  );
  if (pushPublicKey !== '') out.PUSH_VAPID_PUBLIC_KEY = pushPublicKey;

  const pushPrivateKey = firstNonEmpty(source.PUSH_VAPID_PRIVATE_KEY);
  if (pushPrivateKey !== '') out.PUSH_VAPID_PRIVATE_KEY = pushPrivateKey;

  const pushSubject = firstNonEmpty(source.PUSH_VAPID_SUBJECT);
  if (pushSubject !== '') out.PUSH_VAPID_SUBJECT = pushSubject;

  const rawServiceAccount = firstNonEmpty(source.FIREBASE_SERVICE_ACCOUNT_BSDC_BD);
  if (rawServiceAccount !== '') {
    const fb = bindingsFromCredential(
      rawServiceAccount,
      firstNonEmpty(source.VITE_FB_PROJECT_ID, source.FB_PROJECT_ID, 'bsdc-bd'),
    );
    Object.assign(out, fb);
  } else {
    const projectId = firstNonEmpty(source.FB_PROJECT_ID, source.VITE_FB_PROJECT_ID);
    const clientEmail = firstNonEmpty(source.FB_CLIENT_EMAIL);
    const rawPrivateKey = typeof source.FB_PRIVATE_KEY === 'string' ? source.FB_PRIVATE_KEY : '';
    const privateKey = rawPrivateKey.trim() !== '' ? rawPrivateKey.replace(/\\n/g, '\n') : '';
    if (projectId !== '' && clientEmail !== '' && privateKey !== '') {
      const normalized = JSON.stringify({
        type: 'service_account',
        project_id: projectId,
        client_email: clientEmail,
        private_key: privateKey,
      });
      Object.assign(out, bindingsFromCredential(normalized, projectId));
    }
  }
  return out;
}

/**
 * Splits the hub's prepared bindings into the Workers of the notification
 * mesh.
 *
 * The hub is `bsdc-push`; its siblings are `bsdc-push-web` (RFC 8291 Web
 * Push), `bsdc-push-fcm` (FCM HTTP v1), `bsdc-push-digest` (member digests),
 * `bsdc-push-mail` (digest wording), `bsdc-push-msg` (the messenger pipeline)
 * and the consistent-hash load shards `bsdc-push-load-1` … `bsdc-push-load-4`
 * (the live roster is whichever shards the hub has bound, 0234). Each gets
 * only the secrets it needs:
 *
 *   hub      everything, exactly as the single Worker had
 *   web      the database and VAPID material
 *   fcm      the database and Firebase service-account material
 *   digest   the database, the mesh bearer, and the transport material for the
 *            single-Worker fallback (no bindings configured)
 *   mail     the mesh bearer only — it reads no database and sends no push
 *   msg      the database and BOTH transports: a message goes out immediately
 *            on Web Push and on FCM, never digested
 *   load-1   the database and both transports: it runs the non-messenger
 *   load-2   instant pass for its slot of the uid space
 *   load-3   (`hash(uid) % rosterSize`, roster = bound shards)
 *   load-4
 *
 * `PUSH_INTERNAL_SECRET` and `PUSH_FLUSH_SECRET` both travel to every Worker:
 * whichever one a sibling signs with, the receiver accepts.
 */
export function splitPushMeshBindings(hubBindings) {
  const source = hubBindings ?? {};
  const pick = (keys) => {
    const out = {};
    for (const key of keys) {
      if (typeof source[key] === 'string' && source[key].trim() !== '') {
        out[key] = source[key];
      }
    }
    return out;
  };
  const database = ['SUPABASE_URL', 'SUPABASE_ANON_KEY'];
  const meshBearer = ['PUSH_INTERNAL_SECRET', 'PUSH_FLUSH_SECRET'];
  const vapid = ['PUSH_VAPID_PUBLIC_KEY', 'PUSH_VAPID_PRIVATE_KEY', 'PUSH_VAPID_SUBJECT'];
  const firebase = ['FB_PROJECT_ID', 'FB_CLIENT_EMAIL', 'FB_PRIVATE_KEY'];
  const bothTransports = [...vapid, ...firebase];
  return {
    hub: pick([...database, ...meshBearer, ...vapid, ...firebase]),
    web: pick([...database, ...meshBearer, ...vapid]),
    fcm: pick([...database, ...meshBearer, ...firebase]),
    digest: pick([...database, ...meshBearer, ...vapid, ...firebase]),
    mail: pick([...meshBearer]),
    msg: pick([...database, ...meshBearer, ...bothTransports]),
    'load-1': pick([...database, ...meshBearer, ...bothTransports]),
    'load-2': pick([...database, ...meshBearer, ...bothTransports]),
    'load-3': pick([...database, ...meshBearer, ...bothTransports]),
    'load-4': pick([...database, ...meshBearer, ...bothTransports]),
  };
}

/** The Worker names, in deployment order: targets first, the hub last. */
export const PUSH_MESH_DEPLOY_ORDER = [
  ['mail', 'bsdc-push-mail'],
  ['web', 'bsdc-push-web'],
  ['fcm', 'bsdc-push-fcm'],
  ['digest', 'bsdc-push-digest'],
  ['msg', 'bsdc-push-msg'],
  ['load-1', 'bsdc-push-load-1'],
  ['load-2', 'bsdc-push-load-2'],
  ['load-3', 'bsdc-push-load-3'],
  ['load-4', 'bsdc-push-load-4'],
  ['hub', 'bsdc-push'],
];

if (process.argv.includes('--self-test')) {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const fixture = {
    type: 'service_account',
    project_id: 'bsdc-bd',
    client_email: 'test@bsdc-bd.iam.gserviceaccount.com',
    private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
  };
  const valid = JSON.stringify(fixture);
  const bindings = bindingsFromCredential(valid, 'bsdc-bd');
  assert.deepEqual(Object.keys(bindings).sort(), [
    'FB_CLIENT_EMAIL',
    'FB_PRIVATE_KEY',
    'FB_PROJECT_ID',
  ]);
  assert.equal(bindings.FB_PRIVATE_KEY, fixture.private_key);
  assert.throws(() => bindingsFromCredential('', 'bsdc-bd'));
  assert.throws(() => bindingsFromCredential('null', 'bsdc-bd'));
  assert.throws(() => bindingsFromCredential(valid, 'wrong-project'));
  assert.throws(() =>
    bindingsFromCredential(JSON.stringify({ ...fixture, type: 'authorized_user' }), 'bsdc-bd'),
  );
  assert.throws(() =>
    bindingsFromCredential(
      JSON.stringify({ ...fixture, client_email: 'wrong@example.com' }),
      'bsdc-bd',
    ),
  );
  assert.throws(() =>
    bindingsFromCredential(JSON.stringify({ ...fixture, private_key: 'not-a-key' }), 'bsdc-bd'),
  );
  const corporate = {
    ...fixture,
    project_id: 'bsdc-second',
    client_email: 'test@bsdc-second.iam.gserviceaccount.com',
  };
  const corporateValid = JSON.stringify(corporate);
  const corporateBindings = corporateBindingsFromCredential(corporateValid, 'bsdc-second');
  assert.deepEqual(Object.keys(corporateBindings).sort(), [
    'FB2_CLIENT_EMAIL',
    'FB2_PRIVATE_KEY',
    'FB2_PROJECT_ID',
  ]);
  assert.equal(corporateBindings.FB2_PRIVATE_KEY, fixture.private_key);
  assert.throws(() => corporateBindingsFromCredential('', 'bsdc-second'));
  assert.throws(() => corporateBindingsFromCredential(valid, 'bsdc-second'));
  assert.throws(() => corporateBindingsFromCredential(corporateValid, 'bsdc-bd'));
  assert.throws(() =>
    corporateBindingsFromCredential(
      JSON.stringify({ ...corporate, client_email: 'wrong@example.com' }),
      'bsdc-second',
    ),
  );
  assert.throws(() =>
    corporateBindingsFromCredential(
      JSON.stringify({ ...corporate, private_key: 'not-a-key' }),
      'bsdc-second',
    ),
  );
  assert.deepEqual(runtimeServiceBindings({}), {});
  assert.deepEqual(
    runtimeServiceBindings({
      IMGBB_API_KEY: 'imgbb-secret',
      VITE_SUPABASE_URL: 'https://example.supabase.co',
      VITE_SUPABASE_PUBLISHABLE_KEY: 'pub-key',
      PUSH_FLUSH_SECRET: 'short',
      EDGE_IP_SIGNING_SECRET: 'too-short',
      PUSH_WORKER_URL: 'https://push.api.bsdc.info.bd',
    }),
    {
      IMGBB_API_KEY: 'imgbb-secret',
      SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_ANON_KEY: 'pub-key',
      PUSH_WORKER_URL: 'https://push.api.bsdc.info.bd',
    },
  );
  const validEdgeSecret = 'e'.repeat(48);
  assert.deepEqual(
    runtimeServiceBindings({ EDGE_IP_SIGNING_SECRET: validEdgeSecret }),
    { EDGE_IP_SIGNING_SECRET: validEdgeSecret },
  );
  assert.deepEqual(pushWorkerBindings({}), {});
  assert.deepEqual(
    pushWorkerBindings({
      VITE_SUPABASE_URL: 'https://example.supabase.co',
      VITE_SUPABASE_PUBLISHABLE_KEY: 'pub-key',
      FIREBASE_SERVICE_ACCOUNT_BSDC_BD: valid,
    }),
    {
      SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_ANON_KEY: 'pub-key',
      FB_PROJECT_ID: fixture.project_id,
      FB_CLIENT_EMAIL: fixture.client_email,
      FB_PRIVATE_KEY: fixture.private_key,
    },
  );
  assert.deepEqual(
    pushWorkerBindings({
      SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_ANON_KEY: 'anon-key',
      FB_PROJECT_ID: fixture.project_id,
      FB_CLIENT_EMAIL: fixture.client_email,
      FB_PRIVATE_KEY: fixture.private_key,
    }),
    {
      SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_ANON_KEY: 'anon-key',
      FB_PROJECT_ID: fixture.project_id,
      FB_CLIENT_EMAIL: fixture.client_email,
      FB_PRIVATE_KEY: fixture.private_key,
    },
  );
  const internalSecret = 'i'.repeat(48);
  const withMesh = pushWorkerBindings({
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_ANON_KEY: 'anon-key',
    PUSH_FLUSH_SECRET: 'f'.repeat(48),
    PUSH_INTERNAL_SECRET: internalSecret,
    PUSH_VAPID_PUBLIC_KEY: 'v'.repeat(90),
    PUSH_VAPID_PRIVATE_KEY: 'k'.repeat(180),
    PUSH_VAPID_SUBJECT: 'admin@bsdc.info.bd',
    FIREBASE_SERVICE_ACCOUNT_BSDC_BD: valid,
  });
  assert.equal(withMesh.PUSH_INTERNAL_SECRET, internalSecret);
  const split = splitPushMeshBindings(withMesh);
  assert.deepEqual(Object.keys(split.mail).sort(), ['PUSH_FLUSH_SECRET', 'PUSH_INTERNAL_SECRET']);
  assert.ok(!('SUPABASE_URL' in split.mail) && !('FB_PRIVATE_KEY' in split.mail));
  assert.deepEqual(Object.keys(split.web).sort(), [
    'PUSH_FLUSH_SECRET',
    'PUSH_INTERNAL_SECRET',
    'PUSH_VAPID_PRIVATE_KEY',
    'PUSH_VAPID_PUBLIC_KEY',
    'PUSH_VAPID_SUBJECT',
    'SUPABASE_ANON_KEY',
    'SUPABASE_URL',
  ]);
  assert.ok(!('FB_PRIVATE_KEY' in split.web));
  assert.ok('FB_PRIVATE_KEY' in split.fcm && !('PUSH_VAPID_PRIVATE_KEY' in split.fcm));
  assert.ok('FB_PRIVATE_KEY' in split.digest && 'PUSH_VAPID_PRIVATE_KEY' in split.digest);
  assert.deepEqual(split.hub, withMesh);
  assert.deepEqual(Object.keys(splitPushMeshBindings({}).mail), []);
  assert.deepEqual(
    PUSH_MESH_DEPLOY_ORDER.map(([role]) => role),
    ['mail', 'web', 'fcm', 'digest', 'msg', 'load-1', 'load-2', 'load-3', 'load-4', 'hub'],
  );
  // The messenger pipeline and every load shard carry both transports and the
  // database, and no other sibling does.
  for (const role of ['msg', 'load-1', 'load-2', 'load-3', 'load-4']) {
    const scope = split[role];
    assert.ok('SUPABASE_URL' in scope && 'SUPABASE_ANON_KEY' in scope, `${role} database`);
    assert.ok('PUSH_VAPID_PRIVATE_KEY' in scope, `${role} vapid`);
    assert.ok('FB_PRIVATE_KEY' in scope, `${role} firebase`);
    assert.ok('PUSH_INTERNAL_SECRET' in scope && 'PUSH_FLUSH_SECRET' in scope, `${role} bearer`);
    assert.ok(!('FB_CLIENT_EMAIL' in split.mail));
  }
  assert.deepEqual(split.msg, split['load-1']);
  assert.deepEqual(split['load-2'], split['load-1']);
  assert.deepEqual(split['load-3'], split['load-1']);
  assert.deepEqual(split['load-4'], split['load-1']);
  console.log('40 Firebase, runtime and mesh binding checks passed. No credentials printed.');
} else if (process.argv.includes('--push-mesh-split')) {
  try {
    const index = process.argv.indexOf('--push-mesh-split');
    const hubPath = process.argv[index + 1];
    const outDir = process.argv[index + 2];
    if (!hubPath || !outDir) {
      throw new Error('Usage: --push-mesh-split <hub-bindings.json> <output-dir>');
    }
    const hub = JSON.parse(readFileSync(hubPath, 'utf8'));
    const split = splitPushMeshBindings(hub);
    mkdirSync(outDir, { recursive: true, mode: 0o700 });
    let written = 0;
    for (const [role, workerName] of PUSH_MESH_DEPLOY_ORDER) {
      const file = join(outDir, `${workerName}-bindings.json`);
      writeFileSync(file, JSON.stringify(split[role] ?? {}), { mode: 0o600, flag: 'w' });
      chmodSync(file, 0o600);
      written += 1;
    }
    console.log(`Prepared ${written} mesh Worker binding files from the hub bindings.`);
  } catch (error) {
    console.error(`::error::${error.message}`);
    process.exitCode = 1;
  }
} else if (process.argv.includes('--push-worker')) {
  try {
    const output = process.argv.slice(2).find((arg) => !arg.startsWith('--'));
    if (!output) throw new Error('A temporary output path is required.');
    const bindings = pushWorkerBindings(process.env);
    writeFileSync(output, JSON.stringify(bindings), { mode: 0o600, flag: 'wx' });
    console.log(`Prepared ${Object.keys(bindings).length} non-empty push-worker binding(s).`);
  } catch (error) {
    console.error(`::error::${error.message}`);
    process.exitCode = 1;
  }
} else {
  try {
    const output = process.argv[2];
    if (!output) throw new Error('A temporary output path is required.');
    const bindings = bindingsFromCredential(
      process.env.FIREBASE_SERVICE_ACCOUNT_BSDC_BD ?? '',
      process.env.VITE_FB_PROJECT_ID ?? '',
    );
    const corporate = process.env.FIREBASE_SERVICE_ACCOUNT_BSDC_SECOND ?? '';
    if (corporate.trim() !== '') {
      Object.assign(
        bindings,
        corporateBindingsFromCredential(corporate, process.env.VITE_FB2_PROJECT_ID ?? ''),
      );
    } else {
      // Cloudflare may already have these secrets. Bulk upload does not erase
      // other bindings; the post-deploy readiness check verifies their presence.
      console.log(
        'Corporate credential not supplied; checking existing Pages bindings after deployment.',
      );
    }
    Object.assign(bindings, runtimeServiceBindings(process.env));
    writeFileSync(output, JSON.stringify(bindings), { mode: 0o600, flag: 'wx' });
    console.log('Validated server-only Firebase bindings written to temporary storage.');
  } catch (error) {
    // File-system errors may contain a path but never include the file content.
    console.error(`::error::${error.message}`);
    process.exitCode = 1;
  }
}
