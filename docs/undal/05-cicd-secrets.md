# 05 — CI/CD, Signing & Zero-CLI Deployment Matrix + Secrets Checklist

> **Zero local CLI.** The developer works from an Android tablet via browser +
> GitHub Actions. Every build, test, migration, signed APK/AAB, Worker deploy,
> and Pages deploy runs in Actions. No manual `npm`/`wrangler`/`gradle` steps
> are ever required. This doc is the complete matrix.

---

## 1. Workflows (all in `.github/workflows/`)

| Workflow | File | Trigger | Does |
|---|---|---|---|
| Undal CI | `undal-ci.yml` | Every push + PR (paths: `undal/**`, `docs/undal/**`, `supabase/migrations/0154+`, `undal-*.yml`) | File-size gate (≤700), typecheck, lint, unit/math/contract tests, DB prove (empty PG, apply twice), licence check |
| Undal Deploy | `undal-deploy.yml` | Push to `main` (paths: `undal/**`) + manual dispatch | Deploy 10 Workers (Wrangler) + 2 Pages apps (Wrangler Pages), smoke-test `/health` |
| Undal Android | `undal-android.yml` | Push/PR (`undal/android/**`) + tag `undal-android-v*` | JUnit + Lint + Debug APK always; signed APK + AAB on tag (Play App Signing) |
| Undal Database | `undal-database.yml` | Changes to `supabase/migrations/0154+` + manual dispatch | Prove schema from nothing (twice), RLS assertions, then migrate production (Supabase) |
| (existing) CI | `ci.yml` | Every push | BSDC gates (must stay green; Undal must not break them) |
| (existing) Database | `database.yml` | `supabase/**` changes | BSDC schema prove + migrate (runs alongside Undal DB) |
| (existing) Deploy | `deploy.yml` | Push to `main` | BSDC Pages + push worker (Undal deploy is separate; no interference) |
| (existing) Android | `android.yml` | `android-app/**` + tag `android-v*` | BSDC Android (Undal Android is separate; no interference) |

Concurrency: `group: <workflow>-${{ github.ref }}`, `cancel-in-progress: true`
(same pattern as BSDC `ci.yml`). Permissions: `contents: read` (write only
for tagged Android releases, as in BSDC `android.yml`).

---

## 2. Zero-CLI deployment matrix (what runs where, what the tablet does)

| Task | Tablet action | What Actions runs |
|---|---|---|
| Edit code | GitHub web editor (or Arena Agent) → commit → push | `undal-ci.yml` (all gates) |
| Deploy Workers + Pages | Push to `main` (or Actions → Run workflow) | `undal-deploy.yml`: `wrangler deploy` ×10 + `wrangler pages deploy` ×2, then `/health` smoke tests |
| Migrate database | Push migration file → push | `undal-database.yml`: prove on empty PG → `supabase db push` (production) |
| Build debug APK | Push to `undal/android/**` | `undal-android.yml`: `./gradlew assembleDebug` → artifact |
| Release signed APK/AAB | Create tag `undal-android-v1.0.0` (web UI) | `undal-android.yml`: keystore from Secrets → `assembleRelease` + `bundleRelease` → artifacts + Play upload (if `PLAY_SERVICE_ACCOUNT_JSON` set) |
| Switch domain | Change `UNDAL_PUBLIC_DOMAIN` secret (web UI) → re-run deploy | `undal-deploy.yml` rebinds Pages custom domain + `_redirects`; App Links updated; no code change |
| Rotate secret | Change secret (web UI) → re-run relevant workflow | New value picked up on next run; no local step |

**Never required:** local Node, local Wrangler, local Gradle, local Supabase
CLI, local keystore. If a runbook ever says "run this locally", it is a bug —
file an amendment to this doc.

---

## 3. Android signing (`.keystore` → signed `.apk` & `.aab`)

### 3.1 Keystore (one-time, via web UI)

1. Generate keystore once (GitHub Codespaces or any trusted machine — **not**
   the tablet). Keep the `.jks` file + passwords in a safe place (password manager).
2. Base64-encode the `.jks` and paste into Actions Secret `ANDROID_KEYSTORE_BASE64`.
3. Add Secrets: `ANDROID_KEY_ALIAS`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_PASSWORD`.
4. Enable **Play App Signing** (Play Console → App integrity). Upload key = Google's;
   upload keystore above is the *app signing* keystore. Loss = Play support ticket.

### 3.2 CI signing steps (`undal-android.yml`, tag runs only)

```bash
# 1. Restore keystore from secret (never committed)
echo "$ANDROID_KEYSTORE_BASE64" | base64 -d > undal/android/release.keystore
# 2. Build signed APK + AAB (R8 + ProGuard, mapping uploaded as artifact)
./gradlew assembleRelease bundleRelease \
  -Pandroid.injected.signing.store.file=release.keystore \
  -Pandroid.injected.signing.store.password="$ANDROID_KEYSTORE_PASSWORD" \
  -Pandroid.injected.signing.key.alias="$ANDROID_KEY_ALIAS" \
  -Pandroid.injected.signing.key.password="$ANDROID_KEY_PASSWORD"
# 3. Verify (CI asserts both exist + apksigner verify --print-certs)
apksigner verify --print-certs app/build/outputs/apk/release/*.apk
# 4. Upload artifacts (APK + AAB + mapping.txt). Play upload if
#    PLAY_SERVICE_ACCOUNT_JSON secret is present (rclone / fastlane supply equivalent).
```

Debug builds never touch the keystore. Release builds fail closed if any
signing secret is missing (no unsigned "release" artifacts).

---

## 4. Required GitHub Actions Secrets checklist

> All secrets are entered in **GitHub → Settings → Secrets and variables →
> Actions** (web UI). Never committed. Never logged (CI masks them).
> `*` = required for first deploy. Others unlock later responses.

### 4.1 Cloudflare (Workers + Pages)

| Secret | Used by | Notes |
|---|---|---|
| `CLOUDFLARE_API_TOKEN` * | deploy, android (no) | Workers + Pages deploy token (Edit Cloudflare Workers) |
| `CLOUDFLARE_ACCOUNT_ID` * | deploy | Account ID from dashboard |
| `CLOUDFLARE_ZONE_ID` | deploy (routes) | Zone for `*.undal.bsdc.info.bd` custom domains |
| `UNDAL_PUBLIC_DOMAIN` * | deploy, web build | e.g. `undal.bsdc.info.bd` (switchable without rebuild) |
| `UNDAL_ADMIN_DOMAIN` * | deploy, admin build | e.g. `admin.undal.bsdc.info.bd` |
| `UNDAL_HYBRID_DOMAIN` | hybrid worker | `hybrid.api.undal.badc.info.bd` (or `bsdc` — one-secret switch) |

### 4.2 Supabase (shared BSDC project)

| Secret | Used by | Notes |
|---|---|---|
| `SUPABASE_URL` * | all workers, apps | Project URL |
| `SUPABASE_ANON_KEY` * | apps (public) | Publishable/anon key (`VITE_SUPABASE_*` build-time) |
| `SUPABASE_SERVICE_ROLE_KEY` * | workers (server-side) | Never in client bundle; Workers only |
| `SUPABASE_DB_URL` * | database workflow | Postgres connection string for migrations |
| `SUPABASE_PROJECT_REF` | database workflow | For `supabase db push` targeting |

### 4.3 Firebase (shared BSDC project)

| Secret | Used by | Notes |
|---|---|---|
| `FIREBASE_PROJECT_ID` * | notifications, apps | e.g. `bsdc-bd` (shared) |
| `FIREBASE_CLIENT_EMAIL` * | notifications | Service Account client email |
| `FIREBASE_PRIVATE_KEY` * | notifications | Service Account private key (FCM v1 signer) |
| `FIREBASE_API_KEY` * | apps (public) | Web API key (`VITE_FIREBASE_*`) |
| `FIREBASE_AUTH_DOMAIN` | apps | e.g. `bsdc-bd.firebaseapp.com` |
| `FIREBASE_STORAGE_BUCKET` | apps | e.g. `bsdc-bd.appspot.com` |
| `FIREBASE_MESSAGING_SENDER_ID` | apps | FCM sender ID |
| `FIREBASE_APP_ID` | apps | Web app ID |

**Only `undal-notifications` reads the service account.** FCM v1 has no server key:
every send is `Authorization: Bearer <OAuth2 access token>`, and that token is
bought with a JWT signed by `FIREBASE_PRIVATE_KEY`. Consequences worth knowing:

* `FIREBASE_PRIVATE_KEY` is the only credential in the platform that can put a
  message on a stranger's phone. It is bound **only** to `undal-notifications`.
* The key arrives with literal `\n` sequences (that is how a PEM survives an env
  var), so `normalisePem()` rewrites them before `crypto.subtle.importKey`. A key
  that fails to import is a `/health` field `FIREBASE_SERVICE_ACCOUNT: false` and a
  `400` from the first send — never a silent no-op.
* Access tokens are cached in the isolate with a 5-minute expiry margin and a single
  in-flight renewal, so two pushes in one tick do not open two token requests. A
  401 from FCM invalidates the cache and retries **once** immediately; a second 401
  is a genuine credential problem and is not retried.

### 4.4 Media (imgbb + Cloudinary)

| Secret | Used by | Notes |
|---|---|---|
| `IMGBB_API_KEY` * | Pages Functions (media proxy) | Public images (logos, covers, menu, avatars, selfies) |
| `CLOUDINARY_CLOUD_NAME` * | Pages Functions, admin worker | Private docs + PDF invoices |
| `CLOUDINARY_UPLOAD_PRESET` * | Pages Functions | Unsigned preset (private docs) |
| `CLOUDINARY_API_KEY` / `CLOUDINARY_API_SECRET` | admin worker (PDF upload) | Signed upload for generated PDFs |

### 4.5 Android signing + Play

| Secret | Used by | Notes |
|---|---|---|
| `ANDROID_KEYSTORE_BASE64` * (for release) | android workflow | Base64 `.jks` (see §3) |
| `ANDROID_KEY_ALIAS` * (for release) | android workflow | Key alias |
| `ANDROID_KEYSTORE_PASSWORD` * (for release) | android workflow | Keystore password |
| `ANDROID_KEY_PASSWORD` * (for release) | android workflow | Key password |
| `PLAY_SERVICE_ACCOUNT_JSON` | android workflow (optional) | Enables Play Console upload on tag |

### 4.6 Misc (OSRM, cron, internal)

| Secret | Used by | Notes |
|---|---|---|
| `OSRM_BASE_URL` | advanced-brain worker | Free demo for dev; self-hosted in production |
| `UNDAL_CRON_SECRET` | realtime, tracking workers | Authenticates `/watchdog/tick`, `/tracking/sweep` — the sweep deletes every stale D1 row. Pushed as `CRON_SECRET`; see the note below. |
| `UNDAL_INTERNAL_SECRET` | dispatch, realtime, notifications | Authenticates `/assign`, `/batch/plan`, `/offers/sweep`, and `/send`. **Same name in Actions and in the Worker** — no indirection. Service-to-service auth generally prefers service bindings; the secret covers the route that a binding alone is not enough for. |

**Response 12 removed the `UNDAL_INTERNAL_SECRET` indirection.** Through R11 this
secret was pushed as `DISPATCH_SECRET`, and each Worker's `wrangler.toml` carried an
empty placeholder var with the Actions name so that `undal-deploy.yml`'s
"push every quoted name" step would find it. That worked, and it was a trap: the
value travelled under one name and was read under another, and the only symptom of
a mistake was a 403 with no clue (see §4.6's older note, now only about
`UNDAL_CRON_SECRET`). Response 12 needs the *same* secret in three Workers —
`realtime` presents it, `dispatch` verifies it, `notifications` verifies it — and
three copies of a rename is three chances to get it wrong. So the secret is now
`UNDAL_INTERNAL_SECRET` end to end, and the placeholder lines are gone.

**`hybrid-core` binds to every other Worker.** It is the only one with three
service bindings at once (`TRACKING`, `NOTIFICATIONS`, `DISPATCH`), which is why the
`UNDAL_INTERNAL_SECRET` name change mattered: a Worker that presents one secret to
three neighbours is three chances to present the wrong name.

`UNDAL_CRON_SECRET` → `CRON_SECRET` still works the old way. `undal-deploy.yml` only
pushes a name that the Worker's `wrangler.toml` mentions as a quoted `"NAME"` or a
`binding = "NAME"` line, so that Worker keeps its empty placeholder. If a service
route returns `FORBIDDEN` with "no … secret configured", the secret was never
pushed — check the placeholder line is still present.

### 4.7 D1 (`undal-tracking`)

| Item | Where it lives | Notes |
|---|---|---|
| `database_id` | `undal/workers/tracking/wrangler.toml` | **Not a secret**, and committed on purpose: a Worker deployed without it has an unbound DB and answers 500 on every point. Written by `wrangler d1 create` (Response 3's manual step), pasted in once. |
| Schema | `undal/workers/tracking/schema.sql` | Applied by `undal-database.yml` before deploy, and by CI on every push. Never applied by the Worker itself. |
| Backups | D1's own 30-day time-travel | A purge is intentionally irreversible to the *rider*, but a mistaken fleet-wide delete is recoverable for 30 days. Worth knowing before adding an admin "purge zone". |

**There is no D1 secret.** The Worker reaches it through the `DB` binding, which is
scoped to that Worker's deployment — a leaked source file cannot name a D1 database
the way it can name a Postgres URL. The one credential in this Worker is
`CRON_SECRET`, because `/tracking/sweep` deletes.

**The D1 gate is not a typecheck.** `undal-database.yml` applies `schema.sql` twice
(idempotent), asserts the three tables exist by name, and then proves the two
behaviours the free tier depends on: a repeated `INSERT … ON CONFLICT` replaces one
row rather than adding a second, and a ghost session — online, no location — is
collectable. Both would otherwise surface as a budget exhaustion weeks later.

**Rotation:** change the secret in the web UI, re-run the relevant workflow.
No code change. Old values are never in git history (gitleaks gate in `ci.yml`).

---

## 5. Environment variables (non-secret, in `wrangler.toml` `[vars]` / Pages)

| Var | Value | Notes |
|---|---|---|
| `UNDAL_PUBLIC_DOMAIN` | `undal.bsdc.info.bd` | Mirrors secret; used for SEO canonical + App Links |
| `UNDAL_ADMIN_DOMAIN` | `admin.undal.bsdc.info.bd` | Admin canonical |
| `SUPABASE_URL` | (secret) | Workers read from secret, not vars |
| `VITE_SUPABASE_URL` | (public) | Apps build-time (safe to ship) |
| `VITE_FIREBASE_*` | (public) | Apps build-time (safe to ship) |
| `VITE_UNDAL_API_BASE` | `https://core.api.undal.bsdc.info.bd` | Apps → Workers (per-worker bases in `shared-config`) |

Server-only secrets are **never** prefixed `VITE_` and never in client bundles
(CI asserts: no `SERVICE_ROLE`/`PRIVATE_KEY`/`IMGBB_API_KEY` in `apps/*/src`).

---

## 6. CI gates in detail (`undal-ci.yml`)

1. **File-size gate:** fail if any tracked file under `undal/**`,
   `docs/undal/**`, `supabase/migrations/0154+` exceeds 700 lines
   (allowlist: `*.generated.*` with header + 2000-line cap).
2. **Typecheck:** `tsc --noEmit` (strict) per app/worker/package.
3. **Lint:** `eslint --max-warnings 0` per package.
4. **Unit tests:** `vitest run` — every `shared-math` formula (incl. §7 worked
   examples in `04`), every endpoint contract, every state-machine transition.
5. **DB prove:** spin up empty Postgres, apply `0001→0155` twice (idempotency),
   assert RLS on every `undal_` table, assert no mutable-search-path
   `SECURITY DEFINER`, assert empty-state queries return 0 rows.
6. **Licence check:** `undal/scripts/licence-check.mjs` (PASVL policy).
7. **Secret scan:** gitleaks (inherited `ci.yml` job; Undal files included).

All gates must pass before merge. Red CI = no merge, no deploy (deploy
workflow requires `undal-ci` success on `main`).

---

## 7. First-deployment order (after Response 1)

1. Create Supabase project (shared BSDC) → add Firebase auth provider →
   run `undal-database.yml` (prove + migrate `0154`/`0155`).
2. Create D1 database `undal-tracking` (dashboard) → apply
   `undal/workers/tracking/schema.sql` (via `undal-database.yml` D1 step).
3. Create Firebase project (shared) → add OAuth providers → add FCM →
   create Service Account → add secrets (§4.3).
4. Add imgbb + Cloudinary secrets (§4.4). Create Cloudinary unsigned preset.
5. Deploy Workers in dependency order: `tracking` → `notifications` →
   `realtime` → `brain` → `advanced-brain` → `core` → `dispatch` →
   `hybrid-core` → `admin` → `hybrid` (each via `undal-deploy.yml`).
6. Deploy Pages: `undal-mn-bsdc` → `undal-admin-bsdc` (custom domains +
   App Links verification).
7. Android: debug APK (always) → tag `undal-android-v*` → signed APK/AAB →
   Play internal track → production (Play App Signing).

---

*Response 1 of 30 · See `docs/undal/README.md` §7 for Commit / CI-CD Status.*
