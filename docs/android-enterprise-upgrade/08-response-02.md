# 08 — Response 02: Enterprise Foundation

## Objective

Make the Android codebase more testable, observable, and scalable without a big-bang rewrite. Establish one production-quality migration slice that later feature responses can repeat.

## In scope

- Typed repository/use-case boundaries and fake injection.
- A ViewModel + `StateFlow<BsdcUiState<…>>` migration pattern.
- Typed, privacy-safe `BsdcError` mapping and localized safe copy.
- Structured logging and a crash-reporting interface with an explicit privacy-safe default.
- A navigable System Diagnostics screen and copyable zero-token report.
- Manual-container DI boundaries and Hilt-ready migration posture.
- Executable module dependency rules.
- A tracked split plan for every current Android production source above 1,000 lines.
- TLR traceability for all active Response 02 inventory rows.

## Out of scope

- Visual redesign or broad migration of all existing screens to ViewModel.
- Enabling the Hilt plugin or replacing `BsdcAppContainer` in one step.
- Shipping a third-party crash SDK before consent, retention, and data-safety review.
- Marketplace/payment or backend RPC changes.
- Claiming live health for a service without a bounded, authenticated-safe probe and device evidence.

## Primary implementation files

- `android-app/core/model/src/main/kotlin/bd/info/bsdc/app/core/model/BsdcError.kt` — typed errors, results, UI states, and sanitized domain exception.
- `android-app/core/common/src/main/kotlin/bd/info/bsdc/app/core/common/BsdcErrorMapper.kt`, `BsdcObservability.kt`, and `BdSharedRules.kt` — status mapping, privacy allowlists, structured/crash boundaries, and shared Bangladesh input/money rules.
- `android-app/core/designsystem/src/main/kotlin/bd/info/bsdc/app/core/designsystem/PostMarkdownParse.kt`, `PostSyntaxHighlighter.kt`, and `PostMarkdownRenderer.kt` — shared Markdown grammar, syntax highlighting, and composables that remove feature-to-feature edges.
- `android-app/core/network/src/main/kotlin/bd/info/bsdc/app/core/network/SupabaseRestClient.kt` and `BsdcHttpClientFactory.kt` — typed HTTP status and removal of raw URL logging.
- `android-app/feature/news/src/main/kotlin/bd/info/bsdc/app/feature/news/SystemDiagnosticsContract.kt` — fakeable repository/use-case contract and zero-token report formatter.
- `android-app/feature/news/src/main/kotlin/bd/info/bsdc/app/feature/news/SystemDiagnosticsViewModel.kt` — constructor-injected `ViewModel` and `StateFlow` state owner.
- `android-app/feature/news/src/main/kotlin/bd/info/bsdc/app/feature/news/SystemCheckScreen.kt` — localized `/system-check` screen rendering typed `BsdcUiState`.
- `android-app/app/src/main/kotlin/bd/info/bsdc/app/diagnostics/AndroidSystemDiagnosticsRepository.kt` — local-only Android metadata, App Links summary, Room/outbox/sync/cache usage.
- `android-app/app/src/main/kotlin/bd/info/bsdc/app/di/BsdcAppContainer.kt` — retained manual composition root exposing interface-based diagnostics and observability dependencies.
- `android-app/scripts/verify-module-dependencies.mjs` and `verify-large-file-split-plan.mjs` — fast, executable architecture guards.
- `docs/android-enterprise-upgrade/12-large-file-split-plan.csv` and `13-module-boundaries.md` — tracked split/dependency plans.

## Acceptance criteria

- [ ] **R02-AC-01:** New repository and use-case boundaries accept production and fake implementations through constructor injection; the manual container remains the active fallback and Hilt migration stays incremental.
- [ ] **R02-AC-02:** The new System Diagnostics screen is owned by a ViewModel and `StateFlow<BsdcUiState<…>>`, with loading, content, empty, offline, error, unauthorized, restricted, retry, and BN/EN copy states.
- [ ] **R02-AC-03:** Failures map to stable typed `BsdcError` values and localized safe messages; raw exception text is not rendered in the migrated diagnostics and Settings error paths. The repository-wide legacy UI audit must be completed before claiming this criterion globally.
- [ ] **R02-AC-04:** Structured logs and the crash-report boundary receive only allowlisted identifiers; raw URLs, tokens, PII, request bodies, and exception text are not forwarded. Crash SDK delivery remains disabled until privacy review.
- [ ] **R02-AC-05:** The copyable diagnostics report contains zero tokens/API keys and only local non-secret metadata; report-format tests prove this.
- [ ] **R02-AC-06:** Module dependency rules are checked by CI and have negative tests for peer-feature, core-to-UI, Compose-in-data-core, and undeclared-project violations.
- [ ] **R02-AC-07:** Every current production Kotlin/Java source above 1,000 lines has a task, owner response, split strategy, and required-test list.
- [ ] **R02-AC-08:** Screen/feature inventories, execution backlog, response specification, and TLR record agree on active scope, tests, evidence, and open release gates.

## Implementation notes and current status

- `BsdcError`, `BsdcResult`, `BsdcUiState`, and `BsdcErrorMapper` establish shared primitives; cancellation is rethrown, HTTP status codes become typed categories, and arbitrary exception messages are not retained in those states.
- The diagnostics feature is a vertical slice: `SystemDiagnosticsRepository` → `LoadSystemDiagnosticsUseCase` → `SystemDiagnosticsViewModel` → `SystemCheckScreen`. Tests inject fake repositories; the Android implementation is app-owned.
- `/system-check` now opens the dedicated guest-safe diagnostics route. The report contains only app/build version, Android API/device class, boolean backend/Firebase status, verified App Link count, aggregate database/image-cache bytes, pending outbox count, sync availability, and explicit `not_checked` statuses. It never reads or exports auth/FCM tokens.
- This first diagnostics implementation is **local-only**. Remote Firebase Auth/Supabase/Realtime/upload/push health probes have not been added; the UI and report say so instead of reporting false success. The existing feature row `AND-0465` remains in progress.
- The manual application container remains the composition root. Existing Hilt aliases stay in the catalog, but no Hilt application plugin or generated graph has been enabled.
- The crash-report interface is sanitized and wired, but the production adapter intentionally sends no reports. Provider selection, consent, retention, and Play Data Safety review remain required.
- Raw OkHttp BASIC request logging was removed because request URLs can carry identifiers. The new structured logger is allowlisted and the Android adapter emits only already-sanitized fields.
- The diagnostics/settings surfaces use safe typed copy, and account deletion now crosses its legacy `Result` boundary with typed failure categories. A repository-wide scan still finds legacy exception-message call sites in other features; those migrations remain open and are not represented as complete by this response.
- The current split plan tracks **15** production sources above the 1,000-line threshold. Response 02 records tasks; it does not perform risky behavior-only splits of unrelated features.

## Tests and architecture checks

- `core:model`: `BsdcUiStateTest` for typed offline/unauthorized/restricted/error states.
- `core:common`: `BsdcErrorMapperTest` for HTTP, offline, cancellation, and message-free mapping; `BsdcObservabilityTest` for allowlisting, token/JWT/email/URL rejection, and crash boundary sanitation; `BdSharedRulesTest` for shared mobile/NID/transaction validation and Bengali taka formatting.
- `core:designsystem`: `PostMarkdownParseTest` covers the reusable Markdown grammar and GFM tables; `PostSyntaxHighlighterTest` covers language parity, aliases, token styling, and the large-snippet limit.
- `feature:news`: `SystemDiagnosticsContractTest` for fake repository injection, safe report redaction, and cancellation; `SystemDiagnosticsViewModelTest` for success/retry/failure state transitions; `BsdcErrorCopyTest` for Bengali/English safe copy.
- `app`: `DeepLinkNavigationPolicyTest` for the guest-safe `/system-check` destination.
- Node: `verify-module-dependencies.test.mjs`, `verify-large-file-split-plan.test.mjs`, and `verify-response-02-tlr.test.mjs`.
- Android CI runs the Response 02 Node validators before SDK provisioning and includes `:core:designsystem:testDebugUnitTest` in the debug module suite plus `:core:designsystem:testReleaseUnitTest` in the signed-release suite. Run `49608462469` on head `96073c1` passed Response 01–03 static/TLR, manifest/strong-skipping, SDK, and debug-configuration gates, then failed at `:core:designsystem:compileDebugKotlin` on `BsdcTheme.kt` because an `awaitDispose` import was unavailable and delegated `State<Float>` lacked a delegate extension. The local fix uses the producer-scope `awaitDispose` and `State.value`; a fresh CI run is pending. The earlier `PostSyntaxHighlighter` move and direct unit tests were included in the failed run. The API 35 instrumentation step was skipped, and neither unit tests nor lint completed.
- In this sandbox Java, Gradle, Android SDK, and the executable wrapper are unavailable, so local Android unit tests, lint, instrumentation, and emulator/device checks could not run.

## Large-file split policy

`12-large-file-split-plan.csv` records the exact current line count, task ID, future response, strategy, and required tests for every production source over 1,000 lines. `verify-large-file-split-plan.mjs` rescans `src/main` and fails if an oversized source is added without a task or a tracked source no longer meets the threshold. No split is considered complete until its task's tests and inventory/TLR rows are updated.

## Rollback

- Keep the existing `BsdcAppContainer` as a supported composition root; remove only the new diagnostics wiring if it regresses.
- Keep typed errors and sanitized telemetry even if the first ViewModel/screen migration is reverted.
- Never restore raw HTTP URL logging or raw exception-message rendering to fix a regression.
- Do not enable Hilt or a crash SDK as a rollback shortcut; those are separate, reviewed migrations.

## Evidence and remaining release gates

- Attach local Node test output, Android unit/lint reports, emulator/device matrix, and screenshots for `/system-check` when CI/device execution is available.
- Update `12-response-02-tlr.json` and `10-execution-backlog.json` with actual CI/device evidence; do not mark this response done while Android tests/lint, the global exception-copy audit, remote-probe scope, and required device evidence are open.
- Response 01 remains in progress. Android CI, force-stop/process-death, physical-device, signed-release, and live App Links/assetlinks evidence are still mandatory and must not be inferred from this response.
