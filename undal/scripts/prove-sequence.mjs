/**
 * Run the migrations and a *sequence* of proofs inside PGlite, bootstrapped the way
 * undal-ci.yml's `database` job bootstraps its postgres:16 service container.
 *
 * Why a sequence: on CI each proof is its own `psql --single-transaction`, and a
 * single transaction **commits on success**. So a proof that does not delete its own
 * fixtures leaves them for every proof that runs after it. Running one proof per PGlite
 * session (the old runner) cannot reproduce that, and it is the difference between a
 * proof that passes here and one that fails third in a job.
 *
 *   node undal/scripts/prove-sequence.mjs --proofs a.sql,b.sql   (in this order, one session)
 *   node undal/scripts/prove-sequence.mjs --proofs all           (every registered proof, CI order)
 *   node undal/scripts/prove-sequence.mjs --from 0210            (migrations, then one proof)
 *   node undal/scripts/prove-sequence.mjs --probe "select 1"     (is the harness itself sane?)
 *
 * PGlite is Postgres 19 compiled to wasm and has no contrib, so four extensions are
 * approximated. That is good enough to apply a schema and to prove sequencing and
 * counts; it is NOT good enough to prove a hash, and nothing here claims otherwise.
 *
 * This is deliberately not `main-site/scripts/db-prove/lib.mjs`, whose `makeDb()` loads
 * PGlite *with* pgcrypto, citext, pg_trgm and unaccent. A bootstrap richer than CI's hides
 * exactly the failures worth seeing: `0210` applies under either, and the difference between
 * them is the difference between a proof that passes here and one that passes nowhere. The
 * shims below are the same approximations, made visible instead of installed.
 *
 * PGlite is not a dependency of `undal/`. It is a dependency of `main-site/`, so `npm ci`
 * there provides it; `--pglite <dir>` points at any other checkout of it.
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(new URL(import.meta.url).pathname), '..', '..');
const MIG = join(ROOT, 'supabase/migrations');
const CHECKS = join(ROOT, 'undal/supabase/checks');
const argv = process.argv.slice(2);
const get = (flag) => {
  const i = argv.indexOf(flag);
  return i === -1 ? undefined : argv[i + 1];
};

/** PGlite, from wherever it is installed, or an instruction instead of a stack trace. */
async function loadPglite() {
  const candidates = [
    get('--pglite'),
    join(ROOT, 'main-site/node_modules/@electric-sql/pglite/dist/index.js'),
    '/tmp/pgl/node_modules/@electric-sql/pglite/dist/index.js',
  ].filter((path) => path !== undefined);
  for (const candidate of candidates) {
    const file = candidate.endsWith('.js') ? candidate : join(candidate, 'dist/index.js');
    if (existsSync(file)) return (await import(pathToFileURL(file).href)).PGlite;
  }
  process.stderr.write(
    [
      'PGlite was not found. It is a dependency of main-site/, not of undal/:',
      '',
      '    (cd main-site && npm ci)',
      '    node undal/scripts/prove-sequence.mjs --proofs all',
      '',
      'or point at any other install: --pglite /path/to/node_modules/@electric-sql/pglite',
      '',
    ].join('\n'),
  );
  process.exit(2);
}

const PGlite = await loadPglite();

/* Exactly the step "Create the Supabase roles a bare Postgres lacks", plus nothing else:
 * no `storage`, no `extensions`, no `auth.jwt()`, no `supabase_admin`. A local bootstrap
 * that is richer than CI's hides every failure that comes from something CI lacks. */
const BOOTSTRAP = `
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin noinherit;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin noinherit;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    create role service_role nologin noinherit bypassrls;
  end if;
end
$$;
grant usage on schema public to anon, authenticated, service_role;
create schema if not exists auth;
create or replace function auth.uid() returns uuid
  language sql stable
as $$
  select nullif(
    coalesce(
      current_setting('request.jwt.claim.sub', true),
      (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
    ),
    ''
  )::uuid
$$;
grant usage on schema auth to anon, authenticated, service_role;
`;

/* The contrib PGlite was not built with. Comments are `--` and never `//`: this string is
 * fed to the server, where `//` is not a comment and is a syntax error. */
const SHIMS = `
create schema if not exists extensions;
create domain citext as text;
create or replace function extensions.similarity(text, text)
returns double precision language plpgsql immutable as $$
declare
  a text[]; b text[]; shared int := 0;
begin
  select array(select distinct substr(padded, i, 3))
    into a
    from (select '  ' || lower(coalesce($1, '')) || ' ' as padded) s,
         generate_series(1, greatest(length(padded) - 2, 0)) i;
  select array(select distinct substr(padded, i, 3))
    into b
    from (select '  ' || lower(coalesce($2, '')) || ' ' as padded) s,
         generate_series(1, greatest(length(padded) - 2, 0)) i;
  if a is null or b is null then return 0; end if;
  select count(*) into shared from unnest(a) x where x = any (b);
  if (select count(*) from unnest(a) x) + (select count(*) from unnest(b) y) = 0 then
    return 0;
  end if;
  return (2.0 * shared) / ((select count(*) from unnest(a) x) + (select count(*) from unnest(b) y));
end $$;
create or replace function extensions.digest(text, text) returns bytea
language sql immutable as $$
  select (decode(md5($1), 'hex') || decode(md5(md5($1)), 'hex'))::bytea
$$;
create or replace function extensions.digest(bytea, text) returns bytea
language sql immutable as $$
  select (decode(md5(encode($1, 'hex')), 'hex')
       || decode(md5(md5(encode($1, 'hex'))), 'hex'))::bytea
$$;
create or replace function extensions.hmac(bytea, bytea, text) returns bytea
language sql immutable as $$
  select (decode(md5(encode($1, 'hex') || encode($2, 'hex')), 'hex')
       || decode(md5(encode($2, 'hex') || encode($1, 'hex')), 'hex'))::bytea
$$;
create or replace function extensions.hmac(text, text, text) returns bytea
language sql immutable as $$
  select (decode(md5($1 || $2), 'hex') || decode(md5($2 || $1), 'hex'))::bytea
$$;
create or replace function extensions.gen_random_bytes(integer) returns bytea
language sql volatile as $$
  select decode(repeat(md5(random()::text), 8), 'hex')::bytea
$$;
create or replace function extensions.word_similarity(text, text)
returns double precision language sql immutable as $$ select extensions.similarity($1, $2) $$;
create or replace function extensions.set_limit(real) returns real
language sql volatile as $$ select $1 $$;
grant usage on schema extensions to anon, authenticated, service_role;
`;

/** Neutralise what PGlite cannot do: contrib extensions and the indexes that need them. */
function shim(sql) {
  let count = 0;
  let out = sql;
  out = out.replace(/create\s+extension(\s+if\s+not\s+exists)?\s+[a-z_0-9]+[^;]*;/gi, () => {
    count += 1;
    return 'do $$ begin null; end $$;';
  });
  // A gin index over `gin_trgm_ops` has no operator class here; the search proof does not
  // need the index to exist, only the function that queries it.
  out = out.replace(/create\s+(unique\s+)?index[^;]*gin_trgm_ops[^;]*;/gi, () => {
    count += 1;
    return 'do $$ begin null; end $$;';
  });
  out = out.replace(/\bcitext\b/gi, (m) => {
    count += 1;
    return 'citext';
  });
  return { sql: out, count };
}

const db = new PGlite();
await db.exec(BOOTSTRAP);
await db.exec(SHIMS);

const from = get('--from') ?? '0000';
const files = readdirSync(MIG).filter((f) => f.endsWith('.sql')).sort().filter((f) => f.slice(0, 4) >= from);
let applied = 0;
let shims = 0;
for (const file of files) {
  const path = join(MIG, file);
  const prepared = shim(readFileSync(path, 'utf8'));
  shims += prepared.count;
  try {
    await db.exec(prepared.sql);
    applied += 1;
  } catch (err) {
    console.log(`FAIL ${file}\n  ${String(err.message).split('\n').slice(0, 5).join('\n  ')}`);
    process.exit(2);
  }
}
console.log(`applied ${applied} migration file(s), ${shims} shim(s)`);

/** The proofs the CI `database` job runs, in the order it runs them. */
function registered() {
  const wf = readFileSync(join(ROOT, '.github/workflows/undal-ci.yml'), 'utf8');
  const names = [];
  for (const m of wf.matchAll(/supabase\/checks\/([A-Za-z0-9_.-]+\.sql)/g)) {
    if (!names.includes(m[1])) names.push(m[1]);
  }
  return names;
}

/**
 * Emulate the fresh psql session each proof gets on CI.
 *
 * Tables must *survive* — that is the whole point, since `--single-transaction` commits on
 * success and the next proof inherits the rows — but `pg_temp` and the session's GUCs must
 * not, or every proof after the first inherits the previous proof's helpers and its JWT
 * claims. Getting this wrong produces failures that CI does not have ("cannot change name
 * of input parameter"), which is worse than no local run at all.
 */
async function freshSession() {
  // Not `drop schema pg_temp_0 cascade`: PGlite keeps the session bound to that namespace
  // and the next proof dies with "referenced schema was concurrently dropped". Dropping the
  // *objects* in it is what a new psql session actually gives you.
  await db.exec(`
    do $do$
    declare
      r record;
    begin
      for r in
        select c.oid::regclass as rel
          from pg_class c
          join pg_namespace n on n.oid = c.relnamespace
         where n.nspname like 'pg_temp%'
           and c.relkind in ('r', 'p', 'm', 'v')
      loop
        execute 'drop table if exists ' || r.rel::text || ' cascade';
      end loop;
      for r in
        select p.oid::regprocedure as sig
          from pg_proc p
          join pg_namespace n on n.oid = p.pronamespace
         where n.nspname like 'pg_temp%'
      loop
        execute 'drop function if exists ' || r.sig::text || ' cascade';
      end loop;
    end
    $do$;
  `);
  await db.exec('reset role;');
  for (const name of ['request.jwt.claims', 'request.jwt.claim.sub', 'request.jwt.claim.role']) {
    await db.exec(`select set_config('${name}', '', false);`);
  }
}

const wanted = get('--proofs');
const list = wanted === 'all'
  ? registered()
  : (wanted ?? '').split(',').map((s) => s.trim()).filter(Boolean);

for (const name of list) {
  const path = name.startsWith('/') || name.includes('supabase/checks/')
    ? join(ROOT, name)
    : join(CHECKS, name);
  if (!existsSync(path)) {
    console.log(`missing: ${path}`);
    continue;
  }
  // A proof is a psql script; strip the meta-commands PGlite cannot parse. `\o /dev/null`
  // is stripped too, so a proof's own output is visible here (on CI it is discarded).
  const sql = readFileSync(path, 'utf8')
    .split('\n')
    .filter((line) => !/^\s*\\/.test(line))
    .join('\n');
  const prepared = shim(sql);
  shims += prepared.count;
  await freshSession();
  try {
    const res = await db.exec(prepared.sql);
    const rows = res.filter((r) => r?.rows?.length);
    console.log(`PASS ${name} (${res.length} group(s), ${rows.length} returning)`);
  } catch (err) {
    console.log(`FAIL ${name}\n  ${String(err.message).split('\n').slice(0, 8).join('\n  ')}`);
  }
}

const probe = get('--probe');
if (probe) {
  const res = await db.exec(probe);
  console.log('probe:', JSON.stringify(res.map((r) => r.rows)).slice(0, 1500));
}
await db.close();
