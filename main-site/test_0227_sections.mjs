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

// Extract each CREATE FUNCTION block by finding "create or replace function" and the matching "$$;"
const functions = [];
let pos = 0;
while (pos < sql.length) {
  const start = sql.indexOf('create or replace function', pos);
  if (start === -1) break;
  const end = sql.indexOf('$$;', start);
  if (end === -1) break;
  functions.push(sql.slice(start, end + 4));
  pos = end + 4;
}

for (let i = 0; i < functions.length; i++) {
  const fn = functions[i];
  const firstLine = fn.split('\n')[0].trim().slice(0, 80);
  try {
    await db.exec('begin;\n' + fn + '\ncommit;');
  } catch (e) {
    console.error(`Function ${i} FAILED: ${e.message}`);
    console.error(`  First line: ${firstLine}`);
    const lines = fn.split('\n');
    for (let j = 0; j < lines.length; j++) {
      if (lines[j].includes(':=')) {
        console.error(`  Line ${j+1}: ${lines[j].trim()}`);
      }
    }
    process.exit(1);
  }
}
console.log(`All ${functions.length} functions applied successfully`);
