# BSDC Push / Notifications / Digest — Forensic Architecture Blueprint

Code-level audit of the complete notification ecosystem (`push-worker/`,
`main-site/functions/api/push/**`, Supabase migrations, Firebase rules,
Android push module, CI/CD). Every claim below cites the file it was read
from; where docs and code disagree, the code is recorded and the drift is
flagged as a gap.

Companion reading: `push-worker/README.md`, `docs/push-runbook.md` (both
describe a single worker — outdated; see §1).

---

## 0. Headline corrections to the brief

| Brief assumption | Reality in code |
|---|---|
| "10 push workers" | **8 deployments** of one codebase: hub `bsdc-push` + 7 satellites (`mail`, `web`, `fcm`, `digest`, `msg`, `load-1`, `load-2`). Verified by `push-worker/scripts/verify-worker-routes.mjs` ("all eight Workers configured"). Plus a Pages-Functions fallback layer in `main-site`. |
| "only 1 push-worker" (docs) | The mesh in §1. Docs lag the code by one architecture generation. |
| Undal workers are part of push | **No.** `undal/workers/*` (8 workers) is a separate food-delivery platform (`undal/README.md`) with its own notifications path. Not in this pipeline. |
| Second Firebase project carries push | **No.** `bsdc-second` is corporate-app auth/realtime (`firebase/README.md`, `main-site/src/lib/firebase.ts:15`). Push FCM uses `bsdc-bd` credentials only. |

---

## 1. Worker topology & distribution

One codebase (`push-worker/src/index.ts`, ~5.7k lines non-test), eight
deployments distinguished by `MESH_ROLE` env + separate `wrangler.toml`.
Each owns a custom domain `*.api.bsdc.info.bd` (contract-tested by
`scripts/verify-worker-routes.mjs`).

| Worker (wrangler `name`) | Domain | `MESH_ROLE` | Job | Cron |
|---|---|---|---|---|
| `bsdc-push` (`push-worker/wrangler.toml`) | `push.api.bsdc.info.bd` | `hub` | Owns the clock: hourly cron pass, `/run`, `/webhook`, `/ingest`, mesh fan-out, shard failover | `0 * * * *` (hourly) |
| `bsdc-push-web` (`mesh/web/`) | `web.api.bsdc.info.bd` | `web` | RFC 8291 Web Push transport (VAPID) | — |
| `bsdc-push-fcm` (`mesh/fcm/`) | `fcm.api.bsdc.info.bd` | `fcm` | FCM HTTP v1 transport (data-only, HIGH priority) | — |
| `bsdc-push-mail` (`mesh/mail/`) | `mail.api.bsdc.info.bd` | `mail` | Digest wording: `POST /compose` (bn/en), no bindings, no sends | — |
| `bsdc-push-digest` (`mesh/digest/`) | `digest.api.bsdc.info.bd` | `digest` | Digest due-scan + owns `DigestAlarm` Durable Object | — (alarm-driven) |
| `bsdc-push-msg` (`mesh/msg/`) | `msg.api.bsdc.info.bd` | `msg` | Messenger-only instant pass, per-conversation collapse | — |
| `bsdc-push-load-1` (`mesh/load-1/`) | `load-1.api.bsdc.info.bd` | `load-1` | Hash shard 0 (`hash(uid) % 2 = 0`), non-messenger instant | — |
| `bsdc-push-load-2` (`mesh/load-2/`) | `load-2.api.bsdc.info.bd` | `load-2` | Hash shard 1, failover target for load-1 | — |

Shared entry `push-worker/src/index.ts` dispatches on `MESH_ROLE`:
`mail` → `handleMailRequest` (digest-worker.ts), `digest` →
`handleDigestRequest`, `msg` → `handleMessengerRequest` (msg.ts),
`load-1|load-2` → `POST /shard/run`, `web|fcm|hub` → `POST /internal/run`.

### Bindings (hub `wrangler.toml`)

- **Service bindings** (Worker→Worker, off-internet): `PUSH_WEB`
  (`bsdc-push-web`), `PUSH_FCM`, `PUSH_DIGEST`, `PUSH_MSG`,
  `PUSH_LOAD_1`, `PUSH_LOAD_2`. All optional in code — a missing binding
  degrades that half to the hub-local engine (`MESH_DIRECT=1` forces it).
  Wrangler still refuses a binding to an undeployed Worker, so deploy
  order is contractual: mail → web → fcm → digest → msg → load-1 →
  load-2 → hub (`.github/workflows/deploy.yml`, push job; a partial mesh
  aborts the release).
- **Durable Objects**: `DIGEST_ALARM` on `bsdc-push-digest` only,
  `new_sqlite_classes = ["DigestAlarm"]`, single instance named `digest`
  (`push-worker/src/digest-do.ts`). The hub binds it cross-script
  (`script_name = "bsdc-push-digest"`) solely to arm it.
- **Analytics Engine**: `PUSH_ANALYTICS` → dataset `bsdc_push_delivery`
  on hub/web/fcm/digest/msg/load-1/load-2 (not mail). One point per pass,
  no tokens/bodies (`src/telemetry.ts`).
- **Queues**: consumer handler exists (`queue()` in index.ts) but the
  `[[queues.*]]` blocks are **commented out** in wrangler.toml — the burst
  path is compiled, not provisioned.
- **KV**: `PUSH_TOKEN_CACHE` is read by `fcm-core.ts` (FCM OAuth2 token
  cache) but **bound in no wrangler.toml** — token caching silently falls
  back to per-isolate module memory.
- No D1, no Hyperdrive anywhere in the mesh.

### Fan-out & sharding logic

- `runMesh` (mesh.ts): parallel calls to bound transports; a sibling that
  throws is replaced by the local engine for its half (`runInstantFallback`),
  never by a recursive mesh call (which could double-send).
- Shards (shard.ts): `hashUid` = FNV-1a 32-bit; `shardOf(uid) = hash % 2`.
  Per-isolate circuit breaker (3 failures → cooldown) picks load-1→load-2
  failover; breaker memory is per-isolate by design.
- Internal auth (`mesh-http.ts`): `Authorization: Bearer` must equal
  `PUSH_INTERNAL_SECRET` **or** `PUSH_FLUSH_SECRET` (≥32 chars, constant-time
  `sameSecret`), plus `x-bsdc-app: push-mesh` header expected on calls.

### Delivery engine (`engine.ts`, `deliver.ts`, `crypto.ts`)

- Read: `push_pending_devices` / `fcm_pending_devices` (secret-gated RPCs,
  §2) → `applyGate` (digest cadence + quiet hours + messenger partition)
  → `planDeviceDeliveries` (per-device, per-language words, collapse topic)
  → `deliver` (concurrency waves of 10, `CONCURRENCY = 10`) →
  `push_mark_device_deliveries` (per-device receipts) or `push_mark_devices`
  (whole-notification, only when complete) → `push_kill_device` /
  `push_flag_invalid_device` pruning.
- Caps: `MAX_PER_RUN = 400`, `DEFAULT_LIMIT = 200`, lookback 72 h
  (DB clamps 1–336 h, limit ≤500).
- RFC 8291 (`crypto.ts`): ECDH `aes128gcm` content encoding, VAPID JWT
  (ES256, PKCS#8 DER raw conversion), payload ceiling 3,800 bytes,
  TTL 24 h (0 for call rings), urgency always `high`, `Topic` header =
  collapse topic (`c-<conversation_id>` for messenger).
- FCM (`fcm-core.ts`): HTTP v1, service-account JWT → OAuth2 token
  (memory → optional KV cache), data-only HIGH priority payloads,
  `collapse_key` from the same topic.

### Secrets (per worker, via `wrangler secret bulk` in deploy.yml)

`SUPABASE_URL`, `SUPABASE_ANON_KEY` (publishable; **never** service key),
`PUSH_FLUSH_SECRET` (must equal `bsdc.push_settings.flush_secret`),
`PUSH_INTERNAL_SECRET` (mesh bearer, optional), `PUSH_VAPID_PRIVATE_KEY` /
`_PUBLIC_KEY` / `_SUBJECT` (web-transport workers), FCM credentials as
either `FIREBASE_SERVICE_ACCOUNT_BSDC_BD` (JSON) or split
`FB_PROJECT_ID`/`FB_CLIENT_EMAIL`/`FB_PRIVATE_KEY` (fcm worker).

---

## 2. Database & realtime layer

### Tables

| Table | Origin | Role |
|---|---|---|
| `public.notifications` | 0007 + later alters | Inbox rows: `id, uid, actor_uid, kind, post_id, comment_id, body(≤280), read_at, created_at` + `seq bigint`, `pushed_at`, `fcm_pushed_at`, `target_url`, `subject_key`, `conversation_id`. Unique `(uid, actor_uid, kind, post, comment)` dedupe index. |
| `public.push_subscriptions` | 0060 | Web Push endpoints: `endpoint, p256dh, auth, uid, language, dead_at, last_used_at` |
| `public.fcm_devices` (tokens) | 0085 | FCM registration tokens per user/platform (`fcm:`-prefixed client-side, `push-repository.ts`) |
| `bsdc.push_settings` | 0060 | Key-value secrets for SQL: `flush_secret`, `worker_url`. RLS on, zero policies (deny-all) |
| `bsdc.push_device_deliveries` | 0090 | Per-(notification, endpoint) send receipts — the dedupe ledger |
| `bsdc.fcm_device_deliveries` | 0090 | FCM twin of the above |
| `bsdc.push_content_cursors` | 0090 | Per-endpoint `last_seq` cursor for wake-fetch (`/api/push/content`) |
| `bsdc.personalized_digest_log` | 0227 | Idempotency per (uid, date, cadence) for affinity digests |
| `bsdc.user_affinity_scores`, `bsdc.post_view_events` | 0227 | Affinity engine inputs |

### Secret-gated RPC surface (anon-executable, `42501` without secret)

Verified via `bsdc.push_secret_matches(p_secret)` (0060, hardened 0204)
inside SECURITY DEFINER functions granted to `anon`:

- Delivery: `push_pending_devices`, `fcm_pending_devices`,
  `push_mark_devices`, `push_mark_device_deliveries`,
  `fcm_mark_devices`, `fcm_mark_device_deliveries`,
  `push_kill_device`, `push_flag_invalid_device`, `fcm_*` twins
- Smart: `personalization_instant_candidates`, `*_daily_candidates`,
  `*_daily_content`, `*_commit_batch`, `*_complete_daily`,
  `*_due_content_batch`, `*_due_content_complete`
- Streaks: `create_due_streak_reminders` (0215)
- Affinity cron: `bsdc.refresh_tag_materialized_views` + daily-digest
  generation RPC (0227), called from hub cron

Prefs live on `profiles` (0205): `notification_digest_mode`
(`instant|hourly|daily|weekly|off`), quiet-hours window + timezone
(default `Asia/Dhaka`), urgent-bypass flags; `notification_should_push`
(0217) enforces quiet hours/cadence inside the pending-devices read.

### Triggers & dispatch (the critical path)

`notifications_instant_push` (0090, replaced 0110): **AFTER INSERT OR
UPDATE OF seq, FOR EACH STATEMENT** → `bsdc.trigger_instant_push_dispatch()`
reads `flush_secret` + `worker_url` from `bsdc.push_settings`, then
`net.http_post` (pg_net) to `{worker_url}/run?limit=40` with
`Authorization: Bearer <secret>`, timeout 2.5–4 s, **all exceptions
swallowed** (a failed wake can never roll back the member's write).
Fallback target when `worker_url` unset: `https://www.bsdc.info.bd/api/push/run?limit=40`.

No `pg_cron` jobs exist for push anywhere in `supabase/migrations/`
(grep-verified) — scheduling is 100% Cloudflare-side.

### Firebase (`bsdc-bd`)

- RTDB `firebase/database.rules.json`: default deny; `presence/$uid`
  (owner-write, validated state enum), `typing/$threadId/$uid` (owner-only
  read/write), `counters/$scope` (auth-read, server-write). Presence and
  typing are client-driven (`src/lib/realtime/presence.ts` registers
  `onDisconnect` cleanup); push workers never touch RTDB.
- Firestore rules exist (`firebase/firestore.rules`) for runtime config/
  flags only. No push path reads Firestore.

---

## 3. Client & mobile parity

**Web subscription** (`src/lib/push/push-repository.ts`):
`registerPushSubscription` persists endpoint/keys/language via Supabase;
`registerFcmToken` handles FCM web tokens (`fcm:` prefix in the same
device table family). SW (`src/sw.ts`): `push` → showNotification from
payload (or wake-fetch via `/api/push/content` cursor flow for empty
pokes), `notificationclick` → focus/open deep link from payload `url`,
`pushsubscriptionchange` → re-register. Timezone: member profile tz
drives quiet hours + digest due (`quiet-hours-repository.ts`).

**Instant wake (client-driven)**: after a browser write,
`wakePushDelivery()` (`src/lib/push/wake.ts`, 80 ms debounce, 350 ms min
gap) POSTs `/api/push/wake` with the member's Firebase ID token →
Pages Function verifies JWT, rate-limits per-IP/per-UID, then executes
the flush with `PUSH_FLUSH_SECRET`.

**Pages Functions layer** (`main-site/functions/api/push/`):
`config` (public VAPID key), `content` (cursor-based words fetch),
`wake` (member-auth trigger), `run` (secret-gated; forwards to worker
`/run` if `PUSH_WORKER_URL` set, else runs a **local duplicate engine**),
`flush` (legacy body-less signed wake-up; superseded by `run`).

**Android** (`android-app/core/push/`): `BsdcFirebaseMessagingService`
handles data-only FCM payloads, renders via notification manager,
token rotation re-registers to the same backend tables. Order-alarm
service is audio-only. Web/Android parity is real: identical RPC +
delivery semantics, different last-mile transport.

---

## 4. End-to-end sequence

```mermaid
sequenceDiagram
    participant DB as Supabase (notifications)
    participant PG as pg_net trigger<br/>notifications_instant_push
    participant HUB as bsdc-push (hub)
    participant WEB as bsdc-push-web
    participant FCM as bsdc-push-fcm
    participant MSG as bsdc-push-msg
    participant SH as bsdc-push-load-1/2
    participant PS as Push Service (FCM/Mozilla/Apple)
    participant DEV as Device (SW / Android)

    Note over DB,DEV: Instant path (statement-level trigger)
    DB->>PG: INSERT/UPDATE notifications
    PG->>HUB: POST /run?limit=40 (Bearer flush_secret)
    HUB->>HUB: runMesh(): shards + transports in parallel
    HUB->>SH: /shard/run (hash(uid)%2, messenger skipped)
    HUB->>MSG: messenger kinds only (collapse c-&lt;conv&gt;)
    HUB->>WEB: /internal/run (web devices)
    HUB->>FCM: /internal/run (android/web tokens)
    WEB->>PS: RFC8291 encrypted POST (VAPID JWT, Topic)
    FCM->>PS: HTTP v1 data-only HIGH
    PS->>DEV: wake device
    DEV->>DEV: SW push handler → notification (deep link)

    Note over DB,DEV: Safety net + scheduled intelligence (hourly cron)
    HUB->>DB: create_due_streak_reminders
    HUB->>DB: smart daily/due-content scans (personalization_*)
    HUB->>DB: refresh_tag_materialized_views + affinity digests
    HUB->>DB: pending-devices sweep (72h lookback)

    Note over DB,DEV: Digest path (alarm-accelerated)
    HUB->>HUB: arm DigestAlarm (15-min grid, DO in bsdc-push-digest)
    HUB->>DB: digest due scan (member tz, DIGEST_HOUR=8 local)
    HUB->>MAIL: /compose wording (bn/en)
    HUB->>WEB: one collapsed push per member
    HUB->>FCM: one collapsed data push per member
```

---

## 5. Free-tier & limits audit

| Constraint | Reality | Headroom / risk |
|---|---|---|
| Workers requests (free 100k/day) | Hub cron hourly = 24/day; DigestAlarm 15-min grid = 96/day (digest worker); pg_net wakes are traffic-proportional (one per notifications *statement*); mesh fan-out adds ≤6 binding calls per pass | Comfortable until ~thousands of notifications/day; pg_net is the unbounded term |
| Subrequests (free 50/invocation) | Engine runs sends in waves of 10 concurrent, but **total** subrequests per invocation still sum: pending read + prefs + 1/send + batched marks + per-dead-endpoint kill/flag RPCs in unbounded `Promise.all`. A 200-row × multi-device pass can exceed 50 and fail mid-pass (marks already written protect correctness, not completeness) | **Main scaling ceiling** — needs per-pass subrequest budgeting |
| Cron triggers | 1 hourly cron total (hub). No GH Actions push schedules (only deploy + weekly marketplace freshness) | Fine; but "every minute" in code comments is false (§6.3) |
| Durable Objects | 1 DO class, SQLite-backed (`new_sqlite_classes`), free-plan eligible | Single named instance = single alarm writer; pass is idempotent so overlap is safe |
| KV | `PUSH_TOKEN_CACHE` referenced, never bound | FCM OAuth token re-minted per cold isolate (latency, not correctness) |
| Queues | Handler compiled, binding commented out | No burst absorption; viral-post statement storm hits hub directly |
| Analytics Engine | Dataset bound on 7/8 workers | Data exists; no alerts/dashboards defined in repo |

---

## 6. Architectural gaps (must solve before Parts 2–3)

1. **`/webhook` is dead code.** The hub implements a targeted
   `POST /webhook` (kind/uid-aware dispatch, index.ts), but the DB trigger
   (0110) posts to `/run?limit=40`; pointing `worker_url` at `/webhook`
   yields `/webhook/run` (404). Either wire the trigger to send the event
   body to `/webhook`, or delete the endpoint — today it misleads audits
   exactly like this one.
2. **No atomic claim/lease.** `push_pending_devices` is a plain
   `STABLE` SELECT; dedupe relies on receipts written *after* send.
   Concurrent passes (pg_net wake + hourly cron + alarm + manual `/run`)
   can read the same rows and double-send. Messenger collapse hides this;
   ordinary notifications don't collapse. Needs `FOR UPDATE SKIP LOCKED`
   claim or lease column.
3. **Doc/code drift on cadence.** `index.ts` header: "a cron every minute
   is the real path." Wrangler: hourly cron; pg_net is the real path.
   `push-worker/README.md` likewise describes one worker. Ops runbooks
   built on these texts will misdiagnose latency incidents.
4. **Two engines to keep in sync.** Pages `api/push/run.ts` (+ `_fcm.ts`)
   re-implements landing/marking rules as a fallback when
   `PUSH_WORKER_URL` is unset. Every engine change must be made twice or
   the fallback silently diverges (`PUSH_DISABLE_LOCAL_FALLBACK` exists
   but is opt-in).
5. **Mesh auth accepts the flush secret everywhere.** Any satellite
   `/internal/run`, `/shard/run`, `/msg/run`, `/compose` accepts the
   DB-registered flush secret as fallback bearer. One secret guards DB
   reads *and* mesh control plane; `PUSH_INTERNAL_SECRET` should become
   mandatory and the fallback removed.
6. **Unbound KV + commented-out queue** (§5): token-cache and burst paths
   exist in code but not in deployment config — features that look
   provisioned and aren't.
7. **Subrequest budget unmanaged** (§5): unbounded parallel kill/flag
   calls and uncapped per-pass sends vs the 50-subrequest free ceiling.
   Parts 2–3 (more digest/smart volume) will hit this first.
8. **Silent wake failures.** Trigger swallows all pg_net exceptions and
   the hub `/webhook` path is fire-and-forget `waitUntil` + 202. Missed
   wakes surface only via the hourly sweep (≤60 min late, within 72 h
   lookback). No dead-letter signal in repo (Analytics Engine dataset
   exists; no alert definitions).
9. **Timezone seams.** Digest due uses member tz correctly (digest.ts
   `digestDue`), but affinity daily generation in the hub cron keys
   idempotency on the **UTC** date (`toISOString().slice(0,10)` in
   `runAffinityCron`) — +06:00 members get digest-date skew near midnight.
10. **Shard count is compile-time 2** (`SHARD_COUNT`, FNV `hash % 2`)
    with load-1 primary bias; a third shard needs coordinated config +
    the `/shard/run` contract already carries `of`, so the path exists —
    but breaker/failover semantics assume exactly two.
11. **Digest double-drive.** Hub cron arms the DO alarm *and* (per
    digest-worker) the alarm runs the same pass; idempotency makes this
    safe but doubles due-scan reads. Acceptable, worth knowing before
    adding expensive Part 2/3 scans to the same tick.
12. **Undal is a separate universe** (own 8 workers, D1, dispatch mesh).
    Any "unified notifications" Part 3 design must treat it as a foreign
    system with an API boundary, not as mesh members.

### Ready-for-Part-2 assets (already in place)

Digest cadence + quiet hours + urgent bypass (0205), per-device delivery
ledger (0090), affinity scores + personalized digest log (0227),
smart candidate/commit pipeline with caps (0217 + `smart.ts`), streak
reminder RPC (0215), Analytics Engine telemetry, and a secret-gated RPC
style that lets new intelligence stay key-less. The gaps above are
plumbing, not foundations.

---

## Part 2 implementation (migration 0232 + coordinator + GH fallback)

The gaps named in §12 are closed as follows (branch `arena/f33bf06a-bsdc`):

1. **Atomic claiming (gap: double-send race).** `push_claim_devices` /
   `fcm_claim_devices` (0232 §4) lease each (notification, device) pair for
   300 s in `bsdc.push_device_claims` / `bsdc.fcm_device_claims`; concurrent
   passes receive disjoint pairs. The engine (`claimOrPending`) tries the
   claim routine first and falls back to the legacy pending read on a 404,
   so a database one migration behind keeps delivering. Gate-held rows
   release their leases immediately (`push_release_claims` /
   `fcm_release_claims`, §5) — otherwise an instant pass that holds a
   digest-mode row would starve the digest pass later in the same tick.
   The digest candidate read (`dueMembers`) intentionally stays on the
   pending routines: it selects candidates, it does not deliver device rows.
2. **Timezone as data.** `profiles.timezone` (0232 §1) mirrors
   `quiet_hours_tz`; `update_my_timezone()` is the only client writer.
   Web (`syncMyTimezone` in `push-repository.ts`, on every push/FCM
   registration) and Android (`BsdcPushRegistrationManager`, every token
   registration) both sync from the device zone — parity PASS, zero drift.
3. **Three-window streaks.** `create_due_streak_reminders` (0215 extended)
   now fires morning (member's `streak_reminder_time`, default 09:00),
   evening (19:00) and critical (22:30, `"Only 90 minutes left to save your
   N-day BSDC streak!"`), ledger-deduped per window via
   `member_reminder_ledger.window`; critical > evening > morning in a
   catch-up pass, at most one streak notification per pass.
4. **Minimum-6 engagement quota.** `ensure_daily_engagement` (0232 §3)
   runs in deterministic buckets (`(hashtext(uid) & 2147483647) % 10`),
   tracks per-member local-day delivery in
   `bsdc.daily_engagement_quotas`, and synthesizes at most one spaced
   (≥2 h) community-pulse fallback per under-quota member — never in quiet
   hours, never 23:00–07:00 local, never for `digest_mode='off'` members.
   Deferred members are returned to the caller for coordinator arming.
   The hub cron runs one rotating bucket per tick (full rotation every
   10 h); the GitHub workflow runs the same bucket every 30 min plus a
   full Sunday sweep.
5. **Per-user coordinator DO.** `UserNotificationCoordinator`
   (`push-worker/src/coordinator-do.ts`, owned by `bsdc-push-digest`,
   bound as `COORDINATOR` on hub + digest) is one SQLite instance per
   member named by uid. Its alarm runs the single-member engagement pass
   (`p_uid`) and re-arms at the next allowed local boundary
   (`nextAllowedAt`, Intl-based, with the 07:00/23:00 window arithmetic).
6. **GitHub fallback scheduler** (`.github/workflows/digest-scheduler.yml`,
   every 30 min + `workflow_dispatch`): engagement bucket + streak windows
   via the same secret-gated RPCs, one hub `/run` delivery pass, and
   guarded expired-claim cleanup when `SUPABASE_DB_URL` is present. It is
   a safety net, not a second engine: every RPC is idempotent, so overlap
   with the hub cron costs reads, not duplicate sends.

Worker topology honesty: the mesh remains **8 deployments** (hub + mail /
web / fcm / digest / msg / load-1 / load-2). Part 2's "10-way sharding"
lives in the database bucket rotation (`% 10`), not in ten Workers —
free-tier request budget (100k/day across all workers) is spent on one
cohesive codebase selected by `MESH_ROLE`, as Part 1 verified.

Operator checklist for Part 2: apply migration 0232 in Supabase; redeploy
the push mesh (digest worker first for the new DO class migration, then
the hub for the `COORDINATOR` binding); confirm `PUSH_FLUSH_SECRET` repo
secret equals `bsdc.push_settings.flush_secret` for the GH workflow;
optionally set `SUPABASE_DB_URL` for the cleanup tier.

---

## Part 3 implementation (Workers AI tips + migration 0233)

**Budget mathematics.** Generation is decoupled from distribution: a tip is
generated once and matched to members in SQL, so inference cost is a function
of the daily pool, never the audience. The pool is sized from active members
`U` (`ai_daily_budget`) through fixed tiers — one-per-member below 50, then
50 / 100 / 200 / 500 / 1,000 — and bounded by three brakes in
`ai-digest-worker/src/budget.ts`: the tier, the absolute 1,500/day generation
cap, and a Neuron circuit breaker at 9,000 estimated Neurons (≈6 per
generation at `max_tokens` 512; measured usage replaces the estimate when the
runtime reports it). 1,500 × 6 = 9,000 < 10,000 free-tier Neurons, so the
worst legal day fits the free tier at 50 users and at 100M users alike.
`scripts/verify-ai-notifications.mjs` proves this by simulation (10 vs
10,000,000 members, second-run-same-day included) and that every member
reaches ≥6 notifications/day with zero tip repeats across a week.

**Pipeline.** Daily cron (`bsdc-ai-tips`, 02:00 UTC) → `ai_daily_budget` →
`planPoolSize` → `llama-3.2-1b-instruct` waves of 5 → strict-JSON parse +
schema sanitation (`parseGeneratedTip`: title ≤60, summary ≤140, tags
sanitized, difficulty enum, markdown ≥120 chars) → `ai_publish_tips`
(secret-gated; validates again server-side, de-duplicates slugs with `-2`/`-3`
suffixes, inserts as published) → `ai_record_generation` (feeds the breaker)
→ `ai_fanout_tips` (≤2/member/day, skills/interests tag overlap then newest,
`bsdc.ai_tip_deliveries` seen-ledger, smart-daily-target respected) →
notifications enter the existing mesh via the insert trigger. The GitHub
fallback workflow also calls `ai_fanout_tips`; overlap is idempotent.

**Publishing surface.** `/tips` (search + tag chips + difficulty filter +
pagination, filters in the query string) and `/tips/[slug]` (MarkdownView
with code highlighting, TechArticle JSON-LD, breadcrumbs) read the public
`list_ai_tips`/`get_ai_tip`/`ai_tip_tags` RPCs. Edge middleware block 1d
writes the per-tip OG/Twitter/canonical/JSON-LD shell from the same read for
crawlers; `sitemap_urls`/`sitemap_sections` gained a `tips` section (0213
definitions extended in 0233) plus `/sitemap-tips.xml`, and tips ride
`/rss.xml`. Android parity: `BsdcRoute.Tips`/`TipDetail`, native list/detail
screens over the same RPCs (`DiscoverRepository.fetchTips/fetchTip/
fetchTipTags`), guest-browsable deep links in `BsdcNavGraph` — parity PASS
with zero baseline drift.

**Operator checklist for Part 3:** apply migration 0233; deploy
`bsdc-ai-tips` (deploy.yml `ai-tips-worker` job wires install/typecheck/test/
deploy + the three secrets from repo secrets); confirm the Workers AI free
tier is enabled on the account. Note honestly: per-generation Neuron cost is
estimated, not metered — if Cloudflare's dashboard shows faster draw, lower
`AI_DAILY_GENERATION_CAP` or `NEURONS_PER_GENERATION_ESTIMATE`; the breaker
architecture absorbs either without code changes to distribution.
