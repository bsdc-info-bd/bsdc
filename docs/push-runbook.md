# Web push, end to end

A notification that reaches somebody whose browser is closed. This is the whole
path, every piece of it, what each piece refuses to do, and how to prove the
thing works without waiting for somebody to follow you.

The sending half is a mesh of eight Cloudflare Workers that share one package
(`push-worker/`) and one engine: `bsdc-push` is the hub with the cron and the
public route, `bsdc-push-web` speaks Web Push, `bsdc-push-fcm` speaks FCM HTTP
v1, `bsdc-push-digest` decides who is due a member digest (and owns the
`DigestAlarm` Durable Object), `bsdc-push-mail` writes the digest banner in
Bangla and English, `bsdc-push-msg` delivers messenger traffic immediately with
per-conversation collapse, and `bsdc-push-load-1` / `bsdc-push-load-2` are the
consistent-hash load shards for the rest of the instant pass (`hash(uid) % 2`).
Deployed on their own they are one Worker; deployed together they degrade into
one Worker whenever a sibling is missing or silent. See
[§5.5](#55-the-mesh-eight-workers-one-engine).

**Contents**

1. [Why it is built this way](#1-why-it-is-built-this-way)
2. [The path a notification takes](#2-the-path-a-notification-takes)
3. [Every piece, and where it lives](#3-every-piece-and-where-it-lives)
4. [Setting it up, in order](#4-setting-it-up-in-order)
5. [The scheduler](#5-the-scheduler)
6. [What a member sees](#6-what-a-member-sees)
7. [Proving it works](#7-proving-it-works)
8. [When it does not](#8-when-it-does-not)
9. [What was deliberately not done](#9-what-was-deliberately-not-done)

---

## 1. Why it is built this way

Three decisions shape everything below, and each one was made against an
alternative that looked easier.

**Two delivery paths, one of them carrying the words.** A push with a body has to
be encrypted for that one subscription: RFC 8291 asks for an ECDH key agreement
against the browser's `p256dh`, an HKDF derivation with its `auth` secret,
AES-128-GCM over the bytes, and a `Content-Encoding: aes128gcm` header. That is
what `push-worker/` does, in `src/crypto.ts`, and it is the primary path — a phone
in a pocket shows the notification without waking the app first.

The older path is kept, and it carries **no** payload: `functions/api/push/flush.ts`
sends an empty wake-up and the service worker asks `/api/push/content` what it
missed. An empty body is the one case the specification sends unencrypted, so
there is nothing to get wrong there, and a device that was asleep for a day is
told about nine things in **one** summary rather than nine separate buzzes. It is
the fallback for a deployment whose Worker is not deployed, has been rolled back,
or is having a bad minute — see [§5](#5-the-scheduler).

**No function in `functions/` holds the Supabase service key.** That is a rule
this repository already had, written at the top of `_rpc.ts`: an edge function
that can bypass row level security is a public endpoint that can bypass row level
security. So the two functions that read other members' notifications are
authorised by a **secret the database checks**, not by a role that bypasses it.
The secret is a row in `bsdc.push_settings`, a table with row level security on,
no policies and no grants, so nothing but the definer functions can read it.
Where the secret is not set — or is shorter than 32 characters — every gated
function refuses, push simply does not run, and nothing else about the site
changes.

**The service worker is written, not generated.** `vite-plugin-pwa` can generate
a worker that precaches and falls back, but a generated worker cannot listen for
anything, and a notification that only arrives while the site is open is not a
notification. So `src/sw.ts` is the worker, the plugin runs in `injectManifest`
mode, and the file keeps every rule the generated one had: the precache manifest,
`/index.html` for a navigation that misses, the same denylist, the same image and
font caches with the same limits. The build reports `mode injectManifest` and
`precache 186 entries`, which is the same count as before the change.

## 2. The path a notification takes

```
somebody reacts to a post
        │
        ▼
bsdc.notify() writes a row into public.notifications      (already existed)
        │
        │   …up to five minutes later…
        ▼
push-worker/ cron (every minute)          the primary path
        │   scheduled()
        ▼
rpc push_pending_devices(secret, limit, lookback)
        │   the database checks the secret, then returns
        │   (notification, uid, endpoint, p256dh, auth, language) rows where
        │   pushed_at is null and the device is live
        ▼
one POST per distinct endpoint, with a body this time
        │   RFC 8291: ECDH against p256dh, HKDF with auth, AES-128-GCM,
        │   Content-Encoding: aes128gcm, Authorization: vapid t=…, k=…
        │   grouping: three likes on one post become one notification that
        │   says three
        ▼
the browser shows it                              (browser closed, phone in a
        │                                          pocket — it works, offline)
        ▼
the member taps it ──► the tab on that page is focused, or the tab is navigated,
                       or a window is opened. Never a second copy of the app.
```

The fallback path, when `PUSH_WORKER_URL` is unset or the Worker does not answer:

```
anything with the secret ──POST /api/push/run──► Pages Function
        │   forwards to the Worker's POST /run first, and on any failure
        ▼
rpc push_pending(secret, limit) ──► empty wake-ups, no body
        ▼
the browser wakes the service worker
        │
sw.ts ──POST /api/push/content──► rpc push_content(endpoint, limit)
        │                            returns what this device has not been told,
        ▼                            and records a private per-device read
showNotification()
```

The database marks `pushed_at` only for notifications whose device was actually
reached. A push service that was merely unreachable leaves the row waiting, and
the next run tries again — a run that fails halfway repeats rather than drops.

## 3. Every piece, and where it lives

| Piece | File | What it is |
| --- | --- | --- |
| Tables and routines | `supabase/migrations/0060_push_reaches_a_closed_browser.sql` | `public.push_subscriptions`, `bsdc.push_settings`, `notifications.pushed_at`, and the seven routines |
| Vocabulary & all-events triggers | `supabase/migrations/0087_notification_vocabulary_expansion.sql`, `0088_realtime_push_overhaul_and_all_events.sql` | Expands `bsdc_notification_kind` (20 kinds), binds realtime `public.notifications` (`REPLICA IDENTITY FULL` + publication), debounced `pg_net` wake-up, and event triggers across interactions, marketplace, learning, and moderation |
| Proof | `main-site/scripts/db-prove/t31.mjs`, `t59.mjs` | Push routing/gating (`t31`) and 20-kind realtime/trigger coverage (`t59`) |
| **Mesh hub** | `push-worker/src/index.ts`, `src/mesh.ts` | `bsdc-push`: the cron (`* * * * *`), the queue, `POST /run` / `GET /health`, and the fan-out to the seven siblings over service bindings |
| **Mesh transports** | `push-worker/mesh/web/wrangler.toml`, `mesh/fcm/wrangler.toml`, `src/index.ts` (`MESH_ROLE=web|fcm`) | `bsdc-push-web` and `bsdc-push-fcm`: each serves one transport through `POST /internal/run` |
| **Mesh digest** | `push-worker/src/digest.ts`, `src/digest-worker.ts`, `src/digest-alarm.ts`, `src/digest-do.ts`, `mesh/digest/wrangler.toml` | `bsdc-push-digest`: who is due a digest (`hourly`/`daily`/`weekly`), the per-member send, and the `DigestAlarm` Durable Object (15-minute alarm grid) |
| **Mesh messenger** | `push-worker/src/msg.ts`, `mesh/msg/wrangler.toml` | `bsdc-push-msg`: messenger kinds only (`message`, `group_message`, `call`, `call_missed`, `reaction_message`, `read_receipt`, `/messages`) on an immediate pass, collapsed per conversation |
| **Mesh load shards** | `push-worker/src/shard.ts`, `mesh/load-1/wrangler.toml`, `mesh/load-2/wrangler.toml` | `bsdc-push-load-1` / `-2`: the non-messenger instant pass split by `hash(uid) % 2`, with `load-1 → load-2` failover behind a per-isolate circuit breaker |
| **Mesh wording** | `push-worker/src/digest-worker.ts` (`composeDigest`), `mesh/mail/wrangler.toml` | `bsdc-push-mail`: one digest banner, Bangla and English, `POST /compose` |
| **Engine** | `push-worker/src/engine.ts` | the shared delivery pass the hub and both transports run, with the `off` / `instant` / `digest` gate |
| **Member rhythm** | `supabase/migrations/0205_realtime_push_eligibility_and_quiet_hours.sql` | `notification_digest_mode` and quiet hours on `public.profiles`, enforced in the pending routines and in `src/digest.ts` |
| **Mesh auth** | `push-worker/src/mesh-http.ts` | the bearer the siblings share (`PUSH_INTERNAL_SECRET`, or `PUSH_FLUSH_SECRET`), and the timed service-binding call |
| **FCM HTTP v1** | `push-worker/src/fcm-core.ts`, `push-worker/src/fcm.ts`, `main-site/functions/_fcm.ts` | the shared FCM SDK — service-account token + cache, the flat data-only payload for every platform, batch dispatch, backoff with jitter — run by `bsdc-push-fcm`, and the Pages fallback that mirrors it |
| **Encryption** | `push-worker/src/crypto.ts` | RFC 8291: ECDH, HKDF, AES-128-GCM, `aes128gcm` framing |
| **The words** | `push-worker/src/notifications.ts` | titles and bodies per kind per language (all 20 kinds), grouping, preview cleaning |
| **Signing (worker)** | `push-worker/src/deliver.ts` | the ES256 VAPID token, per push service origin |
| **Database read (worker)** | `push-worker/src/api.ts` | secret-gated RPC over PostgREST, with a timeout |
| Worker config | `push-worker/wrangler.toml` | cron `* * * * *`, secrets, the optional queue |
| **Scheduler & wake-up endpoints** | `main-site/functions/api/push/{run,wake,config}.ts` | `POST /api/push/run`, authenticated `POST /api/push/wake` (instant delivery), and `GET /api/push/config` (runtime VAPID discovery) |
| Delivery (fallback) | `main-site/functions/api/push/flush.ts` | the empty wake-up, `POST /api/push/flush` |
| Content | `main-site/functions/api/push/content.ts` | what a woken device is told, `POST /api/push/content` |
| The worker | `main-site/src/sw.ts` | `push`, `notificationclick`, `pushsubscriptionchange`, live tab broadcast (`bsdc:notification`), and the `onBackgroundMessage` handler that draws the flat data-only FCM payload |
| Live web updates | `main-site/src/hooks/use-notification-realtime.ts`, `main-site/src/lib/notifications/notification-channel.ts` | Authenticated Supabase Realtime subscription for instant in-app updates + `wakePushDelivery()` helper |
| Worker config | `main-site/vite.config.ts` | custom service worker build plugin compiling `src/sw.ts` into `dist/sw.js` |
| Signing | `main-site/src/lib/push/webpush.ts` | base64url, the VAPID JWT, ES256, dead-status rules. Shared by the edge and the tests |
| Support checks | `main-site/src/lib/push/support.ts` | which of the five prerequisites is missing, and the device list's names |
| **Transport decision** | `main-site/src/lib/push/transport.ts` | which transport this browser is offered — web push signed here, or Firebase — and the code for why the other was declined |
| Config resolution | `main-site/src/lib/push/push-config.ts` | the public key from the bundle, then `/api/push/config`, then the database; the cooldown mark; the worker's own answer |
| Worker handshake | `main-site/src/lib/push/ready-worker.ts`, `main-site/src/sw.ts` | `BSDC_PUSH_CAPABILITIES_REQUEST` / `BSDC_PUSH_CAPABILITIES`: the page asks the installed worker what it can actually receive |
| Installability | `main-site/public/manifest.webmanifest`, `main-site/index.html` | the manifest iOS requires before it will wake a web app at all, proved by `src/test/pwa-manifest.test.ts` |
| The words | `main-site/src/lib/notifications/copy.ts` | titles per kind per language, the body, the tag, the summary |
| Subscription store | `main-site/src/lib/push/push-repository.ts` | register, unregister, list |
| Member control | `main-site/src/hooks/use-push.ts` | permission, subscribe, re-register on load, device list |
| Interface | `main-site/src/components/notifications/PushCard.tsx` | the switch, the prompt, the devices |
| Keys | `main-site/scripts/vapid-keys.mjs` | `npm run push:keys` |

### The routines

| Routine | Who may call it | Authority |
| --- | --- | --- |
| `register_push_subscription(endpoint, p256dh, auth, user_agent, language)` | `authenticated` | the member's own uid |
| `unregister_push_subscription(endpoint)` | `authenticated` | the member's own rows |
| `my_push_subscriptions()` | `authenticated` | the member's own rows |
| `push_pending(secret, limit)` | `anon`, `authenticated` | the secret |
| `push_mark(secret, ids)` | `anon`, `authenticated` | the secret |
| `push_kill(secret, endpoint)` | `anon`, `authenticated` | the secret |
| `push_content(endpoint, limit)` | `anon`, `authenticated` | the endpoint itself |
| `push_pending_devices(secret, limit, lookback)` | `anon`, `authenticated` | the secret. 0072: returns the words and the encryptable keys |
| `push_mark_devices(secret, ids)` | `anon`, `authenticated` | the secret. 0072's marking routine |
| `push_kill_device(secret, endpoint)` | `anon`, `authenticated` | the secret. 0072's retirement routine |
| `push_flag_invalid_device(secret, endpoint)` | `anon`, `authenticated` | the secret. Records keys a push service refused |
| `my_push_devices()` | `authenticated` | the member's own rows, with `live` / `invalid` / `dead` |
| `forget_push_device(endpoint)` | `authenticated` | the member's own rows |
| `push_sweep_dead_devices(secret, days)` | `anon`, `authenticated` | the secret. Housekeeping |

None of them is executable by `public`; every one is `security definer` with a
fixed `search_path`. `push_content` has to answer the anonymous role because a
service worker wakes with no session — a browser that has been closed for a day
does not authenticate itself to a push. What it holds instead is an address that
is long, random and known only to that browser, its push service and this
database. The answer is scoped to that address's owner, asking twice returns
nothing the second time, and an address nobody was given is told nothing at all.

An endpoint that already exists **changes owner** on re-registration. That is not
a hole: it is a shared phone that signs somebody else in, and it should wake for
them and not for the member who signed out.

## 4. Setting it up, in order

Two of the push variables are for the browser and the rest are for the sender, and the
browser's is `VITE_PUSH_VAPID_PUBLIC_KEY` — this site's own VAPID public key, which is
what a browser hands to its push service when it subscribes. `VITE_FIREBASE_VAPID_PUBLIC_KEY`
is Firebase's browser subscription key. The main-site worker includes Firebase
Messaging; `VITE_PUSH_TRANSPORT=fcm` asks for FCM first and safely falls back to
this site's Web Push key if the key, Firebase config, or installed worker capability
is missing. Production builds request FCM while retaining that fallback.

```bash
cd main-site
npm run push:keys
```

It prints four strings and the exact SQL for one of them. It writes nothing to
disk. **Run it once per deployment.** Running it again makes a new keypair, and
subscriptions taken with the old one stop being deliverable.

1. **Cloudflare Pages → main-site → Settings → Environment variables.** Add all
   four, each one *Encrypt*:

   | Variable | Where it is used |
   | --- | --- |
   | `VITE_PUSH_VAPID_PUBLIC_KEY` | build time: compiled into the bundle and the worker |
   | `PUSH_VAPID_PUBLIC_KEY` | the `k=` half of the authorization header |
   | `PUSH_VAPID_PRIVATE_KEY` | signing the token, at the edge only |
   | `PUSH_FLUSH_SECRET` | the bearer token a scheduler presents |
   | `PUSH_INTERNAL_SECRET` | optional, ≥ 32 chars: the bearer the mesh Workers present to each other. When unset they fall back to `PUSH_FLUSH_SECRET`, so the mesh works without it; setting it keeps the database-checked flush secret off the internal routes. |

   `VITE_` variables are public by design — the public half of a keypair ships to
   every browser that subscribes. The other three never leave Cloudflare.

2. **Supabase → SQL editor.** The same flush secret, where the database can check
   it:

   ```sql
   insert into bsdc.push_settings (name, value)
   values ('flush_secret', '<PUSH_FLUSH_SECRET>')
   on conflict (name) do update set value = excluded.value;
   ```

3. **Redeploy.** The public key is baked in at build time, so the site has to be
   built again before the switch in settings will work. Until it is, the card
   says "this deployment has no push key yet" rather than offering a button that
   fails.

4. **Deploy the Worker and point the site at it** —
   [next section](#5-the-worker-and-the-scheduler).

## 5. The Worker, and the scheduler

There are two schedulers, and the Worker is the one that carries the words.

### 5.1 Deploy the Worker

`deploy.yml` deploys the push-worker mesh — `bsdc-push-mail`, `bsdc-push-web`,
`bsdc-push-fcm`, `bsdc-push-digest`, `bsdc-push-msg`, `bsdc-push-load-1`,
`bsdc-push-load-2`, then the hub `bsdc-push` — and syncs each
Worker's runtime secrets automatically on pushes to **any branch** (no merge to
`main` required) and on non-preview manual `workflow_dispatch` runs. Siblings
deploy before the hub because a service binding refers to a Worker that must
already exist. When `PUSH_FLUSH_SECRET` or VAPID keys are omitted from GitHub
Secrets, `scripts/sync-push-secrets.mjs` reads or provisions them idempotently
inside `bsdc.push_settings` so Supabase, Pages, and the Workers stay
synchronized; `scripts/prepare-firebase-bindings.mjs --push-mesh-split` then
splits the hub's bindings into one least-privilege file per Worker. For manual
local deploys:

```bash
cd push-worker
npm ci
npx wrangler login            # or: export CLOUDFLARE_API_TOKEN=…
npm run deploy:mesh           # mail → web → fcm → digest → msg → load-1 → load-2 → hub
# or just the hub, which falls back to the local engine for missing siblings:
npx wrangler deploy
```

The hub binds `https://push.api.bsdc.info.bd`; the siblings bind
`https://mail.api.bsdc.info.bd`, `web.api`, `fcm.api`, `digest.api`, `msg.api`,
`load-1.api` and `load-2.api.bsdc.info.bd`. Each custom domain is declared as
`routes = [{ pattern = "<role>.api.bsdc.info.bd", custom_domain = true }]` in
its Wrangler config. Wrangler provisions the Cloudflare DNS record and TLS
certificate during deployment. The deploy workflow checks all eight configs,
deploys every sibling before the hub, fails closed on missing Workers API
permissions or any partial deployment, and probes every custom-domain `/health`
endpoint before reporting success. `workers_dev = false` prevents an alternate
workers.dev origin; sibling delivery operations remain bearer-authenticated.

Required & optional secrets (set automatically by `deploy.yml` when present in
GitHub Actions secrets, or manually via `npx wrangler secret put`):

```bash
npx wrangler secret put SUPABASE_URL                     # https://<ref>.supabase.co
npx wrangler secret put SUPABASE_ANON_KEY                # the anon key, NOT the service key
npx wrangler secret put PUSH_FLUSH_SECRET                # the same string as step 2 above
npx wrangler secret put PUSH_INTERNAL_SECRET             # optional mesh bearer, >= 32 chars
npx wrangler secret put PUSH_VAPID_PUBLIC_KEY            # the k= half (Web Push)
npx wrangler secret put PUSH_VAPID_PRIVATE_KEY           # Web Push signing key
npx wrangler secret put PUSH_VAPID_SUBJECT               # mailto:admin@bsdc.info.bd
npx wrangler secret put FIREBASE_SERVICE_ACCOUNT_BSDC_BD # enables FCM HTTP v1 delivery
```

Each sibling receives only what its role needs: `bsdc-push-web` the database and
VAPID material, `bsdc-push-fcm` the database and Firebase service account,
`bsdc-push-digest` the database plus both transports for its no-binding
fallback, `bsdc-push-mail` the mesh bearer alone — it reads no database and
sends no push — and `bsdc-push-msg`, `bsdc-push-load-1`, `bsdc-push-load-2` the
database plus both transports (a message and its shard's share of the instant
pass go out on both Web Push and FCM). All eight receive `PUSH_FLUSH_SECRET`
and `PUSH_INTERNAL_SECRET` so either can sign an internal call.

`SUPABASE_ANON_KEY` is enough because every database call the Worker makes is a
`security definer` function gated on `PUSH_FLUSH_SECRET`, which the database
checks itself. The Worker is never handed a key that could bypass row level
security — the same rule every Pages Function here follows.

Check it:

```bash
curl -s https://push.api.bsdc.info.bd/health
# {"worker":"bsdc-push","status":"ok","vapid":true,"fcm":true,"secret":true,"database":true,
#  "time":"…","alarm":true,"mesh":"delegated","workers":{"web":true,"fcm":true,"digest":true,"msg":true,"load1":true,"load2":true},"internalSecret":true}
```

`"status":"unconfigured"` means both VAPID keys and FCM credentials are missing.
`status` is `ok` when either `vapid` or `fcm` is configured; `secret` and
`database` say whether the other half is. `mesh` is `delegated` when the hub has
at least one sibling binding and `direct` when it runs the engine itself;
`workers` reports which service bindings are present; `alarm` says whether the
`DIGEST_ALARM` Durable Object binding is present. No value is ever echoed.

### 5.2 Point the site at it

Cloudflare Pages → main-site → Settings → Environment variables (production):

| Variable | Value |
| --- | --- |
| `PUSH_WORKER_URL` | `https://push.api.bsdc.info.bd` |
| `PUSH_DISABLE_LOCAL_FALLBACK` | leave unset. Set to `1` only if you want a Worker outage to be visible rather than silently degraded. |

With `PUSH_WORKER_URL` set, `POST /api/push/run` forwards to the Worker and
returns its answer with `"path":"worker"`. If the forward fails — timeout, DNS, a
Worker that 500s — the same request falls back to the in-function flush and
answers `"path":"local","workerUnavailable":true`. Neither path can send to a
device the database did not name for that notification.

### 5.3 The cron

`push-worker/wrangler.toml`:

```toml
[triggers]
crons = ["* * * * *"]
```

Every minute is 1,440 invocations a day against the Workers free allowance of
100,000, and a run with nothing waiting exits in a few milliseconds without
calling a push service. That interval is the difference between "a notification
arrives" and "a notification arrives eventually".

A run that finds more than 200 waiting drains it over several minutes rather than
in one request that exceeds the subrequest limit. The cap is `MAX_PER_RUN = 400`
in `src/support.ts`; a manual `POST /run?limit=` is bounded to the same ceiling,
and unmarked rows are simply picked up by the next run.

The cron lives on the **hub** (`bsdc-push`, in `push-worker/wrangler.toml`).
The seven sibling configs declare no `[triggers]`: the hub's minute tick calls
each of them. The event-driven digest alarm (`DigestAlarm` in
`bsdc-push-digest`) is a Durable Object alarm, not a cron: it fires every 15
minutes and runs the same digest pass at boundary time (see §5.5).

On the same five-minute grid, the hub also runs the smart-recommendation
planner. `personalization_due_content` retains its ascending keyset-pagination
API for existing callers. The Worker uses the secret-gated, cursor-less
`personalization_due_content_batch` companion to scan newly published public
posts, comments and jobs; each item goes through the existing bearer-gated
`/ingest` planner and commit RPCs. Future rows are excluded until their
publication time. The Worker processes at most five due items per invocation
(at most 22 RPCs in the worst case). Due reads register pending rows, and the
batch companion rotates them by last-scan time so rejected rows cannot starve
newer content. `personalization_due_content_complete` marks only fully processed
items complete. Pending rows remain eligible after the ten-minute discovery
overlap, so a bounded run cannot strand older backlog, and retries are
idempotent through the recommendation ledger. Daily member pages use 40-item
content cursors, so the
planner does not confuse a partially scanned catalog with exhausted relevant
matches: general community fallback is considered only after the relevant pool
is exhausted (or the requested relevant target is already filled). Recommendation
rows remain ordinary `public.notifications` rows, so the existing pending-device
selectors, digest gates, quiet hours, receipts and Web Push/FCM transports apply.
Quiet hours hold delivery rather than discarding a recommendation; the row is
eligible again when the member leaves quiet hours.

### 5.4 Instant wake-ups and external schedulers

Alongside the 1-minute Worker cron, notifications wake devices immediately via:

1. **Database `pg_net` trigger (`bsdc.wake_push_worker()`):** Debounced per transaction via advisory lock (`0088`) using `bsdc.push_settings` (`worker_url` and `flush_secret`, kept synced by `.github/workflows/database.yml`).
2. **Client wake-up (`POST /api/push/wake`):** Authenticated with the caller's Firebase ID token (`bsdc-bd` or `bsdc-second`) after mutations (messages, posts, reactions, comments, orders, opportunities, outbox flush), forwarded server-side with `PUSH_FLUSH_SECRET` to the Worker or Pages fallback.
3. **Runtime VAPID config (`GET /api/push/config`):** Exposes `{ enabled, vapidPublicKey }` from runtime secrets when `VITE_PUSH_VAPID_PUBLIC_KEY` was omitted at build time.

External schedulers, GitHub Actions, cron jobs, and uptime checkers can also invoke `/api/push/run`:

```bash
curl -sX POST "$SITE/api/push/run" -H "authorization: Bearer $PUSH_FLUSH_SECRET"
```

`POST /api/push/flush` still exists and still works: it is the empty wake-up, and
it is what to use to prove the database half independently of the Worker.

### 5.5 The mesh: eight Workers, one engine

`push-worker/` is one npm package building eight Cloudflare Workers. They share
`src/engine.ts` and `src/fcm-core.ts`, so what counts as pending, how a device
is chosen, how rows are marked and what a payload looks like are written once;
the eight deployments differ only in their role, their secrets and their service
bindings.

```
                       ┌──────────────────────────────────────────────┐
  cron * * * * * ─────▶│ bsdc-push  (hub, push.api.bsdc.info.bd)       │
  POST /run ──────────▶│ src/index.ts + src/mesh.ts                    │
                       └──┬───────┬───────┬─────────┬─────────┬────────┘
          PUSH_MSG        │       │       │         │         │
          PUSH_LOAD_1/2   │       │       │         │         │  service bindings
                          ▼       ▼       ▼         ▼         ▼
                 ┌────────────┐ ┌──────────────┐ ┌──────────────┐ ┌──────────────┐
                 │bsdc-push-  │ │bsdc-push-web │ │bsdc-push-fcm │ │bsdc-push-msg │
                 │load-1 / -2 │ │ Web Push     │ │ FCM HTTP v1  │ │ messenger,   │
                 │ half the   │ │ /internal/run│ │ /internal/run│ │ /msg/run     │
                 │ uid space  │ └──────────────┘ └──────────────┘ └──────────────┘
                 │ /shard/run │
                 └────────────┘          ┌───────────────────────────────────┐
                                         │bsdc-push-digest  (POST /digest)   │
                                         │ + DigestAlarm Durable Object      │
                                         │   alarm every 15 min → digest pass│
                                         └───────┬──────────┬────────┬───────┘
                                   PUSH_MAIL     │  PUSH_WEB│ PUSH_FCM│
                                         ┌───────▼───────┐  ▼        ▼
                                         │bsdc-push-mail │ (transports)
                                         │ wording bn+en │
                                         │ POST /compose │
                                         └───────────────┘
```

| Worker | Wrangler config | Role | Reaches |
| --- | --- | --- | --- |
| `bsdc-push` | `wrangler.toml` | hub: cron, queue, `/run`, `/health`; fans out and fails over | msg, load-1, load-2, web, fcm, digest |
| `bsdc-push-web` | `mesh/web/wrangler.toml` | RFC 8291 Web Push | none |
| `bsdc-push-fcm` | `mesh/fcm/wrangler.toml` | FCM HTTP v1 | none |
| `bsdc-push-digest` | `mesh/digest/wrangler.toml` | member digests + `DigestAlarm` DO | mail, web, fcm |
| `bsdc-push-mail` | `mesh/mail/wrangler.toml` | digest banner wording | none |
| `bsdc-push-msg` | `mesh/msg/wrangler.toml` | messenger pipeline (`message`, `group_message`, `call`, `call_missed`, `reaction_message`, `read_receipt`, `/messages`) | none |
| `bsdc-push-load-1` | `mesh/load-1/wrangler.toml` | consistent-hash shard 0 (`hash(uid) % 2`) of the non-messenger instant pass | none |
| `bsdc-push-load-2` | `mesh/load-2/wrangler.toml` | consistent-hash shard 1 (`hash(uid) % 2`) of the non-messenger instant pass | none |

**A hub pass, in order.** On every minute tick the hub (1) arms the digest alarm
when `DIGEST_ALARM` is bound, (2) asks `bsdc-push-msg` to deliver messenger rows
immediately over `PUSH_MSG`, (3) asks both load shards for their half of the
non-messenger instant pass over `PUSH_LOAD_1` / `PUSH_LOAD_2`, (4) asks
`bsdc-push-digest` for its tick over `PUSH_DIGEST`, and (5) falls back to the
transports (`bsdc-push-web` / `bsdc-push-fcm`) or its own engine for any half
that did not answer. When `bsdc-push-msg` answered, the rest of the pass is
told `skipMessenger: true` so a message is never delivered twice.

**Consistent-hash sharding.** A member belongs to exactly one shard:
`hash(uid) % 2` (`fnv1a` in `src/shard.ts`). `bsdc-push-load-1` is asked to
cover shard 0 and `bsdc-push-load-2` shard 1 (`POST /shard/run` with
`{ gate: 'instant', shard, of: 2 }`, rows filtered by the same hash). If one
shard fails, the other is asked once more with `shard: 'all'` to cover the whole
uid space (failover `load-1 → load-2`, or the reverse), and a per-isolate
circuit breaker (3 consecutive failures, 30-second cooldown) skips a shard known
to be down instead of waiting on it every tick. Delivery is still made
single-writer by the database marks, so an overlap between a shard and the
fallback cannot deliver a row twice.

**The messenger pipeline.** `bsdc-push-msg` keeps only messenger rows — the
kinds `message`, `group_message`, `call`, `call_missed`, `reaction_message`,
`read_receipt`, or any URL under `/messages` — and delivers them on an
immediate pass regardless of the member's digest rhythm. Collapse is per
conversation: the FCM collapse key and the Web Push `Topic` are the sanitized
`c-<conversation_id>` subject (≤ 32 URL-safe characters), so ten messages in
one thread replace each other instead of stacking. A call ring is ephemeral
(`ttl: 0s` / Web Push `TTL: 0`); everything else persists for a day.

**The event-driven digest.** `bsdc-push-digest` owns a Durable Object class,
`DigestAlarm` (SQLite-backed, `new_sqlite_classes` in
`mesh/digest/wrangler.toml`, free plan). The hub binds it by script name as
`DIGEST_ALARM` and arms it on every tick; the object is also armed on its own
first request. Its `alarm()` runs `runDigestPass`, stores
`{ nextAt, lastRunAt, lastDue, lastMarked }` and re-arms for the next boundary
on a **15-minute grid** (`ALARM_INTERVAL_MS`), which lands on every whole-,
half- and quarter-hour local boundary in the world (including the +05:45
timezone). The digest pass itself decides who is due, so a tick with nobody due
is a read and no send. The hub's cron remains the floor: dropped a tick, the
alarm still fires; an alarm beside a tick costs one read because delivery is
idempotent through the database marks.

**The flat data-only payload.** Every platform — Android, web (FCM) and iOS —
receives the same flat `<string, string>` `data` map and nothing else. The nine
schema keys are always present (`type`, `worker_source`, `title`, `body`,
`deep_link`, `channel_id`, `collapse_key`, `timestamp`, `metadata_json`) beside
the legacy aliases installed clients read (`url`, `path`, `tag`, `topic`,
`icon`, `kind`, `sent_at`; optional `notification_id`, `actor_name`,
`conversation_id`, `post_id`; Android order alarms add `alarm: order_loop`).
There is no `notification`, no `android.notification`, no `webpush.notification`
and no `apns.alert`: the platform blocks carry only delivery hints —
`android: { priority: 'HIGH', ttl: '86400s' | '0s', direct_boot_ok: true,
collapse_key }`, `webpush: { headers: { Urgency: 'high', TTL: '86400' | '0',
Topic }, fcm_options: { link } }`, `apns: { headers: { 'apns-priority': '10',
'apns-push-type': 'background', 'apns-expiration'?: '0' }, payload: { aps:
{ 'content-available': 1, 'mutable-content'?: 1 } } }`. The client draws the
notification from `data`: Android `BsdcFirebaseMessagingService`, the web
service worker's `onBackgroundMessage` handler (`main-site/src/sw.ts`), and the
Pages fallback (`main-site/functions/_fcm.ts`) which mirrors the identical
builder.

**FCM reliability.** `src/fcm-core.ts` is the shared SDK: the service-account
RS256 assertion, a 50-minute OAuth2 token cache (isolate memory, plus KV when
`PUSH_TOKEN_CACHE` is bound — and the Cache API when it is not), the flat
payload builder, per-platform message shapes, and `sendFcmBatch` with bounded
concurrency (10) grouping a device's messages so a dead token stops its
remaining plans. A `429` or `5xx` is retried up to three times with exponential
backoff and jitter (`250 ms` doubling to a `4 s` cap, ±50 % jitter, honouring
`Retry-After`); `404`/`410`/`UNREGISTERED` is `dead` (pruned); `401`/`403` is
`unauthorized` (rows stay pending); a network error is `failed` (never pruned).

**Delivery telemetry.** When the optional `PUSH_ANALYTICS` Analytics Engine
dataset is bound, every pass writes one data point through `ctx.waitUntil()`:
index = worker role, blobs = `[role, gate, source]`, doubles = the ten delivery
counters plus milliseconds. No token, endpoint, or notification body is ever
written. Without the binding the same counters still reach the Workers log.

**The gates.** Every engine pass runs with a gate, set by `DIGEST_GATE` on the
Worker and passed in the service-binding body:

- `off` — deliver everything pending, as the single Worker always did. The hub
  runs this when it has no bindings or `MESH_DIRECT=1`, and it is the mode of
  any deployment that has not opted into the mesh.
- `instant` — the transports' gate. Ordinary rows go to members on
  `notification_digest_mode = 'instant'` (and to a member whose preference
  cannot be read); urgent rows — order alarms, moderation, security — go
  immediately to everyone; rows waiting for a digest boundary are held.
- `digest` — the digest Worker's gate, narrowed to the one uid it is delivering
  for. Ordinary rows for a member whose local boundary has been reached go out
  as **one** banner for that device, cancelled with `tag`
  `bsdc-digest-<cadence>`; urgent rows are left to the instant gate.

Quiet hours are enforced twice on purpose: `notification_should_push` (0205)
suppresses pending rows inside a member's quiet window, and `src/digest.ts`
re-checks them before marking a member due so a digest boundary that falls
inside the window waits for the window to end (`digestDue`: a boundary fires on
the local hour/weekday, or in the hour after the quiet window closes).

**Digest wording.** `bsdc-push-digest` counts a member's due rows by kind
(`digestCounts`, deduplicated by notification) and asks `bsdc-push-mail` for
`{ title, body, url, tag, topic }` in Bangla and English. Those words are passed
down to the transports as `digestWords`, so the banner is composed once and the
same words reach every device the member owns. If the mail Worker is unreachable
the digest Worker falls back to `buildDigestWords` locally (`src/notifications.ts`).

**Internal auth.** Sibling calls present `Authorization: Bearer <secret>` and
`x-bsdc-app: push-mesh`. A Worker accepts `PUSH_INTERNAL_SECRET` when it is at
least 32 characters long, and falls back to `PUSH_FLUSH_SECRET` when it is not —
so the mesh is authenticated without a second GitHub secret, and rotating to a
separate internal secret needs no code change. Every internal route answers
`403` without a matching bearer and `405` to the wrong method; the transports
and the messenger/shard Workers do not serve `/run` or the public route at all
(`404`).

**Failure behaviour.** The hub fans out in parallel and degrades per half: an
unbound or silent sibling is replaced by the hub's own engine for the slice it
owns (`instant` gate). A digest Worker with no bindings of its own runs
`runPush` directly; with bindings, it delegates each due member to the
transports with `{ gate: 'digest', uids: [uid], digestWords }`. A silent load
shard is failed over to its sibling, then to the transports, then to the hub's
own engine; a silent messenger Worker leaves messenger rows to the hub's own
pass.

**Deployment order.** `mail` → `web` → `fcm` → `digest` → `msg` → `load-1` →
`load-2` → `hub`. `deploy.yml` does this in one job, uploading each Worker's
split bindings with `wrangler secret bulk <file> -c <config>`, and warns
(without failing the hub) if a sibling deploy is refused. The hub's
`POST /run?limit=1` probe and `GET /health` check run unchanged; `/health` now
also reports `mesh`, `workers` and `alarm`. To force single-Worker behaviour
without editing bindings, set the hub variable `MESH_DIRECT = "1"` (or deploy
the hub with no `[[services]]`).

**Local development.** `wrangler dev` in `push-worker/` runs the hub alone; with
no service bindings it is in direct mode. To run a sibling locally,
`npx wrangler dev -c mesh/web/wrangler.toml` and point `PUSH_WEB` at it, or test
the pure modules directly — `npx vitest run` covers gates, digest timing, mesh
fan-out, the shard hash + breaker, the messenger partition, the alarm grid and
the mail Worker without a Cloudflare account. `npm run build` dry-run bundles
the hub **and** all seven sibling configs, including the `DigestAlarm` Durable
Object migration.

**Tuning variables** (plain vars, not secrets):

| Variable | Worker | Default | Meaning |
| --- | --- | --- | --- |
| `MESH_ROLE` | all | `hub` | hub / web / fcm / digest / mail / msg / load-1 / load-2 |
| `DIGEST_GATE` | web, fcm, msg, load-1, load-2 | `instant` | gate the Worker's internal route serves when the caller names none |
| `DIGEST_HOUR` | hub, digest | `8` | member-local hour a daily/weekly digest is delivered |
| `DIGEST_WEEKDAY` | hub, digest | `5` | member-local weekday (0 = Monday … 6 = Sunday) for weekly |
| `MESH_DIRECT` | hub | unset | `1` runs the engine in place, ignoring bindings |

**Optional bindings** (all optional in code; an unbound resource is `undefined`):

| Binding | Kind | Effect |
| --- | --- | --- |
| `PUSH_MSG` | service (hub) | messenger rows go out immediately via `bsdc-push-msg` |
| `PUSH_LOAD_1`, `PUSH_LOAD_2` | service (hub) | instant pass split by `hash(uid) % 2`, with failover |
| `DIGEST_ALARM` | Durable Object (hub + digest) | `DigestAlarm` on a 15-minute alarm grid |
| `PUSH_TOKEN_CACHE` | KV namespace | cross-isolate FCM OAuth2 token cache (50 min) |
| `PUSH_ANALYTICS` | Analytics Engine dataset | one delivery data point per pass via `ctx.waitUntil()` |

## 6. What a member sees

- **The prompt.** One card, on the notifications page, and only while the
  permission is undecided, the browser supports push, and the deployment has a
  key. It can be put away, and putting it away does not ask the browser for
  anything — a permission refused in the browser is refused for good, so the
  card never calls `requestPermission()` on load or on a timer.
- **The switch.** Settings → Notifications → *Wake this device*. On means this
  browser subscribed and the database has somewhere to send it. Off drops the
  subscription in the browser **and** retires every recorded device, so a member
  who turns it off stops a phone they have lost being woken too.
- **The device list.** Named from the user agent — "Chrome · Android" — with the
  date it registered and a way to stop waking that one device.
- **Where push cannot work**, the card says which of the five prerequisites is
  missing instead of showing a switch that does nothing: an insecure context, no
  service worker, no push manager, no notifications at all, no key on this
  deployment, or an iPhone and an iPad sitting in a browser tab. Three of those are
  fixable by the member and the card says so — open it over https, and on iOS, share
  and add it to the home screen, because Apple wakes an installed web app and never a
  tab.
- **After a failure**, the alert under the switch carries one muted line — the
  transport that was tried and what it answered, e.g. `fcm · push.errors.fcmTokenFailed`
  or `webpush · registered (site-key)`. It is the browser's own record of the attempt
  (`recordPushAttempt`), not a paraphrase, so a member reporting a problem can quote
  the thing support needs. Set `localStorage['bsdc.push.debug']='1'` for it in the
  console too.
- **What arrives.** A reaction, a comment, a follow, a message: the title names
  the kind in the language the device registered with, the body is the line the
  database already wrote, the icon is the actor's when there is one, and tapping
  it opens the post, the person or the thread. More than three waiting becomes one
  summary — "৭টি নতুন নোটিফিকেশন" — that opens the inbox.

## 7. Proving it works

The database half is proved against the real migrations, offline, in CI:

```bash
cd main-site && node scripts/db-prove/t31.mjs     # 38 checks
```

It covers: every gated routine refusing before the secret exists; a secret too
short to be one being treated as no secret; a member registering a device and
seeing only their own; no registering as somebody else; a visitor being refused;
the flush seeing exactly the rows it should for exactly the devices that should
see them; a wrong secret being refused outright; the private per-device content
read ledger, so an empty wake-up cannot hide content and asking twice tells a
device nothing the second time; a guessed endpoint being told nothing; one
member's device being told only what belongs to them; marking; retiring a dead
device; and the same browser asking again coming back to life.

```bash
cd main-site && node scripts/db-prove/t217.mjs     # 77 checks
```

The recommendation proof also covers preference policy, future publication,
fair bounded due batches, completion/retry ledgers, quiet-hours holding, and the
legacy empty-wake-up fallback.

The Worker is proved the same way — offline, no Cloudflare account, no database:

```bash
cd push-worker && npx vitest run      # 14 files, 186 tests
```

It covers the RFC 8291 encryption byte for byte against a known vector, the ES256
token's structure and expiry, the `Authorization` header shape, every push
service status mapped to exactly one outcome (`sent`, `dead`, `invalid`,
`unauthorized`, `retry`, `failed`), the grouping that turns nine notifications
into one, and every answer the HTTP trigger gives — `503` on a secret that is too
short to be one, `403` on a secret that is wrong, `404` on anything else.

The mesh has its own suites: `src/digest.test.ts` (local-clock boundaries,
quiet hours, `daily`/`weekly`/`hourly` due rules, PostgREST preference reads and
their instant fallback), `src/mesh.test.ts` (binding detection and direct mode,
hub fan-out with summed counters, the per-half fallback, the `instant` and
`digest` gates, one-banner digest delivery, internal auth and the mail Worker's
compose answers), `src/fcm-core.test.ts` (the flat data-only schema on all three
platforms, collapse keys, ephemeral TTL, backoff/jitter and `Retry-After`, the
OAuth token cache, batch groups), `src/shard.test.ts` (consistent hash, circuit
breaker, shard failover, messenger partition, telemetry) and
`src/digest-alarm.test.ts` (the 15-minute alarm grid, the `DigestAlarm`
run/re-arm, arming from the hub), plus `src/index.test.ts` and `src/smart.test.ts`
for cron failure containment, `/ingest`, fair due scans and daily commits.
`npm run build` dry-run bundles the hub
**and** each of the seven sibling configs, so a broken wrangler config fails CI
without credentials.

The delivery half, on a deployed site:

```bash
# Through the scheduler endpoint: the Worker if there is one, the flush if not.
curl -sX POST 'https://www.bsdc.info.bd/api/push/run' \
  -H "authorization: Bearer $PUSH_FLUSH_SECRET"

# The fallback on its own.
curl -sX POST 'https://www.bsdc.info.bd/api/push/flush' \
  -H "authorization: Bearer $PUSH_FLUSH_SECRET"
```

The first answers with `"path":"worker"` or `"path":"local"`. `path: local` with
`workerUnavailable: true` means the forward was tried and did not answer — look at
the Worker's logs (`npx wrangler tail`) rather than at the site.

`{"waiting":0,"endpoints":0,...,"milliseconds":11}` means it is wired and nobody
is owed anything. `{"error":"push is not configured on this deployment"}` means
the Pages variable is missing. `{"error":"forbidden"}` means the secret does not
match the row in `bsdc.push_settings`.

Then, as a member: turn push on in Settings → Notifications, check the device
appears in the list, close every tab, and have somebody react to a post (or,
alone, `select bsdc.notify('<your uid>', '<another uid>', 'follow');` in the SQL
editor). Within the scheduler's interval the device should wake.

## 8. When it does not

| Symptom | Where to look |
| --- | --- |
| Turning it on said "Firebase could not issue a token" | That was this site offering FCM because `VITE_FIREBASE_VAPID_PUBLIC_KEY` was set, and a browser cannot subscribe to FCM through a worker that has no Firebase code in it. `main-site/src/lib/push/transport.ts` now asks the worker first and web push second, so this message only appears when `VITE_PUSH_TRANSPORT=fcm` was asked for by name *and* no `VITE_PUSH_VAPID_PUBLIC_KEY` exists to fall back on. Check the Web Push certificate in the Firebase console against that env value, or unset it and let the site's own key do the work. |
| The switch is missing and the card says "no push key" | `VITE_PUSH_VAPID_PUBLIC_KEY` was not set **before the build**. Set it and redeploy. |
| The card says "needs a secure connection" | The site is open over http, or on a LAN address. Push is https-only, everywhere, for everybody. |
| The flush answers `forbidden` | The Pages secret and the `bsdc.push_settings` row disagree. Re-run step 2 with the same string. |
| The flush answers `503 … vapid keypair` | `PUSH_VAPID_PRIVATE_KEY` or `PUSH_VAPID_PUBLIC_KEY` is missing at the edge. |
| `waiting` is a positive number but nothing arrives | Read the response's `sent`, `failed` and `dead`. `failed` means the push service refused or was unreachable: the rows stay unmarked and are retried. `dead` means it answered 404/410 and the subscription was retired — the browser rotated its keys, and the member's next visit re-registers it. |
| Notifications arrive twice on one device | Two rows for one browser, which means two endpoints. The list in Settings shows both; remove one. |
| Nothing arrives on iOS | Safari on iOS delivers web push **only** for a site added to the home screen, and only from iOS 16.4 — Apple's rule, not this code's. The card now says so and asks for the install (`push.blocked.iosInstall`) instead of showing a switch that would report success and stay silent, which needs the manifest at `/manifest.webmanifest` to be linked from `index.html`: without it, "Add to Home Screen" makes a bookmark, not a web app. |
| `/api/push/run` answers `"path":"local"` every time | `PUSH_WORKER_URL` is unset, or it points somewhere that does not answer. `curl` the Worker's `/health` directly. |
| The Worker's `/health` says `"status":"unconfigured"` | A VAPID secret is missing from the Worker. `npx wrangler secret list`. |
| The Worker answers `403` to its own cron | It never should. A `403` from `/run` means `PUSH_FLUSH_SECRET` in the Worker and `bsdc.push_settings` disagree — the secret was rotated in one place. |
| `/health` says `"mesh":"direct"` after a mesh deploy | None of `PUSH_WEB`/`PUSH_FCM`/`PUSH_DIGEST` was bound, or `MESH_DIRECT=1` is set. Check `workers` in the same answer; redeploy the hub after the siblings exist. |
| `/health` reports `msg`/`load1`/`load2` false, or `alarm` false | The extended siblings were not deployed or the hub was deployed before them. Deploy in order (`npm run deploy:mesh`); the mesh still works on the transports alone. |
| A load shard is skipped for ~30 s | Its circuit breaker opened after 3 consecutive failures; the sibling covers the uid space with `shard: "all"` until the cooldown passes and the next tick probes it again. |
| A message arrives twice or not at all | Check `workers.msg`: when `true`, `bsdc-push-msg` owns messenger rows and the hub's instant pass skips them; when `false`, the hub's own engine delivers them. A `403` from `POST /msg/run` means the bearer differs between hub and `bsdc-push-msg`. |
| A digest fires late or at the wrong hour | The `DigestAlarm` object re-arms on a 15-minute grid; the member's local hour/weekday come from `quiet_hours_tz` and `DIGEST_HOUR`/`DIGEST_WEEKDAY` on `bsdc-push-digest`. Check `alarm` in `/health` and the object's `POST /arm` response. |
| A sibling answers `403` to the hub | The siblings' `PUSH_INTERNAL_SECRET` / `PUSH_FLUSH_SECRET` differ from the hub's. Re-run the deploy job (it bulk-uploads each Worker's split bindings) or `wrangler secret list -c mesh/<role>/wrangler.toml`. |
| A member on `daily` gets nothing at 08:00 | `DIGEST_HOUR` is read on `bsdc-push-digest`; the member's local clock comes from `quiet_hours_tz`. Check `POST /digest` with `{"now": <epoch ms>}` and the returned `due` count. |
| A digest arrives as the usual buzz instead of one summary | The `digestWords` hand-off was absent or invalid, so the transport fell back to `buildDigestWords`; or the member is on `instant`. Check `tag` on the notification is `bsdc-digest-<cadence>`. |
| `wrangler deploy` refuses a service binding | The target Worker is not deployed yet. Deploy in order (`npm run deploy:mesh`), or temporarily set `MESH_DIRECT=1` and remove `[[services]]` from `wrangler.toml`. |
| The service worker logs nothing at all | The service worker is registered as `prompt`, so a new one waits for the member to accept the update. The old worker keeps serving until they do. |

## 9. What was deliberately not done

- **No queue-driven mesh.** The Workers coordinate through service bindings,
  the hub's once-a-minute cron and the digest alarm Durable Object (SQLite
  storage, free plan). Shared delivery state is still the database's (delivery
  rows, `pushed_at`, per-device marks), so there is no new consistency problem;
  the free plan remains enough. The `DigestAlarm` object is the one Durable
  Object, and only for the digest boundary clock.
- **No new transport or service key for smart recommendations.** Migration
  `0217` adds recommendation preferences, private planning ledgers and
  secret-gated planner RPCs; delivery still goes through the existing
  0085/0090/0204 notification and mesh routines. The digest continues to read
  the columns 0205 already added (`notification_digest_mode`, `quiet_hours_*`).
- **No per-kind digest filtering.** A digest summarises the rows the member's
  own switches allowed to be written; it does not second-guess them. The banner
  names the busiest kind, not every kind.
- **No payload encryption in the *fallback*.** The Worker encrypts (RFC 8291) and
  is the primary path. The Pages Function sends an empty wake-up, which costs one
  extra request when a device wakes and is the path that keeps working when the
  Worker is not there. Both are shipped; neither is dead code.
- **FCM HTTP v1 for browser and native devices, with Web Push fallback.**
  `public.fcm_tokens` and `FIREBASE_SERVICE_ACCOUNT_BSDC_BD` deliver browser and
  native tokens from `push-worker/`. The main-site worker bundles Firebase Messaging,
  initializes it from the public Firebase web config, and reports `fcm` only when
  that integration is installed. Production asks for FCM using
  `VITE_PUSH_TRANSPORT=fcm`; the browser subscribes with
  `VITE_FIREBASE_VAPID_PUBLIC_KEY` when Firebase config and worker capability are
  available, otherwise it falls back to the site's own Web Push VAPID key. Every
  platform now receives the same flat data-only payload (no `notification` block),
  so the FCM SDK never draws a notification on its own: the service worker's
  `onBackgroundMessage` handler shows it when no tab is visible, and its `push`
  listener shows it (and notifies the page) when a tab is visible. Do not add a
  top-level `notification` block to any platform's request: a notification block
  would make the SDK draw a second, differently-styled notification.
- **No OneSignal.** `VITE_ONESIGNAL_APP_ID` predates this and is not used.
- **No per-kind filtering of push.** The switches in Settings → Notifications
  decide which notifications are written at all; push delivers what was written.
  A member who turns off "messages" stops getting message pushes, because the row
  is never created — one decision, made in one place, rather than two that can
  disagree.
- **No re-keying from the worker.** On `pushsubscriptionchange` the worker
  re-subscribes so the device keeps something deliverable, but it does not tell
  the database, because it cannot prove whose device it is. The app re-registers
  whatever `pushManager` holds on every load, which is the only moment it can
  prove it, and the flush retires the old endpoint when the push service answers
  404.
