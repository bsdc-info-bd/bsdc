# 03 — P0 Diagnosis: Android App Links Crash and Return to Source

## 1. Symptom

Users report that BSDC App Links do not open the correct native screen. The app appears to crash and return to the source/browser instead of landing inside BSDC.

> **Diagnosis status:** The lifecycle, saved-state, guest-policy, explicit external-link, and host-isolation fixes described below are now implemented on the Response 01 branch. This file retains the original pre-fix evidence for traceability; Gradle/device and deployed-certificate verification remain open gates.

## 2. What is already correct

| Area | Current state |
|---|---|
| Manifest | `MainActivity` is exported, `singleTop`, with `autoVerify="true"` for `www.bsdc.info.bd`, `bsdc.info.bd`, `vf.main.bsdc.info.bd`, `vf.bsdc.info.bd`; custom `bsdc://` scheme is declared without `autoVerify`. |
| Router | `AppLinkUriRouter` classifies native hosts, VF hosts, news host, custom scheme, push payloads, external browser, admin web-only, and ignored unsafe links. |
| Tests | `AppLinkUriRouterTest` covers native/VF/news/admin/external/unsafe/custom-scheme/push/hostile-ID cases. |
| Assetlinks functions | `main-site/functions/.well-known/assetlinks.json.ts` and `vf-site/functions/.well-known/assetlinks.json.ts` serve Digital Asset Links statements when `ANDROID_CERT_FINGERPRINT` is configured. |
| CI | `android.yml` asserts manifest hosts, `autoVerify`, `bsdc://`, no cleartext, no background location, and no `RECORD_AUDIO`. |

## 3. Root cause ranking

### P0-1 — Navigation could run before the NavHost existed — code fix implemented

**Baseline evidence (before Response 01)**

- `BsdcAppShell` creates `navController` with `rememberNavController()`.
- A `LaunchedEffect(incomingDestination, destinationNonce)` runs before the auth-gate `when`.
- That effect calls `navController.popBackStack<BsdcRoute.TabRoot>()` and `navController.navigate(...)`.
- The auth-gate `when` returns early for `INITIALIZING`, `NEEDS_EMAIL_VERIFICATION`, `NEEDS_ONBOARDING`, `PROFILE_LOAD_FAILED`, and signed-out auth.
- In those states, the `NavHost` is not composed.

**Current status:** Implemented in Response 01. `MainActivity` queues a nonce-bearing destination, and `BsdcAppShell` consumes it only when the host has composed and `DeepLinkNavigationPolicy` allows the current auth state. `DeepLinkLifecycleContractTest` guards the ordering; Gradle/device verification remains pending.

**Impact**

A cold App Link open while auth is initializing, onboarding is required, email verification is required, profile loading failed, or the user is signed out can attempt navigation before a NavHost exists. That matches “crash and back to source”.

**Fix — implemented in Response 01**

1. `MainActivity` classifies inbound URI/push data into a nonce-bearing `PendingDeepLink`; malformed or incorrectly typed exported-intent extras are ignored safely.
2. `BsdcAppShell` waits for the NavHost readiness signal and `DeepLinkNavigationPolicy` before touching the `NavController`.
3. Only explicit public routes can switch signed-out visitors to guest browsing. Protected commerce/opportunity actions remain queued until an authenticated `READY` session; onboarding and email verification are not bypassed.
4. A user who elects to continue as a guest from profile-sync recovery is explicitly signed out and their user-scoped local data is cleared first.
5. Activity saved instance state persists the classified destination and nonce. Matching-nonce acknowledgement is one-shot; device process-death verification remains pending.

### P0-2 — Assetlinks fingerprint may be missing in production — deployment gate open

**Evidence**

- Both assetlinks Pages Functions read `ANDROID_CERT_FINGERPRINT` from environment.
- If unset or invalid, they serve `[]`.
- Android treats an empty statement list as “this site vouches for no app”.
- Response 01 adds a signed-release verifier for all four `autoVerify` origins; mocked Node coverage is green. The live assetlinks result and signing fingerprints are not available in this sandbox.

**Impact**

Even with a perfect Android router, Android cannot auto-verify App Links until the SHA-256 fingerprint of the installed signing certificate is configured on both Pages projects.

**Fix**

1. Build the signed release APK/AAB.
2. Extract the SHA-256 fingerprint from the release run summary or `keytool`.
3. Set `ANDROID_CERT_FINGERPRINT` on the `bsdc` Pages project and the `bsdc-vf` Pages project.
4. Redeploy both sites.
5. Verify the four manifest origins: `www.bsdc.info.bd`, `bsdc.info.bd`, `vf.main.bsdc.info.bd`, and `vf.bsdc.info.bd`. The news host is routed by the app but is not auto-verified until its production origin serves the association file. The signed-release verifier checks each `/.well-known/assetlinks.json` response for the package, relation, and APK fingerprint with redirects rejected and a bounded response body.
6. Verify on-device:
   - `adb shell pm verify-app-links --re-verify bd.info.bsdc.app`
   - `adb shell pm get-app-link-owners bd.info.bsdc.app`
   - `adb shell am start -a android.intent.action.VIEW -d <url> bd.info.bsdc.app`

### P0-3 — Some deep links lost detail — code fix implemented

**Baseline evidence (before Response 01)**

- `resolveNativePath` maps `/messages` and `/messages/<id>` to `MainTab.MESSAGES` only.
- `pendingMessengerTarget` existed in the shell but was not set from the deep-link resolver.

**Current status:** `/messages/<id>` now preserves one validated conversation ID and the messenger consumes it once. Verification host root links retain their query; legacy `/report?id=<uuid>` links are normalized to `/verify?report=<uuid>` to match the public VF site. Unit tests cover the new message and verification/report routes; Gradle execution remains pending.

**Impact**

A push or App Link for a conversation opens the inbox instead of the conversation.

**Fix**

`ResolvedDeepLink` carries the validated conversation ID and the verification route retains its code/report query. The shell transfers the conversation ID to the messenger after the root tab exists. Unknown routes intentionally fall back to guest-safe Home rather than being misrepresented as an Explore/Search match; the dedicated Not Found screen remains a future parity item.

### P0-4 — External browser destination is intentionally ignored — explicit action path implemented

**Evidence**

- `AppLinkUriRouter` returns `ExternalBrowser` for untrusted HTTPS hosts.
- `BsdcAppShell` handles `ExternalBrowser` as `Unit` for security reasons.
- The current explicit in-app action path uses `ExternalLinkHandler` with HTTPS-only validation, BSDC-tinted Custom Tabs, and a system-browser fallback. Arbitrary external URLs received through exported intents remain intentionally ignored.

**Impact**

If a BSDC link is misclassified as external, the app does nothing. If a user taps an external link inside the app, the caller must open a Custom Tab explicitly.

**Fix — implemented**

The explicit-action `ExternalLinkHandler` accepts only bounded, credential-free HTTPS URLs, opens them in BSDC-tinted Custom Tabs, and falls back to the system browser if Custom Tabs launch fails. Links from exported intents classified as arbitrary external origins are consumed without browser launch. No URL/token logging was added.

### P0-5 — Admin routing had two representations — convergence implemented

**Evidence**

- `AppLinkUriRouter.routeNativePath` returns `AdminWebOnly` for `/admin*`.
- `BsdcAppShell` maps `AdminWebOnly` to native `StaffConsole("overview")`.
- `resolveNativePath` also maps `/admin*` to `StaffConsole`.
- Response 01 preserves a staff-only `AdminWebOnly` classification at the URI boundary and routes it through the same `resolveAdminRoute` mapping used by native path resolution; the Staff Console performs live server-backed RBAC checks.

**Impact**

The behavior is currently safe because the staff console is RBAC-gated, but the dual representation is confusing and easy to break.

**Fix — implemented**

`LinkDestination.AdminWebOnly` is the URI-boundary staff-only classification; both it and native `/admin*` paths delegate to `resolveAdminRoute`, and `StaffConsoleScreen` rechecks live server authority/permissions. No public admin WebView is embedded. The old dual-routing baseline remains documented above for traceability.

### P0-6 — Pending destination process-death safety — code fix implemented

**Baseline evidence (before Response 01)**

- `MainActivity` stored `activeDestination` and `destinationNonce` only in mutable state.
- `BsdcAppShell` stored `lastHandledNonce` in `rememberSaveable`.
- The pending destination was not persisted across process death.

**Current status:** The Activity now serializes the classified destination kind/value and pending nonce into saved instance state. Restore reconstructs the pending event before navigation, and acknowledgement clears only the matching nonce so a stale completion cannot discard a newer link. `LinkDestinationCodecTest` and `DeepLinkLifecycleContractTest` cover the persistence contract; device process-death verification remains pending.

**Impact**

If Android kills the process after an App Link opens but before navigation completes, the destination can be lost.

**Fix**

Implemented with Activity saved instance state and nonce-checked one-shot consumption. A durable encrypted store is not needed for this transient navigation event; the runtime restore path and Android process-death behavior still need device validation.

## 4. Response 01 implementation checklist

- [x] Add `PendingDeepLink` model and saved-state queue with nonce-safe one-shot consumption.
- [x] Add `NavHostReady` state set only after the application shell can render its NavHost.
- [x] Gate deep-link consumption on NavHost readiness and auth state.
- [x] Preserve explicitly guest-allowed destinations for signed-out users.
- [x] Queue protected commerce/opportunity/staff destinations until authentication is ready.
- [x] Preserve conversation ID, verification query/report data, and market section in route resolution.
- [x] Unify admin/staff routing behind the native server-RBAC-gated console.
- [x] Add `ExternalLinkHandler` with HTTPS validation, Custom Tabs, and system-browser fallback.
- [x] Add unit/contract tests for pending queue, guest policy, protected routes, hostile inputs, and saved-state restore (execution pending).
- [ ] Add Compose UI tests for cold App Link open in signed-out, signed-in, onboarding, and email-verification states.
- [ ] Configure and verify `ANDROID_CERT_FINGERPRINT` on both `bsdc` and `bsdc-vf` Pages projects.
- [x] Add signed-release CI verification for all four deployed assetlinks origins and the APK fingerprint.
- [ ] Run adb App Links matrix on a physical device and an emulator.

## 5. App Links test matrix

| Case | Expected result |
|---|---|
| `https://www.bsdc.info.bd/p/<slug>` signed out | Opens post detail as guest. |
| `https://www.bsdc.info.bd/p/<slug>` signed in | Opens post detail. |
| `https://www.bsdc.info.bd/@<handle>` | Opens member profile. |
| `https://vf.main.bsdc.info.bd/?code=BSDC-CT-...` | Opens Verify tab with code prefilled. |
| `https://vf.bsdc.info.bd/report?id=<uuid>` | Normalizes to `/verify?report=<uuid>` and opens the public report verifier. |
| `https://news.bsdc.info.bd/<article>` | Opens isolated news reader only on the default HTTPS port. |
| BSDC/VF/news link with a non-default port | Rejected; a port-bound origin is not treated as a verified App Link. |
| Unknown BSDC path | Consumed into guest-safe Home, never misrouted into Explore/Search; a dedicated 404 screen remains future work. |
| `/projects/new` signed out | Waits for auth, then opens the project composer. |
| `bsdc://post/<slug>` | Opens post detail. |
| Push payload `kind=message&id=<uuid>` | Opens the conversation, not just the inbox. |
| Push payload `kind=post&id=<slug>` | Opens the post. |
| `https://www.bsdc.info.bd/admin/...` | Opens RBAC-gated staff console or 403; never a public web console. |
| `https://github.com/...` | Opens Custom Tab/browser only when explicitly requested. |
| `javascript:...`, `http://...`, credential-bearing URL, traversal path | Ignored safely. |
| Cold start during `INITIALIZING` | No crash; destination opens after auth resolves. |
| Cold start during onboarding | No crash; destination opens after onboarding or guest choice. |
| Process death after link open | Destination restored once. |

## 6. Acceptance criteria

Response 01 is done only when:

- no App Link case crashes the app;
- verified BSDC links open natively on a signed release build;
- assetlinks verification passes on device;
- guest and protected destinations behave correctly;
- hostile links are ignored;
- unit and UI tests cover the matrix above;
- CI manifest and assetlinks checks are green.

## 7. Response 01 implementation status — 2026-12-15

Implemented in the Android source and CI:

- `MainActivity` now creates a nonce-bearing `PendingDeepLink`, persists the classified destination and pending nonce in saved instance state, restores it before re-reading the launch intent, and acknowledges only the matching nonce.
- `BsdcAppShell` no longer routes on every `destinationNonce`. It waits for `NavHost` composition and uses `DeepLinkNavigationPolicy` to hold destinations during initialization, email verification, onboarding, profile recovery, and signed-out protected flows.
- Explicit guest routes can enter guest browsing after auth resolves to signed out. Admin and private destinations remain protected.
- `/messages/<id>` retains a validated conversation ID, and `MessengerRootScreen` consumes it once rather than reopening a stale thread from the last link.
- Admin paths now share `resolveAdminRoute`; the native Staff Console retains its live RBAC enforcement.
- External HTTPS links use a strict handler only for explicit in-app actions. Arbitrary external exported-intent destinations are still ignored.
- Each HTTPS host has a separate `autoVerify` filter. CI asserts one-host-per-filter.
- Release verification now checks HTTP 200, valid JSON, package ID, relation, and the signed APK SHA-256 against all four App Links origins. Node tests cover valid, missing, and failing association documents.
- Added pure tests for destination state-codec round trips, auth/NavHost lifecycle policy, message-ID routing, admin-panel convergence, and external URL validation.

### Remaining validation blockers

- Gradle unit tests and Android Lint could not run in this sandbox: Java, system Gradle, and the Android SDK are absent, and this checkout does not include Gradle wrapper scripts.
- No emulator or physical device is attached, so `adb pm verify-app-links` and cold/warm intent matrices remain pending.
- The release signing certificate and Cloudflare Pages runtime configuration are external. The new signed-release gate will fail until every host serves the package and expected SHA-256 fingerprint directly (without redirects).
- API 36 emulator instrumentation now exercises trusted cold-link Activity recreation and warm `singleTop` intent delivery, but the workflow has no result yet. Compose UI coverage, process-death/force-stop checks, `adb pm verify-app-links`, and representative physical-device matrices remain required; unit/contract coverage alone is not sufficient release evidence.
