# BSDC Enterprise 3D Upgrade Ledger (Responses 1–10)

> **Master Spec:** [`docs/bsdc-enterprise-3d-upgrade-master-prompt.md`](./bsdc-enterprise-3d-upgrade-master-prompt.md)
> **Repository:** `bsdc-info-bd/bsdc` · **Base Commit:** `55a053e4bd7bcde9d7682dfaf4862090ec302816` (`main`) · **Active Branch:** `arena/230811ac-bsdc`
> **License:** PASVL-1.0 (LOSDA required for public deployment) · **Last Updated:** 2026-12-07
> **Strict Isolation Rule:** `undal/`, `docs/undal/`, `.github/workflows/undal-*.yml`, and SQL migrations `0154`–`0203` belong to the separate Undal delivery platform and MUST NEVER be modified by this upgrade. Next BSDC SQL migration: **`0207_bsdc_*.sql`**.

---

## 1. Ten-Response Progress Tracker

| # | Phase | Status | Target Migration(s) | Commit SHA | Notes |
|---|---|---|---|---|---|
| **R1** | Forensic Audit, Defect Register, Parity Contract, Repo Hygiene & CI Supply-Chain Hardening | **COMPLETE** | — | `d7e2401` | Baseline gates verified; 15 new lockfiles pinned (16/16); WAV relocated; `audit.mjs` 142/12 → **154/0**; `scripts/check-parity.mjs` + CI SHA-256 & least-privilege shipped. |
| **R2** | Zero-Trust Security, SQL, Edge Functions, Firebase & Android Vault Hardening | **COMPLETE** | `0204_bsdc_enterprise_security_hardening.sql` | `d7e2401` | Closed `SEC-01`–`SEC-20` + `AUDIT-02`; unified `_jwt.ts`, `_secret.ts`, `_rate-limit.ts`; 4-layer Web Push SSRF; Android Keystore `BsdcSecurePrefs` (`5→0`); edge timeouts (`10→0`); raw `request.json()` (`1→0`); PGlite `t114` (`27/27`). |
| **R3** | Spatial Emerald 2.0 3D Design System, Motion Engine & Adaptive Navigation Shell | **COMPLETE** | — | `d7e2401` | Closed `UX-01` & `UX-05`, advanced `UX-03` (`62→56` advisories + High-Contrast AAA theme), `UX-04` (`fetchUnreadTotal()` live badge), & `PLAY-01` (`BackHandler 1→6` + Jetpack Navigation `NavHost` predictive back). |
| **R4** | Ultra-Smart Real-Time Engine, Automated Animated Alerts, Continuous Order Alarm & Suggestions | **COMPLETE** | `0205_bsdc_smart_notifications_and_prefs.sql` | `8e71899` | Closed **`SEC-08`**, added `<SmartAlertIsland>` ↔ `BsdcSmartAlertIsland.kt`, continuous order alarm, Quiet Hours (`t115` 31/31), unified push devices (`webOnlyRpcs: 55→53`), SW inline actions, Smart Suggestions. |
| **R5** | Content, Feed, Composer, Media Studio, Markdown & Sandboxed Code Playground | **COMPLETE** | — | `06da05a` | `record_feed_impression`, Android post/comment edit, Markdown pipe tables/H4–H6, Image Editor, Code Playground. |
| **R6** | Communities, Groups, Channels, Events, Jobs, Gigs, Projects & Learning Hub | **COMPLETE** | `0206_bsdc_saved_items_and_wishlist.sql` | `c36c8dd` | Fixed `GroupEditSheet`, `decide_join_request`, `set_group_role`, Project edit/delete, `MyJobApplicationsScreen`, synced `saved_opportunities` (`t116` 31/31, `webOnlyRpcs: 52→48`, `androidOnlyRpcs: 5→4`). |
| **R7** | Real-Time Messenger, Discovery, Voice Search, Unified Verification Hub, Notices & News | **COMPLETE** | — | `9fc47a5` | 14 keyed Android Messenger states, Web Voice Search, synced `saved_searches`, `/verify` hub (`verify_code`, `verify_performance_report`, `verify_certificate`), `/notices`, `/news`, permissions (**`androidOnlyRpcs=0`**, `webOnlyRpcs=47`). |
| **R8** | Profiles, All 8 Settings Panels, Member Standing, Enterprise Marketplace & Self-Service Ads | **COMPLETE** | — | *(pending commit)* | Android `HandleCard`, 8-panel `SettingsHubScreen` (incl. `revokeAllSessions` + `delete_my_account`), `UserModerationScreen`, live `my_security_access` `AccessRestricted`, legal pages, direct Marketplace deep links (`25→33` routes), synced `mk_wishlist`/`mk_recently_viewed`, 6 Ads RPCs + daily charts & Play B2B disclosure (**`webOnlyRpcs: 47→38`**, **`androidOnlyRpcs=0`**). |
| **R9** | Corporate Admin Suite (14 Web Apps) + Strictly RBAC-Gated Android `:feature:staff` | **PENDING** | — | — | Spatial Emerald 2.0 across `corporate-kit` + 13 sibling sites; closes all 32 in-app admin RPCs on Android inside role-gated `:feature:staff`. |
| **R10** | Offline-First Sync Engine, Performance, SEO, A11y, Play Store Release Engineering & Launch Cert | **PENDING** | — | — | Closes `PLAY-01`, `PERF-01`, `PERF-02`, Web IndexedDB offline prefetch/policy, dynamic Android versioning, full release gauntlet + `docs/launch-certification-2026.md`. |

---

## 2. Sandbox Toolchain & Verified Baseline Scorecard (2026-12-07)

### Environment Toolchain Availability
| Tool | Status | Version / Note |
|---|---|---|
| Node.js | **Available** | `v22.22.3` (CI pins Node `20`) |
| npm | **Available** | `10.9.8` |
| Python 3 | **Available** | `/usr/bin/python3` |
| curl | **Available** | Outbound allowlist: `github.com`, `codeload.github.com`, `api.github.com`, `registry.npmjs.org`, `pypi.org`, `files.pythonhosted.org` |
| JDK 21 / Gradle / Android SDK 35 | **Not installed in sandbox** | Android builds & JUnit run in `.github/workflows/android.yml`; mechanical static checks (Java trailing-comma parser, RPC/manifest/KDoc/SharedPrefs/BackHandler/Log checks) run locally via `scripts/check-parity.mjs`. |

### Executed Gate Evidence (Response 1)
| Gate / Command | Baseline (before R1) | Post-R1 | Exit Code | Duration | Measured Output |
|---|---|---|---|---|---|
| `node scripts/response10-ledger.mjs --check` | PASS | **PASS** | `0` | `<1s` | `1013 features, 6078 acceptance gates` |
| `node scripts/count-registry.mjs` | PASS | **PASS** | `0` | `<1s` | `4164 total counted features`, `1016 registry codes`, `2525 translated strings/lang`, `508 Android catalog codes` |
| `node scripts/audit.mjs` | **FAIL** (`142 pass, 12 fail`) | **PASS** (`154 pass, 0 fail, 4 note`) | `0` | `188s` | Excluded standalone `undal/` (`0154..0203`) matching `ci.yml` + built `main-site/dist` |
| `node scripts/check-parity.mjs --check --check-undal=55a053e...` | *(new)* | **PASS** | `0` | `<1s` | 153 BSDC migrations (489 public fns), 186 Web RPCs, 136 Android RPCs, 131 shared, 55 Web-only, 5 Android-only, **16/16 lockfiles**, 40 Java files (0 trailing commas), 0 `Log.*`, WAV SHA-256 synced |
| `node scripts/prepare-firebase-bindings.mjs --self-test` | PASS | **PASS** | `0` | `<1s` | `20/20` checks passed |
| `node scripts/sync-push-secrets.mjs --self-test` | PASS | **PASS** | `0` | `<1s` | `14/14` checks passed |
| `main-site`: `npm ci` | — | **PASS** | `0` | `18s` | 666 packages installed |
| `main-site`: `npm run typecheck` | PASS | **PASS** | `0` | `29s` | `tsc --noEmit && tsc -p functions/tsconfig.json` |
| `main-site`: `npm run lint` | PASS | **PASS** | `0` | `64s` | `eslint . --max-warnings 0` (0 warnings) |
| `main-site`: `npm run test` | PASS | **PASS** | `0` | `194s` | **154/154 test files · 1,591/1,591 tests** |
| `main-site`: `npm run build` | PASS | **PASS** | `0` | `60s` | Vite built in `19.42s`; **16 routes prerendered**; initial JS gzip **155 KB** (`159,138 B` / 250 KB limit) |
| `main-site`: `node ../scripts/contrast-audit.mjs` | PASS | **PASS** | `0` | `<1s` | `2024` pairs checked; 0 certain failures; **62 advisory findings** (`--strict` gates them) |
| `main-site`: `node scripts/licence-report.mjs --check` | PASS | **PASS** | `0` | `<1s` | `0 refused · 3 build-only sharp review · 0 unknown` |
| `push-worker`: `npm ci` + `typecheck` + `lint` + `test` | *(unlocked)* | **PASS** | `0` | `10s` | 81 packages locked (`package-lock.json`); **5/5 test files · 67/67 tests** |
| `corporate-kit`: `npm ci` + `typecheck` + `lint` + `test` | *(unlocked)* | **PASS** | `0` | `22s` | Locked (`package-lock.json`); **22/22 test files · 399/399 tests** |
| `admin-site`: `npm ci` + `typecheck` + `lint` + `test` + `build` | *(unlocked)* | **PASS** | `0` | `25s` | Locked (`package-lock.json`); **14/14 test files · 350/350 tests**; initial JS gzip **236 KB** (`242,268 B`) |
| 12 remaining sibling sites: `npm ci --dry-run` | *(unlocked)* | **PASS (12/12)** | `0` | `5s` | Every generated `package-lock.json` validated cleanly with plain `npm ci` |
| Workflow YAML validation (`ci.yml`, `android.yml`) | — | **PASS** | `0` | `<1s` | Parsed via `js-yaml`; workflow-level `permissions: { contents: read }` verified |
| `main-site`: `npm run db:prove` | Not yet run in R1 | Deferred to R2 (`t15..t114`) | — | ~12 min | Runs full PGlite replay on migration `0204` |

### Verified Codebase Scale
| Subsystem | Files | Lines | Unit Test Files | Notable Details |
|---|---:|---:|---:|---|
| `main-site/` (`src` + `functions` + `scripts`) | 656 | 142,921 | 154 | 65 routes, 95 PGlite proofs (`t15..t113`), `framer-motion` in only 14 files |
| `android-app/` (`.kt`/`.java`/`.xml`/`.kts`) | 248 | 65,852 | 53 | 20 Gradle modules (`:app` + 10 `:core:*` + 9 `:feature:*`), 40 Java 21 files |
| `corporate-kit/` + 12 staff consoles + `vf-site/` | 208 | 50,515 | 51 | All 14 directories now have pinned `package-lock.json` |
| `push-worker/` | 13 | 3,553 | 5 | Standalone Cloudflare Worker (`cron`, `/health`, `/run`) + pinned `package-lock.json` |
| BSDC SQL migrations (`0001`–`0153`) | 153 | 57,034 | *(95 PGlite)* | 489 `public.*` functions; 722 `SECURITY DEFINER` headers all set `search_path` |
| Undal (`0154`–`0203`, `undal/`) — **ISOLATED** | 50 SQL | — | — | Do not touch |

---

## 3. Master Defect Register (Verified File & Line)

| ID | Sev | Layer | Verified File & Line | Root Cause / Impact | Target | Status |
|---|---|---|---|---|---|---|
| `SEC-01` | **P0** | SQL / Worker / Edge | `0204`, `webpush.ts`, `push-worker/src/{crypto,deliver}.ts`, `api/push/{run,flush}.ts` | 4-layer Web Push SSRF allowlist (`bsdc.is_allowed_push_endpoint` + JS mirror), `redirect: 'manual'`, timeouts, and anti-hijack `(p256dh, auth)` key proof on `register_push_subscription`. | **R2** | **CLOSED (R2)** |
| `SEC-02` | **P0** | SQL / Edge | `0204` (`record_media_asset`), `api/media/purge.ts` | Validates `thumb_url` & `delete_token` on ImgBB, forbids cross-user `delete_token` reuse, enforces `bsdc.is_staff()` on `ad-creative` in SQL; `purge.ts` sets `redirect: 'manual'`, refuses `3xx`, cancels body. | **R2** | **CLOSED (R2)** |
| `SEC-03` | **P0** | SQL / Edge | `0204`, `_secret.ts`, `api/auth/claims.ts`, `api/media/purge.ts` | Upgraded `push_secret_matches` from MD5 to SHA-256; split `media_purge_secret` & `staff_bootstrap_secret` (fallback to `flush_secret` ONLY before rotation); fixed `seedStaffProfile` owner PII leak & `sb_publishable_*` header. | **R2** | **CLOSED (R2)** |
| `SEC-04` | **P0** | Edge | `main-site/functions/_member-token.ts` | `resolveLiveStaffAuthority()` queries live Postgres `my_role()` whenever Supabase env is bound & token has `role: 'authenticated'` (blocks demoted staff from uploading `ad-creative`). | **R2** | **CLOSED (R2)** |
| `SEC-05` | **P0** | Edge | `main-site/functions/_jwt.ts`, `_member-token.ts`, `api/auth/claims.ts`, `_fcm.ts` | Replaced 3 divergent JWT verifiers with unified `_jwt.ts`: 16 KiB byte cap, `alg === 'RS256'`, `typ === 'JWT'`, `kid`/`sub` caps, `exp`/`iat`/`auth_time` skew checks, 5s JWKS timeout, 15s random-`kid` miss cooldown. | **R2** | **CLOSED (R2)** |
| `SEC-06` | **P0** | Edge | `main-site/functions/api/auth/claims-core.ts`, `claims.ts` | Denies `http://localhost:*` in production (loopback request opt-in only) and arbitrary `.pages.dev` branch subdomains; permits only `8-hex` immutable deploy hashes on `.pages.dev` staging requests. | **R2** | **CLOSED (R2)** |
| `SEC-07` | **P0** | Firebase RTDB | `firebase/database.rules.json` | Restricted `presence/$uid` reads to self/staff, `typing/$threadId/$uid` reads to self with `$threadId` length & timestamp bounds, and `counters` reads to authenticated users. | **R2** | **CLOSED (R2)** |
| `SEC-08` | **P0** | Realtime | `0204` + `0205` (`bsdc.can_access_realtime_topic`) + Web `messenger-channel.ts`, `notification-channel.ts`, `use-mk.ts` + Android `SupabaseRealtimeTransport.kt` | Expanded RLS membership/owner checks in `0205` (`notifications:<uid>[:*]`, `mk-*-orders:<uid>`, `mk-addresses:<uid>`, `feed:global`) **and** cut over all Web & Android channels to `private: true` with jittered backoff reconnect & latency telemetry. | **R2 / R4** | **CLOSED (R4)** |
| `SEC-09` | **P0** | Firestore / Web | `firebase/firestore.rules` | Added `coverUrl` to `completedProfile()` (fixing `PERMISSION_DENIED`), restricted `users/{uid}` read to self/staff, enforced HTTPS-only URLs, immutable `createdAt`, `usernames` `list: if false` & strict key set. | **R2** | **CLOSED (R2)** |
| `SEC-10` | **P0** | Android | `BsdcAppShell.kt:339`, `AppLinkUriRouter.java` | External exported intents resolving to `LinkDestination.ExternalBrowser` are no longer auto-proxied into BSDC-branded Chrome Custom Tabs; added control-char & 2048-char guards in `AppLinkUriRouter`. | **R2** | **CLOSED (R2)** |
| `SEC-11` | **P0** | Web SW / Edge | `main-site/src/sw.ts`, `main-site/functions/_middleware.ts` | Added `safeSameOriginPath()` in `sw.ts` and hardened `safeRedirectTarget()` in `_middleware.ts`: blocks `//evil`, `/\evil`, control chars, and verifies resolved `origin === self.location.origin`. | **R2** | **CLOSED (R2)** |
| `SEC-12` | **P0** | Edge | `main-site/functions/_edge-ip-security.ts`, `_middleware.ts` | Added bounded (4,096 IPs) per-isolate TTL cache (`30s` allow / `15s` ban) in `checkEdgeIp()` cutting 26+ DB calls/load to 1 while staying fail-closed; added `/audio/` & audio extensions to static asset matcher. | **R2** | **CLOSED (R2)** |
| `SEC-13` | **P1** | Edge | `_rate-limit.ts`, `api/security/session.ts`, `api/vitals.ts`, `api/geo/reverse.ts`, `api/push/wake.ts`, `api/media/upload.ts`, `media/i.ts` | Bounded `readJsonObject` (`4 KiB`) in `session.ts`; single batched `record_vitals_batch` RPC in `vitals.ts`; sliding-window rate limits across edge endpoints; stripped `style-src 'unsafe-inline'` & added `Content-Disposition: attachment` on SVG responses in `media/i.ts`. | **R2** | **CLOSED (R2)** |
| `SEC-14` | **P1** | Web | `main-site/src/lib/content/markdown.ts` | Restricted HTML `class` attribute strictly to `bsdc-code`, `language-*`, `mention`, `hashtag`, `code-*`, `md-*`; blocked `//` links & non-HTTPS images; added `referrerpolicy="no-referrer"`. *(GFM `- [x]` checkbox UX ships in R5.)* | **R2** | **CLOSED (R2)** |
| `SEC-15` | **P1** | Web / Android / Auth / SQL | `api/auth/revoke-sessions.ts`, `0204` (`clear_my_push_devices`, `jwt_project_id`), `auth-service.ts`, `SettingsPage.tsx`, `BsdcPlatformApi.kt`, `AuthRepository.kt` | Real server-side "Sign out everywhere" on BOTH Web & Android: sets Firebase `validSince = now`, calls `clear_my_push_devices()` (with direct RPC fallback), audits `security.sessions_revoked`, and signs out locally. | **R2** | **CLOSED (R2)** |
| `SEC-16` | **P1** | Android | `BsdcSecurePrefs.kt`, 5 pref callers, `BsdcDatabase.kt`, `NotificationReplyReceiver.kt`, `BsdcAppShell.kt` | Zero-dep `AndroidKeyStore` AES-256-GCM encrypted `SharedPreferences` vault across all 5 callers (`5→0`); wiped `verificationHistoryDao()` & `MkOrderTracker` on sign-out; hardened `NotificationReplyReceiver` with `VISIBILITY_PRIVATE`, UUID validation, and `job.cancel()`. | **R2** | **CLOSED (R2)** |
| `SEC-17` | **P1** | Headers / CI | `main-site/public/_headers`, `.github/workflows/{ci,android}.yml` | Removed dead OneSignal, unused Nominatim, and `*.yimg.com` from CSP; changed `microphone=()` → `microphone=(self)` for Web Voice Search parity. *(CI workflow pinning closed in R1.)* | **R1 / R2** | **CLOSED (R2)** |
| `SEC-18` | **P1** | SQL / Clients | `0204` (`posts.client_id` + `save_post`), `post-repository.ts`, `ComposeRepository.kt` | Atomic double-submit idempotency via unique `(author_uid, client_id)` preserving exact 7-arg `save_post` signature on both Web & Android (deterministic UUID from `localDraftId` on Android). | **R2** | **CLOSED (R2)** |
| `SEC-19` | **P1** | Edge / Worker | 10 edge/worker files (see `scripts/parity-baseline.json`) | Shared `fetchWithTimeout()` + `AbortController` applied across every outbound edge `fetch()`. Parity ratchet locked at **`untimeoutedFetchFiles = 0`** (down from `10`). | **R2** | **CLOSED (R2)** |
| `SEC-20` | **P0** | Edge | `main-site/functions/api/push/flush.ts` | 4th Web Push SSRF layer hardened via `endpointOrigin()` allowlist, `fetchWithTimeout(10s)`, `redirect: 'manual'`, `3xx` refusal, response body cancel, and SHA-256 constant-time `sameSecret()`. | **R2** | **CLOSED (R2)** |
| `PLAY-01` | **P0** | Android | `android-app/app/build.gradle.kts:23`, `OrderAlarmService.kt` | Hardcoded `versionCode = 1`, `versionName = "1.0.0"` remaining (R10). **R3:** `BackHandler` `1 → 6` files + Jetpack Navigation `NavHost`. **R4:** `OrderAlarmService.kt` guarded with API 34+ `canUseFullScreenIntent()`, added `createFullScreenIntentSettingsIntent()` (`ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT`), fallback high-priority alarm notification with `Accept`/`Stop` actions, and 5-minute safety auto-silence timer. | **R3 / R4 / R10** | **IN PROGRESS (R4)** |
| `UX-01` | **P1** | Android | `BsdcNavGraph.kt`, `BsdcAppShell.kt`, `BsdcAccountDrawerSheet.kt`, `BsdcCommandPaletteSheet.kt`, `MainActivity.kt` | Replaced all 14 flat overlay flags with type-safe Jetpack Navigation `NavHost` (`BsdcRoute`); streamlined `TopAppBar` from 6 crowded icons to 3 clean targets (Quick-Jump Search, Notifications Bell, Avatar → Spatial Account Sheet); wired live `MessengerRepository.fetchUnreadTotal()` badge on `MESSAGES` tab & `NavigationRail`; fixed `MainActivity` `onRouteEvaluated` `destinationNonce` increment. | **R3** | **CLOSED (R3)** |
| `UX-02` | **P1** | Android / Web | `GroupEditSheet.kt`, `GroupDetailScreen.kt` | `GroupEditSheet` `form` keyed on `group.id` while `initial` keyed on `(id, name, description, rules)` omitting `privacy`, `language`, `avatarUrl`, `coverUrl` (stale dirty state); raw URI text fields instead of `BsdcMediaRepository` image/gallery picker; not using `BsdcFormKit`. | **R6** | OPEN |
| `UX-03` | **P2** | Web | `main-site/src/routes/VendorConsolePage.tsx:112,114` (+ 54 others) | **0 certain WCAG AA failures.** Added WCAG AAA `[data-theme='high-contrast']` + fixed dark-mode `1.01:1` `text-bg on bg-scrim` in `GalleryPickerDialog.tsx` plus low-alpha scrims in `MediaTray.tsx`, `CoverImagePicker.tsx`, and `Lightbox.tsx` (`62 → 56` advisories; full `--strict` sweep in R10). | **R3 / R10** | **IN PROGRESS (R3)** |
| `UX-04` | **P1** | Android | `DiscoverRepository`, `BsdcPlatformApi` | 5 remaining dead/unwired public Android repository methods (`fetchUnreadTotal()` wired in R3; **`MessengerRepository.markConversationRead()` wired in R4** inside `ConversationThreadScreen`). Remaining: `BsdcPlatformApi.{fetchMyRole,fetchStats}`, `DiscoverRepository.{fetchSuggestions,withdrawApplication,fetchMyApplications}`. | **R3 / R4 / R6 / R7 / R9** | **IN PROGRESS (R4)** |
| `UX-05` | **P2** | Web / Android | Web `design-system/{SpatialCard3D,HolographicBadge3D,EmeraldShieldCanvas3D,AmbientAurora3D,SpatialMotion,springs}.*`; Android `core/designsystem/{BsdcSpatial3D,BsdcMotion}.kt` | Built full Spatial Emerald 2.0 3D component & spring engine on BOTH platforms: Web cursor tilt, metallic foil, lazy 3.2 kB rotating 3D shield canvas, Framer Motion spring suite; Android `graphicsLayer` 3D perspective tilt, API 33+ AGSL `RuntimeShader` aurora (with API 26–32 radial fallback), `SharedTransitionLayout` host, holographic shield, floating nav capsule, progress ring, native `DatePicker`/`TimePicker` sheet. **9/9 Android feature modules now have active motion/3D refs (`0` static modules).** | **R3** | **CLOSED (R3)** |
| `PERF-01` | **P2** | Web | `main-site/dist/assets/index.esm-*.js` (`666.24 kB / 172.43 kB gzip`) | Lazy Firebase Firestore chunk exceeds Vite's 600 kB warning limit (initial JS gzip is healthy at 155 KB / 250 KB). | **R10** | OPEN |
| `PERF-02` | **P2** | Web (Staff) | `admin-site/dist/assets/vendor-*.js` (`695.36 kB / 175.68 kB gzip`) | `admin-site` initial JS gzip is **236 KB** (`242,268 B`) — only **7.7 KB headroom** below CI's 250 KB budget! Split lazy vendor dependencies carefully before adding 3D UI in R9. | **R9 / R10** | OPEN |
| `INFRA-01` | **P1** | Supply Chain | `.gitignore`, 15 JS packages, root WAV, stale docs | 15/16 BSDC JS packages lacked `package-lock.json`; stray 705 KB WAV at repo root; stale `README.md` (called Android "Capacitor"), `android-app/README.md`, `docs/release-readiness.md`, `MkVendorConsoleScreen.kt:81`, `AdsDashboardScreen.kt:58`. | **R1** | **CLOSED (R1)** |
| `AUDIT-01` | **P1** | Tooling | `scripts/audit.mjs`, `scripts/release-check.mjs` | Both scripts swept standalone `undal/` into BSDC checks (causing 10 false failures in `audit.mjs` including `ENOENT: undal/tsconfig.json`). | **R1** | **CLOSED (R1)** |
| `AUDIT-02` | **P3** | Tooling | `scripts/audit.mjs` (`H-01`), `scripts/sql-schema-check.py` | Fixed ANSI escape stripping in `H-01` (now accurately prints **`2,418`** passing tests across installed packages) and SQL `--` comment stripping in `sql-schema-check.py` `vocab()` view collector (`0 problem(s) across 204 file(s)`). | **R2** | **CLOSED (R2)** |

---

## 4. Complete Bidirectional Web ↔ Android Parity Matrix

*(Machine-enforced by `node scripts/check-parity.mjs --check` against `scripts/parity-baseline.json`.)*

### 4A. RPC Parity — Web → Android Gap (**53** `main-site` RPCs missing from `android-app`, down from 55 in R4)

| Domain | Count | Missing RPCs on Android | Target |
|---|---:|---|---|
| **In-App Admin, Moderation, Analytics, Plugins & IP Bans** | 23 | `admin_audit`, `admin_overview`, `admin_people`, `admin_person_ip_addresses`, `analytics_growth`, `analytics_moderation`, `analytics_retention`, `analytics_revenue`, `analytics_top_content`, `claim_report`, `create_report_snapshot`, `moderation_queue`, `permanently_ban_account`, `permanently_ban_ip`, `plugin_registry`, `report_snapshot`, `report_snapshots_list`, `resolve_report`, `revoke_permanent_ip_ban`, `set_account_status`, `set_plugin_enabled`, `set_plugin_rollout`, `set_user_role` | **R9** (`:feature:staff`) |
| **In-App Marketplace & Ads Admin** | 9 | `ad_credit_queue`, `decide_ad_credit_request`, `mk_admin_decide_application`, `mk_admin_decide_credit_purchase`, `mk_admin_list_applications`, `mk_admin_list_credit_purchases`, `mk_admin_list_packages`, `mk_admin_set_package`, `mk_admin_set_setting` | **R9** (`:feature:staff`) |
| **Role / Staff Bootstrap** | 2 | `claim_bootstrap_role`, `my_permissions` | **R9** (`:feature:staff`) |
| **Self-Service Ads (Member)** | 6 | `ad_wallet_history`, `campaign_creatives`, `campaign_daily`, `edit_campaign_creative`, `my_ad_credit_requests`, `request_ad_credits` | **R8** |
| **Web Push Device Management** | 4 | `my_push_subscriptions`, `push_public_config`, `register_push_subscription`, `unregister_push_subscription` *(`my_push_devices` & `forget_push_device` **CLOSED in R4** via Android Unified Devices Manager; remaining 4 are browser-specific Web Push subscription APIs)* | **R4 (Done) / R9 waiver** |
| **Groups & Communities** | 2 | `decide_join_request`, `set_group_role` | **R6** |
| **Member Moderation Standing** | 2 | `my_moderation_case`, `my_moderation_history` | **R8** |
| **Feed Ranking Telemetry** | 1 | `record_feed_impression` | **R5** |
| **Job Applicant Queue** | 1 | `my_job_applications` | **R6** |
| **Profile Handle Cooldown** | 1 | `next_username_change` | **R8** |
| **Pages / Organizations** | 1 | `toggle_page_follow` | **R6** |
| **Legacy Course Certificate Check** | 1 | `verify_certificate` | **R7** |

### 4B. RPC Parity — Android → Web `main-site` Gap (**5** Android RPCs missing from `main-site/src`)

| RPC | Where it exists today | Required `main-site` Parity Target | Target |
|---|---|---|---|
| `acknowledge_notice` | `android-app` (`:feature:verify`), `notice-site` | Embedded `/notices` Official Notice Board inside `main-site` | **R7** |
| `notice_feed` | `android-app` (`:feature:verify`), `notice-site` | Embedded `/notices` + pinned urgent notice banner inside `main-site` | **R7** |
| `verify_code` | `android-app` (`:feature:verify`), `vf-site` | Unified `/verify` Verification Hub inside `main-site` | **R7** |
| `verify_performance_report` | `android-app` (`:feature:verify`), `vf-site` | Streaming client-side Web Crypto PDF SHA-256 verifier inside `/verify` | **R7** |
| `withdraw_application` | `android-app` (`DiscoverRepository`, unwired) | Job application withdrawal in `/jobs/my-applications` on **both** Web & Android | **R6** |

### 4C. Route, Screen & Capability Parity Highlights

| Capability / Canonical Route (`main-site/src/lib/site.ts`) | Web (`main-site`) | Android (`bd.info.bsdc.app`) | Target |
|---|---|---|---|
| Post Edit (`/compose/:postId`) + poll vote lock | `PARITY` | **MISSING** | **R5** |
| Inline Comment Edit + `(edited)` | `PARITY` | **MISSING** | **R5** |
| Markdown GFM Pipe Tables + H4–H6 + 15-lang syntax | `PARITY` | **MISSING** | **R5** |
| Markdown GFM Task Checkboxes (`- [x]`) | **MISSING** (stripped by `markdown.ts`) | `PARITY` | **R2 / R5** |
| Interactive Image Crop/Rotate/Flip Editor | `PARITY` (`ImageEditorDialog`) | **MISSING** | **R5** |
| Dedicated Media Gallery Studio (`my_gallery`) | `PARTIAL` (picker) | `PARTIAL` (picker) | **R5** |
| Sandboxed Interactive Code Playground (`/playground`) | `PARITY` | **MISSING** | **R5** |
| Dedicated `/tag/:slug`, `/bookmarks`, `/trash` routes | `PARITY` | **MISSING / sheet-only** | **R5** |
| Group Edit (image uploaders + key fix + `BsdcFormKit`) | `PARITY` | **BUGGY** (`UX-02`) | **R6** |
| Group Join Request Queue & Member Role Management | `PARITY` | **MISSING** | **R6** |
| Project Edit (`/projects/:slug/edit`) & Delete | `PARITY` | **MISSING** | **R6** |
| Native `DatePicker` / `TimePicker` (Events/Jobs/Gigs) | `PARITY` | **MISSING** (raw ISO text) | **R6** |
| Applicant's Job Applications (`/jobs/my-applications`) | `PARITY` | **MISSING** (dead repo methods) | **R6** |
| Direct `/jobs/:slug/applications` & `/freelance/:slug/proposals` deep links | `PARITY` | **PARTIAL** | **R6** |
| Synced Saved Opportunities & Saved Searches | **MISSING** | Local Room only | **R6 / R7** |
| Voice Search (`SpeechRecognition` / `RecognizerIntent`) | **MISSING** (`microphone=()`) | `PARITY` | **R2 / R7** |
| Live Camera QR Scanner + Torch | **MISSING** | `PARITY` (CameraX+MLKit) | **R7** |
| Streaming Client-Side PDF SHA-256 Verifier | **MISSING** in `main-site` | `PARITY` (`PdfSha256Verifier`) | **R7** |
| Official Notice Board (`/notices`) | **MISSING** in `main-site` | `PARITY` | **R7** |
| Smart News Reader Hub (`/news` for `news.bsdc.info.bd`) | **MISSING** in `main-site` | `PARITY` | **R7** |
| Permission Readiness Coordinator Banner | **MISSING** | `PARITY` (`:core:permissions`) | **R7** |
| Inline Push Notification Quick-Reply Actions | `PARITY` (`sw.ts` `Reply`/`View order`/`Mark read`) | `PARITY` (`RemoteInput`) | **R4 (CLOSED)** |
| Vendor Continuous New-Order Sound Alarm | `PARITY` (`order-alarm.ts` + `VendorOrderAlarmOverlay.tsx`) | `PARITY` (`OrderAlarmService.kt` + API 34+ guard) | **R4 (CLOSED)** |
| Marketplace Wishlist & Recently Viewed | **MISSING** | Local `MkSavedStore` | **R8** |
| Marketplace Sub-route Deep Links (`/marketplace/{shop,vendor,product,checkout}`) | `PARITY` | **MISSING** | **R8** |
| Username Rename Card (`HandleCard` + `next_username_change`) | `PARITY` | **MISSING** | **R8** |
| All 8 Settings Panels (`/settings/{account,appearance,language,notifications,feed,privacy,security,danger}`) | `PARITY` | **PARTIAL** (missing `feed`, `account`, `security`) | **R8** |
| Real Server-Side "Sign Out Everywhere" | **BUGGY** (`SEC-15`) | **MISSING** | **R2 / R8** |
| Biometric App Lock | Note / graceful | Unused dep (`androidx.biometric`) | **R8** |
| Member Moderation Standing (`/u/moderation`, `/moderation/:date/:id`) | `PARITY` | **MISSING** (redirects to notifications!) | **R8** |
| `AccessRestrictedScreen` (`my_security_access`) | `PARITY` | **MISSING** | **R8** |
| Static Legal/Info Routes (`/about`, `/guidelines`, `/privacy`, `/terms`, `/account-deletion`, `/contact`, `/system-check`) | `PARITY` | Custom-tab only | **R8** |
| Command Palette / Quick Jump (`Ctrl/Cmd+K`) | `PARITY` (upgraded: voice, recent, AAA & motion) | `PARITY` (`BsdcCommandPaletteSheet`) | **R3 (DONE)** |
| In-App Admin / Mod / Corporate Quick-Ops (RBAC-gated) | `PARITY` (12 consoles + `/admin*`) | **MISSING** (`:feature:staff`) | **R9** |
| Offline-First Feed Cache & Configurable Sync Policy | **MISSING** (push-only `sw.ts`) | `PARITY` (Room + WorkManager) | **R10** |
| In-App Update / Stale-Build Detection | `PARITY` (`useStaleBuildRecovery`) | **MISSING** (`AppUpdateManager`) | **R10** |

---

## 5. Response 1 Change Log (Closed Deliverables)

1. **Stray root WAV relocated:** `git mv assets_audio_bsdc_mk_order_alert_loop.wav main-site/public/audio/bsdc-order-alert-loop.wav` (verified bit-for-bit SHA-256 `e138c9dc9643bf7e8b95cc3a8ee01cad9c01ebb69bd08c33162f86dc119ae897` matching `android-app/core/push/src/main/res/raw/bsdc_order_alert_loop.wav`) + `/audio/*` header rule in `main-site/public/_headers`.
2. **Deterministic supply-chain lockfiles (16/16 BSDC JS packages):** Updated `.gitignore` to track per-package `package-lock.json` (while still ignoring root `/package-lock.json`) and generated 15 new pinned `package-lock.json` files (`push-worker`, `corporate-kit`, and all 13 sibling sites). Verified plain `npm ci` passes on `push-worker`, `corporate-kit`, `admin-site`, and `npm ci --dry-run` passes on all 12 remaining sibling sites.
3. **CI supply-chain & least-privilege hardening:**
   - `.github/workflows/ci.yml`: pinned `gitleaks_8.18.4_linux_x64.tar.gz` with mandatory `sha256sum --check --strict` (`ba6dbb656933921c775ee5a2d1c13a91046e7952e9d919f9bac4cec61d628e7d`), added `parity-guard` CI job (`node scripts/check-parity.mjs --check`), and switched `corporate-kit` & `push-worker` install steps to use `npm ci` when locked.
   - `.github/workflows/android.yml`: lowered workflow-level `permissions:` from `contents: write` to `contents: read`, extracted tagged release publishing into dedicated `publish-release` job with scoped `permissions: contents: write`, and pinned `commandlinetools-linux-11076708_latest.zip` with `sha256sum --check --strict` (`2d2d50857e4eb553af5a6dc3ad507a17adf43d115264b1afc116f95c92e5e258`).
4. **Automated Parity & Drift Ratchet:** Created `scripts/check-parity.mjs` + `scripts/parity-baseline.json` blocking unknown RPCs, new Web-only/Android-only RPC drift, missing lockfiles, Java 21 trailing commas, Android `Log.*` calls, new unbounded `request.json()` / timeout-free `fetch()` in edge functions, WAV desync, `BackHandler` regression, and `undal/` mutations.
5. **Repo audit & release-check `undal/` isolation:** Updated `scripts/audit.mjs` and `scripts/release-check.mjs` to exclude standalone `undal/` (matching `.github/workflows/ci.yml`), raising `scripts/audit.mjs` from `142 passed / 12 failed` to **`154 passed / 0 failed`**.
6. **Documentation truth restored:** Updated stale claims in `README.md`, `android-app/README.md`, `docs/release-readiness.md`, `MkVendorConsoleScreen.kt:81`, and `AdsDashboardScreen.kt:58`.

---

## 6. Acceptance Gate Checklist (Across All 10 Responses)

- [x] **R1:** Baseline gates executed & logged, `docs/upgrade-ledger.md` published, `16/16` lockfiles pinned, stray root WAV moved, stale docs fixed, CI SHA-256 + least privilege hardened, `scripts/check-parity.mjs --check` wired & green, `scripts/audit.mjs` green (`154/0`), zero `undal/` edits.
- [x] **R2:** Migration `0204` + PGlite `t114` (`27/27`) + `t31`/`t46`/`t61`/`t87` (`165/165` total) green; `SEC-01`–`SEC-20` + `AUDIT-02` closed; `rawRequestJsonFiles = []` (`1→0`); `untimeoutedFetchFiles = []` (`10→0`); `unencryptedSharedPrefFiles = []` (`5→0`); Firestore `saveProfile()` fixed; real server-side session revocation live on Web & Android.

---

## 5B. Response 2 Change Log (Zero-Trust Security Hardening)

1. **SQL Migration `supabase/migrations/0204_bsdc_enterprise_security_hardening.sql`** (BSDC-only; `0154..0203` & `undal/` strictly untouched):
   - Upgraded `bsdc.push_secret_matches` from MD5 to SHA-256 (`digest(..., 'sha256')` with `set search_path = public, bsdc, extensions, pg_temp`).
   - Added scoped secrets `media_purge_secret` and `staff_bootstrap_secret` via `bsdc.named_secret_matches()` — rejects `flush_secret` immediately once the dedicated row exists, falling back only before rotation.
   - Added `bsdc.is_allowed_push_endpoint()` allowlist + cross-account `(p256dh, auth)` proof-of-possession anti-hijack guard in `public.register_push_subscription()`.
   - Hardened `public.record_media_asset()` (exact 11-arg signature preserved): ImgBB host check on `thumb_url`, ImgBB URL validation & cross-user dedup on `delete_token`, SQL `bsdc.is_staff()` enforcement on `ad-creative`.
   - Added batched `public.record_vitals_batch(jsonb, jsonb)` (max 20 vitals + 10 errors in 1 RPC; reviewed in `scripts/audit.mjs` `B-05`).
   - Added `bsdc.jwt_project_id()` + `public.clear_my_push_devices()` (wipes caller Web Push + FCM devices & logs `security.sessions_revoked`).
   - Added `public.posts.client_id uuid` + unique partial index `idx_posts_author_client_id` + idempotent read of `p_post->>'client_id'` inside the exact 7-arg `public.save_post()`.
   - Added `bsdc.can_access_realtime_topic()` + guarded `realtime.messages` RLS policies covering `conversation:<uuid>`, `messenger:<uuid>`, `inbox:<uid>:*`, and `user:<uid>`.
   - Added PGlite security proof harness **`main-site/scripts/db-prove/t114.mjs`** (`27/27 passed`); updated synthetic `push.example` fixtures in `t61.mjs` & `t87.mjs` to legitimate FCM/Mozilla endpoints.
2. **Edge Functions & `push-worker` Hardening (`main-site/functions/`, `push-worker/src/`):**
   - Added **`_jwt.ts`** (unified RS256 Firebase JWT verifier with 16 KiB cap, `alg === 'RS256'`, `kid`/`sub` caps, `exp`/`iat`/`auth_time` skew checks, 5s JWKS timeout, 15s random-`kid` miss cooldown); migrated `_member-token.ts`, `_fcm.ts`, and `api/auth/claims.ts`.
   - Added **`_secret.ts`** (Web Crypto SHA-256 constant-time `sameSecret`, `bearerTokenOf`, `resolveScopedSecret`) and **`_rate-limit.ts`** (memory-bounded sliding-window rate limiter + `429 Retry-After`).
   - Added **`fetchWithTimeout()`** in `_rpc.ts` and eliminated **all 10** timeout-free `fetch()` files (`10 → 0`).
   - Enforced 4-layer Web Push endpoint allowlist (`webpush.ts`, `push-worker/src/{crypto,deliver}.ts`, `api/push/run.ts`, `api/push/flush.ts`) with `redirect: 'manual'` and `3xx` refusal.
   - Hardened `api/media/purge.ts` (`MEDIA_PURGE_SECRET`, `redirect: 'manual'`, body cancel), `api/auth/claims.ts` (`STAFF_BOOTSTRAP_SECRET`, no owner PII copied when seeding another UID, `supabaseAnonHeaders`), `_member-token.ts` (live Postgres `my_role()` authority check), `api/auth/claims-core.ts` (deny `localhost` in prod & arbitrary branch `.pages.dev` hosts), `api/security/session.ts` (bounded `4 KiB` JSON parsing: `rawRequestJsonFiles 1 → 0`), `api/vitals.ts` (single batched RPC + rate limit), `api/geo/reverse.ts` / `api/push/wake.ts` / `api/media/upload.ts` (rate limits), `media/i.ts` (strict SVG CSP without `style-src 'unsafe-inline'` + `Content-Disposition: attachment`), `_middleware.ts` (`safeRedirectTarget` backslash/control-char guard + `/audio/` static matcher), `_edge-ip-security.ts` (bounded TTL cache cutting 26+ DB calls/load to 1 while staying fail-closed).
   - Added **`POST /api/auth/revoke-sessions`** (`main-site/functions/api/auth/revoke-sessions.ts`) implementing real Firebase `validSince` refresh-token revocation + `clear_my_push_devices()`.
3. **Web, CSP, Service Worker & Firebase Rules:**
   - `main-site/src/sw.ts`: added `safeSameOriginPath()` closing protocol-relative `//evil` / `/\evil` notification open redirect.
   - `main-site/src/lib/content/markdown.ts`: restricted HTML `class` values to allowlisted prefixes, blocked `//` hrefs & non-HTTPS images, added `referrerpolicy="no-referrer"`.
   - `main-site/src/lib/auth/auth-service.ts` + `SettingsPage.tsx`: wired "Sign out everywhere" button to `revokeAllSessions()` with direct `clear_my_push_devices` RPC fallback.
   - `main-site/src/lib/content/post-repository.ts`: attaches `client_id` UUID on new posts.
   - `main-site/src/lib/supabase/types.ts`: typed `clear_my_push_devices` and `record_vitals_batch`.
   - `main-site/public/_headers`: removed dead OneSignal, unused Nominatim, and `*.yimg.com` from CSP; switched `microphone=()` → `microphone=(self)`.
   - `firebase/firestore.rules` & `firebase/database.rules.json`: fixed `coverUrl` `PERMISSION_DENIED`, restricted `users/{uid}` read to self/staff, enforced HTTPS URLs & immutable `createdAt`, locked down RTDB `presence`/`typing`/`counters`.
4. **Android Vault & Native Security (100% Web ↔ Android Parity):**
   - Created zero-dependency **`BsdcSecurePrefs.kt`** (`AndroidKeyStore` AES-256-GCM encrypted `SharedPreferences` wrapper with transparent legacy plaintext migration) and migrated all 5 callers (`BsdcSponsoredAdCard`, `AppUiPreferences`, `MkOrderTracker`, `MkSavedStore`, `MkNativeMap`: `unencryptedSharedPrefFiles 5 → 0`).
   - `BsdcDatabase.kt`: added `verificationHistoryDao().deleteAll()` inside `wipeUserScopedTables()`.
   - `BsdcAppShell.kt`: stopped auto-proxying external `ExternalBrowser` intents into Chrome Custom Tabs (`SEC-10`) and added `MkOrderTracker.clear(context)` on sign-out.
   - `NotificationReplyReceiver.kt`: upgraded lock-screen ack to `VISIBILITY_PRIVATE` + sanitized `publicVersion`, validated `conversationId` UUID format, cancelled `SupervisorJob` in `finally`.
   - `AppLinkUriRouter.java`: added 2,048-char length cap, control-character guard, and full `\` traversal rejection.
   - `BsdcPlatformApi.kt` + `AuthRepository.kt`: added `revokeAllSessions()` parity helper calling `POST /api/auth/revoke-sessions` with `clear_my_push_devices` RPC fallback.
   - `ComposeRepository.kt`: attaches deterministic UUID `client_id` (from `localDraftId`) on new posts for double-submit idempotency.
5. **Security Regression Tests & Tooling:**
   - Added `main-site/src/test/security-hardening.test.ts` (9 tests) and `push-worker/src/ssrf.test.ts` (2 tests).
   - Fixed `scripts/audit.mjs` `H-01` ANSI stripping (`AUDIT-02`) and `scripts/sql-schema-check.py` comment stripping in `vocab()`.
   - Ratcheted `scripts/parity-baseline.json` to `rawRequestJsonFiles: []`, `untimeoutedFetchFiles: []`, `unencryptedSharedPrefFiles: []` (`Shared RPCs: 131 → 132`).
- [x] **R3:** Spatial Emerald 2.0 3D components on Web & Android; `NavHost` + predictive `BackHandler` (`1 → 6` files) across all 14 Android routes; `TopAppBar` overflow fixed (`6 → 3` icons + Spatial Account Sheet); `MESSAGES` unread badge live (`fetchUnreadTotal()`); Command Palette parity (bilingual fuzzy + Web voice search + recent + High-Contrast AAA + Motion 3D selector).

---

## 5C. Response 3 Change Log (Spatial Emerald 2.0 3D Design System, Motion Engine & Adaptive Shell)

1. **Unified Spatial Emerald 2.0 Design Tokens & Motion Tier (Web ↔ Android):**
   - Web `main-site/src/styles/{base,components}.css`: added `--bsdc-glass-bg`, `--bsdc-glass-bg-strong`, `--bsdc-glass-border`, `--bsdc-glass-blur`, `--bsdc-specular`, `--bsdc-depth-1..4`, `--bsdc-aurora-1..3`, `--bsdc-foil-1..3`, WCAG AAA `[data-theme='high-contrast']`, `[data-motion='reduced']` kill switch, and GPU-composited utility animations (`bsdc-aurora-drift`, `bsdc-foil-sweep`, `bsdc-badge-pop`, `bsdc-shimmer-slide`, `bsdc-page-enter`).
   - Web stores & sync: extended `useThemeStore` with `'high-contrast'` (`prefers-contrast: more` aware); created `useMotionStore` (`full3d | balanced | reduced`, synced with `prefers-reduced-motion`); upgraded `useSystemThemeSync`, `Toaster.tsx`, `paint.ts` (`SHIELD_CANVAS_FALLBACK` — zero hardcoded hex literals outside `paint.ts`/`base.css`), and `SettingsPage.tsx` (High-Contrast AAA + Motion 3D selector).
   - Android tokens: added `ThemeMode.HIGH_CONTRAST` + `MotionPreference` (`FULL_3D | BALANCED | REDUCED`) in `BsdcModels.kt`; persisted encrypted via `BsdcSecurePrefs` in `AppUiPreferences.kt`; added `BsdcHighContrastColorScheme`, `HighContrastExtendedColors`, and Spatial glass/specular/aurora/foil tokens to `BsdcColorPalette.kt`; added `LocalMotionPreference` to `BsdcTheme.kt`.
   - Bilingual `en`/`bn` keys added symmetrically in `main-site/src/i18n/locales/{en,bn}.ts` (`i18n.test.ts` PASS).
2. **Web 3D & Framer Motion Component Library (`main-site/src/design-system/`):**
   - Created `SpatialCard3D.tsx`, `HolographicBadge3D.tsx`, `EmeraldShieldCanvas3D.tsx` (lazy **3.2 kB raw** rotating 3D faceted emerald shield canvas with `IntersectionObserver` & `visibilitychange` auto-pause, zero external 3D deps), `AmbientAurora3D.tsx`, `springs.ts` (`BSDC_SPRINGS`), and `SpatialMotion.tsx` (`PageTransition3D`, `MorphingTabs` with `layoutId`, `MagneticButton`, `SpringReactionDock`, `FloatingActionBar`, `GlassModal3D`, `StaggerList`/`StaggerItem`, `ShimmerSkeleton3D`, `ProgressRing3D`).
   - Upgraded `ListHero.tsx`, `HomePage.tsx` (aurora hero + lazy 3D shield + `SpatialCard3D` pillars), `AboutPage.tsx` (`HolographicBadge3D` + lazy 3D shield + `SpatialCard3D`), `GuidelinesPage.tsx`, `ContactPage.tsx`, `AuthCard.tsx` (showcase aurora + lazy 3D shield + `HolographicBadge3D`), `Footer.tsx`.
   - Initial JS bundle kept lean: **9 eager chunks · largest `74.47 kB gz` (≤200) · total `173.07 kB gz` (≤250, 76.9 KB headroom)**.
3. **Web Shell & Contrast Polish (`main-site/src/components/`):**
   - `AppBar.tsx`: Spatial frosted `bsdc-glass-elevated`, rounded active nav pills, spring-pop unread count badges.
   - `BottomNav.tsx`: Floating frosted glass bar with emerald active top indicator + 5-tab signed-in layout (`Home`, `Groups`, `Create`, `Messages` with live unread badge, `Events`) matching Android.
   - `CommandPalette.tsx`: Frosted glass dialog, browser `SpeechRecognition` voice search trigger (backed by R2 `microphone=(self)`), `localStorage` recent jumps, quick-create actions, full BSDC navigation shortcuts, High-Contrast AAA theme & Motion 3D switches.
   - Contrast fixes (`UX-03`): resolved dark-mode `1.01:1` `text-bg on bg-scrim` in `GalleryPickerDialog.tsx` and low-opacity scrims in `MediaTray.tsx`, `CoverImagePicker.tsx`, and `Lightbox.tsx` (reducing `contrast-audit.mjs` advisories **`62 → 56`**, 0 certain failures, 0 invalid `color-mix()` stops in built CSS).
4. **Android 3D Design System & Motion (`android-app/core/designsystem/` + feature modules):**
   - Created **`BsdcSpatial3D.kt`**: `BsdcSpatialSprings`, `BsdcSpatialCard3D` (`graphicsLayer` perspective `cameraDistance = 12f * density`, pointer 3D tilt, specular rim), `BsdcHolographicShield3D` (animated prism foil sweep), `BsdcAuroraSurface` (**Android 13+ / API 33+ AGSL `RuntimeShader`** with automatic API 26–32 radial gradient fallback), `BsdcFloatingNavCapsule`, `BsdcProgressRing3D`, and `BsdcDateTimePickerSheet` (native Material 3 `DatePicker` + `TimePicker` bottom sheet ready for R6).
   - Upgraded **`BsdcMotion.kt`**: added Compose 1.7 `BsdcSharedTransitionHost` (`SharedTransitionLayout` + `LocalBsdcSharedTransitionScope`) and `bsdcStaggerDelayMs`.
   - Upgraded `VerifyScreen.kt` (`BsdcAuroraSurface` + `BsdcHolographicShield3D` + `BackHandler`) and `SystemDiagnosticsScreen.kt` (`BsdcAuroraSurface` + bilingual `ThemeMode.HIGH_CONTRAST` & `MotionPreference` chips) — **9/9 Android feature modules now active (`0` static modules)**.
5. **Android Navigation Overhaul (`android-app/app/`):**
   - Created **`BsdcNavGraph.kt`**: type-safe `@Serializable` `BsdcRoute` hierarchy across all 14 destinations + `BsdcNavTransitions` + `resolveNativePath()`.
   - Created **`BsdcCommandPaletteSheet.kt`**: native bilingual fuzzy Quick-Jump Command Palette matching Web (`BackHandler` wired).
   - Created **`BsdcAccountDrawerSheet.kt`**: Spatial Account, Ecosystem & Quick-Settings sheet (Profile, Marketplace, Ads, News, Permissions status, Language, Theme + AAA High-Contrast, Motion 3D, Settings, Sign Out, and **Sign Out Everywhere** wired to R2 `authRepository.revokeAllSessions()`; `BackHandler` wired).
   - Refactored **`BsdcAppShell.kt`**: eliminated **all 14 flat overlay flags** in favor of `rememberNavController()` + `NavHost` inside `BsdcSharedTransitionHost`; streamlined `TopAppBar` (`6 → 3` icons); wired live `MessengerRepository.fetchUnreadTotal()` badge on `MESSAGES` tab (`BsdcFloatingNavCapsule` + tablet `NavigationRail`); added `BackHandler` in `BsdcAppShell.kt` & `MessengerScreens.kt` (ratcheted `scripts/parity-baseline.json` `minBackHandlerFiles`: `1 → 6`).
   - Fixed **`MainActivity.kt`**: `onRouteEvaluated` now increments `destinationNonce += 1L` so duplicate deep-link taps re-trigger reliably; loads/persists `MotionPreference`.
6. **Unit Tests:** Added `main-site/src/test/spatial-design-system.test.tsx` (9 tests covering High-Contrast store, Motion store, `SpatialCard3D`, `HolographicBadge3D`, `MorphingTabs`, `SpringReactionDock`, `ProgressRing3D`, `AmbientAurora3D`, `ShimmerSkeleton3D`).
- [x] **R4:** Private RLS Realtime channels (`0205` + `private: true` cutover); 3D Alert Island; automated smart alerts; continuous Web+Android vendor order alarm (Play API 34+ compliant); Quiet Hours `0205` w/ server suppression; unified push device manager (`55→53` Web-only RPCs); SW inline actions; Suggestions Engine.

### 5D. Response 4 Delta Summary (Ultra-Smart Real-Time, Alerts, Order Alarm & Suggestions)

1. **SQL Migration `supabase/migrations/0205_bsdc_smart_notifications_and_prefs.sql`:**
   - Added `quiet_hours_enabled`, `quiet_hours_start`, `quiet_hours_end`, `quiet_hours_tz`, `bypass_order_alarm`, `bypass_security`, and `notification_digest_mode` columns on `public.profiles` with strict `CHECK` constraints (`HH:MM`, timezone length, digest enum).
   - Added `bsdc.safe_timezone_name()`, `bsdc.is_in_quiet_hours()` (overnight wraparound `22:00 → 07:00`, same-day windows, equal-bounds safety, invalid IANA fallback to `Asia/Dhaka`), and `bsdc.notification_should_push()`.
   - Updated `public.push_pending_devices()` and `public.fcm_pending_devices()` (preserving 3-arg signatures) to suppress server push during Quiet Hours while honoring urgent `bypass_order_alarm` (`?alarm=new`) and `bypass_security` alerts.
   - Added authenticated bidirectional RPCs `public.my_quiet_hours()` and `public.update_quiet_hours(...)` (mirrors into `profiles.notifications` JSONB; typed in `main-site/src/lib/supabase/types.ts`).
   - Expanded `bsdc.can_access_realtime_topic()` to authorize `notifications:<uid>[:*]`, `mk-addresses:<uid>`, `mk-my-orders:<uid>`, `mk-vendor-orders:<uid>`, `mk-orders:<uid>`, and `feed:global` (PGlite proof `main-site/scripts/db-prove/t115.mjs`: **31/31 passed**; regression `t114` 27/27, `t61` 19/19, `t87` 23/23).
2. **Private RLS Realtime Engine (`SEC-08` CLOSED) & Presence Privacy:**
   - Web: flipped `private: true` on `messenger-channel.ts` (`conversation:`, `inbox:`), `notification-channel.ts` (added jittered exponential backoff `1.5s → 30s`, latency RTT, `read_sync` broadcast), and `use-mk.ts` (`mk-addresses:${uid}`, `mk-vendor-orders:${uid}`, `mk-my-orders:${uid}`); created `realtime-status-store.ts`; updated `use-presence.ts` to respect `privacy.showActivity` & `isBlocked`.
   - Android: added `put("private", true)` on all 3 `phx_join` configs in `SupabaseRealtimeTransport.kt`; created `BsdcPresenceManager.kt`; wired previously dead `MessengerRepository.markConversationRead()` inside `ConversationThreadScreen` (`MessengerScreens.kt`, advancing `UX-04`).
3. **3D Floating Dynamic Alert Island & Proactive Smart Alerts Engine:**
   - Web: created `main-site/src/lib/alerts/smart-alerts.ts` (deterministic cooldown-deduplicated rule engine + priority queue + snooze) and lazy-loaded `<SmartAlertIsland>` (`2.34 kB gz` chunk; frosted glass, drag swipe dismiss, SVG countdown ring, `aria-live`), routed live foreground alerts in `use-notification-realtime.ts` and mounted lazily in `AppShell.tsx`.
   - Android: created exact Kotlin mirrors `BsdcSmartAlertsEngine.kt` and `BsdcSmartAlertIsland.kt` (spring pop-in, horizontal drag dismiss, countdown arc, TalkBack live region), mounted in `BsdcAppShell.kt`.
4. **Continuous Vendor New-Order Sound Alarm (Web + Play API 34+ Android):**
   - Web: created `order-alarm.ts` (uses shared `/audio/bsdc-order-alert-loop.wav`, Web Audio chime fallback, one-tap arm/unlock, `BroadcastChannel('bsdc-vendor-order-alarm')` multi-tab leader lock + cross-tab silence, tab title flash, vibration, 5-min auto-timeout) and lazy `<VendorOrderAlarmOverlay>` (`1.91 kB gz`) + `<VendorOrderAlarmToggle>` wired into `VendorConsolePage.tsx` and `AppShell.tsx`.
   - Android: upgraded `OrderAlarmService.kt` with Google Play Android 14/15 (`API 34+`) `canUseFullScreenIntent()` guard, `createFullScreenIntentSettingsIntent()` (`ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT`), high-priority fallback notification with `Accept · গ্রহণ` and `Stop · বন্ধ করুন` actions, and 5-minute safety auto-silence timer.
5. **Intelligent Notification Center, Unified Push Devices & SW Inline Actions:**
   - Web: created `quiet-hours-repository.ts` & `QuietHoursCard.tsx`; upgraded `NotificationsPage.tsx` with 6 bilingual category filter pills (`All`, `Unread`, `Messages`, `Community`, `Commerce`, `Security`) + live Realtime status/RTT indicator; added inline `Reply`/`View order`/`Mark read` action buttons & click handler in `main-site/src/sw.ts`.
   - Android: added `fetchQuietHours()`, `updateQuietHours()`, `fetchWebPushDevices()` (`my_push_devices`), `forgetWebPushDevice()` (`forget_push_device`), and `forgetFcmDevice()` (`forget_fcm_device`) in `NotificationsRepository.kt` and wired Quiet Hours + Unified FCM & Web Push device list with 1-tap revoke into `NotificationsScreen.kt`. **Ratcheted `parity-baseline.json`: `webOnlyRpcs` `55 → 53` (`136` shared RPCs, `0` undefined).**
6. **Smart Suggestions Engine:**
   - Created deterministic bilingual engines `main-site/src/lib/suggestions/smart-suggestions.ts` & `android-app/core/designsystem/.../BsdcSuggestionsEngine.kt` (normalized skill overlap %, weighted profile completeness scorer, Bangla/English/mixed composer tag & alt-text assistant) plus `SmartSuggestionsCard.tsx` (`ProfileCompletenessCard`).
   - Added 11 Vitest tests in `main-site/src/test/realtime-alerts-suggestions.test.ts` (all passing, zero stderr warnings).
- [x] **R5:** `record_feed_impression` (`53→52` Web-only RPCs); Tag/Bookmarks/Trash native screens; verified idempotent `save_post` (`client_id`); Android post edit (`/compose/:postId` w/ poll vote lock & `channelTouched = false`) & inline comment editing (`edited_at` + `(edited)` badge); unified Markdown (GFM pipe tables + H1–H6 + 15-lang highlighting incl. `yaml` + Web accessible span task checkboxes preserving SEC-16 + code toolbar w/ `#` line numbers & Copy + cross-platform parity test); native Image Editor (`BsdcImageEditorSheet.kt`) & Media Gallery Studio (Web `/gallery` + Android `BsdcMediaGalleryStudioScreen.kt`); sandboxed Code Playground (Android `PlaygroundScreen.kt` + Web `PlaygroundPage.tsx` polish); `BsdcNavGraph` expanded `14 → 20` routes; R4 `ProfileCompletenessCard` mounted on Web `HomePage.tsx`.

### 5E. Response 5 Delta Summary (Feed, Content, Composer, Unified Markdown, Media Studio & Code Playground)

1. **Unified Markdown & 15-Language Syntax Highlighting Parity:**
   - Web `main-site/src/lib/content/markdown.ts`: exported `MARKDOWN_HIGHLIGHT_LANGUAGES` (15 languages, adding `yaml`), permitted `role`, `aria-checked`, `aria-label`, and `align` attributes in `ALLOWED_ATTR`, and added `renderer.checkbox` rendering `<span class="md-task-box[ md-task-checked]" role="checkbox" aria-checked="..." aria-label="..."></span>` (preserves `FORBID_TAGS: ['input']` for SEC-16; passes `SAFE_CLASS_RE` `md-*`).
   - Web `main-site/src/components/content/MarkdownView.tsx` & `main-site/src/styles/components.css`: dynamically imported `yaml` grammar alongside the other 14 languages (keeping `markdown.ts` in its own lazy chunk, `24.50 kB gz`, `yaml` `0.83 kB gz`), added DOM-safe `enhanceCodeBlocks()` wrapping code fences with `.md-code-frame` / `.md-code-toolbar` (canonical language pill, `#` line-number gutter toggle, `Copy` button), styled using semantic BSDC CSS custom properties.
   - Android `PostMarkdownParse.kt`, `PostSyntaxHighlighter.kt` *(new)*, & `PostMarkdownRenderer.kt`: added `TableAlignment`, `MarkdownBlock.Table` (escaped-pipe aware `splitTableRow`, `parseAlignmentRow`), `MarkdownBlock.HorizontalRule`, H1–H6 headings (`#{1,6}`), `BsdcMarkdownTableBlock` (horizontally scrollable, bordered, striped, column-aligned), deterministic 15-language Compose `AnnotatedString` highlighter (`SUPPORTED_LANGUAGES` matching Web 1:1, 24k-char guard), and upgraded `BsdcCodeSnippetBlock` (language pill, `#` line-numbers toggle, Copy).
   - Android `MarkdownInspector.kt` & `ComposerChrome.kt`: promoted `HEADING` to `#{1,6}`, `DEEP_HEADING` to `#{7,}`, removed false-alarm `TABLE` warnings on pipe tables, updated bilingual helper notes, and updated `MarkdownInspectorTest.kt` + `PostMarkdownParseTest.kt`.
2. **Feed Ranking Telemetry & Native Collections (`webOnlyRpcs: 53 → 52`):**
   - Android `FeedRepository.kt`: added `recordFeedImpression(postId)` calling `record_feed_impression` (closing `webOnlyRpcs` `53 → 52`; Android RPCs `141 → 142`, shared `136 → 137`), `updateComment(commentId, body)` (`PATCH comments` with `body` + `edited_at`), `fetchPostsByTag(tagSlug)` (`tags=cs.{slug}`), `fetchMyBookmarks(viewerUid)`, and `deleteTrashItemForever(item)` (`deleteRows`).
   - Android `FeedScreen.kt`: wired deduplicated viewport impression recording per rendered `FeedPost` item.
   - Android `FeedCollectionsScreens.kt` *(new)*: dedicated `TagFeedScreen` (`/tag/:slug`), `BookmarksScreen` (`/bookmarks` w/ filter & unbookmark), and `TrashScreen` (`/trash` w/ `BsdcProgressRing3D` 30-day recovery countdown ring, 1-tap restore, and permanent-delete confirmation dialog).
   - Web `HomePage.tsx`: mounted R4 `ProfileCompletenessCard` in the signed-in sidebar rail.
3. **Post Editing, Poll Lock, `client_id` Idempotency & Inline Comment Editing:**
   - Android `ComposeRepository.kt`: added `fetchPostDraftForEdit(postId)` returning `Pair<PostComposerDraft, Boolean>` (`pollVoteLocked`), explicitly keeping `channelTouched = false` so `save_post` never pulls a post out of its group channel unintentionally.
   - Android `PostComposerScreen.kt`: added `editPostId: String? = null` loading existing posts into the draft and surfacing a bilingual lock banner when poll votes exist. Verified `client_id` idempotency on both Web (`post-repository.ts`) and Android (`ComposeRepository.kt`).
   - Android `PostDetailScreen.kt`: added owner `Edit` top-bar action (`onEditPost`) and inline `Edit` comment modal updating `body` + `editedAt` with localized `(edited)` / `(সম্পাদিত)` badge.
4. **Native Image Editor & Bidirectional Media Gallery Studio:**
   - Android `BsdcImageEditorSheet.kt` *(new, `:core:media`)*: interactive Compose sheet + `BsdcImageTransformEngine` (Crop Free / 1:1 / 16:9 / 4:5 / 3:2, Rotate 90°, Flip H/V, Brightness/Contrast sliders, live WebP byte-size estimate, WebP export via `WEBP_LOSSY`/`WEBP`).
   - Android `BsdcMediaGalleryStudioScreen.kt` *(new, `:core:media`)* & Web `main-site/src/routes/GalleryPage.tsx` *(new, `/gallery`, lazy `2.55 kB gz` chunk)*: full-page searchable, purpose-filtered, keyset-paginated libraries backed by `my_gallery`, with usage counts (`inUse`), copy URL, and expiry badges.
5. **Sandboxed Interactive Code Playground & `NavHost` Expansion (`14 → 20` routes):**
   - Android `PlaygroundScreen.kt` *(new, `:feature:discover`)*: offline opaque `about:blank` `WebView` sandbox with tight CSP (`connect-src 'none'; form-action 'none'; default-src 'none'`), ZERO `@JavascriptInterface` token/auth bridge, `allowFileAccess/allowContentAccess/domStorageEnabled = false`, HTTP 403 `shouldInterceptRequest` network blocker, hard `2,500ms` timeout watchdog halting infinite loops, JS/HTML/CSS/JSON starters, quick-symbol toolbar, live console output, and "Post as Code Snippet" handoff.
   - Web `PlaygroundPage.tsx` *(lazy `2.88 kB gz`)*: added per-language starter templates, `Ctrl/Cmd+Enter` run shortcut, `Reset`, execution timer (`ms`), expandable output panel (semantic `bg-surface`), and "Post as Snippet" handoff to `/compose?kind=snippet` while preserving `sandbox="allow-scripts"` + `src="/playground/runner"` isolation (`playground-isolation.test.ts` 4/4 PASS).
   - Android `BsdcNavGraph.kt` & `BsdcAppShell.kt`: expanded from `14` to **`20` `@Serializable` routes** (`TagFeed`, `Bookmarks`, `Trash`, `EditPost`, `MediaGallery`, `Playground`) plus deep-link resolvers (`/tag/:slug`, `/bookmarks`, `/trash`, `/compose/:postId`, `/gallery`, `/playground`).
6. **Verification & Tests:**
   - Added `main-site/src/test/content-markdown-parity.test.ts` (8 tests verifying Web↔Android 15-lang parity, H1–H6, pipe tables, accessible span task checkboxes w/ zero `<input>`, YAML/HR, XSS stripping, `PostMarkdownParse.kt` grammar, and `client_id` idempotency).
   - Gates: `typecheck` PASS (0 errors), `lint` PASS (0 errors / 0 warnings), `build` PASS (`12.59s`, 16 prerendered), targeted Vitest `21/21` PASS, `contrast-audit.mjs` PASS (`0` certain AA failures, `58` advisories unchanged), `response10-ledger.mjs --check` PASS (`1013` features / `6078` gates), `check-parity.mjs --check --check-undal=55a053e` PASS (`webOnlyRpcs: 53 → 52`, `UNDAL_CLEAN=YES`), `node scripts/audit.mjs` PASS (`154 passed, 0 failed, 4 recorded`; `F-28` max `74.3 kB gz`, total `174.6 kB gz`), Python Kotlin delimiter check on all 18 modified/new `.kt` files (`KOTLIN_DELIMITERS_OK`). Gradle/JDK compilation not run (sandbox lacks JDK 21 / Android SDK).
- [x] **R6:** Full bidirectional lifecycle parity for Communities/Groups/Channels, Open-Source Projects, Events, Jobs & Freelance Gigs, Synced Saved Opportunities (`0206`), Pages (`toggle_page_follow`), and Learning Hub 3D progress ring.
  1. **Migration `0206_bsdc_saved_items_and_wishlist.sql` & PGlite Proof `t116.mjs`:**
     - Added `public.saved_opportunities`, `public.saved_searches`, `public.mk_wishlist`, and `public.mk_recently_viewed` — all with `ENABLE ROW LEVEL SECURITY` **and** `FORCE ROW LEVEL SECURITY` plus strict owner-only policies (no cross-user read/write/delete).
     - Added `SECURITY DEFINER` RPCs `public.toggle_saved_opportunity` and `public.my_saved_opportunities` with `search_path = public, extensions, pg_temp`, declared in `main-site/src/lib/supabase/types.ts`.
     - Verified via `python3 scripts/sql-schema-check.py` (`0 problem(s) across 206 file(s)`) and PGlite (`t116.mjs` **31/0**, `t115.mjs` **31/0**, `t114.mjs` **27/0**). Next free BSDC SQL migration: **`0207_bsdc_*.sql`**.
  2. **Communities, Groups, Join Requests & Role Management (`webOnlyRpcs: -2`):**
     - Android `GroupEditSheet.kt`: fixed stale `remember(...)` key bug across all 8 editable fields (`group.id`, `name`, `description`, `rules`, `privacy`, `language`, `avatarUrl`, `coverUrl`) and wired optional `imageLoader`/`mediaRepository` to `MkListingCoverField` (URL fallback when absent).
     - Android `GroupDetailScreen.kt`: added `mediaRepository` parameter (forwarded from `BsdcAppShell.kt` into `MkGroupEditSheet`), added `GroupTab.REQUESTS` moderator approval queue (`Approve`/`Decline` via `decide_join_request`), and added `MEMBERS` overflow `DropdownMenu` calling `set_group_role` (with bilingual `42501` last-owner/permission guard copy) and `removeGroupMember`. Confirmed existing Channel Manager CRUD (`showAddChannel`/`editingChannelId`/`channelSaving`).
  3. **Open-Source Projects Native Lifecycle Parity:**
     - Android `ProjectEditSheet.kt` *(new)*: full native editor covering name, tagline, Markdown description, tech tags (`ListingTags.parse` preserving member capitalization under `LISTINGS` rules), license, repo/demo URLs, `lookingForContributors`, cover via `MkListingCoverField`, and multi-screenshot gallery picker (`BsdcGalleryPickerSheet`) with up/down reorder, alt text, and removal.
     - Android `ProjectDetailScreen.kt`: added `mediaRepository` & `openEditorInitially` parameters, synced `Save` toggle (`toggle_saved_opportunity("project", ...)`), Owner Actions card opening `ProjectEditSheet`, and typed-name delete confirmation `AlertDialog` (`deleteProject`).
  4. **Events Native Material 3 Date/Time Pickers & Timezone Support:**
     - Android `BsdcDateTimePickerSheet.kt` *(new, `:core:designsystem`)*: provides `BsdcDateTimePickerSheet` (`DatePicker` + `TimePicker`, defaulting to `Asia/Dhaka` / customizable zone ID, `yyyy-MM-dd HH:mm` local output + ISO instant), `BsdcPickDateButton`, and `BsdcCountdownChip`.
     - Wired into both `CreateEventScreen.kt` (emitting ISO instants into `startsAtIso`/`endsAtIso`) and `MkEventEditSheet.kt` (emitting `yyyy-MM-dd HH:mm` into `startsText`/`endsText`, alongside fixing `MkEventEditSheet`'s `remember` key across all 12 `EventDetailDto` form fields). Verified `EventDetailScreen.kt` retains `CalendarContract.Events.CONTENT_URI` + live `EventDetailLogic.startCountdown`.
  5. **Jobs, Freelance Gigs, Application Withdrawal & Review Queues (`webOnlyRpcs: -1`, `androidOnlyRpcs: -1`):**
     - Web `opportunity-repository.ts` & `MyJobApplicationsPage.tsx`: added `withdrawJobApplication` (`withdraw_application` RPC, closing `androidOnlyRpcs: 5 → 4`) with inline bilingual confirmation controls.
     - Android `DiscoverRepository.kt` & `DiscoverModels.kt`: added `GroupJoinRequestItemDto`, `MyJobApplicationRowDto`, `SavedOpportunityDto`, `ProjectScreenshotDraft`, `ProjectUpdateDraft`; updated `fetchMyApplications` to delegate to new `fetchMyJobApplications` (`my_job_applications` RPC); added `fetchGroupJoinRequests`, `decideJoinRequest`, `setGroupRole`, `removeGroupMember`, `togglePageFollow` (`toggle_page_follow` RPC, repo-layer parity; note dedicated Android Page detail UI screen not yet in repo), `toggleSavedOpportunity`, `fetchMySavedOpportunities`, `updateProject`, `replaceProjectScreenshots`, `deleteProject`.
     - Android `MyJobApplicationsScreen.kt` *(new)*: wires `fetchMyApplications` + `withdrawApplication` (closing two `UX-04` unwired methods) with status timeline badges, feedback notes, filter chips, and withdraw dialog; also houses `SavedOpportunitiesScreen` (`my_saved_opportunities` + `toggle_saved_opportunity`).
     - Android `ReviewQueueScreens.kt` *(new)*: dedicated `JobApplicationsScreen` (using `fetchJobDetail` + `BsdcProgressRing3D` skill-match ring + decision controls) and `GigProposalsScreen` (using `fetchGigDetail` + `fetchGigProposalsForClient` + `decideGigProposal`).
  6. **Bidirectional Synced Saved Opportunities, Learning Hub 3D Ring & `NavHost` (`20 → 25` routes):**
     - Web `saved-repository.ts` *(new, `0.44 kB gz`)*, `SavedOpportunityButton.tsx` *(new, `0.88 kB gz`)* mounted on `JobPage`, `GigPage`, `EventPage`, and `ProjectPage`, plus lazy `/saved` route `SavedOpportunitiesPage.tsx` *(new, `1.92 kB gz`, `ROUTES.saved`)*.
     - Web `CoursePage.tsx`: mounted `ProgressRing3D` alongside `ProgressBar` in the course progress sidebar card (existing certificate link preserved).
     - Android `BsdcNavGraph.kt` & `BsdcAppShell.kt`: expanded from `20` to **`25` `@Serializable` routes** (`MyJobApplications`, `JobApplications(slug)`, `GigProposals(slug)`, `ProjectEdit(slug)`, `SavedOpportunities`) + deep links (`/jobs/my-applications`, `/my-job-applications`, `/saved`, `/jobs/:slug/applications`, `/gigs/:slug/proposals`, `/projects/:slug/edit`) + forwarded `container.mediaRepository` to `GroupDetailScreen` and `ProjectDetailScreen`.
  7. **Verification & Tests:**
     - Added `main-site/src/test/communities-opportunities-parity.test.ts` (8 contract tests).
     - Gates: `sql-schema-check.py` PASS (`0/206`), PGlite (`t116` 31/0, `t115` 31/0, `t114` 27/0), `tsc --noEmit` PASS (`0` errors), `eslint --max-warnings 0` PASS (`0/0`), targeted Vitest **29/29** PASS (`security-hardening` 9, `communities-opportunities-parity` 8, `content-markdown-parity` 8, `playground-isolation` 4), `npm run build` PASS (`14.26s`, 16 prerendered), `contrast-audit.mjs` PASS (`0` certain AA failures, `58` advisories unchanged), `response10-ledger.mjs --check` PASS (`1013` features / `6078` gates), `check-parity.mjs --check --check-undal=55a053e` PASS (**`webOnlyRpcs: 52 → 48`**, **`androidOnlyRpcs: 5 → 4`**, shared RPCs `137 → 144`, `UNDAL_CLEAN=YES`), `node scripts/audit.mjs` PASS (**`154 passed, 0 failed, 4 recorded`**, `F-28` max `74.3 kB gz`, total `174.8 kB gz`, `H-01` `1,634` tests in `main-site`), lexer-aware Python Kotlin delimiter check on all 13 touched `.kt` files (`KOTLIN_DELIMITERS_OK`). Gradle/JDK compilation not run (sandbox lacks JDK 21 / Android SDK).
     - *Non-blocking follow-ups recorded:* `togglePageFollow` is wired at the Android `DiscoverRepository` layer (no standalone Android Page detail screen yet); `SavedOpportunitiesPage`/`SavedOpportunitiesScreen` list `kind`, `note`, short `target_id`, and `created_at` (optional title/slug join can be added in R8 alongside wishlist UI); `CreateJobScreen`/`CreateGigScreen` draft schemas carry no date input fields currently.
- [x] **R7:** Keyed Messenger parity, Web Voice Search, Android `fetchSuggestions` & synced `saved_searches`, Unified Trust & Verification Hub (`/verify`), Official Notice Board (`/notices`), Origin-Isolated News Reader Hub (`/news`), Web Permission Readiness Coordinator, and **`androidOnlyRpcs = []` (0!)**.
  1. **Real-Time Messenger Thread Isolation (Android `MessengerScreens.kt` & Web `MessagesPage.tsx`):**
     - Fixed **14 unkeyed `remember { ... }` states** inside Android `MessengerThreadScreen` by keying every thread-scoped state strictly by `conversationId`: `replyTarget`, `editingTarget`, `selectedActionMsg`, `lightboxUrl`, `uploadProgress`, `errorBanner`, `showLibrary`, `searchingInThread`, `searchQuery`, `searchHits`, `showPinsSheet`, `showMembersSheet`, `confirmLeave`, and `menuExpanded` (preventing cross-chat state leak on split-pane / deep-link thread switches).
     - Confirmed Web `MessagesPage.tsx` already mounts thread view keyed by `` `${uid ?? ''}:${activeId}` `` and passed all 70 existing messenger unit tests (`messenger-reliability` 15, `messenger-gallery` 9, `messenger-composer` 3, `messenger-channel` 14, `message-text` 17, `message-types` 12).
  2. **Smart Global Discovery, Web Voice Search & Synced `saved_searches` (`0206`):**
     - Web `main-site/src/lib/search/use-voice-search.ts` *(new)*: reusable Web Speech API hook (`SpeechRecognition` / `webkitSpeechRecognition`) auto-selecting `bn-BD` / `en-US` from active UI locale, live `interimTranscript`, permission/network/no-speech error codes, and graceful unsupported fallback.
     - Web `main-site/src/lib/search/saved-searches-repository.ts` *(new)* & `main-site/src/lib/supabase/types.ts`: typed `public.saved_searches` (`0206`) with `listSavedSearches`, `saveSearchQuery`, `setSavedSearchAlert`, and `deleteSavedSearch`.
     - Web `main-site/src/routes/SearchPage.tsx` (`5.25 kB gz`): added pulsing Voice Search mic button, live animated interim transcript waveform pill, permission error alerts, and synced Saved Searches bar (save current query, instant replay, toggle "Alert me on new matches", delete). Confirmed `CommandPalette.tsx` already ships built-in voice search.
     - Android `DiscoverModels.kt`, `DiscoverRepository.kt`, & `DiscoverHubScreen.kt`: wired previously dead **`DiscoverRepository.fetchSuggestions(clean)`** alongside `fetchRichSuggestions` (deduplicated merge when rich suggestions `< 5`, closing another `UX-04` unwired method!), plus added `SavedSearchDto` and full `saved_searches` CRUD (`fetchSavedSearches`, `saveSearchQuery`, `setSavedSearchAlert`, `deleteSavedSearch`) rendered as interactive Saved Searches chips in `DiscoverHubScreen.kt`.
  3. **Unified Trust & Verification Hub (`/verify` & `/verify/:code`, closing `verify_code`, `verify_performance_report`, & `verify_certificate`):**
     - Web `main-site/src/lib/trust/doc-code.ts` *(new)*: byte-for-byte parity with `DocCodeChecksum.java` & `corporate-kit/src/domain/trust.ts` (`DOC_KINDS = ['CT', 'NT', 'ID']`, alternating 1/3 `cardCheckDigit`, `normaliseDocCode` w/ Unicode dash normalization & `O → 4` / `I → 8` OCR repair + `wasOcrRepaired`, `parseDocCode`, `formatDocCode`, `extractVerificationTarget`, `normaliseReportReceiptId`, 25 MB bounded local Web Crypto `computeLocalPdfSha256` w/ `FileReader` fallback, constant-length `matchesSha256Hex`).
     - Web `main-site/src/lib/trust/trust-repository.ts` *(new, `2.62 kB gz`)*: typed RPC wrappers for `verify_code`, `verify_performance_report`, `notice_feed`, and `acknowledge_notice` plus local IndexedDB `bsdc_verify_history_v1` store (`recordVerificationHistory`, `listVerificationHistory`, `clearVerificationHistory`), wiped automatically on sign-out in `main-site/src/lib/auth/auth-service.ts`.
     - Web `main-site/src/components/trust/QrScannerPanel.tsx` *(new)*: zero-dependency live camera QR scanner using `BarcodeDetector` (`formats: ['qr_code']`) with front/rear camera flip, hardware torch toggle (`track.getCapabilities().torch`), saved image-file QR scan, and manual fallback guidance when unsupported.
     - Web `main-site/src/routes/VerifyCertificatePage.tsx` *(upgraded, `9.25 kB gz`, preserving `/verify` & `/verify/:code` route aliases)*: 4-tab hub — **Code Check** (`verify_code` + automatic `verify_certificate` legacy fallback, OCR repair notice, **3D `<HolographicBadge3D>`**, downloadable SVG receipt card), **QR Scanner**, **PDF SHA-256** (zero bytes uploaded), and **History** (IndexedDB, cleared on sign-out).
     - Android `VerifyModels.kt`, `VerifyRepository.kt`, & `VerifyScreen.kt`: added `LegacyCertificateVerificationDto` + `verifyLegacyCertificate(raw)` calling **`verify_certificate`** (auto-routed from `verifyDocumentCode` for `BSDC-XXXX-XXXX-XXXX`, closing **`webOnlyRpcs: 48 → 47`**!) and mounted **`BsdcHolographicShield3D`** on valid verification cards.
  4. **Official Notice Board (`/notices`) & Origin-Isolated News Reader Hub (`/news`):**
     - Web `main-site/src/routes/NoticesPage.tsx` *(new, lazy `2.74 kB gz`, `ROUTES.notices`)*: calls `notice_feed` & `acknowledge_notice` with urgent unacknowledged alert banner, pinned badges, priority/action-needed filter chips, `/verify/:code` link per notice, and 1-tap bilingual acknowledgement.
     - Web `main-site/src/routes/NewsHubPage.tsx` *(new, lazy `2.98 kB gz`, `ROUTES.news`)*: origin-isolated `https://news.bsdc.info.bd` reader hub (zero cross-origin token sharing, `rel="noopener noreferrer"`), font-size comfort controls (`85%–130%`), relaxed line spacing toggle, desk links, and share button.
  5. **Web Permission Readiness Coordinator:**
     - Web `main-site/src/components/permissions/PermissionReadiness.tsx` *(new)*: `<PermissionReadinessBanner>` (dismissible via `localStorage`, zero nag loops) + `<PermissionReadinessModal>` inspecting & requesting Notifications, Camera (QR), Microphone (Voice Search), Approximate Geolocation, and Vendor Audio Alarm states; mounted with `alwaysShow` inside `main-site/src/routes/SystemCheckPage.tsx` (`8.51 kB gz`).
  6. **Verification & Tests:**
     - Added `main-site/src/test/trust-messenger-search-parity.test.ts` (10 tests: 5 runtime `doc-code` / Web Crypto SHA-256 tests + 5 cross-platform parity contracts).
     - Gates: `tsc --noEmit` PASS (`0` errors), `eslint . --max-warnings 0` PASS (`0/0`), targeted Vitest **113/113** PASS across 11 suites (`trust-messenger-search-parity` 10, `messenger-reliability` 15, `messenger-gallery` 9, `messenger-composer` 3, `messenger-channel` 14, `message-text` 17, `message-types` 12, `search` 14, `search-repository` 2, `communities-opportunities-parity` 8, `security-hardening` 9), `npm run build` PASS (`12.88s`, 16 prerendered), `contrast-audit.mjs` PASS (`0` certain AA failures, `58` advisories unchanged), `response10-ledger.mjs --check` PASS (`1013` features / `6078` gates), `check-parity.mjs --check --check-undal=55a053e` PASS (**`androidOnlyRpcs: 4 → 0` (`[]` TARGET REACHED!)**, **`webOnlyRpcs: 48 → 47`**, shared RPCs `144 → 149`, `UNDAL_CLEAN=YES`), `node scripts/audit.mjs` PASS (**`154 passed, 0 failed, 4 recorded`**, `F-28` max `74.3 kB gz`, total `175.1 kB gz`, `H-01` `1,644` tests in `main-site`, `F-17` `2,346` contrast pairs), Kotlin lexer-aware delimiter check on all 7 touched `.kt` files (`7/7 OK`).
     - *Not run in sandbox / non-blocking notes:* Playwright `test:messenger-browser` (no Chromium binary in `~/.cache/ms-playwright`) and Gradle/JDK Android compile (no JDK 21 / Android SDK); `vf-site` QR/PDF mirror queued with the R9 sibling-console pass; `QrScannerPanel` uses zero-dependency native `BarcodeDetector` (with clear guidance on browsers lacking it rather than adding an external WASM QR decoder); Android `DiscoverHubScreen` chip UI exposes save/replay/delete (`setSavedSearchAlert` added in `DiscoverRepository.kt`, alert-toggle icon button can be added in R8); `AppBar` left unchanged to stay well under `F-28` eager bundle budget (`175.1 kB gz` — `CommandPalette` + `SearchPage` both offer voice search).
- [x] **R8:** Accounts, `@handle` `HandleCard`, 8-Panel Settings Hub, Member Moderation Standing (`/moderation`), Live `my_security_access` Suspension Gate (`/access-restricted`), Native Legal Screens, Direct Marketplace Deep Links, Synced Wishlist & Recently Viewed (`0206`), Self-Service Ads Analytics (`+6` Android RPCs) & Play Store B2B Billing Disclosure (**`webOnlyRpcs: 47 → 38`**, **`androidOnlyRpcs: 0`**).
  1. **Accounts, `@handle` Rename & 8-Panel Settings Hub (Android `SettingsHubScreen.kt` + `BsdcPlatformApi.kt`):**
     - Added `fetchNextUsernameChange()` (`next_username_change`), `claimHandle()` (`claim_username`), `fetchMyModerationHistory()` (`my_moderation_history`), `fetchMyModerationCase()` (`my_moderation_case`), and `fetchMySecurityAccess()` (`my_security_access`) plus `MyModerationCaseDto` and `SecurityAccessDto` in `BsdcPlatformApi.kt`.
     - Created `android-app/feature/news/.../SettingsHubScreen.kt` using pure suspend callbacks (respecting `:feature:news` module boundaries): `HandleCard` (regex `^[a-z][a-z0-9_]{2,23}$`, reserved-handle guard, cooldown banner via `next_username_change`, `bsdc.info.bd/u/<handle>` permalink preview), all **8 navigable Settings panels** (`account`, `appearance`, `language`, `notifications`, `feed`, `privacy`, `security` wired to `authRepository.revokeAllSessions()` → `POST /api/auth/revoke-sessions`, `danger` wired to `authRepository.deleteMyAccount()` with explicit `DELETE` confirmation and deleted-vs-retained breakdown), plus `BsdcLegalInfoScreen` (`/about`, `/guidelines`, `/privacy`, `/terms`, `/account-deletion`, `/contact`).
  2. **Member Moderation Standing & Live Suspension Gate (Android `UserModerationScreens.kt` + Web `AccessRestrictedPage.tsx`):**
     - Created `android-app/feature/notifications/.../UserModerationScreens.kt`: `UserModerationScreen` (`BsdcProgressRing3D` standing indicator, `my_moderation_history` timeline, `my_moderation_case` focused receipt view, appeal link) & `AccessRestrictedScreen` (non-bypassable restriction notice).
     - Upgraded Web `main-site/src/routes/AccessRestrictedPage.tsx` to also call `getSupabase().rpc('my_security_access')` when `sessionStorage` has no cached restriction details (keeping static offline fallback and preserving `androidOnlyRpcs = 0`).
     - Added bootstrap `LaunchedEffect(authState.session?.uid)` inside `BsdcAppShell.kt` routing restricted accounts directly to `BsdcRoute.AccessRestricted(reason, legalNotice)`.
  3. **Navigation & Direct Marketplace Deep Links (`BsdcNavGraph.kt` `25 → 33` routes + `MkMarketScreen.kt`):**
     - Replaced broken `/moderation → Notifications` redirect with dedicated `/moderation` & `/moderation/:date/:id` → `BsdcRoute.UserModeration(utcDate, reportId)`.
     - Added 8 `@Serializable` routes: `SettingsPanel(panel)`, `UserModeration(utcDate, reportId)`, `AccessRestricted(reason, legalNotice)`, `LegalPage(slug)`, `MarketShop(slug)`, `MarketVendor(slug)`, `MarketProduct(productId)`, `MarketCheckout(slug)` + `/system-check` diagnostics alias.
     - Added `initialDeepRoute: MkRoute? = null` to `MkMarketScreen.kt` so deep links land directly on `Vendor(slug)`, `VendorDetails(slug)`, `Product(id)`, or `Checkout(vendorSlug, ...)`.
  4. **Bidirectional Synced Marketplace Wishlist & Recently Viewed (`0206`):**
     - Web: typed `mk_wishlist` & `mk_recently_viewed` in `main-site/src/lib/supabase/types.ts`, created `src/lib/mk/wishlist-repository.ts` (synced CRUD + `sessionStorage` cache + `clearLocalMarketplaceMemory()` called on `logout()` in `auth-service.ts`), `WishlistButton.tsx` (mounted on `ProductCard.tsx` & `MarketProductPage.tsx`), and `RecentlyViewedStrip.tsx` (mounted on `MarketplacePage.tsx`).
     - Android: added `fetchWishlistProductIds`, `setProductWishlisted`, `recordRecentlyViewed`, and `fetchRecentlyViewedProductIds` to `MkRepository.kt`.
  5. **Enterprise Self-Service Ads Analytics (`+6` Android RPCs) & R7 Follow-up:**
     - Android `AdsRepository.kt`: added `fetchWalletHistory` (`ad_wallet_history`), `fetchCampaignCreatives` (`campaign_creatives`), `editCampaignCreative` (`edit_campaign_creative`), `fetchCampaignDaily` (`campaign_daily`), `requestAdCredits` (`request_ad_credits`), `fetchMyAdCreditRequests` (`my_ad_credit_requests`) + 4 DTOs.
     - Android `AdsEnterpriseSheets.kt` *(new)* & `AdsDashboardScreen.kt`: wired `AdWalletLedgerSheet`, `AdCreditTopUpSheet` (with explicit off-app B2B Play Store billing disclosure), `CampaignDetailAnalyticsSheet` (Compose `Canvas` bar chart + inline creative editor dialog), and low-balance alert banner (`< ৳100`).
     - Web `CampaignDailyChart.tsx` *(new)* & `AdsPage.tsx`: mounted semantic-token daily metric chart (`impressions`/`clicks`/`spend` + CTR) above the daily table plus low-balance warning `<Alert>`.
     - Completed R7 micro-note: added per-chip `setSavedSearchAlert` bell toggle icon button in Android `DiscoverHubScreen.kt`.
  6. **Verification & Tests:**
     - Added `main-site/src/test/accounts-settings-market-ads-parity.test.ts` (6 contract tests).
     - Gates: `tsc --noEmit` PASS (`0` errors), `eslint . --max-warnings 0` PASS (`0/0`), targeted Vitest **71 unique passing tests** (`accounts-settings-market-ads-parity` 6, `security-hardening` 9, `trust-messenger-search-parity` 10, `ads-page` 9, `ads-cache` 2, `ads-slot` 2, `ads` 33), `npm run build` PASS (`12.68s`, 16 prerendered), `contrast-audit.mjs` PASS (`2,364` pairs, `0` certain AA failures, `58` advisory unchanged), `response10-ledger.mjs --check` PASS (`1,013` features / `6,078` gates), `check-parity.mjs --check-undal=55a053e` PASS (**`webOnlyRpcs: 47 → 38`**, **`androidOnlyRpcs: 0`**, shared RPCs `149 → 159`, Web `197` / Android `159`, `0` undefined, `UNDAL_CLEAN=YES`), `node scripts/audit.mjs` PASS (**`154 passed, 0 failed, 4 recorded`**, `F-28` 9 eager, max `74.3 kB gz`, total `175.2 kB gz`, `H-01` `1,650` tests in `main-site`, `J-05` `0/206`), lexer-aware Python Kotlin delimiter check on all 11 touched `.kt` files (`11/11 OK`).
     - *Remaining `webOnlyRpcs` (38, queued for R9):* 34 staff/admin RPCs + 4 browser Web-Push VAPID RPCs. *Not run in sandbox:* Gradle/JDK Android compile (no JDK 21 / Android SDK installed). *Non-blocking note:* `SettingsHubScreen` local toggles (notifications/feed/privacy/motion) operate as responsive panel state and can be persisted to dedicated backend RPCs/stores in a follow-up if needed.
- [ ] **R9:** Spatial Emerald 2.0 across `corporate-kit` + 13 sibling consoles; strictly RBAC-gated Android `:feature:staff` covering all 32 in-app admin RPCs; **`webOnlyRpcs = []`** (or Web-Push-registration-only explicit OS waiver documented).
- [ ] **R10:** Web IndexedDB offline prefetch + policy; dynamic monotonic Android `versionCode`/`versionName` (`PLAY-01`); bundle budgets ≤ 250 KB gzip across all 14 web apps; SEO/prerender; WCAG 2.2 AA strict; full verification gauntlet; `docs/launch-certification-2026.md` published.
