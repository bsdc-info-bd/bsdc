#!/usr/bin/env node
/**
 * BSDC Bidirectional Web <-> Android Parity & Enterprise Drift Guard.
 *
 * Enforces the Iron Law of 100% bidirectional parity across `main-site/` and
 * `android-app/` (while keeping the standalone `undal/` platform isolated):
 *   - No client RPC may reference a missing SQL function in BSDC migrations.
 *   - No NEW Web-only or Android-only RPC drift may be introduced beyond the
 *     ratcheted `scripts/parity-baseline.json` (which shrinks to [] by R10).
 *   - All 16 BSDC JS packages keep pinned `package-lock.json` files.
 *   - No Java 21 file in `android-app/` contains illegal trailing commas `,)`.
 *   - Production Android code keeps `android.util.Log.*` calls at 0.
 *   - Edge Functions do not add new raw `request.json()` or timeout-free `fetch()`.
 *   - Shared vendor order-alarm WAV stays identical across Web & Android with no
 *     stray duplicate at the repository root.
 *
 * Usage:
 *   node scripts/check-parity.mjs                  # human-readable report
 *   node scripts/check-parity.mjs --check          # strict CI ratchet (exit 1 on drift)
 *   node scripts/check-parity.mjs --json           # machine-readable JSON output
 *   node scripts/check-parity.mjs --update-baseline
 *   node scripts/check-parity.mjs --check-undal=<git-base-ref>
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const baselinePath = join(root, 'scripts', 'parity-baseline.json');
const args = process.argv.slice(2);
const modeCheck = args.includes('--check');
const modeJson = args.includes('--json');
const modeUpdate = args.includes('--update-baseline');
const undalBaseArg = args.find((a) => a.startsWith('--check-undal='));

const SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  'build',
  '.gradle',
  '.git',
  'coverage',
  '.wrangler',
  'undal',
]);

function walk(dir, predicate, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full, predicate, out);
    } else if (predicate(full)) {
      out.push(full);
    }
  }
  return out;
}

function rel(filePath) {
  return relative(root, filePath).replace(/\\/g, '/');
}

function sha256File(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

function isBsdcMigration(fileName) {
  const m = fileName.match(/^(\d{4})_.*\.sql$/);
  if (!m) return false;
  const n = Number(m[1]);
  return n < 154 || n > 203;
}

/** 1. Collect all `public.<fn>(` definitions from BSDC migrations. */
function collectSqlPublicFunctions() {
  const migDir = join(root, 'supabase', 'migrations');
  const fns = new Set();
  const files = readdirSync(migDir).filter(isBsdcMigration).sort();
  for (const file of files) {
    const sql = readFileSync(join(migDir, file), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, ' ')
      .replace(/--.*$/gm, '');
    for (const m of sql.matchAll(
      /create\s+(?:or\s+replace\s+)?function\s+public\.([a-z0-9_]+)\s*\(/gi,
    )) {
      fns.add(m[1].toLowerCase());
    }
  }
  return { fns, migrationCount: files.length };
}

/** 2. Collect `main-site/src` client `.rpc('name')` invocations. */
function collectWebRpcs() {
  const found = new Set();
  const files = walk(
    join(root, 'main-site', 'src'),
    (p) => (p.endsWith('.ts') || p.endsWith('.tsx')) && !p.includes('.test.'),
  );
  for (const file of files) {
    const txt = readFileSync(file, 'utf8');
    for (const m of txt.matchAll(/\.rpc\s*(?:<[^>]*>)?\s*\(\s*['"]([a-z0-9_]+)['"]/g)) {
      found.add(m[1]);
    }
  }
  return found;
}

/** 3. Collect `android-app` RPC names invoked directly or via `RPC_NAME = "..."` constants. */
function collectAndroidRpcs(sqlFns) {
  const found = new Set();
  const files = walk(
    join(root, 'android-app'),
    (p) => p.endsWith('.kt') && !p.includes('/src/test/') && !p.includes('/src/androidTest/'),
  );
  for (const file of files) {
    const txt = readFileSync(file, 'utf8');
    for (const m of txt.matchAll(
      /rpc\w*\s*\((?:[^)]*?functionName\s*=\s*)?[\s\n]*"([a-z0-9_]+)"/gs,
    )) {
      found.add(m[1]);
    }
    for (const m of txt.matchAll(/\bRPC_NAME\s*=\s*"([a-z0-9_]+)"/g)) {
      if (sqlFns.has(m[1])) found.add(m[1]);
    }
  }
  return found;
}

/** 4. Strip Java comments & string/char literals before scanning for illegal `,)`. */
function stripJavaStringsAndComments(source) {
  let out = '';
  let i = 0;
  while (i < source.length) {
    const c = source[i];
    const n = source[i + 1];
    if (c === '/' && n === '/') {
      while (i < source.length && source[i] !== '\n') i += 1;
      continue;
    }
    if (c === '/' && n === '*') {
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) {
        if (source[i] === '\n') out += '\n';
        i += 1;
      }
      i += 2;
      continue;
    }
    if (c === '"' || c === "'") {
      const quote = c;
      // Handle Java text blocks `"""`
      if (quote === '"' && source[i + 1] === '"' && source[i + 2] === '"') {
        i += 3;
        while (
          i < source.length &&
          !(source[i] === '"' && source[i + 1] === '"' && source[i + 2] === '"')
        ) {
          if (source[i] === '\n') out += '\n';
          i += 1;
        }
        i += 3;
        out += '""';
        continue;
      }
      i += 1;
      while (i < source.length && source[i] !== quote) {
        if (source[i] === '\\') i += 1;
        i += 1;
      }
      i += 1;
      out += quote === '"' ? '""' : "''";
      continue;
    }
    out += c;
    i += 1;
  }
  return out;
}

function scanJavaTrailingCommas() {
  const hits = [];
  const files = walk(join(root, 'android-app'), (p) => p.endsWith('.java')).sort();
  for (const file of files) {
    const cleaned = stripJavaStringsAndComments(readFileSync(file, 'utf8'));
    for (const m of cleaned.matchAll(/,\s*\)/g)) {
      const line = cleaned.slice(0, m.index).split('\n').length;
      hits.push(`${rel(file)}:${line}`);
    }
  }
  return { fileCount: files.length, hits };
}

/** 5. Scan Android production sources for `Log.*` and `BackHandler`. */
function scanAndroidQuality() {
  const files = walk(
    join(root, 'android-app'),
    (p) =>
      (p.endsWith('.kt') || p.endsWith('.java')) &&
      !p.includes('/src/test/') &&
      !p.includes('/src/androidTest/'),
  ).sort();
  const logHits = [];
  const backHandlerFiles = [];
  const sharedPrefFiles = [];
  for (const file of files) {
    const txt = readFileSync(file, 'utf8');
    const r = rel(file);
    if (/\bBackHandler\s*[({]/.test(txt)) backHandlerFiles.push(r);
    // `BsdcSecurePrefs.kt` is the sole authorized Android Keystore AES-256-GCM vault wrapper.
    if (
      /getSharedPreferences\s*\(/.test(txt) &&
      !r.endsWith('/BsdcSecurePrefs.kt')
    ) {
      sharedPrefFiles.push(r);
    }
    const lines = txt.split('\n');
    lines.forEach((line, idx) => {
      if (/\bLog\.[vdiwef]\s*\(/.test(line)) {
        logHits.push(`${r}:${idx + 1}`);
      }
    });
  }
  return { logHits, backHandlerFiles, sharedPrefFiles };
}

/** 6. Scan BSDC JS packages for pinned `package-lock.json`. */
function scanLockfiles() {
  const pkgs = readdirSync(root)
    .filter((name) => name !== 'undal')
    .filter((name) => statSync(join(root, name)).isDirectory())
    .filter((name) => existsSync(join(root, name, 'package.json')))
    .sort();
  const missing = pkgs.filter((name) => {
    const lp = join(root, name, 'package-lock.json');
    return !existsSync(lp) || statSync(lp).size < 100;
  });
  return { total: pkgs.length, packages: pkgs, missing };
}

/** 7. Scan edge functions & push-worker for raw `request.json()` and timeout-free `fetch()`. */
function scanEdgeFunctions() {
  const files = [
    ...walk(join(root, 'main-site', 'functions'), (p) => p.endsWith('.ts') && !p.includes('.test.')),
    ...walk(join(root, 'vf-site', 'functions'), (p) => p.endsWith('.ts') && !p.includes('.test.')),
    ...walk(join(root, 'push-worker', 'src'), (p) => p.endsWith('.ts') && !p.includes('.test.')),
  ].sort();
  const rawRequestJson = [];
  const untimeoutedFetchFiles = [];
  for (const file of files) {
    const txt = readFileSync(file, 'utf8');
    if (/\brequest\.json\s*\(/.test(txt)) rawRequestJson.push(rel(file));
    // Exclude Cloudflare Worker `async fetch(request, env)` method declarations.
    const withoutHandlerDecl = txt.replace(/\basync\s+fetch\s*\(/g, 'async _handler(');
    const hasFetch = /\bfetch\s*\(/.test(withoutHandlerDecl);
    const hasSignal =
      /AbortController|AbortSignal\.timeout|\bsignal\s*:|\bfetchWithTimeout\s*\(/.test(txt);
    if (hasFetch && !hasSignal) untimeoutedFetchFiles.push(rel(file));
  }
  return { fileCount: files.length, rawRequestJson, untimeoutedFetchFiles };
}

/** 8. Verify shared vendor order-alarm WAV placement & SHA-256 identity. */
function checkOrderAlarmAudio() {
  const strayRoot = existsSync(join(root, 'assets_audio_bsdc_mk_order_alert_loop.wav'));
  const webPath = join(root, 'main-site', 'public', 'audio', 'bsdc-order-alert-loop.wav');
  const androidPath = join(
    root,
    'android-app',
    'core',
    'push',
    'src',
    'main',
    'res',
    'raw',
    'bsdc_order_alert_loop.wav',
  );
  const webExists = existsSync(webPath);
  const androidExists = existsSync(androidPath);
  const webHash = webExists ? sha256File(webPath) : null;
  const androidHash = androidExists ? sha256File(androidPath) : null;
  return {
    strayRoot,
    webExists,
    androidExists,
    hashesMatch: Boolean(webHash && androidHash && webHash === androidHash),
    sha256: webHash,
  };
}

/** 9. Optional git diff check verifying `undal/` isolation. */
function checkUndalIsolation(baseRef) {
  const out = execFileSync('git', ['diff', '--name-only', baseRef], {
    cwd: root,
    encoding: 'utf8',
  }).trim();
  const changed = out ? out.split('\n') : [];
  const violations = changed.filter(
    (p) =>
      p.startsWith('undal/') ||
      p.startsWith('docs/undal/') ||
      /^supabase\/migrations\/0(15[4-9]|1[6-9][0-9]|20[0-3])_/.test(p) ||
      /^\.github\/workflows\/undal-/.test(p),
  );
  return violations;
}

const { fns: sqlFns, migrationCount } = collectSqlPublicFunctions();
const webRpcs = collectWebRpcs();
const androidRpcs = collectAndroidRpcs(sqlFns);

const unknownWebRpcs = [...webRpcs].filter((r) => !sqlFns.has(r)).sort();
const unknownAndroidRpcs = [...androidRpcs].filter((r) => !sqlFns.has(r)).sort();
const webOnlyRpcs = [...webRpcs].filter((r) => !androidRpcs.has(r)).sort();
const androidOnlyRpcs = [...androidRpcs].filter((r) => !webRpcs.has(r)).sort();

const javaScan = scanJavaTrailingCommas();
const androidQuality = scanAndroidQuality();
const lockfiles = scanLockfiles();
const edgeScan = scanEdgeFunctions();
const audio = checkOrderAlarmAudio();
const undalViolations = undalBaseArg ? checkUndalIsolation(undalBaseArg.split('=')[1]) : [];

const snapshot = {
  version: 1,
  note: 'Ratcheted Web <-> Android parity & hardening baseline. Entries may only be removed as Responses 2-10 close gaps; adding new drift fails CI.',
  webOnlyRpcs,
  androidOnlyRpcs,
  rawRequestJsonFiles: edgeScan.rawRequestJson,
  untimeoutedFetchFiles: edgeScan.untimeoutedFetchFiles,
  unencryptedSharedPrefFiles: androidQuality.sharedPrefFiles,
  minBackHandlerFiles: androidQuality.backHandlerFiles.length,
};

if (modeUpdate) {
  writeFileSync(baselinePath, `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8');
  console.log(`Updated ${rel(baselinePath)}:`);
  console.log(
    `  webOnlyRpcs=${webOnlyRpcs.length}, androidOnlyRpcs=${androidOnlyRpcs.length}, rawRequestJson=${edgeScan.rawRequestJson.length}, untimeoutedFetch=${edgeScan.untimeoutedFetchFiles.length}, sharedPrefs=${androidQuality.sharedPrefFiles.length}, backHandlers=${androidQuality.backHandlerFiles.length}`,
  );
  process.exit(0);
}

const failures = [];
const improvements = [];

if (unknownWebRpcs.length > 0) {
  failures.push(`Unknown Web RPC(s) not found in BSDC SQL: ${unknownWebRpcs.join(', ')}`);
}
if (unknownAndroidRpcs.length > 0) {
  failures.push(`Unknown Android RPC(s) not found in BSDC SQL: ${unknownAndroidRpcs.join(', ')}`);
}
if (lockfiles.missing.length > 0) {
  failures.push(`Missing package-lock.json in: ${lockfiles.missing.join(', ')}`);
}
if (javaScan.hits.length > 0) {
  failures.push(`Illegal Java trailing comma(s): ${javaScan.hits.join(', ')}`);
}
if (androidQuality.logHits.length > 0) {
  failures.push(`Production android.util.Log call(s): ${androidQuality.logHits.join(', ')}`);
}
if (audio.strayRoot) {
  failures.push('Stray root assets_audio_bsdc_mk_order_alert_loop.wav must not exist');
}
if (!audio.webExists || !audio.androidExists || !audio.hashesMatch) {
  failures.push('Vendor order-alarm WAV missing or SHA-256 mismatch between Web and Android');
}
if (undalViolations.length > 0) {
  failures.push(`Undal isolation violated in: ${undalViolations.join(', ')}`);
}

if (modeCheck) {
  if (!existsSync(baselinePath)) {
    failures.push('Missing scripts/parity-baseline.json (run with --update-baseline)');
  } else {
    const base = JSON.parse(readFileSync(baselinePath, 'utf8'));
    const checkSetRatchet = (label, current, allowed) => {
      const allowedSet = new Set(allowed ?? []);
      const currentSet = new Set(current);
      const added = current.filter((x) => !allowedSet.has(x));
      const closed = (allowed ?? []).filter((x) => !currentSet.has(x));
      if (added.length > 0) {
        failures.push(`New ${label} drift (+${added.length}): ${added.join(', ')}`);
      }
      if (closed.length > 0) {
        improvements.push(
          `Closed ${closed.length} ${label} gap(s) — run --update-baseline to lock progress: ${closed.join(', ')}`,
        );
      }
    };
    checkSetRatchet('webOnlyRpcs', webOnlyRpcs, base.webOnlyRpcs);
    checkSetRatchet('androidOnlyRpcs', androidOnlyRpcs, base.androidOnlyRpcs);
    checkSetRatchet('rawRequestJsonFiles', edgeScan.rawRequestJson, base.rawRequestJsonFiles);
    checkSetRatchet(
      'untimeoutedFetchFiles',
      edgeScan.untimeoutedFetchFiles,
      base.untimeoutedFetchFiles,
    );
    checkSetRatchet(
      'unencryptedSharedPrefFiles',
      androidQuality.sharedPrefFiles,
      base.unencryptedSharedPrefFiles,
    );
    if (androidQuality.backHandlerFiles.length < (base.minBackHandlerFiles ?? 0)) {
      failures.push(
        `Android BackHandler coverage regressed: ${androidQuality.backHandlerFiles.length} < ${base.minBackHandlerFiles}`,
      );
    }
  }
}

const report = {
  bsdcMigrations: migrationCount,
  sqlPublicFunctions: sqlFns.size,
  webRpcs: webRpcs.size,
  androidRpcs: androidRpcs.size,
  sharedRpcs: [...webRpcs].filter((r) => androidRpcs.has(r)).length,
  webOnlyRpcCount: webOnlyRpcs.length,
  androidOnlyRpcCount: androidOnlyRpcs.length,
  lockfilesPinned: `${lockfiles.total - lockfiles.missing.length}/${lockfiles.total}`,
  javaFilesChecked: javaScan.fileCount,
  javaTrailingCommas: javaScan.hits.length,
  androidLogCalls: androidQuality.logHits.length,
  androidBackHandlerFiles: androidQuality.backHandlerFiles.length,
  androidSharedPrefFiles: androidQuality.sharedPrefFiles.length,
  edgeFilesChecked: edgeScan.fileCount,
  edgeRawRequestJson: edgeScan.rawRequestJson.length,
  edgeUntimeoutedFetchFiles: edgeScan.untimeoutedFetchFiles.length,
  orderAlarmAudioSynced: !audio.strayRoot && audio.hashesMatch,
  failures,
  improvements,
};

if (modeJson) {
  console.log(JSON.stringify(report, null, 2));
} else {
  // These are deliberately server-side-only contracts. Android must never gain
  // billboard authoring, approval, metrics, or deletion endpoints: the central
  // admin site is the sole authoring surface (Android remains consumption-only).
  const centralAdminWaived = new Set([
    'admin_billboard_delete',
    'admin_billboard_list',
    'admin_billboard_metrics',
    'admin_billboard_review',
    'admin_billboard_upsert',
  ]);
  const browserPushWaived = new Set([
    'my_push_subscriptions',
    'push_public_config',
    'register_push_subscription',
    'unregister_push_subscription',
  ]);
  const intentionalWaived = new Set([...browserPushWaived, ...centralAdminWaived]);
  const unwaivedWebOnly = webOnlyRpcs.filter((r) => !intentionalWaived.has(r));
  console.log('BSDC Bidirectional Parity & Drift Guard');
  console.log('---------------------------------------');
  console.log(`BSDC SQL migrations     : ${report.bsdcMigrations} (${report.sqlPublicFunctions} public functions)`);
  console.log(`Web RPCs (main-site)    : ${report.webRpcs} (${unknownWebRpcs.length} undefined)`);
  console.log(`Android RPCs            : ${report.androidRpcs} (${unknownAndroidRpcs.length} undefined)`);
  console.log(`Shared RPCs             : ${report.sharedRpcs}`);
  console.log(
    `Web-only RPC gap        : ${report.webOnlyRpcCount} (${unwaivedWebOnly.length} unwaived; ${browserPushWaived.size} browser Web-Push VAPID OS, ${centralAdminWaived.size} central-admin-only)`,
  );
  console.log(`Android-only RPC gap    : ${report.androidOnlyRpcCount} (target: 0)`);
  console.log(`Pinned JS lockfiles     : ${report.lockfilesPinned}`);
  console.log(`Java 21 files checked   : ${report.javaFilesChecked} (${report.javaTrailingCommas} trailing commas)`);
  console.log(`Android Log.* calls     : ${report.androidLogCalls}`);
  console.log(`Android BackHandler     : ${report.androidBackHandlerFiles} file(s)`);
  console.log(`Android raw SharedPrefs : ${report.androidSharedPrefFiles} file(s) (target: 0 sensitive)`);
  console.log(`Edge raw request.json() : ${report.edgeRawRequestJson} file(s) (target: 0)`);
  console.log(`Edge timeout-free fetch : ${report.edgeUntimeoutedFetchFiles} file(s) (target: 0)`);
  console.log(`Order-alarm WAV synced  : ${report.orderAlarmAudioSynced ? 'YES' : 'NO'}`);
  if (improvements.length > 0) {
    console.log('\nProgress ready to lock:');
    for (const msg of improvements) console.log(`  + ${msg}`);
  }
  if (failures.length > 0) {
    console.error('\nFAILURES:');
    for (const msg of failures) console.error(`  x ${msg}`);
  } else {
    console.log(`\nPASS (${modeCheck ? 'strict ratchet check' : 'report'})`);
  }
}

process.exit(failures.length > 0 ? 1 : 0);
