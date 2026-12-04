# Undal Platform — Plan 1 of 2 (Part 4): Security, RBAC, CI/CD & 30-Build Roadmap

---

## 1. Security & Authentication Architecture

1. **Multi-Provider Firebase Auth (Zero OTP / Zero Email Verification Gates):**
   - Providers: Email+Password, Phone+Password (mapped to synthetic Firebase email `<e164>@phone.undal.bsdc.info.bd` so zero SMS OTP cost is incurred), Google OAuth, GitHub OAuth, Yahoo OAuth.
   - Immediately post-signup, clients route users into the multi-step onboarding wizard (Name, Contact Phone, OSM Delivery Pin).
2. **Edge Token Verification (`auth-bridge.api.bsdc.info.bd` & `shared-auth`):**
   - Verifies Firebase RS256 ID tokens directly at the Cloudflare Edge using Web Crypto API against Google's JWKS endpoint (`https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com`), cached in Edge Cache respecting `Cache-Control: max-age`.
   - Injects verified `undal_user_id`, `undal_role`, and `totp_verified` claims into short-lived Supabase-compatible JWTs.
3. **Enterprise 5-Role Admin RBAC Matrix + Mandatory TOTP 2FA:**

| Capability / Domain | `ADMIN_SUPER` | `ADMIN_FINANCE` | `ADMIN_DISPATCHER` | `ADMIN_ONBOARDING` | `ADMIN_COMPLIANCE` |
|---|---|---|---|---|---|
| Live Super Map (View) | Full | Read-Only | Full (Zones) | Read-Only | Read-Only |
| Manual Order Reassign / Cancel | Yes | No | Yes | No | No |
| Geofence & Surge Pricing Matrix | Yes | Read-Only | Yes (Zones) | No | No |
| Vendor & Rider KYC Approval | Yes | No | No | Yes | Yes |
| Weekly Invoice Verify & Mark Paid | Yes | Yes | No | No | Read-Only |
| Rider COD Settlement Approval | Yes | Yes | No | No | Read-Only |
| WORM Audit Logs (Read-Only) | Yes | Yes | No | No | Yes |
| Admin Role & System Settings | Yes | No | No | No | No |

- Every Admin API mutation requires: (1) Valid Firebase ID token, (2) Active `totp_verified = true` session within `session_timeout_minutes`, (3) Role permission match, and (4) Atomic insert into `undal.worm_audit_logs` capturing `ip_address`, `before_json`, and `after_json`.
- `undal.worm_audit_logs` is protected by `trg_worm_immutable` rejecting all `UPDATE` and `DELETE` statements at the database engine level.

---

## 2. 100% Zero-CLI GitHub Actions CI/CD Topology

All workflows live in `.github/workflows/` and run exclusively on GitHub-hosted runners using GitHub Actions Secrets—zero local CLI required.

1. **`undal-ci-tests.yml`** (Push & PR on `undal/**`):
   - TypeScript typecheck (`tsc --noEmit`) across all 11 TS Workers, `shared-*` packages, and both Cloudflare Pages apps.
   - Vitest suite verifying exact `BIGINT` paisa math (>100 BDT small-order 25 BDT split, 15% commission, 5% tax, 3% rider bonus, 25% Flash Box, order state machine).
   - Python `pytest` suite verifying `advanced-brain-ai` SDR surge curve, distance tiers, traffic steps, weather premiums, and multi-order batching.
   - Kotlin Gradle unit tests & 700-line file-cap enforcement check.
2. **`undal-deploy-databases.yml`** (Push to `undal/database/**` or `workflow_dispatch`):
   - Applies idempotent Supabase PostgreSQL + PostGIS migrations via Supabase Management / SQL HTTP API.
   - Applies Cloudflare D1 schema migrations via Cloudflare REST API / Wrangler Action.
3. **`undal-deploy-cloudflare.yml`** (Push to `undal/workers/**`, `undal/web/**` or `workflow_dispatch`):
   - Deploys all 12 Cloudflare Workers with secrets injected from GitHub Actions Secrets.
   - Builds and deploys Cloudflare Pages #1 (`undal-mn-bsdc`) and Cloudflare Pages #2 (`undal-admin-bsdc`).
4. **`undal-build-android-releases.yml`** (Tag, Push to `undal/android/**`, or `workflow_dispatch`):
   - Decodes `UNDAL_ANDROID_KEYSTORE_BASE64` from GitHub Secrets.
   - Builds, signs, and uploads release `.apk` and `.aab` artifacts for:
     - `Undal-Customer-release.apk` / `.aab`
     - `Undal-Partner-release.apk` / `.aab`
     - `Undal-Rider-release.apk` / `.aab`
5. **`undal-generate-keystore.yml`** (`workflow_dispatch` on demand):
   - Generates a fresh 4096-bit RSA Android release keystore inside the runner and outputs the Base64 string + SHA-256 fingerprint for `assetlinks.json` without needing a local terminal.
6. **`undal-supabase-heartbeat.yml`** (Cron every 4 days: `0 6 */4 * *`):
   - Performs a lightweight authenticated `GET` against Supabase REST API so the free-tier project never pauses from 7-day inactivity.

---

## 3. GitHub Actions Secrets Contract

- **Cloudflare:** `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `UNDAL_D1_DATABASE_ID`
- **Supabase:** `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_DB_URL`
- **Firebase:** `FIREBASE_PROJECT_ID`, `FIREBASE_WEB_API_KEY`, `FIREBASE_SERVICE_ACCOUNT_JSON`
- **Media:** `IMGBB_API_KEY`, `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_UPLOAD_PRESET`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`
- **Finance:** `UNDAL_OFFICIAL_BKASH_NUMBER`
- **Android Signing:** `UNDAL_ANDROID_KEYSTORE_BASE64`, `UNDAL_KEYSTORE_PASSWORD`, `UNDAL_KEY_ALIAS`, `UNDAL_KEY_PASSWORD`

---

## 4. 30-Build Master Execution Roadmap

- **Builds 1–3:** Monorepo scaffolding, `.env.example`, GitHub Actions workflows (all 6), Supabase SQL migrations, PostGIS RPCs, D1 schema.
- **Builds 4–6:** Shared packages (`shared-types`, `shared-math`, `shared-auth`) + Vitest financial & state-machine test suite.
- **Builds 7–13:** All 12 Cloudflare Workers (`01-core-api` through `12-auth-bridge`, including Python `09-advanced-brain-ai` + Pytest suite).
- **Builds 14–17:** Public Customer Web & iOS PWA (`undal-mn-bsdc`) with SEO/JSON-LD, `assetlinks.json`, Leaflet/OSM, empty states, 50px–5000px responsive UI.
- **Builds 18–22:** Enterprise Super Admin Command Center (`undal-admin-bsdc`) across all 9 domains & 2,000+ controls.
- **Builds 23–25:** Android shared modules (`core-network` Cronet HTTP/3, `core-database` Room, `core-ui`, `core-alarm` FCM v1 continuous alarm, `core-maps` MapLibre + 100m filter).
- **Builds 26–29:** All 3 Android Apps (`app-customer`, `app-partner`, `app-rider` with QR scanner, Google Maps intent, COD lock screen).
- **Build 30:** Full-stack verification, 700-line audit, zero-placeholder check, test execution, and release readiness sign-off.
