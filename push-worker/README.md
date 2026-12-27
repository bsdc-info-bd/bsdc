# BSDC push worker

The reason a notification arrives on a phone whose browser is closed.

A mesh of eight Cloudflare Workers, on the free plan, built from one npm package
and one shared engine. It wakes a device with the words already encrypted into
the push. It is the primary delivery path; `main-site/functions/api/push/flush.ts`
is the fallback that sends an empty wake-up, and `main-site/functions/_fcm.ts`
mirrors the same flat payload for the Pages fallback.

## The eight Workers

| Worker | Config | Role |
| --- | --- | --- |
| `bsdc-push` | `wrangler.toml` | **The hub.** Cron every minute, the optional queue, `POST /run`, `POST /ingest`, `GET /health`. Fans out to the siblings over service bindings. |
| `bsdc-push-web` | `mesh/web/wrangler.toml` | RFC 8291 Web Push transport (`POST /internal/run`, `DIGEST_GATE=instant`). |
| `bsdc-push-fcm` | `mesh/fcm/wrangler.toml` | FCM HTTP v1 transport (`POST /internal/run`, `DIGEST_GATE=instant`). |
| `bsdc-push-digest` | `mesh/digest/wrangler.toml` | Keeps the 0205 digest promise: who is due an `hourly` / `daily` / `weekly` summary, the per-member send, and the `DigestAlarm` Durable Object. |
| `bsdc-push-mail` | `mesh/mail/wrangler.toml` | The digest wording: one banner in Bangla and English (`POST /compose`). |
| `bsdc-push-msg` | `mesh/msg/wrangler.toml` | The messenger pipeline: `message`, `group_message`, `call`, `call_missed`, `reaction_message`, `read_receipt` and anything under `/messages`, immediate and collapsed per conversation (`POST /msg/run`). |
| `bsdc-push-load-1` | `mesh/load-1/wrangler.toml` | Consistent-hash load shard 1: the non-messenger instant pass for `hash(uid) % 2 == 0` (`POST /shard/run`). |
| `bsdc-push-load-2` | `mesh/load-2/wrangler.toml` | Consistent-hash load shard 2: the non-messenger instant pass for `hash(uid) % 2 == 1` (`POST /shard/run`). |

All eight run `src/index.ts`, selected by `MESH_ROLE` (`hub`, `web`, `fcm`,
`digest`, `mail`, `msg`, `load-1`, `load-2`). The seven siblings each have a dedicated `*.api.bsdc.info.bd` custom domain, provisioned by Wrangler from the checked-in `routes` setting. They expose no unauthenticated delivery operation and no cron: the hub owns the clock and reaches them through
service bindings (`PUSH_WEB`, `PUSH_FCM`, `PUSH_DIGEST`, `PUSH_MSG`,
`PUSH_LOAD_1`, `PUSH_LOAD_2`, and from the digest Worker `PUSH_MAIL`,
`PUSH_WEB`, `PUSH_FCM`).

**It degrades into the single Worker it used to be.** With no bindings — or
with `MESH_DIRECT=1` — the hub runs the engine itself. If a sibling is missing
or silent, the hub runs that half in place for the `instant` gate. Digest
banners fall back to local wording when the mail Worker cannot be reached, and
a silent load shard is failed over to its sibling (which is asked once to cover
the whole uid space) behind a per-isolate circuit breaker.

## What it does

| Trigger | What happens |
| --- | --- |
| **cron, every minute** (`scheduled`, hub) | On a five-minute planning grid, scans newly due content and ranks smart recommendations for member-local 06:00 and 20:00 boundaries; arms the digest alarm when bound, then runs the mesh pass: `msg-worker` delivers messenger rows immediately, the load shards take the non-messenger instant pass, the transports deliver what is still pending, the digest Worker releases due digests, and the counters are summed. |
| **alarm, every 15 minutes** (`DigestAlarm`, `bsdc-push-digest`) | Runs the digest pass at boundary time on its own schedule, records the run, and re-arms for the next grid boundary. The hub cron remains the floor. |
| **queue** (optional, off by default) | The same mesh pass, for a burst the cron should not have to wait a minute for. |
| **`GET /health`** | Whether the deployment is configured, and for the hub which siblings are bound (`mesh`, `workers`, `alarm`). No secret required, no secret disclosed. |
| **`POST /run`** | An authenticated pass, for an operator or `main-site/functions/api/push/run.ts`. |
| **`POST /ingest`** | The hub's bearer-gated content webhook. It scores public post, comment and job candidates and commits only strong instant matches; it does not send a push itself. |
| **`POST /internal/run`** | A sibling transport pass, bearer-gated (`PUSH_INTERNAL_SECRET` or `PUSH_FLUSH_SECRET`). |
| **`POST /internal/msg`** | The messenger pipeline's pass, bearer-gated. |
| **`POST /shard/run`** | A load shard's pass (`shard: load-1 \| load-2 \| all`), bearer-gated. |
| **`POST /digest`** | The digest Worker's tick, bearer-gated. |
| **`POST /compose`** | The mail Worker's wording endpoint, bearer-gated. |

## Smart recommendations

The hub also owns the automatic recommendation planner. Database webhooks call
`POST /ingest` with the existing `PUSH_FLUSH_SECRET`; the hub calls the
secret-gated candidate and commit RPCs, then writes ordinary rows to
`public.notifications`. Web Push, FCM, digest delivery, receipts and deep links
therefore remain the existing mesh rather than a second transport.

Each eligible member has a daily target from **5 to 20** (default **5**) in
their own local timezone. The planner runs at local 06:00 and 20:00, reserving
two morning slots for strong instant alerts and filling the evening remainder.
Relevant matches (score at least 20) are selected first. The Worker follows
40-item content cursors until it has enough relevant matches or exhausts the
catalog; only then does it use lower-priority public community activity, and
only when `smart_fallback_enabled` is true. Instant webhooks require a score of
at least 70. A five-minute, ten-minute-overlap due-content scan also feeds
future publications into that same instant planner when their time arrives.
The Worker calls the secret-gated `personalization_due_content_batch` companion
for at most five items per invocation; it rotates pending rows by last-scan
time, while the original `personalization_due_content` cursor API remains
available for ascending keyset pagination. The database rechecks
public/visible content, blocks, muted tags, language and
sensitive-content preferences, deduplication, digest/off state and the
per-local-day cap at commit time. Quiet hours continue to hold delivery through
the existing notification policy.

No service-role key, Python runtime or additional Worker is required.

**The payload.** Every platform gets the same flat, **data-only** envelope: nine
string-valued schema keys (`type`, `worker_source`, `title`, `body`,
`deep_link`, `channel_id`, `collapse_key`, `timestamp`, `metadata_json`) plus
the legacy aliases installed clients read (`url`, `path`, `tag`, `topic`,
`icon`, `kind`, `sent_at`, and the optional `notification_id`, `actor_name`,
`conversation_id`, `post_id`, `alarm`). There is no `notification` block, no
`android.notification`, no `webpush.notification` and no `apns.alert` —
`android`/`webpush`/`apns` carry only priority, TTL, collapse key and
`content-available`. A call ring is ephemeral (`ttl: 0s` / Web Push `TTL: 0`);
everything else lives a day. FCM `429`/`5xx` answers are retried with
exponential backoff and jitter (honouring `Retry-After`); tokens are cached for
50 minutes in isolate memory and, when `PUSH_TOKEN_CACHE` (KV) is bound, across
isolates.

**Delivery telemetry.** When the optional `PUSH_ANALYTICS` dataset is bound,
each pass writes one data point (role, gate, source, counters) through
`ctx.waitUntil()` so it never delays a send; no token, endpoint or notification
body is ever written.

## What it never does

- It never holds a Supabase service key. Every database call is a `security
  definer` function gated on `PUSH_FLUSH_SECRET`, which the database checks.
- It never logs an endpoint, a payload or a token.
- It never sends to a device the database did not name for that notification.
- The Workers have dedicated custom-domain origins; delivery operations are
  bearer-gated and the public `/health` response contains no secrets.

## Layout

```text
src/index.ts          entry for all eight roles: scheduled, queue, fetch (+ DigestAlarm export)
src/mesh.ts           hub fan-out, per-half fallback, load-shard routing + circuit breaker, /internal/run
src/mesh-http.ts      mesh bearer, timed service-binding call, counter fields
src/shard.ts          consistent-hash sharding (hash(uid) % 2) and the per-isolate circuit breaker
src/msg.ts            the messenger pipeline: kind filter, /messages partition, /msg/run, hub delegate
src/telemetry.ts      delivery telemetry through ctx.waitUntil (PUSH_ANALYTICS, never a payload)
src/engine.ts         the shared delivery pass: gates (off/instant/digest), grouping, marking
src/digest.ts         member-local digest boundaries and quiet hours
src/digest-worker.ts  the digest tick, digest counts, mail compose, digest/mail HTTP, alarm arming
src/digest-alarm.ts   the 15-minute alarm grid and its stored record (pure)
src/digest-do.ts      DigestAlarm: the Durable Object behind the event-driven digest engine
src/support.ts        secret compare, bounded JSON body, run limit, counters
src/crypto.ts         RFC 8291: ECDH, HKDF, AES-128-GCM, the aes128gcm frame
src/deliver.ts        the ES256 VAPID token and the POST to the push service
src/fcm-core.ts       the shared FCM SDK: service-account token + cache, flat data-only builder,
                      message shapes per platform, batch dispatch, backoff with jitter
src/fcm.ts            historical import surface re-exporting fcm-core
src/retry.ts          exponential backoff with jitter, Retry-After, bounded retry helper
src/notifications.ts  the words: per kind, per language, grouping, digest banner
src/api.ts            the secret-gated RPC call, with a timeout
src/smart.ts          scoring, due-content scan, cursor pagination, daily fallback and /ingest
src/smart.test.ts     relevance, fallback, cursors, due scan, authentication and shard proofs
src/env.ts            the bindings, read once, validated
src/webcrypto.d.ts    the few Web Crypto types @cloudflare/workers-types omits
mesh/<role>/wrangler.toml  web, fcm, digest, mail, msg, load-1, load-2 configs
```

## Commands

```bash
npm ci
npm run typecheck        # tsc --noEmit
npm run lint             # prettier --check
npm run test             # 186 tests, no account and no network
npm run build            # dry-run bundle of the hub and all seven siblings
npm run dev              # wrangler dev, hub in direct mode locally
npm run deploy:mesh      # mail → web → fcm → digest → msg → load-1 → load-2 → hub
npm run deploy           # hub only
npm run tail             # follow the live log
```

`npm run deploy:mesh` must run in order: a service binding refers to a Worker
that has to exist already, and the hub's `DIGEST_ALARM` binding refers to the
`DigestAlarm` class owned by `bsdc-push-digest`. `deploy.yml` does the same order
and uploads each Worker's least-privilege secret file.

## Secrets

The hub needs these; each sibling receives only the subset its role uses
(`scripts/prepare-firebase-bindings.mjs --push-mesh-split`):

```bash
npx wrangler secret put SUPABASE_URL                     # https://<ref>.supabase.co
npx wrangler secret put SUPABASE_ANON_KEY                # the anon key, NOT the service key
npx wrangler secret put PUSH_FLUSH_SECRET                # >= 32 chars, same as bsdc.push_settings
npx wrangler secret put PUSH_INTERNAL_SECRET             # optional mesh bearer, >= 32 chars
npx wrangler secret put PUSH_VAPID_PUBLIC_KEY
npx wrangler secret put PUSH_VAPID_PRIVATE_KEY
npx wrangler secret put PUSH_VAPID_SUBJECT
npx wrangler secret put FIREBASE_SERVICE_ACCOUNT_BSDC_BD
```

| Worker | Secrets it receives |
| --- | --- |
| `bsdc-push` | all of the above |
| `bsdc-push-web` | `SUPABASE_*`, `PUSH_FLUSH_SECRET`/`PUSH_INTERNAL_SECRET`, `PUSH_VAPID_*` |
| `bsdc-push-fcm` | `SUPABASE_*`, `PUSH_FLUSH_SECRET`/`PUSH_INTERNAL_SECRET`, Firebase |
| `bsdc-push-digest` | `SUPABASE_*`, `PUSH_FLUSH_SECRET`/`PUSH_INTERNAL_SECRET`, VAPID + Firebase (fallback) |
| `bsdc-push-mail` | `PUSH_FLUSH_SECRET`/`PUSH_INTERNAL_SECRET` only |
| `bsdc-push-msg` | `SUPABASE_*`, `PUSH_FLUSH_SECRET`/`PUSH_INTERNAL_SECRET`, VAPID + Firebase |
| `bsdc-push-load-1` / `load-2` | `SUPABASE_*`, `PUSH_FLUSH_SECRET`/`PUSH_INTERNAL_SECRET`, VAPID + Firebase |

The VAPID pair and the flush secret come from `npm run push:keys` in
`main-site/`. A flush secret shorter than 32 characters is treated as no secret
at all and `/run` answers `503` rather than pretending to be authorised.

## Optional bindings

| Binding | Kind | Effect when bound |
| --- | --- | --- |
| `PUSH_MSG` | service (hub) | Messenger rows go out immediately through `bsdc-push-msg`; the hub skips them in its own pass so none is delivered twice. |
| `PUSH_LOAD_1`, `PUSH_LOAD_2` | service (hub) | The non-messenger instant pass is split by `hash(uid) % 2` across the two shards, with `load-1 → load-2` failover. |
| `DIGEST_ALARM` | Durable Object (`bsdc-push-digest`) | `DigestAlarm` fires every 15 minutes and runs the digest pass at boundary time. Declared in `mesh/digest/wrangler.toml` (`new_sqlite_classes`, free plan). |
| `PUSH_TOKEN_CACHE` | KV namespace (hub, transports) | FCM OAuth2 token shared across isolates for 50 minutes. Without it the isolate-memory cache still applies. |
| `PUSH_ANALYTICS` | Analytics Engine dataset | One delivery data point per pass through `ctx.waitUntil()`. Without it the counters still go to the Workers log. |

Every one of these is optional in code: an unbound resource is read as
`undefined`, and the mesh behaves exactly as it did without it.

## Free tier

One cron a minute on the hub is 1,440 invocations a day against 100,000; the
siblings are invoked only when the hub calls them (a handful per tick, or none
when nothing is waiting), and the digest alarm is 96 firings a day. A run with
nothing waiting exits in milliseconds without contacting a push service. There
is no paid dependency anywhere in this package.

## Proving it

```bash
cd push-worker && npx vitest run
```

Fourteen suites, 186 tests, no account and no network: RFC 8291 encryption and the
ES256 token, FCM payload shape and batch dispatch, delivery status mapping,
notification copy, SSRF rules, the HTTP contract, plus the mesh —
`digest.test.ts` (local-clock boundaries, quiet hours, PostgREST preference
reads), `mesh.test.ts` (hub fan-out, per-half fallback, `instant`/`digest`
gates, one-banner digest delivery, internal auth, the mail Worker),
`fcm-core.test.ts` (flat schema on all platforms, collapse keys, ephemeral TTL,
backoff/jitter, `Retry-After`, OAuth token cache, batch groups),
`shard.test.ts` (consistent hash, circuit breaker, shard failover, messenger
partition, telemetry), `smart.test.ts` (relevance, general fallback, content and
user cursors, due-content scans, webhook authentication and daily shard commits)
and `digest-alarm.test.ts` (the
15-minute grid, the `DigestAlarm` run/re-arm, arming from the hub).

The whole path — the keys, the database half, the scheduler, the mesh, what to
look at when it does not arrive — is in [`docs/push-runbook.md`](../docs/push-runbook.md).
