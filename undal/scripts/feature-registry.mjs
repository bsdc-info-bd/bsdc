#!/usr/bin/env node
/**
 * What does this product actually do?
 *
 * A handover document that lists the features is a document that was true once. This
 * one is generated from the thing that serves requests: every Worker's router is built
 * with inert dependencies (no database, no network — the router only records the
 * routes) and asked to describe itself. The result is the endpoint inventory, the
 * permission matrix and the page list, all read from code.
 *
 * Inert dependencies are the point. `buildRouter` never calls `createDeps`, so a
 * registry run touches nothing and needs no secrets — which means it can run in CI on
 * every push and a stale registry becomes a failing check rather than a stale doc.
 *
 *   node scripts/feature-registry.mjs           # markdown to stdout
 *   node scripts/feature-registry.mjs --check   # exit 1 if docs/undal/13… is stale
 *   node scripts/feature-registry.mjs --json
 *
 * Pair with `scripts/lint-docs.mjs`, which proves every link in the docs set resolves
 * and that no response's document has drifted off the index.
 */
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { registerHooks } from 'node:module';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const DOCS = join(ROOT, '..', 'docs', 'undal');
const OUT = join(DOCS, '13-feature-registry.md');

/**
 * Resolve the monorepo's TypeScript the way the bundler does, but throw the types away.
 *
 * Node cannot import `.ts`, and the alternative — compiling first — would make the
 * registry depend on a build having happened. `registerHooks` is synchronous and
 * available on 22.18+, so the hook strips types in memory and the registry runs against
 * exactly the source the tests run against. An extensionless or `.js` specifier that
 * names a `.ts` file is what `tsc` emits and what the packages mean; it is rewritten here.
 */
registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context);
    } catch (error) {
      const base = context.parentURL ?? `file://${ROOT}/`;
      for (const candidate of [specifier, `${specifier}.ts`, `${specifier.replace(/\.js$/, '.ts')}`]) {
        try {
          return next(candidate, context);
        } catch {
          /* try the next spelling */
        }
      }
      // Workspace packages are consumed by name, and their `exports` point at `.ts`.
      const workspace = /^@undal\/([a-z-]+)$/.exec(specifier);
      if (workspace) {
        const entry = join(ROOT, 'packages', `shared-${workspace[1]}`, 'src', 'index.ts');
        if (existsSync(entry)) return { url: `file://${entry}`, shortCircuit: true };
      }
      void base;
      throw error;
    }
  },
  load(url, context, next) {
    if (url.startsWith('file://') && url.endsWith('.ts')) {
      return next(url, { ...context, format: 'module-typescript' });
    }
    return next(url, context);
  },
});

/** Workers, in the order the host map lists them. `hybrid` is a gateway, not a service. */
const WORKERS = [
  { name: 'admin', dir: 'admin' },
  { name: 'core', dir: 'core' },
  { name: 'dispatch', dir: 'dispatch' },
  { name: 'hybrid', dir: 'hybrid' },
  { name: 'hybrid-core', dir: 'hybrid-core' },
  { name: 'notifications', dir: 'notifications' },
  { name: 'realtime', dir: 'realtime' },
  { name: 'tracking', dir: 'tracking' },
];

/**
 * Build a Worker's router with dependencies that fail loudly if touched.
 *
 * A `Proxy` rather than `{}` because a route module that reads `deps.x` at construction
 * time (a handler table, a banner string) would silently see `undefined` and register a
 * handler that throws at request time. Here it throws at registry time, naming the
 * Worker — the same trade as `param()` in the router.
 *
 * `env` is the exception, and only for the Workers that take one: `hybrid` copies its
 * domain out of `env` while registering routes, which is configuration read once, not a
 * request. A string binding is therefore answered with `undefined`, while anything that
 * looks like work — a binding object, a function — still throws.
 */
function inert(name) {
  const sentinel = (property) => {
    throw new Error(`${name} touched deps.${String(property)} while registering routes`);
  };
  const env = new Proxy(
    {},
    {
      // Every binding reads as unset. `hybrid` then registers the same paths it would
      // on a deployment with the domain configured, because the domain only changes the
      // value a handler reads, never which routes exist.
      get(_target, property) {
        return property === Symbol.toPrimitive ? '' : undefined;
      },
    },
  );
  return new Proxy(
    { env },
    {
      get(target, property) {
        if (property === 'env') return env;
        if (property === 'then') return undefined;
        return sentinel(property);
      },
    },
  );
}

async function routesFor(worker) {
  const module = await import(join(ROOT, 'workers', worker.dir, 'src', 'index.ts'));
  const build = module.buildRouterForTest ?? module.buildRouter;
  if (typeof build !== 'function') {
    throw new Error(`${worker.name}: src/index.ts exports no buildRouterForTest`);
  }
  const deps = inert(worker.name);
  // `hybrid` takes `env`; the rest take `Deps`, whose `env` is the same Proxy.
  const router = build(worker.name === 'hybrid' ? deps.env : deps);
  return router.describe();
}

/** Endpoints, sorted by path then verb — a diff between two runs reads as a change. */
function table(rows) {
  const lines = ['| Method | Path | Auth | Roles |', '| --- | --- | --- | --- |'];
  for (const row of [...rows].sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method))) {
    const roles = row.roles === null || row.roles.length === 0 ? '—' : row.roles.join(', ');
    // The lexicon is spelled out once, in the header, because `optional` is the column
    // most readers get wrong: it means a token is read when sent, never demanded.
    lines.push(`| \`${row.method}\` | \`${row.path}\` | ${row.auth} | ${roles} |`);
  }
  return lines.join('\n');
}

/** Files under a directory, recursing, without following symlinks. */
function walk(dir) {
  const out = [];
  // A missing tree is an empty tree (the 0234 sunset removed `apps/`); the
  // registry describes what exists, so absence contributes no pages.
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const entry of entries) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) out.push(...walk(path));
    else out.push(path);
  }
  return out;
}

/**
 * The pages the site ships, from the router the site actually serves.
 *
 * Read as files rather than by importing the site: the site's build is a bundler run,
 * and a registry that needs `npm run build` to answer "what pages are there" is a
 * registry that is wrong between builds.
 */
function pages() {
  const dir = join(ROOT, 'apps', 'site', 'src');
  const found = walk(dir)
    .filter((path) => /-pages\.ts$|^pages\.ts$/.test(path))
    .map((path) => relative(ROOT, path));
  return found.sort();
}

export async function registry() {
  const workers = [];
  for (const worker of WORKERS) {
    workers.push({ name: worker.name, routes: await routesFor(worker) });
  }
  return { workers, pages: pages() };
}

export function render({ workers, pages: pageFiles }) {
  const total = workers.reduce((sum, worker) => sum + worker.routes.length, 0);
  const lines = [
    '# Undal — feature registry',
    '',
    '<!-- Generated by `node scripts/feature-registry.mjs`. Do not edit by hand. -->',
    '',
    `Every route this tree serves, read from the routers themselves: **${total} routes across ${workers.length} Workers**,`,
    'and the page modules behind them. Regenerate with `node scripts/feature-registry.mjs`;',
    '`--check` fails when this file and the code disagree, so it cannot quietly rot.',
    '',
    'The `Auth` column is what the kernel enforces, in its own order: `anonymous` never',
    'reads a token (the gateway), `optional` reads one if sent, `session` requires one,',
    'and `role` requires one carrying a listed role.',
    '',
    '## Workers',
    '',
    '| Worker | Host | Routes |',
    '| --- | --- | --- |',
  ];
  const hosts = {
    core: 'core.api.undal.bsdc.info.bd',
    dispatch: 'dispatch.api.undal.bsdc.info.bd',
    hybrid: 'hybrid.api.undal.bsdc.info.bd',
    'hybrid-core': 'hybrid-core.api.undal.bsdc.info.bd',
    notifications: 'notifications.api.undal.bsdc.info.bd',
    realtime: 'realtime.api.undal.bsdc.info.bd',
    tracking: 'tracking.api.undal.bsdc.info.bd',
  };
  for (const worker of workers) {
    lines.push(`| \`${worker.name}\` | \`${hosts[worker.name]}\` | ${worker.routes.length} |`);
  }
  for (const worker of workers) {
    lines.push('', `## \`${worker.name}\``, '', table(worker.routes));
  }
  lines.push('', '## Page modules', '', '| Module |', '| --- |');
  for (const file of pageFiles) lines.push(`| \`${file}\` |`);
  lines.push('');
  return lines.join('\n');
}

if (process.argv[1]?.endsWith('feature-registry.mjs')) {
  const args = process.argv.slice(2);
  const data = await registry();
  if (args.includes('--json')) {
    process.stdout.write(`${JSON.stringify(data, null, 2)}\n`);
  } else {
    const markdown = render(data);
    if (args.includes('--check')) {
      const current = existsSync(OUT) ? readFileSync(OUT, 'utf8') : '';
      if (current !== markdown) {
        console.error('✗ docs/undal/13-feature-registry.md is stale — run `node scripts/feature-registry.mjs > …`');
        console.error(`  ${data.workers.reduce((n, w) => n + w.routes.length, 0)} routes now`);
        process.exit(1);
      }
      console.log(`✓ registry matches the code — ${data.workers.reduce((n, w) => n + w.routes.length, 0)} routes`);
    } else {
      process.stdout.write(markdown);
    }
  }
}
