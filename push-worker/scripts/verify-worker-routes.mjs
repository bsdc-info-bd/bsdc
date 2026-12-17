#!/usr/bin/env node
/** Deployment contract: every published Worker owns its API custom domain. */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const workers = [
  ['hub', 'wrangler.toml', 'push', 'bsdc-push'],
  ['mail', 'mesh/mail/wrangler.toml', 'mail', 'bsdc-push-mail'],
  ['web', 'mesh/web/wrangler.toml', 'web', 'bsdc-push-web'],
  ['fcm', 'mesh/fcm/wrangler.toml', 'fcm', 'bsdc-push-fcm'],
  ['digest', 'mesh/digest/wrangler.toml', 'digest', 'bsdc-push-digest'],
  ['msg', 'mesh/msg/wrangler.toml', 'msg', 'bsdc-push-msg'],
  ['load-1', 'mesh/load-1/wrangler.toml', 'load-1', 'bsdc-push-load-1'],
  ['load-2', 'mesh/load-2/wrangler.toml', 'load-2', 'bsdc-push-load-2'],
];
let errors = 0;
for (const [role, config, host, workerName] of workers) {
  let content;
  try { content = await readFile(path.join(root, config), 'utf8'); }
  catch { console.error(`::error::${workerName}: missing ${config}`); errors++; continue; }
  const routePattern = new RegExp(`pattern\\s*=\\s*["']${host}\\.api\\.bsdc\\.info\\.bd["'][^}]*custom_domain\\s*=\\s*true`);
  if (!content.includes(`name = "${workerName}"`) || !content.includes(`MESH_ROLE = "${role}"`) || !routePattern.test(content)) {
    console.error(`::error::${workerName}: expected role ${role} and custom domain https://${host}.api.bsdc.info.bd in ${config}`);
    errors++;
  }
}
if (errors) process.exitCode = 1;
else console.log('Cloudflare Worker custom-domain contract: all eight Workers configured');
