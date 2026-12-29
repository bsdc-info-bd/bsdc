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

// Now try 0227 function by function
const sql = readFileSync(resolve(DIR, '0227_bsdc_realtime_affinity_and_suggestions.sql'), 'utf8');

// Split by "create or replace function" and "create materialized view" and "create table"
// and "create trigger" and "do $$"
// Actually, let's split by section markers
const sections = sql.split(/^(?=-- =====|^create |^do \$\$|^alter |^grant |^revoke |^drop trigger)/m);
for (let i = 0; i < sections.length; i++) {
  const section = sections[i].trim();
  if (section.length === 0) continue;
  // Only test sections that start with CREATE
  if (!/^create /i.test(section) && !/^do \$\$/i.test(section) && !/^alter /i.test(section)) continue;
  const firstLine = section.split('\n')[0].slice(0, 80);
  try {
    await db.exec('begin;\n' + section + '\ncommit;');
  } catch (e) {
    console.error(`Section ${i} FAILED: ${e.message}`);
    console.error(`  First line: ${firstLine}`);
    // Print the section around the error
    const lines = section.split('\n');
    for (let j = 0; j < lines.length; j++) {
      if (lines[j].includes('coalesce')) {
        console.error(`  Line ${j+1}: ${lines[j].trim()}`);
      }
    }
    break;
  }
}
