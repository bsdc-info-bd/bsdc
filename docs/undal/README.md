# Undal — repository-grounded launch brief

**Status: product specification and implementation brief only.** These documents do not claim that an Undal application, API, database, deployment, FCM pipeline, or Android release has already been implemented. No Undal application directory or Undal-specific Worker was present when this brief was prepared. The attached logo references are preserved under [`../../brand/undal/`](../../brand/undal/).

Undal is a proposed, standalone, Bangladesh-first, multi-vendor food and grocery ordering and delivery product. It may live in this BSDC repository and use compatible engineering practices, but it is not the BSDC Marketplace, must not silently share BSDC customer data, and must not change BSDC production schemas, authentication claims, Workers, domains, or deployments as a side effect.

## Read in this order

1. [Visual reference analysis](./reference-analysis.md) — what the four supplied logo images actually show and how they should inform the brand.
2. [Architecture decisions and delivery plan](./architecture-decisions.md) — constraints, contradictions to resolve, proposed bounded components, safety conditions, and verifiable milestones.
3. [Production master prompt](./production-master-prompt.md) — copyable instructions for a coding agent with repository access.

## Facts checked in this checkout

The root BSDC README describes a Vite/React/TypeScript multi-app platform, Supabase Postgres as BSDC's relational source of truth, Firebase identity and realtime, ImgBB for public pictures, Cloudflare Pages Functions, and one separate `push-worker/`. The checkout also has a Kotlin/Compose Android application, repository-level GitHub Actions, sequential Supabase migrations, and existing architecture/deployment runbooks. Those are BSDC facts, not proof of Undal implementation or of Undal provider availability.

The supplied Undal brief contains conflicting database instructions (initially shared Supabase, later CockroachDB as the main relational database), unspecified security/payment formulas, impossible-to-guarantee Android killed-app alert requirements, and claims about free-plan limits that need current provider verification. The later, explicit CockroachDB choice is recorded as the **provisional Undal-only default** in the architecture decision log; no BSDC Supabase migration is to be reused or rewritten to achieve it. Before any production code, confirm that this is still the owner's choice and verify actual provider plan, runtime, and feature limits.

## Brand references copied into this repository

- `brand/undal/undal-customer-reference.jpg`
- `brand/undal/undal-customer-burgundy-reference.jpg`
- `brand/undal/undal-partner-reference.jpg`
- `brand/undal/undal-rider-reference.jpg`

These are photographic, embossed-look visual references, not clean transparent production marks. A real implementation should create or commission optimized transparent/vector and app-icon assets while preserving the distinctive Undal bird-and-bundle identity. Do not crop these JPEGs and ship the off-white wall as the app logo.

## Engineering principles

- First inspect the actual branch, working tree, workflows, secrets _by name only_, migrations, Android modules, and tests; preserve unrelated work. Do not assume the current BSDC README describes every uncommitted change.
- Keep the Undal product boundary, domains, project IDs, database, identity authorization, migrations and deployment matrix explicit. Avoid implicit coupling to BSDC production.
- Prefer evidence and small end-to-end slices over promises, speculative feature counts, or a giant rewrite. A test pass is not proof of production provider configuration.
- Empty production state is a first-class state: render “No vendors available yet” and meaningful next steps; never insert fake shops, riders, customers, orders, balances, or reviews.
- Commit only the files belonging to the agreed Undal slice; never sweep the existing working tree into a commit.
- Never put credentials, personal payout numbers, API keys, service accounts, signing material, private document URLs, or production customer records into source, prompts, logs, fixtures, or public artifacts.

## Prompting reality

A single response cannot truthfully deliver 100,000 words, 20,000 lines of tested production code, guarantee exactly 30 responses, or certify “zero errors.” The master prompt replaces output-volume quotas with a staged, resumable delivery protocol, per-slice acceptance criteria, automated checks, provider-verification gates and an honest remaining-risk ledger. The user can paste the short launch block at the end of the master prompt into a coding-agent session and ask the agent to start with planning only.
