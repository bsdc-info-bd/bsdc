# Undal sunset — what was removed, what remains, and how it serves BSDC

**Date:** 2026-12-31 · **Migration context:** 0234 (feed cursor + mesh roster) ·
**Status:** complete in this change. The Undal *platforms* (Android app, web
apps) are gone. The Undal *Workers* and shared packages remain, kept on their
own CI/deploy path, and the load-distribution pattern they proved now runs in
the BSDC push mesh.

---

## 1. Removed

| Surface | Where it was | Fate |
|---|---|---|
| Android app (customer / vendor / rider flavours) | `undal/android/` | Deleted, with its CI |
| Web apps (site + admin panels) | `undal/apps/` | Deleted, with its Pages deploys |
| Android CI workflow | `.github/workflows/undal-android.yml` | Deleted (its only subject was `undal/android/`) |
| Play Store upload helper | `undal/scripts/publish-play.mjs` | Deleted (only the Android workflow called it) |
| Android/site-only gates | `lint-kotlin`, `audit-android-modules`, `gen-android-channels`, `gen-earnings-parity`, `audit-narrow`, `release-check`, `audit-bundle`, `preflight` (in `undal/scripts/`) | Deleted with their subjects; steps removed from `undal-ci.yml` |
| Pages deploy job | `.github/workflows/undal-deploy.yml` (`pages` job + `pages` dispatch target) | Removed; the workflow deploys Workers only |

Operator follow-ups (no code): the Undal Pages projects and any
`undal-android-*` release tags are now inert; the `UNDAL_PUBLIC_DOMAIN` /
`UNDAL_ADMIN_DOMAIN` / `UNDAL_REQUIRE_ANDROID_APP_LINKS` secrets are no longer
read. DNS for the deleted apps can be retired at leisure — nothing in this
repository links to it any more.

## 2. Kept — and how it runs

Everything under `undal/workers/` (admin, core, dispatch, hybrid-core,
hybrid gateway, notifications, realtime, tracking) and `undal/packages/`
(shared-config, edge, math, ops, types, ui) is **unchanged in kind**: same
code, same `MESH_ROLE`-free standalone routers, same D1/Supabase schemas
(migrations `0154`/`0155`…). They ship through the same two workflows,
trimmed to their remaining surface:

- **`.github/workflows/undal-ci.yml`** — structure, database-proof and code
  jobs keep every worker/package gate (file-size, zero-mock, docs links, SQL
  schema check, typecheck, lint chain, unit/math tests, licence audit,
  deploy planning + Wrangler bundling). Only the Android- and site-specific
  steps were removed.
- **`.github/workflows/undal-deploy.yml`** — plan → workers → result.
  Deploys on `main` pushes touching `undal/workers/**`, `undal/packages/**`,
  or the deploy tooling. `deploy-edge.py plan` discovers Pages projects only
  when `undal/apps/<dir>/package.json` exists, so its pages list is now
  empty by construction; the capability remains dormant in the script.
- **`.github/workflows/undal-database.yml`** — untouched; the Undal schema
  story did not change.

`undal/package.json` workspaces are now `packages/*` + `workers/*`; the lint
chain and the `verification` script no longer reference the deleted trees.
The root `ci.yml`/`audit.mjs` already pruned `./undal/*`, so the mainline
quality gates are unaffected.

## 3. How the workers integrate with the BSDC ecosystem

The eight Undal workers are food-delivery domain services (checkout, kitchen,
couriers, riders, D1 tracking). They cannot serve BSDC community traffic as-is
— their routes, schemas and state machines are the food domain's — so they are
**not** merged into the push mesh as extra shards. Merging them by force would
mean rewriting every handler, which would destroy the very separation that
keeps them deployable. Instead, integration is at the two honest seams:

1. **Shared infrastructure pattern — load distribution (landed).** The hub's
   consistent-hash fan-out (`push-worker/src/shard.ts`, `mesh.ts`) now runs an
   **N-shard roster**: the live roster is whichever `PUSH_LOAD_1…4` bindings
   the hub holds, the hash space is `hash(uid) % rosterSize`, each shard is
   told its roster position explicitly, a failed shard fails over to a
   survivor covering the whole space (`shard: "all"`), and per-isolate
   circuit breakers keep a dead shard from being called every tick. Two new
   shard workers (`bsdc-push-load-3`, `bsdc-push-load-4`) ship in
   `push-worker/mesh/` and deploy through the mainline `deploy.yml` mesh loop
   (targets before hub, secrets split by `scripts/prepare-firebase-bindings.mjs`),
   so BSDC instant delivery now distributes across up to four stateless
   shards plus the transports, digest, mail and messenger workers — with the
   database claim/mark ledger keeping every send single-writer regardless of
   which shard ran it. This is the same shape the Undal hybrid gateway and
   realtime tick proved (stateless edge, idempotent pass, DB as arbiter),
   applied where BSDC actually needs the capacity.

2. **Shared packages stay shared.** `undal/packages/` (math, edge, ops,
   types) remains the home of the domain-neutral utilities the workers use;
   nothing in BSDC's mainline imports them today, and nothing needs to —
   they are kept because the workers' typecheck/test gates depend on them.

If a future Undal surface returns, it should be rebuilt against these seams:
workers first (they survived), clients last (they did not).

## 4. The 0234 feed change that shipped with this

The same change lands the homepage feed work the sunset rode along with:

- **Migration 0234** — `feed_candidates` keyset-pages on the composite cursor
  `(published_at, id)` with a partial expression index; a page boundary inside
  a same-instant tie no longer repeats or skips a post.
- **Web + Android** — first screen shows 20 posts; scrolling reveals the next
  20 from the ranked buffer and prefetches the next candidate page before the
  buffer runs dry. Card hydration uses lean projections (`FEED_POST_SELECT`,
  no `body`/`code`) on both platforms; the full row is fetched only by the
  post-detail path. On web the edge SEO fill for `/` now carries the same 20.
- **Push mesh** — the roster generalization described in §3.
