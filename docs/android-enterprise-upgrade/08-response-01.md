# 08 — Response 01: P0 App Links + Navigation Stability

## Objective

Fix the reported App Links crash and make every verified link land on the correct native screen.

## In scope

- Pending deep-link queue
- NavHost-ready gate
- Auth-aware routing
- Guest allowlist
- Conversation/verify/market detail preservation
- Admin/staff routing unification
- External link handler
- Assetlinks production verification
- Router/shell/UI tests

## Out of scope

- Visual redesign
- Feature polish
- Backend RPC changes except assetlinks env verification

## Primary files

- `android-app/app/src/main/kotlin/bd/info/bsdc/app/MainActivity.kt`
- `android-app/app/src/main/kotlin/bd/info/bsdc/app/ui/BsdcAppShell.kt`
- `android-app/app/src/main/kotlin/bd/info/bsdc/app/ui/BsdcNavGraph.kt`
- `android-app/app/src/main/kotlin/bd/info/bsdc/app/ui/DeepLinkNavigationPolicy.kt`
- `android-app/app/src/main/kotlin/bd/info/bsdc/app/ExternalLinkHandler.kt`
- `android-app/core/common/src/main/java/bd/info/bsdc/app/core/common/AppLinkUriRouter.java`
- `android-app/core/model/src/main/kotlin/bd/info/bsdc/app/core/model/BsdcModels.kt`
- `android-app/core/model/src/main/kotlin/bd/info/bsdc/app/core/model/LinkDestinationCodec.kt`
- `android-app/feature/messenger/src/main/kotlin/bd/info/bsdc/app/feature/messenger/MessengerScreens.kt`
- `android-app/feature/discover/src/main/kotlin/bd/info/bsdc/app/feature/discover/MemberProfileScreen.kt` — distinguishes maximum-length usernames from `@UID` profile permalinks.
- `android-app/scripts/verify-release-apk.mjs`
- `android-app/app/src/main/AndroidManifest.xml`
- `.github/workflows/android.yml` — now includes API 36 emulator instrumentation and test-result artifact upload.
- `android-app/app/src/androidTest/kotlin/bd/info/bsdc/app/DeepLinkActivityLifecycleInstrumentedTest.kt` — cold trusted link across Activity recreation and warm `singleTop` intent delivery.
- `android-app/app/build.gradle.kts` and `android-app/gradle/libs.versions.toml` — AndroidX test runner/core dependencies.
- `android-app/feature/news/src/main/java/bd/info/bsdc/app/feature/news/NewsWebSecurityEngine.java` — default-port allowlist for the isolated News WebView.
- `android-app/feature/compose/src/main/kotlin/bd/info/bsdc/app/feature/compose/ComposeModels.kt` — project-creation deep-link mode.
- `android-app/feature/onboarding/src/main/kotlin/bd/info/bsdc/app/feature/onboarding/AuthScreens.kt` and `android-app/feature/onboarding/src/main/kotlin/bd/info/bsdc/app/feature/onboarding/OnboardingWizardScreen.kt` — auth-gate account-switch actions use the shell's FCM-revoke and local-data cleanup path.
- `android-app/core/auth/src/main/kotlin/bd/info/bsdc/app/core/auth/AuthRepository.kt` — Firebase UID changes clear the previous session/profile before new-account hydration.
- `main-site/functions/.well-known/assetlinks.json.ts` and `vf-site/functions/.well-known/assetlinks.json.ts` — inspected; no code change needed because runtime environment controls the fingerprint.

## Implementation steps

1. Read the current implementation and existing tests for the touched modules.
2. Add or update interfaces and UiState models before changing composables.
3. Implement behavior behind the existing public screen APIs where possible.
4. Add BN and EN strings for every new user-facing message.
5. Add loading, empty, error, offline, and unauthorized states.
6. Add or update unit tests for business rules and state transitions.
7. Add or update Compose UI/contract tests for navigation and back behavior.
8. Run module tests, lint, and manifest checks.
9. Update `06-screen-inventory.csv`, `07-feature-parity-matrix.csv`, and `10-execution-backlog.json`.

## Tests

- Existing `AppLinkUriRouterTest`, `AppRoutingContractTest`, and `BackNavigationContractTest`.
- Added `LinkDestinationCodecTest` for process-state round trips and `ProfileTargetTest` for maximum-length handle versus `@UID` lookup.
- Added `DeepLinkNavigationPolicyTest` for NavHost readiness, auth gates, guest allowlist, one-time dismissible protected-link prompts (without consuming queued routes), message IDs, cart/checkout/order account gates, `/search`, `/notices`, `/news`, bare `/handle` and `/@handle`, `/u/{uid}`, max-length handle versus `@UID` lookup, `/verified/analytics`, project-creation routing, strict nested-detail fallback, safe UTF-8 percent-decoding for Bangla routes, encoded-delimiter/dot-segment/Unicode-space rejection, legacy `/shop/:slug` landing parity, unknown-route fallback, and separation of canonical staff `/moderation` from user `/u/moderation`.
- Expanded `AppLinkUriRouterTest`, `NewsWebSecurityEngineTest`, and `CreateHubRouteTest` for legacy VF report links, non-default ports, project-creation links, and push-ID query/fragment/percent-delimiter and Unicode-space rejection while preserving Bangla IDs.
- Added `DeepLinkLifecycleContractTest` to protect the shell readiness gate, Activity saved-state/nonce behavior, safe typed-extras handling for exported intents, foreground-resume badge/push-registration reconciliation for READY accounts, immediate account-identity clearing before hydration, and shared account-switch push/data cleanup ordering.
- Added `BsdcPlatformApiContractTest` coverage for authenticated `my_role()` responses and malformed-response fail-closed behavior; added `StaffAuthorityContractTest` coverage for authenticated `my_permissions()` and missing-auth denial.
- Added `11-response-01-tlr.json` plus a Node validator and 8/8 Node tests to enforce active screen/feature/route/RPC mappings, all markdown acceptance IDs, required lifecycle scenarios, existing source/test references, and fail-closed release/backlog status.
- Added `ExternalLinkHandlerTest` for HTTPS-only, no credentials/control characters, and size limits.
- Added Node tests for signed-release App Links verification (`android-app/scripts/verify-release-apk.test.mjs`), including every manifest host, fingerprint matching, redirect refusal, fail-closed behavior, and bounded streaming response bodies.
- Added default-port-only enforcement for BSDC/VF/news App Links and the isolated News WebView.
- Normalized legacy VF `/report?id=<uuid>` deep links to the verification hub’s supported `report=<uuid>` query.
- Routed protected `/projects/new` links to the Project composer after sign-in; the recovery screen’s “continue as guest” action revokes the account’s FCM registration, signs out, and clears user-scoped local data before guest browsing.
- Reviewed fallback parity: unsupported multi-segment routes safely land on Home instead of masquerading as Explore/Search, while unclaimed single-segment paths preserve the website’s public member-handle route; a dedicated localized Not Found screen remains explicitly out of scope for Response 01.
- Added API 36 emulator instrumentation for trusted cold-link Activity recreation and warm `singleTop` delivery. On head `4c450c0`, Android runs `49721419777` (push) and `49721425841` (PR) passed static/TLR, setup, compilation, module unit tests, Android Lint, and debug/unsigned-release builds; KVM setup completed, but the emulator instrumentation action failed. Hosted logs returned EOF, so the exact failure is unknown. The action script now explicitly changes into `android-app` before running Gradle and requests stack traces; a fresh run is pending. Process-death, adb App Links verification, and physical-device evidence remain pending.

## Execution status — implementation in progress

The Android CI workflow has run on the active branch. Runs `49611681230` (push) and `49611699647` (PR) on head `dcb2ae8` passed the release-verifier/Response 01 TLR, Response 02/03 Node/TLR gates, SDK provisioning, manifest invariants, Compose strong-skipping checks, debug configuration, compilation, all module unit tests, Android Lint, and debug/unsigned-release builds. Both failed before the API 35 instrumentation script because the emulator timed out during boot; no lifecycle instrumentation executed. Later runs `49622667273` (push) and `49622685253` (PR) on head `0223793` passed the same Gradle build/test gates but failed in the explicit KVM setup step, also before instrumentation; the exact shell subcommand could not be retrieved because the hosted log download returned EOF. The workflow now uses the CI-optimized Google ATD system image with four cores, 4 GiB RAM, and a 900-second boot timeout. On head `4c450c0`, push run `49721419777` and PR run `49721425841` passed module unit tests, Android Lint, and debug/unsigned-release builds; KVM setup completed, but the API 36 emulator instrumentation action failed. Hosted log retrieval returned EOF, so the exact failure is unknown. The current workflow change makes the emulator action `cd android-app` before running Gradle and requests stack traces; a fresh CI run is pending. The Node release-verifier suite passes **9/9** and the TLR validator suite passes **8/8**; the TLR maps all 3 Response 01 screens, 22 active feature rows, 12 route IDs, 2 RBAC RPCs, and 7 required lifecycle scenarios. Local checks confirm all four HTTPS App Link hosts are isolated in separate `autoVerify` filters, the Android workflow YAML and backlog/TLR JSON files parse, `git diff --check` is clean, and inventories retain their 39-screen/534-feature counts. The Android code rejects non-default ports for claimed BSDC origins, unsafe encoded/dot/Unicode-space route segments, and malformed exported-intent extras; Firebase UID changes clear the prior session/profile before hydration, and account-switch and revoke-all-sessions actions share push revocation and account-data cleanup. Force-stop/process-death/background verification on physical devices, account-switch device evidence, Compose UI/visual evidence, and live signed-release/assetlinks verification remain pending. Do not mark Response 01 complete until those gates pass.

## Acceptance criteria

- [ ] **R01-AC-01:** No crash on cold/warm App Link delivery across initializing, signed-out, onboarding, verification, recovery, and ready auth gates.
- [ ] **R01-AC-02:** Each claimed HTTPS/custom-scheme route resolves to its documented native destination on a signed release build.
- [ ] **R01-AC-03:** Signed-out visitors consume only explicitly guest-safe destinations.
- [ ] **R01-AC-04:** Protected destinations remain pending until the auth gate can safely consume them; dismissed prompts do not discard the pending link.
- [ ] **R01-AC-05:** Hostile/ambiguous links are ignored, and arbitrary external links require an explicit in-app user action.
- [ ] **R01-AC-06:** Latest-wins pending-link state survives recreation/process death; stale acknowledgements cannot clear a newer link; identity switches hide the previous profile before hydration and revoke push/clear account-scoped data before sign-out; returning to foreground re-syncs badges and push registration for READY accounts.
- [ ] **R01-AC-07:** Staff/admin routes fail closed behind authenticated `my_role()` and permission checks.
- [ ] **R01-AC-08:** Deployed `assetlinks.json` on all four origins matches the actual release/Play signing certificate and verifies on-device.
- [ ] **R01-AC-09:** Every in-scope screen, route, RPC, and active feature ID has a backlog, test, and acceptance trace in `11-response-01-tlr.json`.

## Rollback

If navigation changes regress, revert the queue/shell integration while keeping App Link host isolation, URI validation, and the release association checks. Never restore navigation calls before NavHost readiness.

## Evidence to attach

- Test report summary
- Lint report
- Screenshots or screen recordings for changed screens
- Device matrix results
- Updated backlog status
