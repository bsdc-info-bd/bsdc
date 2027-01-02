# Undal — monorepo root (zero-CLI)

> **Sunset (0234, 2026-12-31):** the Undal Android app and web apps have been
> removed; only the Workers and shared packages remain. See
> [`../docs/undal-sunset.md`](../docs/undal-sunset.md) for what was removed,
> what kept shipping, and how the workers integrate with the BSDC ecosystem
> now. The handover documents under `docs/undal/` describe the platform as
> built and are kept as history.

**Undal** is the standalone, real-time, on-demand multi-vendor food, home-kitchen
and grocery delivery & pickup platform of the BSDC ecosystem. COD-first, with
bKash / Nagad / Bank payouts, running entirely on free-tier serverless
infrastructure (`PASVL-1.0`).

- Architecture (read first): [`../docs/undal/README.md`](../docs/undal/README.md)
- Layout & 700-line rule: [`../docs/undal/01-monorepo-layout.md`](../docs/undal/01-monorepo-layout.md)
- Schemas (Supabase + D1): [`../docs/undal/02-data-architecture.md`](../docs/undal/02-data-architecture.md)
- API contracts: [`../docs/undal/03-api-contracts.md`](../docs/undal/03-api-contracts.md)
- Math & state machines: [`../docs/undal/04-ai-math-statemachines.md`](../docs/undal/04-ai-math-statemachines.md)
- CI/CD, signing, secrets: [`../docs/undal/05-cicd-secrets.md`](../docs/undal/05-cicd-secrets.md)
- Build roadmap (Responses 3–30): [`../docs/undal/06-execution-roadmap.md`](../docs/undal/06-execution-roadmap.md)

---

## Zero-CLI rule

Everything runs in **GitHub Actions**. There is no required local setup.

| You want to… | Do this in the browser |
|---|---|
| Change code | Edit the file on GitHub (or via the agent) → commit to your branch |
| Run tests / typecheck | Push. `undal-ci.yml` runs and reports on the commit |
| Deploy Workers | Merge to `main` → `undal-deploy.yml` deploys and smoke-tests `/health` |
| Migrate the database | Change a file in `supabase/migrations/` → push → `undal-database.yml` proves and applies it |

No `npm install`, no `wrangler`, no `gradlew`, no Supabase CLI on a tablet.

---

## Status of this repository state

This tree now holds **Responses 1 and 2**. Response 1 delivered the
architecture docs, the Supabase schema + RLS migrations (`0154`, `0155`), the
D1 schema and the four Undal workflows. Response 2 adds the UX/design system
(`docs/undal/07-ux-screenshot-analysis.md`) and `@undal/shared-math`: the real,
tested fare, order, ranking, invoice and state-machine code that every later
response calls into.

```
undal/
├── apps/       # web (undal-mn-bsdc) + admin (undal-admin-bsdc) — Response 3+
├── workers/    # 8 Workers; tracking/schema.sql (D1) ships now
├── packages/
│   └── shared-math/   # 77 tests: money, fare, order, ranking, invoice, lifecycle
├── android/    # Kotlin + Compose, 3 flavors — Response 15+
├── supabase/   # checks/ SQL assertions run in CI (no seed data)
└── scripts/    # file-size and zero-mock gates, both enforced in CI
```

`docs/undal/04-ai-math-statemachines.md` is the specification; `shared-math` is
the implementation, and its test suite reproduces the worked examples in §7
number for number. Where the two disagreed, the blueprint was corrected — see
the note under Example C.

There is **no mock, demo, seed, or placeholder code anywhere** in Undal. Any
list with no data renders an explicit empty state ("No vendors available in
your area yet.") — never fabricated rows.

---

## Deployables

| Kind | Name | Domain |
|---|---|---|
| Pages | `undal-mn-bsdc` | `undal.bsdc.info.bd` |
| Pages | `undal-admin-bsdc` | `admin.undal.bsdc.info.bd` |
| Worker | `undal-core` | `core.api.undal.bsdc.info.bd` |
| Worker | `undal-brain` | `brain.api.undal.bsdc.info.bd` |
| Worker | `undal-realtime` | `realtime.api.undal.bsdc.info.bd` |
| Worker | `undal-notifications` | `notifications.api.undal.bsdc.info.bd` |
| Worker | `undal-dispatch` | `dispatch.api.undal.bsdc.info.bd` |
| Worker | `undal-tracking` | `tracking.api.undal.bsdc.info.bd` |
| Worker | `undal-hybrid-core` | `hybrid-core.api.undal.bsdc.info.bd` |
| Worker | `undal-admin` | `admin.api.undal.bsdc.info.bd` |
| Worker | `undal-advanced-brain` | `advanced-brain-ai.api.undal.bsdc.info.bd` |
| Worker | `undal-hybrid` | `hybrid.api.undal.bsdc.info.bd` (configurable) |

---

## Non-negotiables

1. **≤700 lines per source file** — CI enforces it (`undal-ci.yml` → `file-size`).
2. **No paid services** — no paid AI APIs, no CPC ads, no paid DB, no paid maps.
3. **Money in poisha (integers)** — no floats for money, ever.
4. **RLS on every `undal_` table** — no exceptions, no service-only tables.
5. **Idempotent migrations** — CI applies the whole chain twice on empty Postgres.
6. **Empty states are features** — "no data" is a designed screen, not a bug.

---

## Working locally is optional

If you ever *do* use a machine with a terminal, the npm workspace scripts mirror
the CI jobs. From `undal/`:

```
npm install            # workspace install (packages, workers, apps)
npm test               # every workspace's tests
npm run typecheck      # strict tsc, no emit
npm run verify         # file-size + zero-mock + typecheck + test, i.e. CI locally
```

That is a convenience for contributors, never a requirement for shipping Undal.
