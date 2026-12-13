#!/usr/bin/env node
/** Execute the real launch CLI on a migrated, empty scratch PostgreSQL database. */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const dsn = process.env.UNDAL_SCRATCH_DB_URL;
if (!dsn) throw new Error('Set UNDAL_SCRATCH_DB_URL to a disposable database, never production');
const child = spawnSync(process.execPath, [fileURLToPath(new URL('./launch-check.mjs', import.meta.url)), '--json'], {
  env: { ...process.env, SUPABASE_DB_URL: dsn },
  encoding: 'utf8', timeout: 60_000, maxBuffer: 1024 * 1024,
});
let report;
try { report = JSON.parse(child.stdout ?? ''); } catch { /* report failure without leaking connection details */ }
if (child.status !== 2 || report?.verdict !== 'stop' ||
    !Array.isArray(report.rows) || report.rows.length === 0 ||
    !Array.isArray(report.missing) || report.missing.length ||
    !Array.isArray(report.malformed) || report.malformed.length ||
    !Array.isArray(report.stopping) || !report.stopping.includes('approved_stores_with_menu')) {
  console.error('launch CLI integration proof failed; expected a complete stop report on an empty scratch database');
  process.exitCode = 1;
} else {
  console.log('launch CLI integration proof passed (empty scratch database correctly stops)');
}
