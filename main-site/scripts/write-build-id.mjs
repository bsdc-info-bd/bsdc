#!/usr/bin/env node
/**
 * Writes `public/build-id.json`, the stamp the stale-deployment recovery
 * bootstrap (`public/recover.js`) reads at runtime.
 *
 * Every prerendered document carries its own stamp inline (`<meta
 * name="bsdc-build">`, written by prerender.mjs from the same source); this
 * file carries the stamp of whatever deployment is live right now. Both are
 * served no-store, so a document cached from an earlier deployment can compare
 * itself against the current one and navigate once to heal. The file is
 * generated at build time and gitignored; without VITE_BUILD_SHA (local dev)
 * the stamp is `dev`, which the bootstrap ignores.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildStamp } from './prerender.mjs';

const publicDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
const stamp = buildStamp();

mkdirSync(publicDir, { recursive: true });
writeFileSync(
  join(publicDir, 'build-id.json'),
  `${JSON.stringify({ sha: stamp, at: new Date().toISOString() }, null, 2)}\n`,
);
console.log(`build-id.json stamped ${stamp}`);
