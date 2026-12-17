# 00 — Master Plan: BSDC Android Enterprise Upgrade

## 1. Mission

Upgrade the BSDC Android app from a strong native implementation into an enterprise-grade production system:

- verified App Links that open the correct native screen every time;
- stable navigation across auth gates, process death, rotation, and account switching;
- a coherent Material 3 design system with Bengali/English parity;
- offline-first reliability for feed, messenger, drafts, bookmarks, and verification history;
- production observability, security, performance budgets, and Play Store release discipline;
- full traceability from web/backend contracts to Android screens and tests.

## 2. Verified starting baseline and current test inventory

The source-size/module figures below record the starting audit for branch `arena/abfb3cee-bsdc`; route and test counts are updated for the Response 01/02 implementation currently in this checkout.

| Area | Verified fact |
|---|---|
| Android modules | 22 Gradle modules plus root project: `:app`, 10 `:core:*`, 11 `:feature:*`. |
| Android source | 271 Kotlin/Java files, 89,796 lines. |
| Largest Android files | `MessengerScreens.kt` 2,289 lines; `MemberProfileScreen.kt` 1,977; `DiscoverRepository.kt` 1,932; `DiscoverHubScreen.kt` 1,779; `BsdcAppShell.kt` 1,608; `FeedScreen.kt` 1,569; `PostDetailScreen.kt` 1,518. |
| Routes | 39 `BsdcRoute` destinations plus internal `ResolvedDeepLink` (Response 02 adds `SystemDiagnostics`). |
| Unit/instrumented tests | 84 Kotlin/Java test files under `src/test`; 1 instrumentation test file under `src/androidTest` for cold-link recreation and warm intent delivery. |
| Web packages | 17 `package.json` projects including `main-site`, 12 corporate/staff consoles, `vf-site`, `push-worker`, `corporate-kit`, and isolated `undal`. |
| Backend | 211 Supabase migrations; Firebase `bsdc-bd` for member app, `bsdc-second` for corporate/staff; ImgBB-only media; Cloudflare Pages Functions; one standalone push Worker. |
| Feature catalog | 534 unique `AND-*` IDs in `docs/native-android-feature-catalog.md`. |
| CI | `.github/workflows/android.yml` runs module unit tests, Android Lint, debug/release APKs, manifest invariants, strong-skipping checks, Firebase/backend preparation, and signed release jobs. |

## 3. P0: App Links are broken

User symptom: **Android App Links do not work; the app crashes and returns to the source.**

The plan treats this as a release-blocking P0, not a cosmetic issue.

### Most likely crash path (baseline before Response 01)

`BsdcAppShell` originally started a `LaunchedEffect(incomingDestination, destinationNonce)` **before** the auth-gate `when` returned. That effect could call `navController.popBackStack` and `navController.navigate` while the composition had returned early for `INITIALIZING`, `NEEDS_EMAIL_VERIFICATION`, `NEEDS_ONBOARDING`, `PROFILE_LOAD_FAILED`, or signed-out auth, when no `NavHost` was composed.

### Verification path

Even if navigation is fixed, Android will not auto-verify App Links unless `/.well-known/assetlinks.json` contains the SHA-256 fingerprint of the installed signing certificate. The current Pages Functions serve an empty statement list when `ANDROID_CERT_FINGERPRINT` is unset. That is safe, but it means verified App Links cannot work until the fingerprint is configured on both the `bsdc` and `bsdc-vf` Pages projects and redeployed.

Full diagnosis: `03-app-links-crash-diagnosis.md`.

### Response 01 implementation status — 2026-12-15

The code-level P0 fix is implemented: links are retained as nonce-bearing one-shot pending events, saved/restored by `MainActivity`, held behind a NavHost readiness signal and auth policy, and consumed only after routing. Public guest destinations are explicit; protected commerce/opportunity/staff actions wait for an authenticated `READY` session. The manifest isolates each verified host, claimed BSDC origins reject non-default ports, `/messages/<id>` retains its conversation ID, legacy VF report links normalize into the native verification hub, `/projects/new` opens the gated project composer, admin paths converge on the RBAC-gated staff route, and release verification checks bounded responses from all four deployed `assetlinks.json` origins. Unknown routes safely land on guest Home; the dedicated Not Found screen is not part of Response 01.

**Still required before Response 01 can be marked done:** Android push run [`49762965203`](https://github.com/bsdc-info-bd/bsdc/actions/runs/49762965203) and PR run [`49762977468`](https://github.com/bsdc-info-bd/bsdc/actions/runs/49762977468) passed on source head `360b97d` (2026-12-15), including static/TLR gates, module unit tests, Android Lint, debug/unsigned-release builds, and API 35 emulator instrumentation. The cold-link Activity recreation test passed. The warm-link test calls `MainActivity.dispatchNewIntent` on the tracked, existing Activity and passed, but this verifies the app's dispatch delegate only; it does not validate Android OS-level `ACTION_VIEW` delivery through manifest `singleTop`. Reliable platform-level warm-link verification, force-stop/process-death testing, `adb pm verify-app-links`, and representative physical-device checks are still required. Confirm deployed `assetlinks.json` on all four origins against the actual release/Play signing fingerprints and produce/verify a signed production artifact before closing the release gates. Repository CI push run [`49762965210`](https://github.com/bsdc-info-bd/bsdc/actions/runs/49762965210) and PR run [`49762977575`](https://github.com/bsdc-info-bd/bsdc/actions/runs/49762977575) succeeded at that source head; browser smoke [`49762977464`](https://github.com/bsdc-info-bd/bsdc/actions/runs/49762977464) passed the Lighthouse, desktop/mobile Chromium, and corporate document/reporting checks. Production signing/publishing steps were skipped in those runs. Android checks cannot be reproduced locally because this sandbox lacks Java, system Gradle, Android SDK, and a checked-in Gradle wrapper; deployment configuration is external to this checkout.

## 4. Ten-response sequence

| Response | Scope | Exit evidence |
|---:|---|---|
| 01 | P0 App Links + navigation stability | Pending deep-link queue; NavHost-ready gate; auth-aware routing; assetlinks verification; adb App Links matrix; router/shell tests. |
| 02 | Enterprise foundation | DI boundaries, ViewModel/StateFlow migration pattern, typed errors, logging/observability, module dependency rules, large-file split plan. |
| 03 | Design system & UX | Tokens, components, motion, accessibility, BN/EN, adaptive layout, loading/empty/error/offline states, screenshot/contract tests. |
| 04 | Feed/post/composer | Feed performance, post detail, comments, reactions, polls, drafts, media upload, edit flows. |
| 05 | Messenger/realtime | Outbox idempotency, reconnect, presence/typing, search, pins/stars, image chat, low-RAM safety. |
| 06 | Discover/opportunities | Search, voice, groups, events, jobs, gigs, projects, courses, profiles, saved opportunities. |
| 07 | Verify/news/push | QR verification, PDF hash, notices, news reader isolation, notification inbox, FCM channels, inline reply. |
| 08 | Marketplace/ads | Shop, cart, checkout, orders, vendor console, ads, OSM maps, order alarm, wallet/payouts. |
| 09 | Settings/staff/badge/account | Settings panels, security, biometric lock, staff RBAC, badge lifecycle, account deletion/sign-out everywhere. |
| 10 | Release hardening | Performance budgets, security review, Play compliance, AAB/APK verification, staged rollout, rollback plan. |

## 5. Architecture principles

1. **Native only.** Kotlin + Jetpack Compose. No Capacitor, Flutter, React Native, or generic WebView shell. The only WebView is the isolated `news.bsdc.info.bd` reader.
2. **Offline-first.** Room is the local source of truth for feed, threads, drafts, bookmarks, verification history, and outbox. Network refreshes update Room; UI observes Room.
3. **Security-first routing.** App Links, push payloads, and custom-scheme links are classified by `AppLinkUriRouter`; unsafe schemes, credentials, traversal, and untrusted hosts never reach the NavHost.
4. **Auth-gated lifecycle.** Deep links are queued until auth state and NavHost readiness are known. Guest-allowed destinations are explicit; protected destinations wait for sign-in or show auth.
5. **BN/EN parity.** Every user-facing string, digit format, date, and empty/error state must exist in Bengali and English.
6. **ImgBB-only media.** No Cloudinary, no Supabase Storage blobs, no audio/video uploads. Images are validated, resized, EXIF-stripped, uploaded through `/api/media/upload`, and recorded with `record_media_asset`.
7. **No public admin console in the member shell.** `/admin*` can only route to the native Staff Console, which enforces live server-verified RBAC in `:feature:staff`.
8. **Play-policy compliant permissions.** No hard permission walls for reading public content. Camera, location, notifications, and voice search are requested contextually with Settings fallback.
9. **Traceability.** Every response updates `06-screen-inventory.csv`, `07-feature-parity-matrix.csv`, and `10-execution-backlog.json` status.

## 6. Non-negotiable release gates

Every response must pass the applicable subset of these gates before it is called done:

- `:core:model:test`, `:core:common:test`, and all touched module unit tests.
- `:app:lintDebug` and `:app:lintRelease` for release-facing changes.
- Manifest invariants from `.github/workflows/android.yml`: verified hosts, `autoVerify`, `bsdc://`, no cleartext, no background location, no `RECORD_AUDIO`.
- Strong-skipping enabled in every Compose module.
- App Links: `adb shell pm verify-app-links` and `adb shell am start -a android.intent.action.VIEW -d <url>` for main, VF, news, custom scheme, push payload, and hostile URL cases.
- Auth lifecycle: cold start signed out, signed in, onboarding, email verification, profile-load failure, account switch, sign-out, process death.
- Offline: airplane mode, reconnect, outbox flush, draft recovery, cache wipe without losing unsent work.
- Accessibility: TalkBack labels, 48dp targets, contrast, font scaling, reduced motion.
- Performance: cold start, first feed scroll, image load, messenger open, low-RAM 3 GB device behavior.

## 7. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Deep-link crash before NavHost | Pending destination queue + NavHost-ready gate + auth-aware routing in Response 01. |
| Assetlinks fingerprint missing | Configure `ANDROID_CERT_FINGERPRINT` on `bsdc` and `bsdc-vf`, redeploy, verify with adb and `verify-release-apk.mjs`. |
| Large composable files | Split by feature in Responses 02–09; keep public screen APIs stable. |
| Instrumented coverage is still limited | Response 01 adds API 36 Activity intent/recreation smoke tests to emulator CI; add Compose UI tests and deeper navigation/process-death coverage incrementally, and retain structural contracts as a safety net. |
| Manual DI container | Introduce interfaces and Hilt-ready boundaries incrementally; do not big-bang rewrite. |
| Backend config empty in debug | Keep the loud `BSDC:` Gradle warning; document required env vars; CI remains source of truth. |
| Play policy | Keep permission rationale, Settings fallback, no background location, no microphone permission. |
| Scope creep | Each response has explicit in/out scope and rollback notes. |

## 8. What “done” means for the whole upgrade

- App Links open the correct native screen from cold start, warm start, signed-out guest mode, signed-in mode, and after process death.
- Every screen has loading, empty, error, offline, and unauthorized states where applicable.
- Every screen is reachable by back navigation and system back.
- Every screen supports BN/EN, dark/light/system theme, reduced motion, and adaptive phone/tablet layouts.
- Every networked action has a typed error path and a retry path where safe.
- Every release candidate passes unit tests, lint, manifest checks, App Links verification, and the device matrix in `09-qa-release-gates.md`.
