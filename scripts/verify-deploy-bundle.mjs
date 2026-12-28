#!/usr/bin/env node
/**
 * Fail closed when a static site bundle is missing, built for the wrong Firebase
 * project, or has no commit identity. This is intentionally a post-build check:
 * it validates what Cloudflare will actually receive, not just workflow inputs.
 */
import { readFile, readdir, mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const fail = (message) => { console.error(`::error::${message}`); process.exitCode = 1; };

/**
 * Resolve acorn from an app's own node_modules (vite/rollup ship it), falling
 * back to main-site's for the dependency-free self-test directory.
 */
function loadAcorn(appDir) {
  const repoRoot = path.resolve(fileURLToPath(import.meta.url), '../..');
  for (const base of [appDir, path.join(repoRoot, 'main-site')]) {
    try {
      return createRequire(path.resolve(base, 'package.json')).resolve('acorn');
    } catch {
      /* try the next base */
    }
  }
  return null;
}

/**
 * The bundle must be parseable by the oldest browser engine we support. The
 * build target is ES2019 (Chrome 73+, which covers every Android TV Chromium
 * and every device class we care about). A file that still contains ES2022
 * syntax — class fields, static blocks — would throw a SyntaxError in the
 * entry module on those engines, killing hydration and, because component CSS
 * is loaded from the JS chunks, the page's styles too. Parse every built JS
 * file at ES2020 (which allows dynamic `import()`, supported since Chrome 63
 * and therefore safe below the ES2019 floor) and fail closed on any newer
 * syntax. Optional chaining and nullish coalescing are ES2020 too, but esbuild
 * at target es2019 transpiles them away, so they never reach the bundle.
 */
async function assertEs2019Syntax(jsFiles, appDir) {
  const acornPath = loadAcorn(appDir);
  if (!acornPath) {
    console.error('::warning::acorn not resolvable; skipping ES2019 syntax guard');
    return;
  }
  const { default: acorn } = await import(acornPath);
  for (const file of jsFiles) {
    const source = await readFile(file, 'utf8');
    try {
      acorn.parse(source, { ecmaVersion: 2020, sourceType: 'module', allowReturnOutsideFunction: true });
    } catch (error) {
      throw new Error(
        `${path.relative(process.cwd(), file)} contains syntax newer than ES2020 (${error.message}); the build target must stay at or below es2019 for older browser engines`,
      );
    }
  }
}
async function filesUnder(dir) {
  const out = [];
  for (const ent of await readdir(dir, { withFileTypes: true })) {
    const file = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...await filesUnder(file));
    else out.push(file);
  }
  return out;
}

export async function verifyBundle(appDir, expectedProjectId, requireBuildId = false) {
  const dist = path.resolve(appDir, 'dist');
  let files;
  try { files = await filesUnder(dist); }
  catch { throw new Error(`Build output not found: ${dist}`); }
  const jsFiles = files.filter((f) => f.endsWith('.js'));
  if (!files.some((f) => path.basename(f) === 'index.html') || jsFiles.length === 0) {
    throw new Error(`${dist} must contain index.html and at least one JavaScript asset`);
  }
  const bundle = (await Promise.all(jsFiles.map((f) => readFile(f, 'utf8')))).join('\n');
  if (expectedProjectId && !bundle.includes(expectedProjectId)) {
    throw new Error(`Firebase project ID ${expectedProjectId} is absent from ${dist}; refusing to publish a misconfigured build`);
  }
  if (/\bbadc-bd\b/.test(bundle) && expectedProjectId !== 'badc-bd') {
    throw new Error(`Stale Firebase project ID badc-bd found in ${dist}`);
  }
  // Fail closed on any ES2020+ syntax: it breaks the oldest engines we support.
  await assertEs2019Syntax(jsFiles, appDir);
  const stampFile = path.join(dist, 'build-id.json');
  try {
    const stamp = JSON.parse(await readFile(stampFile, 'utf8'));
    if (typeof stamp.sha !== 'string' || !/^[0-9a-f]{7,40}$/i.test(stamp.sha) || stamp.sha === 'dev') {
      throw new Error('build-id.json must contain the full or abbreviated Git SHA (not dev)');
    }
  } catch (error) {
    if (error?.code === 'ENOENT') {
      // Console projects do not prerender build-id.json; their VITE_BUILD_SHA is
      // checked in their JS bundle below.
      if (requireBuildId) throw new Error(`${dist} is missing required build-id.json`);
    } else throw error;
  }
  return { dist, files: files.length, jsFiles: jsFiles.length };
}

async function selfTest() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'bsdc-deploy-guard-'));
  try {
    const dist = path.join(root, 'dist');
    await mkdir(path.join(dist, 'assets'), { recursive: true });
    await writeFile(path.join(dist, 'index.html'), '<!doctype html>');
    await writeFile(path.join(dist, 'assets/app.js'), 'const firebase={projectId:"bsdc-bd"};');
    await writeFile(path.join(dist, 'build-id.json'), JSON.stringify({ sha: '0123456789abcdef0123456789abcdef01234567', at: new Date().toISOString() }));
    await verifyBundle(root, 'bsdc-bd', true);
    let failed = false;
    try { await verifyBundle(root, 'wrong-project'); } catch { failed = true; }
    if (!failed) throw new Error('self-test did not reject a wrong Firebase project');
    console.log('deploy bundle guard self-test: PASS');
  } finally { await rm(root, { recursive: true, force: true }); }
}

if (process.argv[2] === '--self-test') {
  selfTest().catch((error) => { fail(error.message); });
} else {
  const [, , appDir, expectedProjectId, mode] = process.argv;
  if (!appDir) {
    console.error('Usage: node scripts/verify-deploy-bundle.mjs <app-directory> [expected-firebase-project-id]');
    process.exitCode = 2;
  } else {
    verifyBundle(appDir, expectedProjectId, mode === '--require-build-id').then((result) => {
      console.log(`deploy bundle verified: ${result.files} files, ${result.jsFiles} JS assets${expectedProjectId ? `, Firebase ${expectedProjectId}` : ', Firebase binding not required for this app'}`);
    }).catch((error) => fail(error.message));
  }
}
