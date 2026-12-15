# 01 — Full Platform Audit

## 1. Monorepo shape

BSDC is a single repository with one folder per deployable application. Web apps are standalone Vite + React + TypeScript projects with pinned lockfiles and separate Cloudflare Pages projects. The Android app is a pure native Kotlin/Java/Compose multi-module project. `undal/` is a separate isolated delivery platform and must not be modified by this upgrade.

### Web and worker packages

| Folder | Package | Role |
|---|---|---|
| `main-site/` | `bsdc-main-site` | Public community site at `www.bsdc.info.bd`; Pages Functions for API, media, auth claims, SEO, assetlinks. |
| `admin-site/` | `bsdc-admin` | Corporate admin console. |
| `moderator-site/` | `bsdc-mod` | Moderator console. |
| `performance-site/` | `bsdc-perf` | Performance console. |
| `config-site/` | `bsdc-config` | Configuration console. |
| `users-admin-site/` | `bsdc-uadmin` | User administration console. |
| `users-moderator-site/` | `bsdc-umod` | User moderation console. |
| `customize-site/` | `bsdc-custom` | Customization console. |
| `ip-site/` | `bsdc-ip` | IP/security console. |
| `status-site/` | `bsdc-status` | Status console. |
| `connect-site/` | `bsdc-connect` | Connect/chat console. |
| `certificate-site/` | `bsdc-cert` | Certificate generation console. |
| `notice-site/` | `bsdc-notice` | Notice console. |
| `vf-site/` | `bsdc-vf` | Public verification portal at `vf.main.bsdc.info.bd` / `vf.bsdc.info.bd`. |
| `corporate-kit/` | `@bsdc/corporate-kit` | Shared source for corporate consoles; not deployed directly. |
| `push-worker/` | `bsdc-push-worker` | Standalone Cloudflare Worker for Web Push delivery. |
| `undal/` | `undal` | Separate isolated platform; out of scope. |

## 2. Backend and data layer

| Layer | Current contract | Android implication |
|---|---|---|
| Supabase Postgres | 211 migrations; primary SQL source of truth; public/member RPCs; RLS. | Android uses PostgREST/RPC through `SupabaseRestClient`; never service-role keys. |
| Firebase Auth | `bsdc-bd` for member app; email/password, Google via Credential Manager, GitHub OAuth. | Claims bootstrap must mint `role = "authenticated"` before Supabase calls. |
| Firebase RTDB | Realtime chat, presence, typing, counters for main app. | Messenger presence/typing must degrade gracefully when RTDB is unavailable. |
| Firestore | Small runtime config/cache collections only. | Device mirror and config only; not the primary data store. |
| ImgBB | Sole image host; `/api/media/upload`; `record_media_asset`; no Cloudinary. | Android must keep magic-byte validation, resize, EXIF strip, host allowlist, and retry queue. |
| OpenStreetMap | Maps and reverse geocode; no commercial map SDK. | Marketplace and meetup maps use osmdroid; location precision is rounded for privacy. |
| Cloudflare Pages Functions | API endpoints, media proxy, OAuth/claims bridges, SEO, assetlinks. | App Links depend on `/.well-known/assetlinks.json`; media upload depends on `/api/media/upload`. |
| Push Worker | Cron-based Web Push; FCM HTTP v1 for Android. | Android notification channels and payload routing must stay aligned with `push-worker/src/fcm.ts`. |

## 3. Android current architecture

### Modules

| Module | Responsibility |
|---|---|
| `:app` | Application shell, `MainActivity`, `BsdcApplication`, manual DI container, NavHost, account drawer, command palette. |
| `:core:model` | Domain models, hosts, link destinations, theme/language/motion enums, DTO contracts. |
| `:core:common` | Java 21 engines: `AppLinkUriRouter`, `DocCodeChecksum`, `PdfSha256Verifier`, `BanglaDigitFormatter`, `AppVersionResolver`, `ListingTags`. |
| `:core:designsystem` | BSDC theme, palette, typography, motion, components, form kit, 3D/spatial primitives, smart alerts. |
| `:core:permissions` | Permission state machine, coordinator, DataStore preferences, readiness UI. |
| `:core:network` | Ktor/OkHttp, Supabase REST, platform API, presence manager, secure prefs, ads API. |
| `:core:auth` | Firebase Auth repository, claims bootstrap, validators, account-switch wipe. |
| `:core:media` | ImgBB-only pipeline, image resize/transcode, gallery picker/editor, Coil image components, sponsored ad card. |
| `:core:database` | Room entities, DAOs, mappers, account-scoped wipe. |
| `:core:sync` | WorkManager feed prefetch, outbox flush, sync policy, storage inspector. |
| `:core:push` | FCM service, registration manager, channels, event bus, order alarm, inline reply receiver. |
| `:feature:onboarding` | Auth screens, onboarding wizard, email verification gate, profile sync recovery. |
| `:feature:feed` | Home feed, post detail, comments, reactions, polls, collections, trash, bookmarks. |
| `:feature:compose` | Post/article/question/poll/snippet composer and directory creation hub. |
| `:feature:messenger` | Inbox, conversation, realtime transport, outbox, search, pins/stars, image chat. |
| `:feature:notifications` | Notification inbox, preferences, user moderation screens. |
| `:feature:verify` | Verification hub, QR scanner, PDF hash verifier, notice board, history. |
| `:feature:discover` | Search, voice search, groups, events, jobs, gigs, projects, courses, profiles, playground. |
| `:feature:market` | Marketplace, vendor console, checkout, orders, ads, OSM maps. |
| `:feature:news` | Isolated news reader, settings hub, system diagnostics. |
| `:feature:staff` | RBAC-gated staff console. |
| `:feature:badge` | Verified badge offer/apply/status/history and analytics. |

### Strengths already present

- Pure native Compose app with type-safe navigation routes.
- Strong-skipping Compose compiler flag enforced by CI.
- Baseline profile for cold start and first scroll.
- Security-first `AppLinkUriRouter` with hostile-input tests.
- ImgBB-only media pipeline with magic-byte inspection and EXIF handling.
- Room offline cache, drafts, bookmarks, outbox, verification history.
- FCM channels, inline reply, order alarm, push registration sync.
- Structural contract tests for back navigation, routing, verified marks, and baseline profile.
- CI manifest invariants for App Links, cleartext, permissions, and strong skipping.

### Gaps and risks

| Gap | Impact | Response |
|---|---|---|
| Deep-link effect can navigate before NavHost/auth gate | Crash or lost destination on cold App Link open | 01 |
| Assetlinks fingerprint is environment-dependent | Verified App Links fail until Pages env is configured | 01 |
| No `src/androidTest` files | Navigation and UI behavior are mostly covered by unit/structural tests only | 01, 10 |
| Manual DI container; Hilt dependencies exist but no Hilt usage found | Harder to test, mock, and scale feature boundaries | 02 |
| Very large screen/repository files | Slow review, merge conflicts, recomposition risk | 02–09 |
| Some routes lose detail on deep link, e.g. `/messages/<id>` opens Messages tab | Push/App Link lands on the wrong screen | 01 |
| External browser destination is intentionally ignored in shell | External links from intents can appear dead unless handled by caller | 01 |
| No crash-reporting/analytics dependency found in Android catalog | Production incidents are hard to diagnose | 02, 10 |
| Debug backend config can be empty | Networked screens show “could not be loaded” in local debug builds | 02, 10 |
| Staff console is native but must remain strictly RBAC-gated | Any role leakage is a security incident | 09 |

## 4. CI and release

`.github/workflows/android.yml` already checks:

- manifest hosts and `autoVerify`;
- `bsdc://` scheme;
- `usesCleartextTraffic=false`;
- no background location;
- no `RECORD_AUDIO`;
- strong skipping in every Compose module;
- Firebase and backend preparation;
- module unit tests;
- Android Lint;
- debug and release APK assembly;
- signed release APK/AAB for `android-v*` tags or manual release input.

The upgrade should extend CI with:

- App Links verification against deployed `assetlinks.json`;
- Compose UI/navigation tests;
- screenshot or Paparazzi-style golden tests if adopted;
- performance smoke checks for cold start and feed scroll;
- Play pre-launch report checklist;
- staged rollout and rollback runbook.

## 5. Documentation and parity assets already present

| Asset | Use in upgrade |
|---|---|
| `docs/native-android-master-plan.md` | Original architectural blueprint and phase plan. |
| `docs/native-android-feature-catalog.md` | 534 `AND-*` feature IDs; source for parity backlog. |
| `docs/upgrade-ledger.md` | Web ↔ Android parity and response history. |
| `docs/android-create-parity.md` | Composer/create parity notes. |
| `docs/android-listing-edit-parity.md` | Listing edit parity notes. |
| `docs/android-osm-map-audit.md` | Map audit for marketplace/meetups. |
| `docs/play-store-compliance.md` | Play policy constraints. |
| `docs/deploying.md` | Assetlinks and Pages environment setup. |
| `docs/release-readiness.md` | Release blockers and gates. |

## 6. Audit conclusion

The platform is already substantial and well-structured. The upgrade should not rewrite the app. It should harden the seams:

1. navigation and deep-link lifecycle;
2. DI/testability boundaries;
3. design-system consistency;
4. feature-by-feature UX and reliability polish;
5. observability and release evidence.

That is the fastest path to an enterprise-grade production system without destabilizing the backend contracts.
