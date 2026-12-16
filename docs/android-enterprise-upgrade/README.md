# BSDC Android Enterprise Upgrade — Plan and Execution Package

> **Status:** Responses 01–04 remain in progress. On head `4c450c0`, Android push run `49721419777` and PR run `49721425841` passed Response 01–04 validators, SDK setup, compilation, module unit tests, Android Lint, and debug/unsigned-release builds; KVM setup also completed. Both failed in the API 35 emulator instrumentation action, and hosted log retrieval returned EOF, so the precise failure is unknown. Push CI `49721419784`, PR CI `49721425896`, Database `49721425836`, and Deploy `49721425850` succeeded. Production browser smoke `49721425955` failed the `/playground` Lighthouse median (84, below the 85 floor). The prerenderer now preloads the route's direct static dependencies (up to 32 instead of truncating at 10); local five-sample Lighthouse passed at a median of 97 on bundled Chromium 153, but the hosted browser job must confirm because its Chrome/runner differs. The emulator script now explicitly changes to `android-app` and requests Gradle stack traces; fresh validation is pending. Physical-device/process-death, signed-release, live assetlinks, and the remaining Responses 04–10 acceptance gates remain open.
>
> **Pull request:** [#47](https://github.com/bsdc-info-bd/bsdc/pull/47) is a draft; it must not be merged until the full upgrade is implemented and every required check is green.
>
> **Branch:** `arena/abfb3cee-bsdc`
>
> **Scope:** `android-app/` (`bd.info.bsdc.app`) plus the minimum web/backend contracts required for verified App Links, parity, and release.
>
> **Rule for execution:** every response must be traceable, lifecycle-safe, and release-gated. Line count is never a substitute for verified behavior.

## How to read this package

| File | Purpose |
|---|---|
| `00-master-plan.md` | Executive plan, 10-response sequence, non-negotiables, release gates. |
| `01-platform-audit.md` | Deep audit of the full BSDC monorepo and Android app. |
| `02-android-current-state.md` | Android module/screen/test inventory and gap analysis. |
| `03-app-links-crash-diagnosis.md` | P0 diagnosis for “App Links crash and return to source”. |
| `04-target-architecture.md` | Enterprise target architecture for Android. |
| `05-design-system-ux.md` | Design-system, motion, accessibility, BN/EN UX rules. |
| `06-screen-inventory.csv` | Generated screen/route inventory from the current codebase. |
| `07-feature-parity-matrix.csv` | Generated AND-* feature parity backlog. |
| `08-response-01.md` … `08-response-10.md` | One executable specification per response. |
| `09-qa-release-gates.md` | QA, performance, security, and Play Store release gates. |
| `10-execution-backlog.json` | Machine-readable backlog with dependencies and acceptance IDs. |
| `11-response-01-tlr.json` | Response 01 TLR trace linking active screen, route, RPC, and feature IDs to source/tests/acceptance and release status. |
| `12-response-02-tlr.json` | Response 02 TLR trace for screen/feature criteria, lifecycle cases, architecture checks, and open release gates. |
| `14-response-03-tlr.json` | Response 03 TLR for the active accessibility/adaptive feature slices, policy tests, lifecycle scenarios, and still-open CI/device gates. |
| `12-large-file-split-plan.csv` | Tracked migration tasks for every current Android production source over 1,000 lines. |
| `13-module-boundaries.md` | Enforced Gradle dependency direction, shared-core extractions, and DI migration notes. |

## The 10 responses at a glance

| Response | Name | Primary outcome |
|---:|---|---|
| 01 | P0 App Links + Navigation Stability | Verified App Links, pending deep-link queue, no navigation before NavHost/auth gate. |
| 02 | Enterprise Foundation | DI boundaries, ViewModel/StateFlow patterns, error model, observability hooks, module hygiene. |
| 03 | Design System & UX Polish | Token-driven Material 3 system, motion, accessibility, BN/EN, adaptive layouts, screen states. |
| 04 | Feed, Post Detail & Composer | Fast feed, rich post detail, comments, reactions, polls, drafts, media upload reliability. |
| 05 | Messenger & Realtime | Offline outbox, realtime reconnect, typing/presence, search, media chat, reliability. |
| 06 | Discover, Search & Opportunities | Search, voice search, groups, events, jobs, gigs, projects, courses, profiles. |
| 07 | Verify, News, Notifications & Push | QR verification, notices, news reader, notification inbox, FCM channels, inline reply. |
| 08 | Marketplace, Vendor & Ads | Shop, cart, checkout, orders, vendor console, ads, maps, order alarm. |
| 09 | Settings, Staff, Badge & Account | Settings panels, security, staff console RBAC, verified badge, account lifecycle. |
| 10 | Release Hardening & Store Launch | Performance, security, Play compliance, AAB/APK verification, rollout and rollback. |

## Enterprise TLR rule used in this plan

**TLR = Traceability · Lifecycle · Release.**

- **Traceability:** every screen, route, RPC, and feature ID maps to a backlog item, test, and acceptance criterion.
- **Lifecycle:** auth gate, process death, rotation, offline/online, account switch, and background/foreground transitions are designed states, not accidents.
- **Release:** no response is “done” until unit tests, lint, manifest checks, App Links verification, and the relevant device matrix pass.

For Response 01, run `node android-app/scripts/verify-tlr-traceability.mjs` and `node --test android-app/scripts/verify-tlr-traceability.test.mjs`. For Response 02, run the module-boundary, split-plan, and Response 02 TLR test suites and their validator CLIs. For Response 03, run `node --test android-app/scripts/verify-response-03-tlr.test.mjs` and `node android-app/scripts/verify-response-03-tlr.mjs`. Android CI runs these static Node gates before provisioning Gradle/SDK, then runs Android unit tests, lint, and `:app:connectedDebugAndroidTest` on an API 35 emulator. These automated checks do not substitute for force-stop/process-death, signed App Link verification, diagnostics clipboard UI, the five-tab state matrix, or representative physical-device/tablet evidence.

## Important note on “15k lines per response”

This plan deliberately does **not** use raw line count as a quality gate. A 15,000-line response would be unreviewable and would hide risk. Each response below is sized by verified scope: files changed, screens upgraded, tests added, and release evidence produced. If a response needs more lines, it will be because the behavior requires it — not because a quota was padded.

## Execution order

1. Start with **Response 01** because App Links are currently broken for users.
2. Do not start visual polish until navigation, auth gating, and deep-link lifecycle are stable.
3. Keep `undal/` untouched; it is a separate isolated delivery platform.
4. Keep ImgBB-only media policy; no Cloudinary, no Supabase Storage blobs, no audio uploads.
5. Keep `/admin*` out of the public member shell; staff access is RBAC-gated inside `:feature:staff`.
