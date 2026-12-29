import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { citext } from '@electric-sql/pglite/contrib/citext';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { unaccent } from '@electric-sql/pglite/contrib/unaccent';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const db = await new PGlite({ extensions: { pgcrypto, citext, pg_trgm, unaccent } });
await db.exec(`create role anon nologin noinherit; create role authenticated nologin noinherit;
  create role service_role nologin noinherit bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
  create schema if not exists auth;
  create or replace function auth.uid() returns uuid language sql stable as $uid$
    select nullif(coalesce(current_setting('request.jwt.claim.sub', true), ''), '')::uuid
  $uid$;
  grant usage on schema auth to anon, authenticated, service_role;`);

const DIR = resolve('..', 'supabase', 'migrations');
const fs = await import('node:fs');
for (const f of fs.readdirSync(DIR).filter((f) => f.endsWith('.sql') && f < '0227').sort()) {
  try {
    await db.exec('begin;\n' + readFileSync(resolve(DIR, f), 'utf8') + '\ncommit;');
  } catch (e) {
    console.error(`FAILED at ${f}: ${e.message}`);
    process.exit(1);
  }
}

const sql = readFileSync(resolve(DIR, '0227_bsdc_realtime_affinity_and_suggestions.sql'), 'utf8');

// Split into statements by finding top-level "create"/"alter"/"do"/"grant"/"revoke"/"drop"
// Track dollar-quoting to avoid splitting inside function bodies
const statements = [];
let current = [];
let inDollar = false;
let dollarTag = '';

for (const line of sql.split('\n')) {
  if (inDollar) {
    current.push(line);
    if (line.trim() === dollarTag) {
      inDollar = false;
    }
    continue;
  }
  const trimmed = line.trim();
  // Start of a new statement
  if (/^(create |alter |do \$\$|grant |revoke |drop trigger|drop table)/i.test(trimmed) && !/^\s*--/.test(line)) {
    if (current.length > 0) {
      statements.push(current.join('\n'));
    }
    current = [line];
    if (trimmed.startsWith('do $$')) {
      inDollar = true;
      dollarTag = '$$';
    } else if (trimmed.startsWith('create ') && trimmed.includes('as $$')) {
      inDollar = true;
      dollarTag = '$$';
    }
  } else {
    current.push(line);
  }
}
if (current.length > 0) statements.push(current.join('\n'));

for (let i = 0; i < statements.length; i++) {
  const stmt = statements[i].trim();
  if (stmt.length === 0) continue;
  const firstLine = stmt.split('\n')[0].trim().slice(0, 80);
  try {
    await db.exec('begin;\n' + stmt + '\ncommit;');
  } catch (e) {
    console.error(`Statement ${i} FAILED: ${e.message}`);
    console.error(`  First line: ${firstLine}`);
    const lines = stmt.split('\n');
    for (let j = 0; j < lines.length; j++) {
      if (lines[j].includes(':=')) {
        console.error(`  Line ${j+1}: ${lines[j].trim()}`);
      }
    }
    process.exit(1);
  }
}
console.log(`All ${statements.length} statements applied successfully`);
