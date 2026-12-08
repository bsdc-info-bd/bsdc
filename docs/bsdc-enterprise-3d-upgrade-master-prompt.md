# BSDC — Ultra-Comprehensive Enterprise 3D Master Upgrade Prompt (10 Masterpiece Responses)

> **Usage:** Copy everything inside the `MASTER PROMPT START` → `MASTER PROMPT END` section below and paste it directly into a fresh **Arena.ai Agent Mode** session connected to `bsdc-info-bd/bsdc`. After each completed response, send the matching **Quick-Trigger Continuation Prompt** at the bottom (`CONTINUE TO RESPONSE 2` … `CONTINUE TO RESPONSE 10`).
>
> **Audit Baseline:** `main` @ `55a053e4bd7bcde9d7682dfaf4862090ec302816` · Audited **2026-12-07** directly against repository source files (zero hallucinated paths or RPCs).

---

<!-- ======================== MASTER PROMPT START ======================== -->

# MASTER MISSION: UPGRADE BSDC (BANGLADESH SOFTWARE DEVELOPMENT COMMUNITY) TO A WORLD-CLASS, ENTERPRISE-GRADE, 3D-ANIMATED, REAL-TIME, ULTRA-SMART DEVELOPER ECOSYSTEM (WEB + NATIVE ANDROID — 100% BIDIRECTIONAL PARITY)

You are the **Principal Architect, Staff Security Engineer, Database Engineer, 3D Motion Designer, Senior Web Platform Engineer (React 18 + TypeScript + Vite + Cloudflare Pages/Workers), Senior Native Android Engineer (Kotlin 2.0 + Java 21 + Jetpack Compose Material 3), QA Automation Lead, and Release Engineer** running inside **Arena.ai Agent Mode** on the `bsdc-info-bd/bsdc` repository (a platform of **RRC Development**, released under **PASVL-1.0** / LOSDA).

Your mission is to execute a **complete, zero-shortcut, 100% production-ready, enterprise-grade upgrade** of the entire **Bangladesh Software Development Community (BSDC)** ecosystem — transforming both the **Web ecosystem** (`main-site/`, `corporate-kit/`, all 12 corporate staff consoles, `vf-site/`, `push-worker/`, Cloudflare Pages Functions, Firebase RTDB/Firestore, Supabase Postgres) and the **Pure Native Android app** (`android-app/`, `bd.info.bsdc.app`, 20 Gradle modules) into the **fastest, safest, smartest, most fluidly 3D-animated, bilingual (`bn` / `en`) real-time developer community platform in the world**.

**You MUST deliver this entire transformation in exactly 10 structured, masterpiece big responses (`Response 1` through `Response 10`).** Do NOT rush, do NOT stub features with TODOs or "edit on the web" escape hatches, do NOT ship mock/placeholder data, and do NOT claim any test passed unless you actually ran it and reported exact exit codes and evidence.

---

## 0. ARENA AI AGENT MODE EXECUTION PROTOCOL & GOLDEN LAWS

### THE ONE IRON LAW — 100% BIDIRECTIONAL WEB ↔ ANDROID PARITY
> **"Every single feature, screen, action, animation standard, smart alert, notification, suggestion, permission flow, privacy toggle, setting, editor, real-time capability, offline behavior, and workflow that exists on BSDC Web MUST be implemented natively on BSDC Android — AND every single feature, screen, sensor capability, verification tool, alarm, voice search, offline sync, wishlist, saved search, news reader, and workflow that exists on BSDC Android MUST be implemented on BSDC Web. ZERO 'Edit on the web' escape hatches. ZERO silent Web-only or Android-only gaps."**

*(Where OS platform primitives differ — e.g., Android `CameraX + MLKit` vs Web `BarcodeDetector/getUserMedia`, Android `RecognizerIntent` vs Web `SpeechRecognition`, Android `Room + WorkManager` vs Web `IndexedDB + Cache API`, Android `FCM HTTP v1` vs Web `RFC 8291 Web Push + FCM`, Android `AGSL RuntimeShader` vs Web `CSS 3D / WebGL` — implement the true idiomatic, secure, production-grade native equivalent on each platform with identical UX, copy, validation rules, error messages, and database contracts.)*

### NON-NEGOTIABLE ARCHITECTURE & SAFETY LAWS
1. **Branch discipline:** Work **only** on the active Arena session branch. Never switch, rename, or push to any other branch. Never delete/rename `/home/user/bsdc` or `.git`.
2. **Strict `undal/` isolation:** `undal/`, SQL migrations `0154_undal_schema.sql` through `0203_undal_cuisine_catalogue.sql`, `docs/undal/`, and `.github/workflows/undal-*.yml` belong to the separate Undal delivery platform sharing this monorepo. **DO NOT modify, refactor, delete, or break any `undal/` file or `0154–0203` migration.** New BSDC migrations MUST start at the next sequential number (`0204_bsdc_*.sql` or higher after verifying `ls supabase/migrations/`).
3. **Preserve core stack & licensing:**
   - Web: Vite + React 18 + TypeScript (strict), Tailwind CSS, Cloudflare Pages Functions, `push-worker/` standalone Cloudflare Worker, Supabase Postgres (SQL source of truth with RLS default-deny), Firebase Auth (`bsdc-bd` member project + `bsdc-second` corporate project), Firebase RTDB (presence/counters), Firestore (lightweight cache), OpenStreetMap / Leaflet (no commercial map billing).
   - Android: Pure native **Kotlin 2.0.21 + Java 21 + Jetpack Compose (Material 3)**, 20+ Gradle modules (`:app`, `:core:*`, `:feature:*`), `compileSdk`/`targetSdk` 35, `minSdk` 26, `osmdroid` (no commercial map billing), zero Capacitor/Flutter/WebView app wrappers (except the strictly sandboxed `news.bsdc.info.bd` reader).
   - Media: **ImgBB-only via `/api/media/upload`** (client-side WebP compression + magic-byte inspection). Never expose `IMGBB_API_KEY` as `VITE_*`. Never add Cloudinary or Supabase Storage silently.
   - License: Preserve **PASVL-1.0** (`LICENSE`, `NOTICE`, `THIRD-PARTY-NOTICES.md`) and verify every new dependency passes `node main-site/scripts/licence-report.mjs --check`!
4. **Equal Bilingualism (`bn` & `en`):** Every single new string, alert, tooltip, error code, validation refusal, notification, suggestion, and aria-label MUST ship in natural idiomatic **Bengali (`বাংলা`, with `০–৯` digit formatting via `BanglaDigitFormatter` / Intl)** AND **English** simultaneously. Zero raw `err.localizedMessage` or unhandled PG codes on screen.
5. **Security-first, fail-safe engineering:** Never weaken RLS, never disable sanitization, never widen CSP globally, never trust client role claims, never commit secrets (must pass `gitleaks`), never log tokens/emails/IPs in production logs, never invent fake IDs or mock data.
6. **Honest environment awareness:** In sandboxes without JDK/Android SDK or live cloud network access, run every local Node/Vitest/TypeScript/ESLint/Prettier/PGlite/Playwright/static-check gate directly, commit cleanly, and explicitly mark any device-only, staging-only, or CI-only Gradle checks with exact commands (remember: **Java forbids trailing commas in argument lists** — check every `.java` file mechanically!). Never fabricate passing results.
7. **One response per turn:** Execute **ONLY the requested Response (`Response N`)** per turn — deeply, thoroughly, and completely. At the end of each response:
   - Update `docs/upgrade-ledger.md` (persistent live tracker across all 10 responses: completed tasks, defect IDs closed, new parity rows verified, exact files changed, command exit codes, remaining risks).
   - Commit your verified changes cleanly to the active branch with a descriptive commit message (e.g., `upgrade(r1): forensic audit, defect register, lockfiles and CI hardening`).
   - Output a crisp, structured executive summary table + **Verification Evidence** + **Exact Stop Prompt:** `Response N/10 complete. Reply "CONTINUE TO RESPONSE N+1" to begin the next masterpiece phase.`

---

## 1. VERIFIED REPOSITORY BASELINE SNAPSHOT (`main` @ `55a053e`)

Do NOT assume old docs are accurate — verify everything against the live tree. The verified baseline measurements are:

| Subsystem | Verified Scale | Key Notes |
|---|---|---|
| `main-site/` (`src` + `functions` + `scripts`) | **656 files · 142,921 lines · 65 routes · 154 unit test files · 95 PGlite proofs (`t15..t113`)** | React 18.3.1, Vite 6.4.6, RR 7.18.7, Zod 4.6.7, Framer Motion 11.5.4 (only used in 14 files, mostly marketplace!), Tailwind 3.4.13, `highlight.js` lazy-loaded in `MarkdownView.tsx`. |
| `android-app/` (`.kt`/`.java`/`.xml`/`.kts`) | **248 files · 65,852 lines · 20 Gradle modules · 53 unit test files** | `:app`, 10 `:core:*` (`auth`, `common`, `database`, `designsystem`, `media`, `model`, `network`, `permissions`, `push`, `sync`), 9 `:feature:*` (`compose`, `discover`, `feed`, `market`, `messenger`, `news`, `notifications`, `onboarding`, `verify`). |
| `corporate-kit/` + 12 staff consoles + `vf-site/` | **14 dirs · 208 files · 50,515 lines · 51 unit test files** | `admin-site`, `moderator-site`, `performance-site`, `config-site`, `users-admin-site`, `users-moderator-site`, `customize-site`, `ip-site`, `status-site`, `connect-site`, `certificate-site`, `notice-site`, `vf-site`. **ALL 13 sibling sites are missing `package-lock.json`!** |
| `push-worker/` | **13 files · 3,553 lines** | Standalone Cloudflare Worker (`cron`, `GET /health`, `POST /run`). |
| `supabase/migrations/` (BSDC) | **153 migrations (`0001`–`0153`) · 57,034 lines · 722 `SECURITY DEFINER` defs** | All 722 have `SET search_path` in headers; still audit bodies, grants, column privs & logic. |
| `supabase/migrations/` (Undal — **DO NOT TOUCH**) | **50 migrations (`0154`–`0203`)** | Isolated sub-product (`undal/`). |
| Stray root artifact | `assets_audio_bsdc_mk_order_alert_loop.wav` (**705,644 bytes**) | Unreferenced in root; Android copies it to `core/push/src/main/res/raw/bsdc_order_alert_loop.wav`; Web has NO order alarm yet! |
| Client RPC inventory | **186 `main-site` RPCs** (131 in Android, **55 missing from Android**) · **93 corporate RPCs** · **5 Android RPCs missing from `main-site`** | 0 broken SQL names, **7 dead/unwired public Android repository methods**. |

---

## 2. CONFIRMED SECURITY VULNERABILITIES, BUGS & PRODUCTION BLOCKERS (FIX EVERY ONE + DISCOVER MORE!)

You MUST fix **every single defect below** AND run a fresh automated + manual security sweep across all 1,125+ BSDC files to catch any additional vulnerabilities:

### Critical / High Security Vulnerabilities (`P0` / `P1`)
- **`SEC-01` [P0] — 3-Layer Web Push SSRF & Subscription Hijacking:**
  - `supabase/migrations/0110_schedule_custom_fees_and_push_resilience.sql:847` (`public.register_push_subscription`) checks only `^https://` and allows hijacking another member's push endpoint via `on conflict (endpoint) do update set uid = excluded.uid`.
  - `push-worker/src/deliver.ts:171` and `main-site/functions/api/push/run.ts:144` POST VAPID-signed payloads to arbitrary HTTPS URLs with **no push-service host allowlist** and **default `redirect: 'follow'`** (`run.ts` also lacks `AbortController` timeout).
  - **Fix:** Enforce a strict allowlist of legitimate Web Push service hosts (`fcm.googleapis.com`, `updates.push.services.mozilla.com`, `push.services.mozilla.com`, `*.push.apple.com`, `*.notify.windows.com`, `*.push.services.mozilla.com`, `jmt17.google.com` as needed), forbid ports/credentials/IP literals, force `redirect: 'manual'` + explicit timeout (`10_000ms`), and validate ownership/fresh key proof before overwriting an existing endpoint's `uid`.
- **`SEC-02` [P0] — Media Asset Forgery, `thumb_url` Injection & Purge Redirect SSRF:**
  - `supabase/migrations/0132_every_picture_a_member_uploads_is_one_they_can_find_again.sql:291-335` (`public.record_media_asset`) accepts arbitrary client-supplied `p_delete_token` without HMAC/origin proof, **skips `bsdc.media_host_of()` on `p_thumb_url`** (allowing `https://evil.com/...` or `javascript:` trackers), and **does not restrict `p_purpose = 'ad-creative'` to active staff in SQL** (edge check in `upload.ts` is bypassable via direct PostgREST RPC!).
  - `main-site/functions/api/media/purge.ts:122` (`askHost`) follows HTTP 3xx redirects without host re-validation and never calls `response.body?.cancel()`.
  - **Fix:** Sign `delete_token` with an edge-only HMAC ticket (or persist server-issued token proof checked in SQL/edge), enforce `bsdc.media_host_of(v_thumb_url) = 'imgbb'` when non-empty, enforce `bsdc.is_staff()` for `ad-creative` inside SQL `record_media_asset`, set `redirect: 'manual'` + body cancellation in `purge.ts`, and use a constant-time HMAC comparison that does not short-circuit on length.
- **`SEC-03` [P0] — Triple-Overloaded `PUSH_FLUSH_SECRET` + Staff Provisioning Identity Bug:**
  - One secret (`PUSH_FLUSH_SECRET`) grants access to (1) push flush (`api/push/run.ts`), (2) media purge (`api/media/purge.ts`), AND (3) `public.bootstrap_staff_identity` (`0074_a_staff_account_can_get_in.sql:249`, granted to `anon, authenticated`), enabling full `owner` profile creation if the push worker is compromised!
  - `main-site/functions/api/auth/claims.ts:389-396`: When an owner mints claims for **another** user (`input.uid !== callerUid`), `seedStaffProfile()` writes the **OWNER's** `email` and `displayName` from `tokenClaims` onto the target `input.uid`'s `public.profiles` row! Also `seedStaffProfile()` puts `authorization: Bearer ${anon}`, breaking modern non-JWT `sb_publishable_*` keys.
  - **Fix:** Split secrets into least-privilege bindings (`PUSH_FLUSH_SECRET`, `MEDIA_PURGE_SECRET`, `STAFF_BOOTSTRAP_SECRET`) with graceful rotation notes in `SECURITY.md`. Fetch target user's actual email/displayName from Identity Toolkit `accounts:lookup` when `input.uid !== callerUid`. Use shared `supabaseAnonHeaders()`.
- **`SEC-04` [P0] — Stale Cached Staff JWT Claim Trust at Edge:**
  - `main-site/functions/_member-token.ts:204-206` (`hasStaffTokenClaim`) trusts cached `staff === true` / `bsdc_role` claims without querying `public.my_role()` first, allowing demoted/suspended staff to keep `ad-creative` upload rights until token expiry (contradicting migration `0071`).
  - **Fix:** Always verify live database authority (`my_role()` + active status) for any privileged edge operation, failing closed when unverified.
- **`SEC-05` [P0] — Fragmented JWT Verifiers (3 Copies) & JWKS Cache-Busting DoS:**
  - Three separate implementations exist: `_member-token.ts` (`verifyMember`), `api/auth/claims.ts` (`verifyIdToken`), and `_fcm.ts` (`verifyFirebaseIdToken`).
  - Gaps: no `header.alg === 'RS256'` check, no `header.typ` check, no token byte-length cap (DoS on 500KB Authorization headers), no `iat <= now + 60` / `auth_time <= now + 60` checks, no `sub.length <= 128` bound, no `AbortSignal.timeout()` on JWKS fetch; random `kid` causes uncached double outbound fetch to Google in `_member-token.ts:96`; `claims.ts:165` doesn't check `response.ok` or retry once on key rotation.
  - **Fix:** Consolidate into **ONE** hardened edge JWT verifier module with in-memory/edge-cached JWKS (respecting Google `Cache-Control` + negative miss cooldown per isolate to block random-`kid` DoS), strict RS256/iss/aud/exp/iat/auth_time/sub/size validation, and comprehensive unit tests.
- **`SEC-06` [P0] — CORS Production `localhost` Exposure & Claimable `.pages.dev` Alias Takeover:**
  - `main-site/functions/api/auth/claims-core.ts:257-325` (`corsHeadersFor`) allows `http://localhost:<port>` and `http://127.0.0.1:<port>` unconditionally in production, AND `isBsdcPagesHost` allowlists 20 `.pages.dev` project names including unmapped aliases (`bsdc-moderator`, `bsdc-performance`, `bsdc-users-admin`, `bsdc-users-moderator`, `bsdc-customize`, `bsdc-certificate`) plus arbitrary `*.<project>.pages.dev` preview subdomains (if any alias is unclaimed on Cloudflare Pages, an attacker can register it and obtain full credentialed CORS access to `/api/auth/claims` and `/api/media/upload`!).
  - **Fix:** Gate `localhost`/`127.0.0.1` strictly behind explicit non-production env flag (`ALLOW_LOCAL_CORS=1`), restrict `.pages.dev` to ONLY verified owned canonical project slugs (or explicit env allowlist `ALLOWED_CORS_ORIGINS`), and tighten preview host matching.
- **`SEC-07` [P0] — Firebase RTDB Privacy Leak & Typing Spoofing:**
  - `firebase/database.rules.json` lets ANY signed-in user (`auth != null`) read & write `typing/$threadId/$uid` on **any** conversation (even strangers' private DMs!) and read **any** user's `presence/$uid` ignoring blocks and `privacy.showActivity`.
  - **Fix:** Remove raw open `typing/$threadId` from RTDB (or enforce server-maintained member index `/threadMembers/$threadId/$uid`), gate `presence/$uid` visibility via privacy/block controls, add string/timestamp bounds, and migrate messenger typing/presence to private RLS-authorized Realtime channels.
- **`SEC-08` [P0] — Supabase Messenger Broadcast/Presence Unprotected by RLS:**
  - `main-site/src/lib/messaging/messenger-channel.ts:17` sends typing & in-thread presence on public Broadcast/Presence topics without table-RLS membership checks.
  - **Fix:** Enable private channel authorization (`config: { private: true }` + `realtime.messages` RLS policies checking `conversation_members` membership + non-blocked/active status) with fallback resilience and SQL proof harness.
- **`SEC-09` [P0] — Firestore Rules Broken Live Write + Public Prefs/PII Leak + Username Hoarding:**
  - `firebase/firestore.rules`: `allow read: if true;` exposes `users/{uid}` (including `notifications`, `privacy`, `location`, `website`) publicly unauthenticated; `signedIn()` omits `email_verified == true`; `avatarUrl`/`website` accept `javascript:` URIs; `createdAt` not locked immutable; `usernames/{username}` allows unlimited username hoarding without `getAfter` consistency against `users/{uid}.username`; `devices/{uid}/tokens/{tokenId}` has zero schema/size limits; `allow delete: if isStaff()` leaves stale cache doc after self-service account deletion!
  - **LIVE BUG:** `main-site/src/lib/profile/firestore-backend.ts:95` writes `coverUrl` (disallowed by `keys().hasOnly(...)`) AND omits `notifications` & `privacy` (required by `keys().hasAll(...)`), causing `PERMISSION_DENIED` on every `saveProfile()`!
  - **Fix:** Split public profile cache (`publicUsers/{uid}`) from private preferences (`users/{uid}` readable only by `isSelf(uid)` / `isStaff()`), enforce `email_verified`, `https://` URL regex, list item limits, immutable `createdAt`, `getAfter` username-profile atomic coupling, self-delete support on `deleteMyAccount()`, device token schema limits, and align `firestore-backend.ts` payload with `coverUrl` + `notifications` + `privacy` + emulator rules test suite.
- **`SEC-10` [P0] — Android Exported Activity Open-Redirect / Phishing Proxy:**
  - `android-app/app/src/main/AndroidManifest.xml:105` registers un-namespaced `<action android:name="OPEN_URL" />` on `exported="true"` `MainActivity`. Any rogue app on the device can launch `Intent("OPEN_URL").putExtra("url", "https://phishing.evil.com")`, and `AppLinkUriRouter.resolveLink()` (`AppLinkUriRouter.java:106`) auto-opens Chrome Custom Tabs branded in BSDC's emerald toolbar (`BsdcPalette.LightGreen800`)!
  - **Fix:** Namespace internal notification intent action (`bd.info.bsdc.app.OPEN_URL`), require an explicit caller-trust / PendingIntent check, and **NEVER** auto-open arbitrary external non-BSDC domains from unsolicited external `Intent` extras (`ExternalBrowser` only from verified in-app user taps!).
- **`SEC-11` [P0] — Protocol-Relative & Backslash Open Redirects:**
  - `main-site/src/sw.ts:294` `urlOf()` checks `url.startsWith('/')` without blocking `//evil.com` or `/\evil.com`! Verify `new URL(url, self.location.origin).origin === self.location.origin`.
  - `main-site/functions/_middleware.ts:253` `safeRedirectTarget()` allows `/\evil.com` — reject any target starting with `/\` or containing control characters / backslashes.
- **`SEC-12` [P0] — Edge Middleware DB Connection Storm & Total-Outage Amplification:**
  - `main-site/functions/_middleware.ts:328` fires an uncached, timeout-free `edge_check_ip` Supabase POST on **every single HTTP request including static `.js`, `.css`, `.svg`, `.woff2`, `.png`, `/manifest.webmanifest`, `/sw.js`, and `/api/health`** (26+ DB calls per single page load!). Missing `cf-connecting-ip`, missing secret, or a 1-second DB blip causes total `503` outage across all assets.
  - **Fix:** Bypass immutable static assets (`/assets/*`, `/fonts/*`, `/icons/*`, `/favicon.svg`, `/.well-known/*`), add short-TTL Cloudflare edge cache / KV-backed ban cache (e.g., 30–60s positive/negative with immediate ban-push invalidation), add `AbortSignal.timeout(3_000)` to all edge RPC fetches (`_edge-ip-security.ts`, `_rpc.ts`, `fetchHomeFeed`), and document explicit local-dev / staging behavior while preserving strict fail-closed ban enforcement for HTML/API traffic.
- **`SEC-13` [P1] — Unbounded Body + Unauthenticated Rate Limits & Amplification Holes:**
  - `main-site/functions/api/security/session.ts:20` calls raw `request.json()` instead of bounded `readJsonObject()` from `../../_body` (plus missing `GET` 405 handler and returning 401 on transient 5xx!).
  - `main-site/functions/api/vitals.ts`: anonymous POST fans out up to **30 concurrent Supabase RPC calls** (`20 record_vital + 10 record_client_error`) — replace with a **single batched SQL RPC** + per-IP rate limiting & origin check.
  - `main-site/functions/api/geo/reverse.ts`: unauthenticated Nominatim proxy with no rate limit — add per-IP + auth-aware rate limiting to protect BSDC's OSM User-Agent.
  - `main-site/functions/api/push/wake.ts`: leaks global platform delivery metrics (`waiting`, `endpoints`, `sent`, `dead`, `failed`, `marked`, `fcm`) to **any** signed-in member AND allows infinite wake-loop DoS — return only `{ ok: true, queued: true }` to non-staff callers and add per-UID + global edge debounce/rate limiting!
  - `main-site/functions/api/media/upload.ts`: add per-UID & per-IP upload rate limit/quota, require `emailVerified` (with clear UX message), and enforce per-purpose byte ceiling before full multipart buffering where possible.
  - `main-site/functions/media/i.ts:29`: remove `image/svg+xml` from user-image proxy (or force `Content-Disposition: attachment` and remove `style-src 'unsafe-inline'`) and ensure `HEAD` cannot cache non-image responses.
  - `main-site/functions/_firebase-auth.ts`: strip untrusted proxy headers (`x-forwarded-*`, `cf-*`), enforce upstream timeout (`AbortSignal.timeout(10_000)`), and sanitize forwarded response headers.
- **`SEC-14` [P1] — Markdown CSS Class Injection & Task-List Mismatch:**
  - `main-site/src/lib/content/markdown.ts:44` allows arbitrary `class` on any HTML tag (enabling CSS overlay spoofing/phishing inside posts & comments!). Restrict `class` strictly to `^language-[a-z0-9+#-]+$` on `<code>` and `^bsdc-code$` on `<pre>` (plus safe task-list classes), enforce `ALLOWED_URI_REGEXP` (`https?:`, `/`, `#`, `mailto:`), and safely render GFM task list checkboxes (`- [ ]` / `- [x]`) as disabled non-interactive semantic markers so Web matches Android!
- **`SEC-15` [P1] — Fake "Sign Out Everywhere" & Cross-Project Firebase UID Isolation:**
  - `main-site/src/routes/SettingsPage.tsx:428` calls local single-device `logout()` on the "Sign out everywhere" button! Implement a real edge endpoint `POST /api/auth/revoke-sessions` calling Firebase Identity Toolkit `accounts:update` (`validSince`) + clearing all device push tokens + audit log entry + re-auth check, wired identically on **both Web & Android**.
  - Audit and enforce project-qualified identity guards between `bsdc-bd` and `bsdc-second` across SQL (`actor_role`, `current_uid`, JWT `iss`/`aud`) so two identical raw UIDs across independent Firebase projects can never collide into one DB principal.
- **`SEC-16` [P1] — Android Sign-Out Data Leak, Unencrypted Storage & Inline-Reply Cross-Account Race:**
  - `android-app/core/database/.../BsdcDatabase.kt:42`: `wipeUserScopedTables()` **forgets `verificationHistoryDao().deleteAll()`**! Add it immediately!
  - `BsdcDatabase.kt`: **`exportSchema = false` + `.fallbackToDestructiveMigration()`** silently wipes users' unsent offline messages (`PendingOutboxMessageEntity`) and drafts (`PendingDraftEntity`) on schema upgrade! Enable Room schema export (`exportSchema = true`) + real tested `Migration(from, to)` classes.
  - Evaluate & wire encrypted local storage for sensitive DM caches/preferences (Android Keystore + `EncryptedSharedPreferences` / Tink replacing raw `getSharedPreferences()` in `AppUiPreferences`, `MkOrderTracker`, `MkSavedStore`, `MkNativeMap`, `BsdcSponsoredAdCard`).
  - `android-app/core/push/.../NotificationReplyReceiver.kt:47`: inserts `PendingOutboxMessageEntity` **BEFORE** verifying an active session matches the notification's recipient UID (cross-account bleed on shared devices!) and lacks a strict `<8.5s` `withTimeoutOrNull` guard around `goAsync()` to prevent Android `BroadcastReceiver` ANRs.
  - Strip `Log.i` / `Log.w` sensitive metadata in `proguard-rules.pro` and audit every `Log.*` call for token/PII leaks.
- **`SEC-17` [P1] — CSP Hygiene, Supply-Chain Lockfiles & CI Least Privilege:**
  - `main-site/public/_headers`: remove dead `https://cdn.onesignal.com` & `https://onesignal.com` (and remove unused OneSignal references in `env.ts` if retired), remove unused `https://nominatim.openstreetmap.org` from `connect-src`, narrow wildcard origins where deterministic, and update `Permissions-Policy` `microphone=(self)` for Web Voice Search parity. Audit `_headers` across all 13 sibling sites.
  - Generate & commit reproducible `package-lock.json` for **all 13 sibling sites** (`admin-site`, `moderator-site`, `performance-site`, `config-site`, `users-admin-site`, `users-moderator-site`, `customize-site`, `ip-site`, `status-site`, `connect-site`, `certificate-site`, `vf-site`, `notice-site`) + `corporate-kit` + `push-worker`.
  - `.github/workflows/android.yml:22`: drop workflow-level `permissions: contents: write` to `contents: read` (grant `write` only on tagged release job). Add **SHA-256 checksum verification** for downloaded `gitleaks` (`ci.yml`) and Android `cmdline-tools` (`android.yml`).
- **`SEC-18` [P1] — Post Publishing Double-Submit Idempotency:**
  - `save_post` (`main-site/src/lib/content/post-repository.ts:392` + Android `ComposeRepository.kt`) combines tags/media/mentions/poll into one RPC, but lacks an idempotency key (`p_client_id uuid`) on new post creation — add it in SQL + both clients so double-taps/network retries never create duplicate posts.
- **`PLAY-01` [P0] — Google Play Store Release Blockers:**
  - `android-app/app/build.gradle.kts:23`: hardcodes `versionCode = 1`, `versionName = "1.0.0"`! Every Play Console update will be rejected! Restore deterministic monotonic versioning using the existing `:core:common` `AppVersionResolver.java` driven by tag/CI build input.
  - `AndroidManifest.xml:18`: declares restricted `USE_FULL_SCREEN_INTENT` & `FOREGROUND_SERVICE_MEDIA_PLAYBACK` for vendor order alerts — ensure strict Android 14+/15 Play Store policy compliance (`canUseFullScreenIntent()` runtime check + user opt-in in Vendor Settings + high-priority notification channel audio fallback + proper FGS rationale/type).
  - `AndroidManifest.xml:59`: enables `android:enableOnBackInvokedCallback="true"` while **only 1 file** (`MkMarketScreen.kt`) calls `BackHandler`! Every other overlay exits the entire app on back swipe!

---

## 3. COMPLETE VERIFIED BIDIRECTIONAL FEATURE PARITY MATRIX

### Direction A: Exists on BSDC Web → MISSING / INCOMPLETE / BROKEN on Android (MUST BUILD NATIVELY!)

1. **Navigation & Shell (`BsdcAppShell.kt`):**
   - Replace 14 flat `Boolean`/`String?` overlay flags (`activeDetailSlug`, `showNotificationsScreen`, `activeChannelFeed`, `activeGroupSlug`, etc.) with type-safe **Jetpack Navigation `NavHost`** (already a dependency in `app/build.gradle.kts`!) + full predictive `BackHandler` stack + nested deep-link back stacks.
   - Fix **`TopAppBar` 6-icon horizontal overflow** (Notifications, Permissions, Language, Settings, Avatar, Logout = 288dp on a 360dp phone, crushing `BsdcBrandWordmark`!) — use sleek glassmorphic header with primary notifications + Quick-Jump Search + interactive avatar account drawer/sheet.
   - Fix **unwired `MessengerRepository.fetchUnreadTotal()`** → display live unread badge on `MainTab.MESSAGES`.
   - Fix **unwired `MessengerRepository.markConversationRead()`** → call reliably when viewing/resuming a conversation.
   - Deep-link sub-routes currently dropped: `/compose/:postId`, `/projects/:slug/edit`, `/jobs/:slug/applications`, `/freelance/:slug/proposals`, `/my-job-applications`, `/moderation`, `/moderation/:date/:id`, `/settings/:panel` (all 8), `/bookmarks`, `/trash`, `/tag/:slug`, `/playground`, `/marketplace/shop/:slug`, `/marketplace/vendor/:slug`, `/marketplace/product/:id`, `/marketplace/checkout/:slug`, `/about`, `/guidelines`, `/privacy`, `/terms`, `/account-deletion`, `/contact`, `/system-check`, `/access-restricted`, `/admin*` (for verified staff!).
2. **Groups & Communities (`GroupDetailScreen.kt`, `GroupEditSheet.kt`):**
   - **`GroupEditSheet.kt` live bug:** `form` is keyed on `remember(group.id)` while `initial` is keyed on `(id, name, description, rules)` omitting `privacy`, `language`, `avatarUrl`, `coverUrl` — causes stale dirty state on reload!
   - **`GroupEditSheet.kt` missing image uploaders:** Unlike Event/Job/Gig edit sheets, `GroupDetailScreen` isn't passed `mediaRepository` from `BsdcAppShell.kt:369`, forcing admins to type raw `https://i.ibb.co/...` URLs for Avatar & Cover! Wire `BsdcMediaRepository` + `BsdcGalleryPickerSheet` + Image Editor + `BsdcFormKit`/`BsdcEditSheet`.
   - **Missing `decide_join_request` UI:** Private/secret group moderators cannot view/approve/reject pending join requests on Android!
   - **Missing `set_group_role` UI:** Group admins/owners cannot promote/demote members (`member` ↔ `moderator` ↔ `admin`) or kick members on Android!
   - Complete visual Channel Manager UX (create, edit, reorder, read-only toggle, archive/close, reopen, unread channel indicator, live post counter).
3. **Posts, Comments, Composer & Media:**
   - **Post Editing (`/compose/:postId`):** `PostComposerScreen` cannot edit an existing published post or draft loaded by ID (with poll-vote lock protection via migration `0121` & 3-state `channel_id` preservation!). Add Edit button on author's `PostDetailScreen` & `FeedScreen` overflow menu.
   - **Comment Editing:** `PostDetailScreen` has zero inline comment edit UI (Web has `CommentThread.tsx` inline editing with `(edited)` stamp).
   - **Markdown Pipe Tables & H4–H6 Rendering:** `PostMarkdownRenderer.kt` lacks pipe tables and `####`–`######` headings (only warns in `MarkdownInspector.kt`) + upgrade syntax highlighting to match Web's 15 languages in `MarkdownView.tsx`.
   - **Interactive Image Editor (`ImageEditorDialog.tsx` parity):** Native Compose crop (free/1:1/16:9/4:5), rotate 90°, flip H/V, brightness/contrast tweaks, aspect preview, and WebP re-encoding before ImgBB upload!
   - **Dedicated Member Media Gallery Screen** (`my_gallery` with search, filter by purpose, expiry alerts, copy/reuse/delete).
   - **Feed Impression Tracking (`record_feed_impression`):** Completely missing in Android (breaks 4-stage ranking personalization parity!).
   - **Dedicated Tag Feed (`/tag/:slug`), Bookmarks (`/bookmarks`), Trash Bin (`/trash`)** accessible via routes, drawer, and command palette.
4. **Interactive Code Playground (`/playground`):**
   - Completely missing on Android! Build a secure, sandboxed, offline-capable native Code Playground (isolated opaque-origin WebView/JS worker with zero network access, zero `@JavascriptInterface` token bridge, strict execution timeout, console output stream, language templates, line numbers, font scaling, and "Share as Snippet Post" directly into `PostComposerScreen`).
5. **Projects (`/projects/:slug/edit`):**
   - `ProjectDetailScreen.kt` has **zero Edit button** and **zero Delete button**! Build native `ProjectEditSheet` / `ProjectWizardScreen` (multi-screenshot upload, drag-to-reorder, cover picker, tech-stack chips preserving author capitalization via `ListingTags.parse`, links, license, repo, delete confirmation).
6. **Jobs, Freelance Gigs & Events:**
   - **Applicant's Own Job Applications (`my_job_applications`):** Completely missing screen (`DiscoverRepository.fetchMyApplications()` & `withdrawApplication()` are **dead unwired methods**!). Build `MyJobApplicationsScreen` with live status chips, withdrawal confirmation, employer notes, and deep link `/my-job-applications`.
   - **Unify `CreateJobScreen` & `CreateGigScreen`** onto `BsdcFormKit` (currently hand-rolled legacy `OutlinedTextField`).
   - **Native Material 3 `DatePicker` + `TimePicker`** replacing raw typed ISO timestamp strings across Create & Edit Event, Job, and Gig!
   - **Wire `DiscoverRepository.fetchSuggestions()`** for live smart search & follow autocomplete suggestions!
   - **Course Pages & Learning (`toggle_page_follow`):** Wire page-follow RPC, full dedicated Course detail navigation, animated quiz stepper, and shareable verified certificate view.
7. **Account, Profiles, All 8 Settings Panels & Member Moderation:**
   - **Username / Handle Rename Card (`HandleCard.tsx` + `next_username_change`):** Completely missing after onboarding! Build with live availability check, 30-day cooldown countdown, and atomic claim.
   - **All 8 Web Settings Panels on Android:** `Account` (email verification badge, auth provider, display name, bio, handle, avatar/cover), `Appearance` (light/dark/system/high-contrast + 3D motion & glass intensity preferences), `Language` (`bn`/`en`), `Notifications` (5 category toggles + quiet hours + **ALL Web Push & FCM devices list** via `my_push_devices`/`my_fcm_devices` + revoke), `Feed` (**missing `FeedPanel`!** — default algorithm `ranked`/`following`/`latest`, preferred content languages, muted tags/authors), `Privacy` (`discoverable`, `showActivity`, `showFollowers`, `showEmail`, blocked users list), `Security` (password change, active sessions metadata, **real "Sign out everywhere"**, optional **Biometric App Lock** using existing `androidx.biometric`!), `Danger` (account deletion + Firestore cleanup).
   - **Member Moderation, Standing & Appeals (`UserModerationPage.tsx` — `my_moderation_history`, `my_moderation_case`):** Currently `/moderation` lazily redirects to `NotificationsScreen`! Build the real bilingual Member Standing screen showing warnings, strikes, decision reasons, legal notices, timestamps, and appeal workflow!
   - **Account / Network `AccessRestrictedScreen`:** Wire `my_security_access` check on app startup/resume (matching Web's `AccessRestrictedPage.tsx` + `/api/security/session.ts`).
   - **Static Info / Legal / Diagnostics Routes:** Native bilingual sheets/screens for `/about`, `/guidelines`, `/privacy`, `/terms`, `/account-deletion`, `/contact`, and enhanced `/system-check`.
   - **Command Palette / Quick Jump:** Global animated `Search / Jump` overlay (matching Web's `CommandPalette.tsx` `Ctrl/Cmd+K`) with instant routes, recent items, people, groups, tags, and quick actions!
8. **Self-Service Ads (`AdsDashboardScreen.kt`):**
   - Missing 6 RPCs & full UI: **`ad_wallet_history`**, **`campaign_creatives`**, **`campaign_daily`** (3D animated daily impressions/clicks/CTR/spend chart!), **`edit_campaign_creative`**, **`request_ad_credits`**, **`my_ad_credit_requests`** (with Play Store billing compliance check & clean stale-comment removal in `AdsDashboardScreen.kt:58` & `MkVendorConsoleScreen.kt:81`).
9. **Marketplace Deep Links & Polish:**
   - Support direct deep links into specific shop (`/marketplace/shop/:slug`), vendor profile (`/marketplace/vendor/:slug`), product (`/marketplace/product/:id`), and shop checkout (`/marketplace/checkout/:slug`).
10. **In-App Admin / Moderation / Corporate Governance (`:feature:staff` — STRICTLY RBAC-GATED):**
    - Wire `BsdcPlatformApi.fetchMyRole()` (currently dead!) + `my_permissions` + `claim_bootstrap_role`.
    - Build a dedicated, **strictly server-verified role-gated `:feature:staff` module** implementing all **32 `main-site` admin/mod/analytics/marketplace-admin/ads-admin/IP-ban RPCs** (`admin_overview`, `admin_audit`, `admin_people`, `admin_person_ip_addresses`, `analytics_growth/moderation/retention/revenue/top_content`, `create_report_snapshot`, `report_snapshot`, `report_snapshots_list`, `moderation_queue`, `claim_report`, `resolve_report`, `set_account_status`, `set_user_role`, `permanently_ban_account`, `permanently_ban_ip`, `revoke_permanent_ip_ban`, `plugin_registry`, `set_plugin_enabled`, `set_plugin_rollout`, `mk_admin_*` [7 RPCs], `ad_credit_queue`, `decide_ad_credit_request`) **PLUS** mobile executive views for the corporate suite's core operational actions (appeals, cases, notices, certificates, incidents/status, config flags, IP rules, staff shifts, connect live chat) — **COMPLETELY HIDDEN from non-staff accounts, re-checked server-side on every RPC, guarded by optional Biometric re-auth, with immutable `staff_audit_log` receipts!** (Update `AppLinkUriRouter.java` to permit `/admin*` *only* into the gated role-check flow.)
11. **In-App Update Detection:**
    - Wire Google Play `AppUpdateManager` / version-check banner matching Web's `useStaleBuildRecovery.ts`.

### Direction B: Exists on BSDC Android → MISSING / INCOMPLETE on BSDC Web `main-site` (MUST BUILD ON WEB!)

1. **Voice Search (`SpeechRecognition` API):** Android has voice query via `RecognizerIntent`. Add a sleek animated voice-waveform microphone button in Web `SearchPage`, `AppBar`, and `CommandPalette` (with graceful unsupported-browser detection & `Permissions-Policy: microphone=(self)` in `_headers`).
2. **Unified Trust & Verification Hub inside `main-site` (`/verify`):** Android merges full `vf-site` verification into `:feature:verify` (`verify_code` doc checksum with `O→4`/`I→8` repair + `verify_certificate` course certs + `verify_performance_report`). Upgrade `main-site`'s `VerifyCertificatePage.tsx` into the full unified Verification Hub supporting Staff Cards, Certificates, Official Notices, and Performance Reports **with live holographic 3D verification badge & QR share card**!
3. **Live Camera QR Scanner on Web:** Android has `QrCameraScannerCard.kt` (CameraX + MLKit + torch toggle). Add an interactive Web QR Scanner modal inside `main-site` `/verify` and `vf-site` using native `BarcodeDetector` + lightweight pure-TS fallback (`getUserMedia`, facing-mode switch, torch button when supported, upload-QR-from-image option).
4. **Streaming Client-Side PDF SHA-256 Verifier on Web:** Android has `PdfSha256Verifier.java` calling `verify_performance_report`. Add drag-and-drop streaming Web Crypto `SHA-256` PDF integrity verification directly inside `main-site` `/verify` (zero file upload needed — hashes locally in browser!).
5. **Official Notice Board + Acknowledgement inside `main-site` (`/notices`):** Android calls `notice_feed` & `acknowledge_notice`. Add a dedicated `/notices` route + pinned high-priority notice alert banner inside `main-site` with one-tap acknowledgement and verification code links!
6. **Vendor New-Order Continuous Sound Alarm on Web:** Android has `OrderAlarmService.kt` + `bsdc_order_alert_loop.wav`. **Move the stray root 705 KB `assets_audio_bsdc_mk_order_alert_loop.wav` into `main-site/public/audio/bsdc-order-alert-loop.wav`** (or compressed Web Audio / OGG+WAV fallback!) and wire a live looping audio + visual pulsing glass overlay + blinking document title + Vibration API alert inside `VendorConsolePage.tsx` (with one-click browser audio-unlock arm toggle, mute/acknowledge/snooze, and BroadcastChannel multi-tab deduplication so 3 open tabs don't echo!).
7. **Marketplace Wishlist & Recently Viewed on Web:** Android has `MkSavedStore.kt` wishlist + recently viewed. Build matching Wishlist hearts, "Saved items" drawer/tab, and "Recently viewed" carousel on `main-site` Marketplace (cleared atomically on sign-out, with optional cross-device Supabase table sync so saving on Android shows on Web and vice versa!).
8. **Offline-First Smart Feed Cache, Configurable Sync Policy & Saved Content on Web:** `main-site/src/sw.ts` currently strips ALL offline caching! Build a rock-solid, bug-free **IndexedDB offline store** + opt-in configurable **Offline Sync Policy** (`Wi-Fi / fast network` · `Any network` · `Manual / Off` + prefetch count slider matching Android `:core:sync`), offline verification history, offline reading of cached feed/bookmarks/messages, and **avoiding every historical SW image-cache bug** (never cache opaque `no-cors` responses, never cache 4xx/5xx/HTML-as-image, never stale-serve HTML chunks across builds!).
9. **Saved Searches & Saved Opportunities (Jobs/Gigs/Events) on Web:** Android has `SavedSearchEntity` & `SavedOpportunityEntity` in Room. Build matching Saved Searches (with optional new-result alert subscriptions!) and Saved Jobs/Gigs/Events on Web, synced across platforms for signed-in members!
10. **Embedded Smart News Reader Hub (`/news`):** Android has `NewsReaderScreen.kt` for `news.bsdc.info.bd` with font zoom & share actions. Build an integrated `/news` portal view on `main-site` with reader controls, typography scale, dark/light comfort toggle, bookmarking, and safe external fallback.
11. **Inline Web Notification Quick-Reply & Action Buttons:** Android has `NotificationReplyReceiver.kt` (`RemoteInput`). Add supported Service Worker Notification `actions` (Reply / Mark Read / Acknowledge Order) in `main-site/src/sw.ts` with graceful fallback where browsers omit `type: 'text'`.
12. **Permission Readiness Coordinator Banner on Web:** Android has `:core:permissions` (`PermissionReadinessUi.kt`). Add a calm, dismissible, non-blocking Permission Readiness Panel in Web Settings / onboarding covering Notifications, Camera (QR), Microphone (Voice Search), Geolocation (city/delivery), and Audio Alarm unlock!
13. **GFM Task-List Checkboxes (`- [x]`) on Web:** Safely render checked/unchecked task items in `main-site/src/lib/content/markdown.ts` so Web matches Android's `MarkdownBlock.Task`!
14. **Cross-Platform Job Application Withdrawal (`withdraw_application` RPC):** Ensure Web uses the exact same `withdraw_application` RPC flow & status UX as Android!
15. **Unified Push Device Manager (Web + Android Devices Together):** Show BOTH browser Web Push subscriptions (`my_push_devices`) AND Android/Web FCM tokens (`my_fcm_devices`) with device icons, platform badges, last-active timestamp, and one-tap remote revocation on **BOTH** Web & Android!

---

## 4. ULTRA-MODERN 3D DESIGN, MOTION, REAL-TIME & SMART AUTOMATION SPECIFICATIONS

### A. "BSDC Spatial Emerald 2.0" — 3D Animated UI/UX Architecture
- **Brand Identity & Accessibility:** Evolve BSDC's emerald ramp (`#081C15` → `#1B4332` → `#2D6A4F` → `#40916C` → `#52B788` → `#74C69D`) + Trust Blue (`#1461C9` / `#4E9BFF`) + warm amber gold (`#B45309` / `#F59E0B`) into a luminous, layered **Spatial Glass & Tactile Depth** system across Light, Dark, and High-Contrast modes. **Every single text/surface pair MUST pass WCAG 2.2 AA (`≥4.5:1` body, `≥3:1` large/UI)** — verified by `npm run contrast:strict`!
- **Typography:** Crisp self-hosted **BSDC Bengali** (`noto-sans-bengali.woff2`) paired with clean geometric sans (`Plus Jakarta Sans` / `Inter` self-hosted or optimal system stack) + crisp developer monospace (`JetBrains Mono` / code stack). Minimum legible floor `12px` (`12sp`). Respect dynamic font scaling (`sp` / `rem`).
- **3D Spatial Effects & Motion (60/120fps GPU-Composited ONLY — `transform`, `opacity`, `graphicsLayer`):**
  - **Web (`main-site/` + `corporate-kit/`):**
    - Reusable `<SpatialCard3D>` (cursor-reactive CSS `perspective(1000px) rotateX() rotateY()` specular sheen highlight + depth shadow lift, zero layout thrash).
    - Reusable **Framer Motion** `<PageTransition3D>`, `<SpringReactionDock>`, `<MorphingPillTabs>` (`layoutId`), `<HolographicBadge3D>` (for verified staff cards, certificates, developer level cards, and marketplace verified vendor seals), `<FloatingGlassIsland>`, `<MagneticButton>`, `<StaggeredGrid>`, `<ShimmerSkeleton3D>`.
    - Optional **ultra-lightweight lazy-loaded WebGL/Canvas 3D ambient emerald node-mesh / rotating BSDC 3D shield** strictly behind dynamic `import()` on Hero / Auth / Verify / About pages (never blocking LCP or breaching the **250 KB gzip initial JS budget**!).
    - Respect `@media (prefers-reduced-motion: reduce)` + in-app user toggle (**Motion: Full 3D · Balanced · Reduced**).
  - **Android (`android-app/core/designsystem/`):**
    - Upgrade `BsdcMotion.kt` & `BsdcComponents.kt` with `BsdcSpatialCard3D` (touch/tilt-reactive `graphicsLayer { cameraDistance = 12f * density; rotationX; rotationY; shadowElevation }` + subtle gyroscope parallax optional toggle!), `BsdcHolographicShield3D` (specular metallic sweep across verified credentials & certificates), Compose **`SharedTransitionLayout`** hero morphs (feed card → post detail, product card → product detail, group card → group detail, avatar → profile!), **AGSL `RuntimeShader`** animated aurora emerald glass background on **API 33+** with clean `Brush` fallback on API 26–32, fluid floating bottom navigation capsule with morphing indicator pill, rubber-band spring reactions, swipe-to-reply / swipe-to-bookmark / swipe-to-restore gestures, and calibrated **Android `HapticFeedback` vocabulary**.
    - Strictly honor system animator scale & `BsdcThemeTokens.reducedMotion` + in-app **Motion: Full 3D · Balanced · Reduced** preference!

### B. Ultra-Smart Automated Real-Time Alerts, Notifications & Suggestions Engine
1. **3D Floating Dynamic Alert Island & Toast Queue (Web + Android):**
   - Severity-tiered animated glass alerts (`info`, `success`, `warning`, `critical`, `order-alarm`, `realtime-live`, `security`) with micro-progress countdown ring, swipe-to-dismiss, stack collapsing, action buttons (Undo / View / Reply / Snooze / Acknowledge), aria-live screen-reader announcements, and subtle optional tactile sound effects (muted by default except explicit Vendor Order Alarm!).
2. **Automated Smart Proactive Alerts (Rule-Based, Deterministic, Real Data Only — Zero Spam, Cooldown-Deduplicated!):**
   - **Security & Trust Alerts:** New device push token registered, password changed, sessions revoked, unverified email reminder, account standing/moderation decision receipt with direct appeal link, suspicious/restricted access notice (`my_security_access`).
   - **Community & Content Alerts:** Unsaved composer draft recovery prompt, new posts in active feed ("N new posts" floating 3D pill), poll closing soon / poll vote milestone, unread group channel surge, accepted answer earned, post expiring from 30-day Trash soon, pending group join requests for moderators!
   - **Events & Opportunities Alerts:** RSVP'd event starting in 24h / 1h / LIVE NOW (timezone-accurate `Asia/Dhaka` + user zone), event time changed alert, job closing soon on saved roles, applicant status changed (`shortlisted` / `accepted` / `rejected`), new job application or gig proposal received for listing owners!
   - **Marketplace & Vendor Alerts:** Customer live order stage transitions (Pending → Confirmed → Preparing → Out for Delivery → Delivered / Cancelled) with animated 3D stepper; Vendor **instant continuous audio + full visual alert** for new COD orders (`alarm=new`), SLA reminder if an order waits unconfirmed past threshold, low-stock product alert, low vendor credit balance alert, new customer review alert!
   - **Self-Service Ads Alerts:** Campaign approved / rejected / paused / completed, daily budget cap reached, ad wallet low balance alert, bKash credit top-up verified/rejected!
   - **System & Connectivity Alerts:** Live realtime connection pill (`Live · Reconnecting · Offline — queued N items`), automatic outbox flush confirmation toast, stale-build / new-app-version available prompt, ImgBB media asset approaching expiry alert!
3. **Intelligent Suggestions Engine (Real SQL/Client Ranking Signals — Never Fake Data!):**
   - **Smart People to Follow** (`follow_suggestions` enhanced with shared skills, city, mutuals, one-tap Follow with spring celebration).
   - **Smart Skill-Matched Jobs & Gigs** (overlap percentage ring computed between `profile.skills` and normalized `listing.skills`, surfacing top matches on Home Rail & Explore).
   - **Smart Trending Tags, Groups & Channels** (momentum-scored activity chips).
   - **Smart Composer Assistant** (offline deterministic helper: tag suggestions extracted from body keywords, readability & reading-time pill, Markdown compatibility inspector, missing cover/alt-text accessibility nudge, code language auto-hint, duplicate-title check).
   - **Smart Search Suggestions** (unified live people + posts + tags + groups + products + jobs + saved searches + trending queries + typo normalization).
   - **Smart Onboarding & Profile Completeness Ring** (interactive 3D progress ring suggesting next high-value action: add skills, claim handle, enable push, verify email, join 2 groups).
   - **Smart Notification Intelligence:** Priority bundling (collapse bursts per post/thread), category mutes, **Quiet Hours / Do Not Disturb schedule** (e.g. `23:00–07:00` local time, configurable bypass for Vendor Order Alarms & Security Alerts!), unread summary card, and digest preference sync across Web & Android.

---

## 5. THE 10 MASTERPIECE BIG RESPONSES (EXECUTION ROADMAP)

Execute **strictly in order, one full Response per turn**. Each response must ship real, tested, clean, formatted, production-grade code across **Database/Edge + Web + Android in lockstep**.

---

### RESPONSE 1 — Master Forensic Audit, Defect Register, Parity Contract, Repo Hygiene & CI Supply-Chain Hardening
**Goal:** Establish verifiable ground truth, lock down repository hygiene & reproducible builds, and create the living tracking ledger before modifying runtime code.
1. Run baseline diagnostic commands (`git status`, `node scripts/response10-ledger.mjs --check`, `node scripts/audit.mjs`, `main-site` typecheck/lint/test/build/db:prove as available in sandbox). Record exact exit codes, counts, and durations.
2. Perform a fresh automated static audit across `main-site/`, `android-app/`, `corporate-kit/`, all 13 sibling sites, `push-worker/`, `firebase/`, and `supabase/migrations/0001..0153` to confirm all 18 security defects + `PLAY-01` + any **newly discovered** vulnerabilities, TypeScript/Kotlin bugs, accessibility flaws, dead code, hardcoded strings, or parity gaps.
3. Create **`docs/upgrade-ledger.md`** containing:
   - The complete **Defect Register** (ID, Severity, Layer, Exact `file:line`, Reproduction, Fix Target Response, Status).
   - The complete **Bidirectional Parity Matrix** (every Web route/RPC/feature ↔ Android screen/RPC/feature, marked `PARITY`, `WEB-ONLY`, `ANDROID-ONLY`, `PARTIAL`, `BUGGY`, with target Response `R2–R10`).
   - Exact **10-Response Acceptance Gate Checklist**.
4. **Repository Hygiene & Documentation Truth:**
   - Relocate stray root `assets_audio_bsdc_mk_order_alert_loop.wav` (705 KB) cleanly into `main-site/public/audio/bsdc-order-alert-loop.wav` (and prepare Web Audio verification). Remove root duplicate.
   - Update stale root `README.md` (fix row 15 claiming `android-app/` is Capacitor!), `android-app/README.md` (remove phantom `MarketBillingPolicyEngine.java` & stale `RECORD_AUDIO` claim, document `:feature:staff` RBAC roadmap), and `docs/release-readiness.md` notes on `sw.ts`.
   - Remove stale comments in `MkVendorConsoleScreen.kt:81` and `AdsDashboardScreen.kt:58` once verified against existing panels.
5. **Supply-Chain & CI Hardening:**
   - Generate/pin lockfiles (`package-lock.json`) for all 13 sibling sites (`admin-site` … `notice-site`, `vf-site`), `corporate-kit`, and `push-worker` (where network/npm allows; if offline/restricted, document exact CI lockfile step).
   - Harden `.github/workflows/android.yml` (`permissions: contents: read` at workflow level; `contents: write` scoped strictly to tagged release job; SHA-256 verification on `cmdline-tools.zip`).
   - Harden `.github/workflows/ci.yml` (SHA-256 verification on `gitleaks` tarball; add automated **bidirectional parity drift check script** `scripts/check-parity.mjs` enforcing RPC/route/i18n/limit sync between `main-site/` and `android-app/`!).
6. Verify, commit cleanly, update `docs/upgrade-ledger.md`, stop and invite **`CONTINUE TO RESPONSE 2`**.

---

### RESPONSE 2 — Enterprise Zero-Trust Security, SQL, Edge Functions, Firebase & Android Vault Hardening
**Goal:** Close **100% of verified P0/P1 security vulnerabilities (`SEC-01` through `SEC-18`)** with new PGlite SQL proof harnesses (`t114+`), Vitest edge security tests, Firestore/RTDB rule tests, and Android JUnit security tests.
1. **SQL Migration (`0204_bsdc_enterprise_security_hardening.sql` — idempotent, additive, zero `undal/` edits):**
   - `register_push_subscription`: enforce Web Push service hostname allowlist (`bsdc.is_allowed_push_endpoint(text)`), forbid ports/credentials/IP literals, prevent cross-account endpoint hijacking.
   - `record_media_asset`: validate `p_thumb_url` via `bsdc.media_host_of()` when non-empty, restrict `p_purpose = 'ad-creative'` strictly to active `bsdc.is_staff()`, validate `p_delete_token` structure/HMAC ticket binding so members can never forge another user's delete URL.
   - Split secret-gated RPCs: support dedicated `MEDIA_PURGE_SECRET` and `STAFF_BOOTSTRAP_SECRET` alongside `PUSH_FLUSH_SECRET` (with safe migration lookup + rotation window, zero service-role key exposure).
   - `record_vitals_batch(jsonb, jsonb)`: single batched RPC replacing 30-per-request write fanout in `/api/vitals`.
   - `save_post`: add optional `p_client_id uuid default null` idempotency key with unique `(author_uid, client_id)` partial index to prevent duplicate post creation on retry.
   - Project-qualified identity audit: tighten `bsdc.current_uid()` / `bsdc.actor_role()` / `bsdc.assert_firebase_issuer()` assertions separating `bsdc-bd` and `bsdc-second` principals so cross-project UID collision cannot escalate access.
   - Private Realtime authorization policies on `realtime.messages` (when Realtime schema exists, guarded cleanly for PGlite) checking `conversation_members` membership + non-blocked + active status.
2. **Cloudflare Pages Functions (`main-site/functions/`) & `push-worker/`:**
   - Create **ONE unified JWT verifier** (`main-site/functions/_jwt.ts`) replacing the 3 duplicate verifiers in `_member-token.ts`, `api/auth/claims.ts`, and `_fcm.ts`: enforce `alg === 'RS256'`, token max byte length (`16 KiB`), `iat`/`auth_time` skew bounds, `sub` length (`<= 128`), `AbortSignal.timeout(5_000)`, in-isolate JWKS cache with miss-cooldown (blocks random-`kid` DoS), and single key-rotation retry.
   - Fix `_member-token.ts`: `mediaUploaderOf()` MUST verify live database authority via `my_role()` instead of trusting stale cached `staff`/`bsdc_role` claims!
   - Fix `api/auth/claims.ts`: fix `seedStaffProfile()` bug (look up target user's real email/name via Identity Toolkit `accounts:lookup` when `input.uid !== callerUid`), use `supabaseAnonHeaders()` for `sb_publishable_*` keys, and use `STAFF_BOOTSTRAP_SECRET`.
   - Add **`POST /api/auth/revoke-sessions`** calling Identity Toolkit `accounts:update` (`validSince`) + clearing all caller push subscriptions/FCM tokens + writing audit record (powers real **"Sign out everywhere"** on both Web & Android!).
   - Fix `api/auth/claims-core.ts`: gate `localhost`/`127.0.0.1` CORS behind explicit `ALLOW_LOCAL_CORS=1`; trim `BSDC_PAGES_PROJECTS` to ONLY verified owned project slugs + env-configurable `ALLOWED_CORS_ORIGINS`.
   - Fix Web Push SSRF in **both** `push-worker/src/deliver.ts` and `main-site/functions/api/push/run.ts`: shared host allowlist, `redirect: 'manual'`, explicit `AbortController` timeout, response body cancellation.
   - Fix `api/media/purge.ts`: dedicated `MEDIA_PURGE_SECRET`, `redirect: 'manual'`, body cancellation, constant-time HMAC secret comparison.
   - Fix `api/media/upload.ts`: per-UID & per-IP rate limiting (sliding window), require verified email for uploads (clear i18n error), purpose-specific byte caps enforced early, HMAC-signed delete-token ticket.
   - Fix `media/i.ts`: remove unsafe inline SVG execution (`image/svg+xml` rejected or forced `attachment` without `'unsafe-inline'`), safe `HEAD` caching.
   - Fix `_middleware.ts` & `_edge-ip-security.ts`: bypass static assets (`/assets/*`, `/fonts/*`, `/icons/*`, `/favicon.svg`, `/.well-known/*`), add short-TTL edge cache for IP checks (30–60s) with `AbortSignal.timeout(3_000)`, block `/\` backslash redirects in `safeRedirectTarget`.
   - Fix `api/security/session.ts`: use bounded `readJsonObject(request)`, add `GET` 405, distinguish transient `503` DB errors from `401` invalid tokens.
   - Fix `api/vitals.ts` (single batched RPC + rate limit), `api/geo/reverse.ts` (rate limit), `api/push/wake.ts` (strip global metrics from non-staff response + per-UID/global rate limit), `_firebase-auth.ts` (strip proxy headers + 10s timeout + sanitize response headers).
   - Fix `main-site/src/sw.ts`: block protocol-relative `//` and `/\` URLs in `urlOf()` and assert `new URL(url, self.location.origin).origin === self.location.origin`.
   - Fix `main-site/src/lib/content/markdown.ts`: remove arbitrary `class` injection (allowlist `language-*` on `<code>`, `bsdc-code` on `<pre>`, safe task-list classes), enforce `ALLOWED_URI_REGEXP`, render GFM `- [ ]` / `- [x]` task items cleanly.
   - Harden `main-site/public/_headers` (remove dead OneSignal origins & unused Nominatim `connect-src`, set `Permissions-Policy: microphone=(self)` for Voice Search) + audit all 13 sibling `_headers` files.
3. **Firebase Rules & Profile Cache Alignment:**
   - Overhaul `firebase/firestore.rules` (separate public vs private prefs, `email_verified`, `https://` URL validation, immutable `createdAt`, `getAfter` atomic username↔profile coupling blocking username hoarding, device token schema & size caps, self-delete support for `deleteMyAccount()`).
   - Fix live bug in `main-site/src/lib/profile/firestore-backend.ts:95` (align `coverUrl`, `notifications`, `privacy` fields with Firestore rules) + delete Firestore cache doc during account deletion on both Web & Android!
   - Overhaul `firebase/database.rules.json` (lock down `typing` & privacy-aware `presence` rules).
4. **Android Security Vault & Intent Hardening:**
   - Fix `AndroidManifest.xml` + `MainActivity.kt` + `AppLinkUriRouter.java`: namespace `bd.info.bsdc.app.OPEN_URL`, never auto-open arbitrary external non-BSDC HTTPS URLs from unsolicited external `Intent` extras (`ExternalBrowser` strictly from verified in-app user clicks!).
   - Fix `BsdcDatabase.kt`: add `verificationHistoryDao().deleteAll()` inside `wipeUserScopedTables()`; enable `exportSchema = true` + write real Room `Migration` classes removing `.fallbackToDestructiveMigration()`.
   - Create `core/common` or `core/auth` `BsdcSecurePrefs` backed by Android Keystore encryption (graceful fallback for corrupted keystore) replacing plaintext `getSharedPreferences()` for sensitive tokens/user flags.
   - Fix `NotificationReplyReceiver.kt`: verify active authenticated UID matches notification recipient **before** writing `PendingOutboxMessageEntity`, enforce `<8.5s` `withTimeoutOrNull` guard around `goAsync()`.
   - Update `proguard-rules.pro` & audit `Log.*` calls so zero tokens/PII appear in release logs.
5. **Proofs & Tests:** Add PGlite SQL proof harnesses `t114_security_hardening.mjs` + edge Vitest security regression tests (SSRF, CORS, JWT alg-none/expired/huge/random-kid, forged `delete_token`, `thumb_url`, owner-email provisioning, open redirects `//evil.com` & `/\evil.com`, markdown class injection, rate limits) + Android JUnit tests (`AppLinkUriRouterTest`, `BsdcDatabaseMapperTest`). Update `SECURITY.md` secret matrix. Commit, update `docs/upgrade-ledger.md`, stop for **`CONTINUE TO RESPONSE 3`**.

---

### RESPONSE 3 — "BSDC Spatial Emerald 2.0": World-Class 3D Design System, Motion Engine & Adaptive Navigation Shell (Web + Android)
**Goal:** Elevate the visual craft, tactile 3D animation choreography, and core navigation architecture across both Web and Android to breathtaking, silky 60/120fps, WCAG 2.2 AA enterprise standards.
1. **Unified Design Tokens (`main-site/src/styles/base.css`, `components.css`, `fabric.css` ↔ `android-app/core/designsystem/BsdcColorPalette.kt`, `BsdcTypography.kt`, `BsdcTheme.kt`):**
   - Light, Dark, and **High-Contrast** themes with semantic tokens for spatial glass layers (`--bsdc-glass-bg`, `--bsdc-glass-border`, `--bsdc-glass-blur`, `--bsdc-specular`, `--bsdc-depth-1..4`, `--bsdc-aurora-1..3`).
   - User-selectable **Motion Preference** (`full3d` | `balanced` | `reduced`) synced with OS `prefers-reduced-motion` / Android animator duration scale.
   - Crisp bilingual Bengali (`BSDC Bengali` / Noto Sans Bengali) + geometric Latin sans + developer monospace type scale (≥12px/12sp floor).
2. **Web 3D Spatial & Motion Component Library (`main-site/src/design-system/`):**
   - `<SpatialCard3D>` — GPU-composited cursor-reactive 3D tilt + specular emerald sheen + elevation shadow + touch-safe fallback.
   - `<HolographicBadge3D>` — metallic foil prism tilt for verified profiles, staff cards, course certificates, and verified vendor seals.
   - `<AmbientAurora3D>` — subtle GPU-accelerated aurora mesh backdrop + lazy-loaded lightweight Canvas/WebGL 3D BSDC emerald node-shield on Hero / Auth / Verify / About screens (dynamically imported, zero initial bundle bloat!).
   - `<PageTransition3D>`, `<MorphingTabs>` (Framer Motion `layoutId` spring pill), `<MagneticButton>`, `<SpringReactionDock>`, `<FloatingActionBar>`, `<GlassModal3D>`, `<StaggerList>`, `<ShimmerSkeleton3D>`, `<ProgressRing3D>`.
   - Expand `framer-motion` adoption from 14 marketplace files across the entire app shell, feed, auth, composer, communities, opportunities, profile, settings, and verify screens.
3. **Android 3D Spatial & Motion Component Library (`android-app/core/designsystem/`):**
   - `BsdcSpatialCard3D` (`graphicsLayer { cameraDistance = 12f * density; rotationX; rotationY; shadowElevation }` with tactile drag/press 3D tilt + optional gentle sensor tilt).
   - `BsdcHolographicShield3D` (animated specular prism sweep across certificates, staff badges, and verified vendor cards).
   - `BsdcAuroraSurface` (**AGSL `RuntimeShader`** on Android 13+/API 33+ with smooth GPU emerald mesh; graceful `Brush.radialGradient` fallback on API 26–32).
   - Upgrade `BsdcMotion.kt` with spring presets (`SpatialTiltSpring`, `IslandExpandSpring`, `CardLiftSpring`, `PillMorphSpring`), `SharedTransitionLayout` helpers, staggered entrance modifiers, tactile `BsdcHaptics` vocabulary, `BsdcFloatingNavCapsule` (sleek bottom floating pill bar / tablet `NavigationRail`), `BsdcProgressRing3D`, and `BsdcDateTimePickerSheet` (real Material 3 `DatePicker` + `TimePicker`!).
4. **Android Navigation Overhaul (`BsdcAppShell.kt` + `MainActivity.kt`):**
   - **Replace the 14 fragile `Boolean`/`String?` overlay flags** with a clean, type-safe **Jetpack Navigation `NavHost`** (`BsdcNavGraph.kt`, Kotlinx Serialization `@Serializable` typed routes covering **every single BSDC route**!).
   - Wire full **Android 14/15 predictive `BackHandler`** behavior across every single screen, sheet, modal, and active chat thread (zero accidental app exit!).
   - Fix **`TopAppBar` 6-icon overflow**: streamline to BSDC 3D Shield Wordmark + Quick-Jump Search button + Live Notifications bell with 3D animated count badge + Interactive Avatar button opening a sleek **Spatial Account Drawer/Sheet** (Profile, Bookmarks, Trash, My Applications, Moderation Standing, Media Gallery, Marketplace, Ads, Notices, Verify, News, Permissions, Language, Theme, Settings, Staff Console [only if verified staff!], Sign Out).
   - Wire **`MessengerRepository.fetchUnreadTotal()`** to show a live animated unread count badge on the `MESSAGES` bottom nav tab (and refresh on realtime/push events!).
   - Build native Android **`BsdcCommandPaletteSheet`** (Quick Jump matching Web's `CommandPalette.tsx`!).
   - Fix `MainActivity.kt` `onRouteEvaluated` incrementing `destinationNonce` cleanly.
5. **Web Shell Polish (`AppBar.tsx`, `BottomNav.tsx`, `AppShell.tsx`, `CommandPalette.tsx`, `Footer.tsx`):**
   - Floating frosted-glass `AppBar` & mobile `BottomNav` with morphing active indicator, animated unread badges (Notifications + Messages + Cart), responsive drawer tested at 360px, 390px, 768px, 1024px, 1280px, and 1440px with zero overlapping links!
   - Upgrade `CommandPalette.tsx` (`Ctrl/Cmd+K`) with 3D glass backdrop, voice trigger button, recent jumps, quick create actions, and bilingual fuzzy labels.
6. Run `npm run contrast:strict`, typecheck, lint, unit tests, build (check initial JS ≤250 KB gzip!), and verify Android static checks. Commit, update `docs/upgrade-ledger.md`, stop for **`CONTINUE TO RESPONSE 4`**.

---

### RESPONSE 4 — Ultra-Smart Real-Time Engine, Automated Animated Alerts, Continuous Order Alarm & Intelligent Suggestions Platform
**Goal:** Turn BSDC into a truly alive, real-time, self-healing, proactive smart ecosystem with identical alerting, notification intelligence, sound alarms, and developer suggestions on both Web and Android.
1. **Private Real-Time Engine (Web + Android):**
   - Upgrade `main-site/src/lib/messaging/messenger-channel.ts` & `android-app/feature/messenger/SupabaseRealtimeTransport.kt` to use **private RLS-authorized Realtime channels** (`private: true`), unified reconnect engine with jittered exponential backoff, token refresh before expiry, latency ping pill, and multi-domain live subscriptions:
     - Feed new-post counters & live reaction/poll/comment count patches
     - Messenger messages, edits, deletes, reactions, receipts, pins, typing & in-thread presence
     - Notifications live insert stream & cross-device read-state sync
     - Marketplace order status live updates (customer & vendor)
     - Channel posts & group join-request live badges for moderators
   - Upgrade presence (`main-site/src/lib/realtime/presence.ts` + new Android `PresenceManager.kt`) to honor `privacy.showActivity` and block lists gracefully without unhandled rejections.
   - Wire dead **`MessengerRepository.markConversationRead()`** on Android + broadcast cross-device read clears so reading on phone clears desktop badge instantly (and vice versa!).
2. **3D Floating Animated Dynamic Alert Island & Smart Toast Queue (Web + Android):**
   - Web: `<SmartAlertIsland>` + upgraded `<Toaster>` in `main-site/src/components/alerts/` with severity variants (`info`, `success`, `warning`, `critical`, `security`, `realtime`, `order-alarm`), 3D spring pop-in/collapse, countdown progress arc, swipe-to-dismiss, action buttons (Open / Reply / Undo / Acknowledge / Snooze), queue deduplication, and `aria-live="polite|assertive"`.
   - Android: `BsdcSmartAlertIsland.kt` matching exact visual layout, springs, haptics, gestures, and severity tokens inside `BsdcAppShell`.
3. **Automated Proactive Smart Alerts Engine (`smart-alerts.ts` ↔ `BsdcSmartAlertsEngine.kt`):**
   - Pure, deterministic, cooldown-deduplicated rule engine backed by **real database signals only** (zero fake alerts!), powering automatic contextual alerts for:
     - Security (new device added, password rotated, sessions revoked, unverified email, moderation decision receipt)
     - Community (draft recovery, N new posts pill, poll ending soon, accepted answer, pending Trash expiry <5 days, pending group join requests for mods)
     - Opportunities & Events (RSVP event in 24h/1h/LIVE, event rescheduled, saved job closing in 48h, application status update, new job app / gig proposal for owners)
     - Commerce & Ads (customer order stage change, vendor new order + unconfirmed SLA alert + low stock + low credits + new review, ad campaign review decision + low wallet balance + daily cap reached)
     - System (offline queue count + auto-sync complete, realtime reconnecting, stale build / app update available, expiring ImgBB asset)
4. **Continuous Vendor New-Order Sound Alarm (Web + Play-Compliant Android Parity!):**
   - **Web (`main-site/src/lib/mk/order-alarm.ts` + `VendorOrderAlarmOverlay.tsx`):** Serve `public/audio/bsdc-order-alert-loop.wav` (moved in R1), add one-tap **Arm Order Alarm** audio-unlock toggle in `VendorConsolePage`, looping alert playback + Web Audio chime fallback, pulsing 3D full-card alert banner with direct "View & Confirm Order" / "Silence" buttons, flashing document tab title, `navigator.vibrate`, and **`BroadcastChannel` multi-tab leader lock** so only one tab plays audio!
   - **Android (`OrderAlarmService.kt` + `AndroidManifest.xml`):** Make 100% **Google Play Store policy compliant** on Android 14/15 — guard `USE_FULL_SCREEN_INTENT` with `NotificationManager.canUseFullScreenIntent()` + optional user-enabled Vendor Settings deep link (`ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT`), high-priority alarm notification channel sound loop fallback when full-screen intent isn't granted, automatic timeout & one-tap acknowledge/silence action!
5. **Intelligent Notification Center, Quiet Hours & Unified Push Devices (Web + Android):**
   - SQL migration `0205_bsdc_smart_notifications_and_prefs.sql`: add `quiet_hours_start`, `quiet_hours_end`, `quiet_hours_tz`, `quiet_hours_enabled`, `bypass_order_alarm`, `bypass_security`, `notification_digest_mode` columns/jsonb keys (with RLS + server push suppression inside `push_pending_devices` / `fcm_pending_devices` respecting urgent bypasses!).
   - Upgrade `NotificationsPage.tsx` (Web) & `NotificationsScreen.kt` (Android) with category filter pills, smart thread/post burst grouping, priority indicator, swipe-to-read / mark-all-read / clear-inbox, Quiet Hours scheduler, and **Unified Devices Card** listing **both** Web Push (`my_push_devices`) & FCM (`my_fcm_devices`) devices on **BOTH** platforms with one-tap remote revocation!
   - Add inline notification action buttons (`Reply`, `Mark read`, `View order`) in `main-site/src/sw.ts` mirroring Android's `NotificationReplyReceiver.kt`.
6. **Smart Suggestions Engine (`smart-suggestions.ts` ↔ `BsdcSuggestionsEngine.kt`):**
   - Personalized rail & inline 3D cards on Home + Explore (both Web & Android): People to Follow (`follow_suggestions`), Skill-Matched Jobs & Gigs (computed overlap % ring with normalized `skills`), Trending Tags/Groups/Channels, Profile Completeness 3D Ring (next actionable step), and Smart Composer Tag/Language/Alt-Text Assistant.
7. Run PGlite proof `t115_smart_notifications.mjs`, Vitest suite, typecheck, lint, build, Android static/unit checks. Commit, update `docs/upgrade-ledger.md`, stop for **`CONTINUE TO RESPONSE 5`**.

---

### RESPONSE 5 — Content, Feed, Universal Composer, Media Studio, Markdown & Sandboxed Code Playground (100% Bidirectional Parity)
**Goal:** Achieve total feature, editor, rendering, media, and code-playground parity across Web and Android with stunning 3D interaction polish.
1. **Feed & Ranking Parity:**
   - Wire **`record_feed_impression`** in Android `FeedScreen.kt` & `FeedRepository.kt` (batched viewport impression tracking matching Web's 4-stage ranking telemetry!).
   - Add live 3D floating `"N new posts"` pill, animated 5-reaction spring dock (`ReactionBar.tsx` ↔ `ReactionDock.kt`), animated poll vote bar fill with percentage shifts, instant optimistic bookmarking, 3D hover/press card lift, channel attribution badge pill linking straight to `/g/:slug/c/:channelSlug`, and share menu with native share sheet + copy link + `record_share`.
   - Wire dedicated native Android routes & screens for **`/tag/:slug` (`TagFeedScreen.kt`)**, **`/bookmarks` (`BookmarksScreen.kt`)**, and **`/trash` (`TrashScreen.kt`)** (30-day recovery countdown ring + swipe-to-restore + permanent delete confirm) matching Web's `TagPage`, `BookmarksPage`, and `TrashPage`.
2. **Post Editing & Idempotent Publishing Parity:**
   - Wire `p_client_id` idempotency UUID into both Web `post-repository.ts` & Android `ComposeRepository.kt` so retries never duplicate posts.
   - **Android Post Editing (`/compose/:postId`):** Extend `PostComposerScreen.kt` & `CreateHubScreen.kt` to load an existing post by ID/slug (author-only verification + DB RLS fallback), hydrate title, body, kind, visibility, tags, cover, gallery attachments, code snippet + language, poll options (enforcing `PollOptionsLogic` vote lock!), and **3-state `channel_id` (`channelTouched`)**. Add **Edit Post** button in `PostDetailScreen.kt` & `FeedScreen.kt` owner action menu!
3. **Comment Editing & Rich Media Comments Parity:**
   - **Android Inline Comment Editing:** Add inline comment edit mode + `(edited)` timestamp badge + delete + picture attachment edit/remove + reaction dock + Q&A accepted-answer toggle (`mark_answer`) in `PostDetailScreen.kt`, matching Web `CommentThread.tsx`!
4. **100% Unified Markdown Grammar & Syntax Highlighting:**
   - **Android (`PostMarkdownParse.kt` + `PostMarkdownRenderer.kt`):** Add full **GFM Pipe Table rendering** (horizontally scrollable styled Material 3 bordered table with column alignment!) + **H4 / H5 / H6 heading levels** + **15-language syntax highlighting** (matching Web's `MarkdownView.tsx`: TS, JS, PHP, Python, Dart, Java, Kotlin, Go, Rust, SQL, Bash, JSON, XML/HTML, CSS, YAML) + copy-code button with checkmark spring + line numbers toggle. Remove outdated table/H4 warnings from `MarkdownInspector.kt`!
   - **Web (`MarkdownView.tsx` + `markdown.ts`):** Verify GFM task checkboxes (`- [ ]` / `- [x]`), copy-code button, language pill, line-number toggle, and pinch/zoom lightbox on inline images.
   - Add cross-platform fixture test ensuring identical Markdown samples parse and render identically on Web & Android!
5. **In-App Image Editor & Member Media Gallery Studio:**
   - **Android (`BsdcImageEditorSheet.kt` in `:core:media`):** Native Compose interactive **Crop (Free / 1:1 / 16:9 / 4:5 / 3:2), Rotate 90°, Flip H/V, Brightness/Contrast, Live WebP size preview** before calling `/api/media/upload` — full parity with Web's `ImageEditorDialog.tsx`!
   - **Dedicated Media Gallery Management Screen** on **both** Web & Android (`my_gallery` keyset pagination, filter by purpose, search, ImgBB expiry countdown badges, image download, copy link, reuse across any composer/editor).
6. **Sandboxed Interactive Code Playground Parity (`/playground`):**
   - **Android (`:feature:playground` or inside `:feature:discover` -> `PlaygroundScreen.kt`):** Full native bilingual Code Playground with JS / HTML / CSS / JSON starter templates, code editor with monospace styling & quick-symbol toolbar, **strictly isolated sandboxed execution** (opaque origin, zero network access, zero `@JavascriptInterface` auth/token bridge, hard timeout termination blocking `while(true){}`), live console output (`log`/`warn`/`error`/`clear`), reset/format, and **"Post as Code Snippet"** hopping directly into `PostComposerScreen`!
   - **Web (`PlaygroundPage.tsx` + `functions/playground/runner.ts`):** Polish with 3D split-pane IDE chrome, template gallery, fullscreen preview, error line badges, keyboard run shortcut (`Ctrl/Cmd+Enter`), and "Post as Code Snippet" handoff matching Android!
7. Run unit tests, cross-platform Markdown parity tests, playground isolation tests (`playground-isolation.test.ts`), build, and Android static checks. Commit, update `docs/upgrade-ledger.md`, stop for **`CONTINUE TO RESPONSE 6`**.

---

### RESPONSE 6 — Communities, Groups, Channels, Events, Jobs, Freelance Gigs, Projects & Learning Hub (100% Bidirectional Parity)
**Goal:** Eliminate **every single missing group, project, event, job, gig, and course management capability** across Android and Web, with zero raw URL pasting and zero raw ISO date typing.
1. **Groups & Channels — 100% Full Lifecycle Parity:**
   - **Fix `GroupEditSheet.kt` (Android):**
     - Fix stale `remember(group.id)` vs `initial` key bug (key on all editable fields: `id, name, description, rules, privacy, language, avatarUrl, coverUrl`).
     - Migrate `GroupEditSheet.kt` onto `BsdcFormKit` + `BsdcEditSheet` for visual consistency.
     - Pass `container.mediaRepository` into `GroupDetailScreen` from `BsdcNavGraph`/`BsdcAppShell`, replacing raw text-only Avatar URL & Cover URL fields with **interactive upload + Camera + Gallery Picker + Image Editor + Clear cover preview** (`MkListingCoverField` / `AvatarUploader` parity with Web `CommunityEditForm.tsx`!).
   - **Build Group Join Requests Approval Queue (Android — `decide_join_request`):**
     - New `Requests` tab/badge visible to group moderators/admins on `GroupDetailScreen` showing requester avatar, handle, message, timestamp, and 1-tap **Approve** / **Decline** buttons with optimistic updates & toast feedback.
   - **Build Group Member Role & Moderation Manager (Android — `set_group_role`):**
     - In `GroupDetailScreen` `Members` tab, give admins/owners an overflow menu on each member to **Promote to Moderator / Admin**, **Demote to Member**, or **Remove**, matching Web `GroupPage.tsx` (always obeying server RLS `42501` with bilingual refusal copy!).
   - **Upgrade Channel Manager (Web `ChannelManager.tsx` & Android `GroupDetailScreen.kt` + `ChannelFeedScreen.kt`):**
     - Smooth 3D card transitions, create/edit/rename/topic/read-only/close/open channels, live `channel_post_counts`, deep-link `/g/:slug/c/:channelSlug`, inline "Write in this channel" CTA, and animated channel header.
2. **Open-Source Projects — 100% Full Lifecycle Parity:**
   - **Build Native Android `ProjectEditSheet.kt` / `ProjectWizardScreen.kt` (`/projects/:slug/edit`):**
     - Edit title, tagline, full Markdown description, repository URL, demo URL, license, category, status, **tech stack tags preserving author capitalization (`ListingTags.parse`)**, cover image uploader + Gallery Picker + Image Editor, **multi-screenshot upload + reorder (up/down or drag) + alt text + remove**!
     - Add **Owner Actions card** on `ProjectDetailScreen.kt` with **Edit Project** and **Delete Project** (typed confirmation modal matching `OwnerActionsLogic`).
   - Polish Web `ProjectPage.tsx`, `ProjectsPage.tsx`, `ProjectEditPage.tsx` with 3D showcase cards, live star spring animation, contributor badges, and instant screenshot lightbox.
3. **Events — 100% Full Lifecycle Parity:**
   - Wire `BsdcDateTimePickerSheet` (native Material 3 `DatePicker` + `TimePicker` + timezone selector defaulting to `Asia/Dhaka`) into Android `CreateEventScreen.kt` & `MkEventEditSheet.kt` (still supporting exact keyboard edit fallback!).
   - Ensure `.ics` calendar download/share & `CalendarContract` "Add to device calendar" work seamlessly on Android matching Web `EventShareActions.tsx` + live animated countdown timer (`Countdown.tsx` ↔ `BsdcCountdownChip`)!
4. **Jobs & Freelance Gigs — 100% Full Lifecycle Parity:**
   - **Migrate `CreateJobScreen.kt` & `CreateGigScreen.kt`** onto `BsdcFormKit` + `BsdcDateTimePickerSheet` deadline picker + `MkListingCoverField`!
   - **Build Native Android `MyJobApplicationsScreen.kt` (`/my-job-applications`):** Wire the existing dead methods `DiscoverRepository.fetchMyApplications()` & `DiscoverRepository.withdrawApplication()` + call `my_job_applications` RPC with status timeline badges (`submitted`, `reviewing`, `shortlisted`, `accepted`, `rejected`, `withdrawn`), employer feedback notes, and confirmation modal for withdrawal!
   - **Ensure Web `MyJobApplicationsPage.tsx` uses the same `withdraw_application` RPC** contract and visual timeline!
   - Support direct deep links & full dedicated review queue screens for `/jobs/:slug/applications` (`JobApplicationsScreen.kt` — `job_application_queue`, `decide_application`) and `/freelance/:slug/proposals` (`GigProposalsScreen.kt` — `gig_proposal_queue`, `decide_gig_proposal`), with applicant profile preview, resume/portfolio links, skill-match ring, filter chips, and one-tap message applicant!
   - **Saved Opportunities Sync (Web + Android):** SQL migration `0206_bsdc_saved_items_and_wishlist.sql` (adding `saved_opportunities`, `saved_searches`, `mk_wishlist`, `mk_recently_viewed` tables under strict owner-only RLS!) so saving a Job, Gig, or Event on Web appears on Android and vice versa!
5. **Learning Hub, Quizzes, Certificates & Pages:**
   - Wire `toggle_page_follow` in Android.
   - Upgrade Android Course Detail (`CourseDetailScreen.kt`) & Web `CoursePage.tsx` with 3D progress rings, lesson completion (`complete_lesson`), interactive timed quiz stepper (`quiz_paper`, `grade_quiz_attempt`), celebratory completion confetti (respecting reduced motion), and direct button to view/verify/share earned certificate with 3D holographic shield!
6. Run PGlite proof `t116_saved_items_parity.mjs`, Vitest suite, cross-platform limit parity tests (`GroupEditLogicTest`, `JobEditLogicTest`, `GigEditLogicTest`, `EventEditLogicTest`, `ListingTagsTest`), lint, build. Commit, update `docs/upgrade-ledger.md`, stop for **`CONTINUE TO RESPONSE 7`**.

---

### RESPONSE 7 — Real-Time Messenger, Smart Discovery, Voice Search, Unified Verification Hub (QR + PDF SHA-256), Notices & Smart News Reader (100% Bidirectional Parity)
**Goal:** Ship a Telegram/Linear-class real-time Messenger and complete **ALL Android → Web Trust, Voice, Verification, Notice & News parity** inside `main-site`!
1. **BSDC Real-Time Messenger (Web `MessagesPage.tsx` + Android `MessengerScreens.kt`):**
   - Strictly key every conversation composer/reply/edit/attachment state by `conversationId` (so switching threads can NEVER leak a draft, reply target, or image into the wrong chat!).
   - Full parity checklist on **both** Web & Android: direct & group DM creation (`create_group_conversation`), group member roster + leave (`leave_conversation`), text + Markdown code snippets + ImgBB multi-photo chat (with Image Editor + lightbox + zero voice/audio notes per platform contract!), swipe-to-reply (3D bubble spring!), inline message edit (`(edited)` indicator), soft-delete, 6-emoji spring reaction bar (`toggle_message_reaction`), pin/unpin banner (`toggle_message_pin`, `conversation_pins`), star/unstar + Starred Saved Messages drawer (`toggle_message_star`, `saved_messages`), in-thread search with highlight jumping (`search_messages`), mute/archive conversation (`conversation_state`), delivery & read receipts (`mark_message_read`, `mark_conversation_read`), live animated typing dots (over private Realtime channel!), live online/away presence ring (honoring `privacy.showActivity` & blocks!), connection health & latency indicator, and resilient idempotent offline outbox (`send_message_once` UUID retry queue in Room on Android + IndexedDB on Web!).
2. **Smart Global Discovery & Voice Search (Web + Android):**
   - **Web Voice Search:** Add animated pulsing Voice Search microphone button (`useVoiceSearch.ts` wrapping `SpeechRecognition` / `webkitSpeechRecognition` with `bn-BD` / `en-US` auto-language matching active UI locale, live interim transcript waveform pill, permission guidance, and graceful fallback when unsupported) in `SearchPage.tsx`, `AppBar.tsx`, and `CommandPalette.tsx`!
   - **Android Search Suggestions:** Wire the currently **dead `DiscoverRepository.fetchSuggestions()`** into `DiscoverHubScreen.kt` alongside `search_suggestions_rich` & `trending_searches`!
   - **Cross-Platform Saved Searches:** Sync `saved_searches` table (from `0206`) on both Web & Android with instant replay, delete, and optional "Alert me on new matches" badge.
   - Approximate GPS city filter (`/api/geo/reverse` with 2-decimal ~1km privacy rounding) identically styled on both platforms.
3. **Unified Trust & Verification Hub inside `main-site` (`/verify` & `/verify/:code` + `vf-site/`):**
   - Merge full Android `:feature:verify` + `vf-site` capabilities directly into `main-site/src/routes/VerifyCertificatePage.tsx` (upgraded to `VerifyHubPage.tsx`, preserving route alias!):
     - **Tab 1 — Code Verification (`verify_code` + `verify_certificate`):** Client-side `DocCodeChecksum` check-digit validation with automatic `O → 4` / `I → 8` OCR repair hint; verifies Staff Cards, Course Certificates, Official Notices, and Documents; displays **3D `<HolographicBadge3D>` verified credential card** + downloadable QR code share card!
     - **Tab 2 — Live Camera QR Scanner (Web!):** Interactive QR scanner modal using `BarcodeDetector` + lightweight pure-TS/WASM fallback (licence-checked!), camera switch, torch toggle when `track.getCapabilities().torch` exists, and "Scan from QR image file" option — full parity with Android `QrCameraScannerCard.kt`!
     - **Tab 3 — Streaming PDF SHA-256 Report Verifier (Web!):** Drag-and-drop local Web Crypto streaming SHA-256 verification calling `verify_performance_report` (zero bytes uploaded to server!) — full parity with Android `PdfSha256Verifier.java`!
     - **Tab 4 — Verification History:** Local IndexedDB history (cleared on sign-out!) matching Android Room `VerificationHistoryEntity`!
   - Upgrade Android `VerifyScreen.kt` with matching `BsdcHolographicShield3D` card & `verify_certificate` fallback support for legacy course certificate codes.
4. **Official Notice Board inside `main-site` (`/notices`):**
   - Build `NoticesPage.tsx` in `main-site/` calling `notice_feed` & `acknowledge_notice` with priority pins, unread indicator, revision badge, PDF/verification code link, 1-tap bilingual acknowledgement, and automatic smart alert banner for urgent unacknowledged notices — 100% parity with Android `:feature:verify` notice tab!
5. **Smart News Reader Hub inside `main-site` (`/news`):**
   - Build `NewsHubPage.tsx` in `main-site/` (matching Android's `NewsReaderScreen.kt` for `news.bsdc.info.bd`) with strict origin isolation, font-size slider, reading comfort controls, share action, and safe "Open directly on news.bsdc.info.bd" link.
6. **Permission Readiness Coordinator on Web:**
   - Build `<PermissionReadinessBanner>` + `<PermissionReadinessModal>` in `main-site/` (matching Android `:core:permissions`) managing Notifications, Camera (QR), Microphone (Voice Search), Geolocation (city/delivery), and Vendor Audio Alarm permission states cleanly without nag loops!
7. Run Vitest (including messenger reliability tests), Playwright `test:messenger-browser`, build, and Android checks. Commit, update `docs/upgrade-ledger.md`, stop for **`CONTINUE TO RESPONSE 8`**.

---

### RESPONSE 8 — Accounts, Profiles, All 8 Settings Panels, Member Standing/Appeals, Enterprise Marketplace & Self-Service Ads (100% Bidirectional Parity)
**Goal:** Complete full account/profile/settings/moderation parity AND bring the entire COD Marketplace + Vendor Console + Self-Service Ads platform to enterprise perfection on both Web and Android.
1. **Profiles & Handle Management Parity:**
   - **Android `HandleCard` (`claim_username` + `next_username_change`):** Build live handle rename sheet/card with regex & reserved-word validation, real-time availability badge, cooldown countdown (`next_username_change`), and instant permalink update.
   - **Android Profile Cover & Avatar Studio:** Ensure `MemberProfileScreen.kt` supports uploading/cropping/clearing BOTH `avatarUrl` AND `coverUrl` via `BsdcMediaRepository` + `BsdcGalleryPickerSheet` + `BsdcImageEditorSheet`, animated parallax 3D hero header, developer stack pills, portfolio showcase tab, followers/following sheets (`profile_followers`, `profile_following`), and verified holographic badge!
2. **All 8 Settings Panels Parity (Web `SettingsPage.tsx` ↔ Android `SettingsHubScreen.kt`):**
   - Decompose Android's monolithic `SystemDiagnosticsAndSettingsScreen` into a clean, navigable **8-panel Settings Hub** matching every Web `/settings/:panel` route:
     1. **`/settings/account`** — email verification status + resend, auth provider badge, display name, bio, location (with 1-tap rounded GPS), website, skills/interests, `HandleCard`, avatar/cover.
     2. **`/settings/appearance`** — Light / Dark / System / High-Contrast + **3D Motion Mode** (`Full 3D` / `Balanced` / `Reduced`) + Glass blur intensity.
     3. **`/settings/language`** — Bengali (`বাংলা`) / English (`EN`) with instant reload-free switch & digit preview.
     4. **`/settings/notifications`** — 5 category toggles (`followers`, `comments`, `mentions`, `messages`, `digest`) + **Quiet Hours / DND** + **Unified Web Push & FCM Device Manager** + Permission Readiness shortcut.
     5. **`/settings/feed`** — **Default feed algorithm (`ranked` / `following` / `latest`), content languages (`bn` / `en`), muted tags, muted authors** (matching Web `FeedPanel`!).
     6. **`/settings/privacy`** — `discoverable`, `showActivity` (governs presence!), `showFollowers`, `showEmail`, blocked members list with unblock.
     7. **`/settings/security`** — Change password (for email/password users), account creation & last sign-in metadata, **REAL "Sign out everywhere"** calling `POST /api/auth/revoke-sessions` (on **both** Web & Android!), **Biometric App Lock toggle** (Android `BiometricPrompt` + graceful PIN/passkey note on Web).
     8. **`/settings/danger`** — Transparent "What is deleted vs kept" breakdown + typed confirmation self-service `delete_my_account()` + Firestore cache doc cleanup + Firebase user delete + local DB/storage wipe!
   - Also keep native **`/system-check` (`SystemDiagnosticsScreen`)** plus bilingual **`/about`, `/guidelines`, `/privacy`, `/terms`, `/account-deletion`, `/contact`** routes on Android matching Web!
3. **Member Moderation, Standing, Appeals & Access Restriction Parity:**
   - **Android `UserModerationScreen.kt` (`/moderation`, `/moderation/:date/:id`):** Replace the broken redirect to `NotificationsScreen`! Wire `my_moderation_history` & `my_moderation_case` displaying member standing meter, active/past warnings, strikes, policy decision reason, receipt ID, timestamps, and structured appeal submission.
   - **Android `AccessRestrictedScreen.kt` (`/access-restricted`):** Check `my_security_access` at session bootstrap & resume; if suspended/permanently banned, render clear non-bypassable legal/reason notice with support contact & self-deletion option matching Web `AccessRestrictedPage.tsx`!
4. **Enterprise COD Marketplace Parity (Customer + Vendor):**
   - **Android Direct Deep Links:** Wire `/marketplace/shop/:slug`, `/marketplace/vendor/:slug`, `/marketplace/product/:id`, `/marketplace/checkout/:slug` straight into the exact shop/vendor/product/checkout screen!
   - **Web Wishlist & Recently Viewed Parity:** Add animated 3D heart-toggle Wishlist buttons on `ProductCard.tsx` & `MarketProductPage.tsx`, "Saved Wishlist" view, and "Recently Viewed" strip synced via `0206` tables (`mk_wishlist`, `mk_recently_viewed`) with instant optimistic state on **both** Web & Android (wiped atomically on sign-out!).
   - **Map & Delivery Experience:** Verify OpenStreetMap/Leaflet (`DeliveryMap.tsx`, `LocationPicker.tsx`, `VendorLocationMap.tsx`) and Android `osmdroid` (`MkNativeMap.kt`, `MkOsmPinMap.kt`) have smooth pin drop, delivery radius ring, minimum order badge, fee breakdown, saved address book (`mk_my_addresses`, `mk_save_address`, `mk_delete_address`), and native Google Maps turn-by-turn launch.
   - **Vendor Console Polish (Web & Android):** Full parity across Orders queue (with live continuous sound alarm + SLA badge + batch status transitions), Catalog manager (categories + products + multi-variant WebP image upload via Image Editor + stock alerts), Delivery zones & custom fees, Opening schedule editor, Minimum order setting, Shop profile editor (logo + banner upload), Customer reviews + replies, Credit packages & bKash ref instructions.
   - **3D Animated Commerce UX:** Floating cart pill with count spring, `<SpatialCard3D>` product cards, animated 3D order timeline stepper (`OrderTimeline.tsx` ↔ `MkOrderTracker.kt`), flying add-to-cart micro-feedback, verified vendor holographic seal.
5. **Self-Service Ads Platform Parity (`AdsPage.tsx` ↔ `AdsDashboardScreen.kt`):**
   - Complete **ALL 6 missing RPCs & native Compose screens on Android:**
     - `ad_wallet_history` — transaction ledger sheet with inflows/spend/refunds & filters
     - `campaign_creatives` — full creative gallery preview matching all ad placements
     - `edit_campaign_creative` — native creative editor with headline/copy/CTA/target URL/ImgBB upload + live preview card
     - `campaign_daily` — interactive animated daily performance chart (impressions, clicks, CTR, spend ৳)
     - `request_ad_credits` & `my_ad_credit_requests` — bKash credit top-up request form & review status tracker *(explicitly enforcing Play Store compliance: clearly document physical/off-app business ad billing disclosures and follow Play policy without embedding prohibited digital-goods checkout tricks)*.
   - Upgrade Web `AdsPage.tsx` with matching interactive animated daily analytics charts, live 3D ad placement simulator, and low-balance smart alerts!
6. Run `mk-sql-parity.test.ts`, marketplace/ads/settings Vitest suites, build, and Android checks. Commit, update `docs/upgrade-ledger.md`, stop for **`CONTINUE TO RESPONSE 9`**.

---

### RESPONSE 9 — Unified Corporate Admin, Moderation & Trust Governance Suite (14 Web Apps + Strictly RBAC-Gated Android `:feature:staff`)
**Goal:** Upgrade the entire 12-console corporate empire + `vf-site` + in-app `main-site` Admin pages with **Spatial Emerald 2.0 3D UI, automated SLA alerts, and hardened session bootstrap**, AND ship the **strictly server-verified, role-gated native Android `:feature:staff` module** for true 100% ecosystem parity!
1. **Upgrade Shared `corporate-kit/` (`src/ui/`, `src/data/`, `src/domain/`, `src/pdf/`):**
   - Apply **BSDC Spatial Emerald 2.0** design tokens, sleek glassmorphic `AppShell` + `PortalRail`, responsive mobile drawer, upgraded `CommandPalette`, animated `DataTable` with column sorting/filtering/bulk selection, live SLA countdown badges, **automated SLA breach & anomaly alert island** (pending reports past SLA, pending shop applications, pending ad credit/payment requests, vital regression spikes, elevated error rates), and WCAG 2.2 AA contrast in both Light & Dark themes.
   - Harden `corporate-kit/src/data/session.tsx` & `data-access.ts`: ensure every corporate console bootstraps `role = "authenticated"` deterministically before DB reads, cancels stale async responses on sign-out/account switch, verifies live `staff_identity()` rank on window focus/resume, and prevents any flash of privileged UI for demoted/suspended accounts!
   - Polish PDF report generator (`corporate-kit/src/pdf/`): verified SHA-256 integrity hash footer, crisp QR verification code, Bengali + English font embedding check.
2. **Polish All 12 Corporate Consoles + `vf-site/` + In-App `main-site` Admin Pages:**
   - `admin-site/` (Command Deck, Approvals, Authority, Bulk Workbench w/ dry-run diff preview, Campaigns + Ad creative inspection, Cases, CLI Console, Marketplace, Overview, Sessions, Telemetry)
   - `moderator-site/` (Reports queue, Appeals, Warnings/Ladder, Case Notes)
   - `performance-site/` (Core Web Vitals budgets, regressions, client errors, PDF snapshots)
   - `config-site/` (Feature flags, staged config changes, approvals, instant rollback)
   - `users-admin-site/` (People directory, full record, standing ledger, role/status, IP lookup, permanent bans)
   - `users-moderator-site/` (Shift board, handovers, mod load)
   - `customize-site/` (Brand theme builder & publisher, custom pages, section ordering, SEO overrides, redirects)
   - `ip-site/` (IP allow/block rules, permanent bans & revocations, edge check diagnostics)
   - `status-site/` (Public status page with live incidents, postmortems, action items, uptime bars)
   - `connect-site/` (Real-time staff live chat)
   - `certificate-site/` (Template studio, issue/edit/amend/reissue/revoke/restore certificates + bulk actions)
   - `notice-site/` (Rich notice editor with revision history, revert, clone, publish/unpublish, remind, archive, bulk actions, PDF export)
   - `vf-site/` (Add Web live Camera QR Scanner + streaming PDF SHA-256 verifier + 3D holographic shield card matching `main-site` `/verify`!)
   - `main-site` Admin routes (`/admin`, `/admin/plugins`, `/admin/analytics`, `/admin/reports`, `/admin/people`, `/admin/marketplace`, `/admin/ads`, `/moderation`): ensure full creative inspection, explicit mandatory rejection reasons, per-action permission checks, and immutable audit log rows (closing `OPS-01`!).
3. **New Strictly RBAC-Gated Android `:feature:staff` Module (`android-app/feature/staff/`):**
   - **Zero Exposure to Regular Members:** Entry button appears in the Account Drawer **ONLY** when live server-verified `my_role()` (`BsdcPlatformApi.fetchMyRole()`, no longer dead!) returns `moderator | manager | admin | owner` AND `status == 'active'`, backed by `my_permissions()`. Optional **Biometric Re-Authentication** gate before entering destructive admin tabs. Every single mutation re-verifies authority inside Postgres RLS and writes to immutable `staff_audit_log` with receipt ID toast!
   - Implement native Compose screens covering **all 32 `main-site` admin RPCs**:
     - **Staff Overview & Live SLA Deck** (`admin_overview`, `admin_audit`)
     - **Moderation Queue & Cases** (`moderation_queue`, `claim_report`, `resolve_report` + appeals `claim_appeal`/`decide_appeal` + warning ladder `apply_warning_ladder`)
     - **People & Enforcement** (`admin_people`, `admin_person_ip_addresses`, `set_user_role`, `set_account_status`, `permanently_ban_account`, `permanently_ban_ip`, `revoke_permanent_ip_ban` — with typed reason modal & legal hold check!)
     - **Marketplace Admin** (`mk_admin_list_applications`, `mk_admin_decide_application`, `mk_admin_list_credit_purchases`, `mk_admin_decide_credit_purchase`, `mk_admin_list_packages`, `mk_admin_set_package`, `mk_admin_set_setting`)
     - **Ads Admin & Credit Review** (`ad_credit_queue`, `decide_ad_credit_request`, `ad_admin_decide_payment_request` + full ad creative preview + rejection reason!)
     - **Analytics & Snapshots** (`analytics_growth`, `analytics_moderation`, `analytics_retention`, `analytics_revenue`, `analytics_top_content`, `create_report_snapshot`, `report_snapshot`, `report_snapshots_list` with animated 3D KPI cards & sparklines!)
     - **Plugins & Feature Flags** (`plugin_registry`, `set_plugin_enabled`, `set_plugin_rollout`)
     - **Corporate Quick-Ops Hub** (mobile-friendly quick actions for Notices `publish_notice`/`archive_notice`, Incidents `declare_incident`/`open_incident`, Certificates `issue_certificate`/`revoke_certificate`, Config `save_config_setting`/`rollback_config`, IP Rules `save_ip_rule`/`drop_ip_rule`, Staff Shifts `assign_shift`/`write_handover`, and `connect-site` Staff Chat!).
   - Update `settings.gradle.kts`, `app/build.gradle.kts`, `BsdcAppContainer.kt`, `BsdcNavGraph.kt`, and `AppLinkUriRouter.java` (route `/admin*` strictly to the live server-permission gate; show localized `403 Access Denied` for any non-staff user).
4. Run `node scripts/release-check.mjs` across `corporate-kit` + all 13 sibling sites + `main-site`, run Playwright `test:corporate-browser`, verify `scripts/response10-ledger.mjs --check`, and run Android static checks. Commit, update `docs/upgrade-ledger.md`, stop for **`CONTINUE TO RESPONSE 10`**.

---

### RESPONSE 10 — Offline-First Sync Engine, Performance Optimization, SEO, Accessibility, Play Store Release Engineering & Final Launch Certification
**Goal:** Bring speed, offline reliability, SEO, accessibility, Android release packaging, and end-to-end automated verification to **10/10 world-class enterprise perfection**, and issue the honest, evidence-backed Launch Certification Report.
1. **Android → Web Offline-First Engine (`main-site/src/lib/offline/`):**
   - Build a clean, zero-bug **IndexedDB Offline Store** (`bsdc_offline_v1`) caching latest feed pages, bookmarks, saved opportunities, saved searches, verification history, unread notifications, draft posts, recent messenger threads, and pending outbox messages — **cleared atomically on sign-out / account switch!**
   - Add **Offline Sync Policy Settings** inside Web Settings (`Wi-Fi / fast connection` via `navigator.connection` · `Any network` · `Manual / Off` + prefetch count slider + "Sync now" button + storage usage pill + "Clear offline cache") — **100% parity with Android `:core:sync`!**
   - Keep `main-site/src/sw.ts` rock-solid: **NEVER** cache opaque `no-cors` image responses, **NEVER** cache 4xx/5xx or HTML-under-`image/*`, **NEVER** serve stale HTML referencing deleted chunk hashes (keep `chunk-recovery.ts` active!).
2. **Android Play Store Release Engineering (`PLAY-01` Complete Closure):**
   - **`android-app/app/build.gradle.kts`:** Replace hardcoded `1 to "1.0.0"` with deterministic monotonic **`versionCode` & `versionName`** computation wired to `AppVersionResolver` (supporting `ANDROID_VERSION_TAG`, `ANDROID_VERSION_CODE`, `GITHUB_RUN_NUMBER`, and clean semver fallback).
   - **In-App Update Banner:** Add Play In-App Update check (or edge `/api/app/version` minimum/recommended version manifest) matching Web's `useStaleBuildRecovery.ts`.
   - **ProGuard / R8 Hardening (`proguard-rules.pro`):** Add verified keep rules for Room DAOs/entities, `osmdroid`, Compose Kotlinx Serialization typed routes, `:feature:staff`, AGSL shader fallback classes, and Firebase Auth/Messaging/Firestore.
   - Verify `android-app/scripts/verify-release-apk.mjs`, `prepare-firebase.mjs`, `prepare-backend-env.mjs`, `prepare-release-keystore.mjs`, and `main-site/functions/.well-known/assetlinks.json.ts` + `vf-site/functions/.well-known/assetlinks.json.ts` for exact SHA-256 App Links verification!
3. **Performance & Bundle Budget Optimization:**
   - Verify initial JS gzip on **all 14 web apps stays ≤ 250 KB gzip** (lazy-load all 3D WebGL accents, charts, PDF libraries, syntax highlighters, QR scanner fallback, and admin routes!).
   - Optimize images (`decoding="async"`, `loading="lazy"` below the fold, `fetchpriority="high"` strictly on true visible LCP image only, explicit `aspect-ratio` / `width`+`height` preventing CLS!).
   - Verify Android Compose performance: `@Immutable` / `@Stable` annotations on UI state models, stable `key = { it.id }` in every `LazyColumn` / `LazyVerticalGrid`, `remember` / `derivedStateOf` inside scrollables, zero allocations inside `drawWithContent` / `graphicsLayer` hot paths, Baseline Profile prep notes.
4. **SEO, Structured Data & Prerendering:**
   - Update `main-site/functions/_middleware.ts` `RECORD_PAGES` to include `/marketplace/vendor/:slug`, `/g/:slug/c/:channelSlug`, `/notices`, `/news`.
   - Update `static-routes.json`, `sitemap.xml.ts`, `rss.xml.ts`, `prerender.mjs`, and JSON-LD `@graph` schemas (`Organization`, `WebSite`, `Article`, `SoftwareSourceCode`, `JobPosting`, `Event`, `Product`, `Course`, `ProfilePage`, `CollectionPage`).
   - Run full prerender build and verify zero soft-404s and strict `noindex,nofollow` on private/editor/staff routes.
5. **Accessibility (`WCAG 2.2 AA`) & Bilingual Completeness Audit:**
   - Run `npm run contrast:strict` across Light, Dark, and High-Contrast themes.
   - Verify keyboard navigation, focus rings, modal focus traps, `aria-live` alert announcements, `44×44px` (`48×48dp` Android) minimum touch targets, `contentDescription` on every Android `Icon`/`Image`, reduced-motion mode, and `100%` EN ↔ BN i18n key parity (zero untranslated keys!).
6. **Whole-Ecosystem Verification Gauntlet (Run & Record Real Exit Codes!):**
   - `node scripts/release-check.mjs` (all 16+ JS/TS packages: typecheck, lint at 0 warnings, vitest, build, prettier!)
   - `cd main-site && npm run db:prove` (all 95+ existing + new security/feature SQL proofs `t114+` in PGlite!)
   - `node main-site/scripts/licence-report.mjs --check` (PASVL-1.0 third-party dependency licence gate!)
   - `node scripts/check-parity.mjs` (0 unwaived Web ↔ Android parity mismatches!)
   - `node scripts/audit.mjs` + `node scripts/count-registry.mjs` + `node scripts/response10-ledger.mjs --check`
   - `cd main-site && npm run test:browser && npm run test:messenger-browser && npm run test:corporate-browser` (Playwright Chromium desktop + mobile emulation!)
   - `cd push-worker && npm test`
   - `android-app`: run `./gradlew test testDebugUnitTest :app:lintDebug :app:assembleDebug` if JDK 21 + Android SDK 35 are installed; otherwise run complete mechanical static/syntax/Java-trailing-comma/import/manifest/ProGuard verification and print the exact GitHub Actions workflow confirmation checklist.
   - Verify **zero modifications** inside `undal/` or `supabase/migrations/0154..0203*` (`git diff --name-only main | grep -E '^undal/|^supabase/migrations/0(15[4-9]|1[6-9][0-9]|20[0-3])_'` must be empty!).
7. **Final Deliverable — `docs/launch-certification-2026.md`:**
   - Complete **Before vs After Executive Scorecard** (Security, Parity, 3D UI/UX, Real-Time, Smart Alerts, Offline, Performance, Accessibility, Play Store Readiness).
   - Complete **100% Bidirectional Web ↔ Android Parity Table** (every route, RPC, screen, alert, and capability mapped side by side).
   - Complete **Closed Defect Register** with commit SHAs & proof test names.
   - Explicit **Operator Staging & Production Rollout Runbook** (new secret rotations: `MEDIA_PURGE_SECRET`, `STAFF_BOOTSTRAP_SECRET`, `ALLOWED_CORS_ORIGINS`; Firebase rules emulator deploy; Supabase migration order `0204+`; live `node scripts/verify-media.mjs`; Play Console submission checklist; clearly separating verified local/CI checks from external staging/device checks!).
   - Commit cleanly and present `docs/launch-certification-2026.md`.

---

## 6. START NOW — EXECUTE RESPONSE 1 ONLY!

Begin **immediately** with **Response 1 (Master Forensic Audit, Defect Register, Parity Contract, Repo Hygiene & CI Supply-Chain Hardening)**. Inspect the real files first, execute baseline verification gates, write `docs/upgrade-ledger.md`, implement the R1 repo-hygiene / lockfile / CI / `scripts/check-parity.mjs` deliverables, verify every change, commit cleanly to the active session branch, and stop after Response 1 with a clear executive table and the prompt to reply **`CONTINUE TO RESPONSE 2`**.

<!-- ========================= MASTER PROMPT END ========================= -->

---

## Quick-Trigger Continuation Prompts (Paste One Per Turn After Response 1)

Copy-paste each line in order once the previous response finishes cleanly:

- **Turn 2:** `CONTINUE TO RESPONSE 2 — Read docs/upgrade-ledger.md first, then execute Response 2 (Enterprise Zero-Trust Security, SQL Migration 0204, Unified JWT Verifier, SSRF/CORS/Secret/Edge/Firebase/Android Vault Hardening + PGlite t114 & security regression tests). Commit, update docs/upgrade-ledger.md, and stop when R2 gates are green.`
- **Turn 3:** `CONTINUE TO RESPONSE 3 — Read docs/upgrade-ledger.md first, then execute Response 3 (BSDC Spatial Emerald 2.0 3D Design System, Motion Engine, Web Framer Motion + lazy WebGL 3D accents, Android graphicsLayer 3D + AGSL RuntimeShader + SharedTransitionLayout, Jetpack Navigation NavHost + predictive BackHandler replacing the 14 shell flags, TopAppBar overflow fix, MESSAGES unread badge, and Command Palette on both platforms). Verify WCAG contrast + bundle budgets, commit, update docs/upgrade-ledger.md, and stop.`
- **Turn 4:** `CONTINUE TO RESPONSE 4 — Read docs/upgrade-ledger.md first, then execute Response 4 (Private RLS-authorized Realtime Engine, Privacy-aware Presence, cross-device read sync + markConversationRead, 3D Dynamic Alert Island, Automated Smart Proactive Alerts Engine, Continuous Vendor Order Sound Alarm on BOTH Web + Play-compliant Android, Quiet Hours/DND SQL migration 0205, Unified Web Push + FCM Device Manager, SW inline quick-reply, and Intelligent Suggestions Engine). Verify, commit, update docs/upgrade-ledger.md, and stop.`
- **Turn 5:** `CONTINUE TO RESPONSE 5 — Read docs/upgrade-ledger.md first, then execute Response 5 (Content, Feed impression telemetry, Tag/Bookmarks/Trash screens, idempotent save_post, Android Post Editing /compose/:postId, Android Inline Comment Editing, 100% Unified Markdown pipe tables + H4-H6 + 15-language syntax highlighting + Web GFM task checkboxes, Native Android Image Crop/Rotate Editor + Media Gallery Studio, and Sandboxed Interactive Code Playground on both platforms). Verify, commit, update docs/upgrade-ledger.md, and stop.`
- **Turn 6:** `CONTINUE TO RESPONSE 6 — Read docs/upgrade-ledger.md first, then execute Response 6 (Groups 100% parity: fix GroupEditSheet key bug + image uploaders + BsdcFormKit + Group Join Requests decide_join_request + Group Member Roles set_group_role + Channel Manager; Projects 100% parity: Android ProjectEditSheet/Wizard + Delete; Events native DatePicker/TimePicker + .ics; Jobs & Gigs MyJobApplicationsScreen + withdrawApplication + deep-linked review queues; SQL migration 0206 synced Saved Opportunities; Learning hub + toggle_page_follow). Verify, commit, update docs/upgrade-ledger.md, and stop.`
- **Turn 7:** `CONTINUE TO RESPONSE 7 — Read docs/upgrade-ledger.md first, then execute Response 7 (Real-Time Messenger keyed-state + full feature parity + offline outbox; Smart Discovery + Web Voice Search + Android fetchSuggestions + synced Saved Searches; Unified Verification Hub inside main-site with DocCodeChecksum + Web Live Camera QR Scanner + Web Streaming PDF SHA-256 Verifier + 3D Holographic Badge; Official Notice Board /notices inside main-site; Embedded Smart News Reader /news; Web Permission Readiness Coordinator). Verify, commit, update docs/upgrade-ledger.md, and stop.`
- **Turn 8:** `CONTINUE TO RESPONSE 8 — Read docs/upgrade-ledger.md first, then execute Response 8 (Profiles cover/avatar + Android HandleCard username rename w/ next_username_change; ALL 8 Settings Panels on Android incl. FeedPanel + real Sign out everywhere + Biometric App Lock; Member Moderation Standing/Appeals screen /moderation; AccessRestrictedScreen; Static/Legal screens; Marketplace deep links + synced Web Wishlist & Recently Viewed + full Vendor Console & OSM maps; Self-Service Ads all 6 missing Android RPCs + 3D daily analytics charts). Verify, commit, update docs/upgrade-ledger.md, and stop.`
- **Turn 9:** `CONTINUE TO RESPONSE 9 — Read docs/upgrade-ledger.md first, then execute Response 9 (Upgrade corporate-kit + all 12 corporate staff consoles + vf-site + main-site Admin pages to Spatial Emerald 2.0 3D UI w/ hardened session bootstrap & SLA anomaly alerts; build the strictly server-verified RBAC-gated native Android :feature:staff module covering all 32 main-site admin RPCs + corporate quick-ops with zero exposure to non-staff). Verify, commit, update docs/upgrade-ledger.md, and stop.`
- **Turn 10:** `CONTINUE TO RESPONSE 10 — Read docs/upgrade-ledger.md first, then execute Response 10 (Web Offline-First IndexedDB store + configurable Sync Policy matching Android; dynamic monotonic Android versionCode/versionName + Play In-App Update + R8/ProGuard hardening; Performance & <=250KB gzip bundle audit; SEO/prerender/sitemap upgrades; WCAG 2.2 AA strict contrast & 100% BN/EN i18n parity; full release-check, PGlite proofs, Playwright browser suites, licence check, check-parity, undal isolation check; publish docs/launch-certification-2026.md). Commit and finish!`
