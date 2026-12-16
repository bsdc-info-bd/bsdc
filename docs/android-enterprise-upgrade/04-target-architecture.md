# 04 — Target Architecture

## 1. Architectural style

BSDC Android should evolve toward a modular clean architecture while preserving the current multi-module layout.

```text
Presentation (Compose + ViewModel/StateFlow)
        |
Domain (use cases, policies, UiState, errors)
        |
Data (repositories, Room, Ktor, Firebase, WorkManager)
        |
Core (model, common, network, auth, media, database, sync, push, designsystem)
```

The current app already has the module boundaries. The upgrade should make the boundaries stricter:

- composables depend on `UiState` and callbacks, not DTOs;
- ViewModels or screen state holders own loading, error, retry, and offline state;
- repositories expose domain models and `Flow`/`Result` types;
- Room entities stay in `:core:database` and are mapped at the repository boundary;
- network DTOs stay in `:core:network` or feature data packages;
- navigation routes stay type-safe and feature-owned.

## 2. Dependency injection

Current state: manual `BsdcAppContainer`. Response 02 keeps it as the composition root and adds a feature-owned diagnostics repository interface, app-owned Android implementation, fake-backed tests, and explicit ViewModel factory; Hilt is not enabled yet.

Target state:

1. Keep `BsdcAppContainer` as the composition root during migration.
2. Introduce repository and use-case interfaces for every feature.
3. Add constructor injection everywhere; remove direct `Context` use from composables except for resources, intents, and platform services.
4. Add fake repositories for tests.
5. Migrate to Hilt incrementally:
   - `@HiltAndroidApp` on `BsdcApplication`;
   - `@AndroidEntryPoint` on `MainActivity`;
   - `@Module`/`@Provides` for network, database, auth, media, and repositories;
   - Hilt Navigation Compose for feature ViewModels.
6. Do not big-bang rewrite DI. Each feature migrates when its ViewModel and tests are ready.

## 3. Navigation

Target navigation rules:

- One `NavHost` in the app shell.
- Feature-owned nested graphs where useful: feed, messenger, discover, market, settings, staff.
- Type-safe routes with `@Serializable`.
- Deep links resolve into `ResolvedDeepLink` with explicit fields:
  - `allowGuest`;
  - `tab`;
  - `discoverSection`;
  - `stack`;
  - `messengerConversationId`;
  - `verifyCode`;
  - `marketSection`;
  - `newsUrl`;
  - `pendingAuthAction`.
- Pending deep links are queued until NavHost and auth gates are ready.
- Back navigation is centralized through `safeNavigateBack` and tested by `BackNavigationContractTest`.

## 4. State and errors

Every screen should have:

- `Loading` state with skeleton or shimmer;
- `Content` state;
- `Empty` state;
- `Error` state with retry;
- `Offline` state with cached content where available;
- `Unauthorized` state with sign-in action;
- `Restricted` state for suspended or RBAC-denied accounts.

Errors should be typed:

```kotlin
sealed interface BsdcError {
    data object Offline : BsdcError
    data object Unauthorized : BsdcError
    data object Forbidden : BsdcError
    data object NotFound : BsdcError
    data object Validation : BsdcError
    data object Conflict : BsdcError
    data object RateLimited : BsdcError
    data object Configuration : BsdcError
    data class Server(val statusCode: Int? = null) : BsdcError
    data object Unknown : BsdcError
}
```

Repositories/use cases map HTTP, Firebase, Room, cancellation, and parsing failures into typed `BsdcResult`/`BsdcUiState` states. Error values do not retain exception messages or stack traces. Composables select localized Bangla/English copy from stable error codes and never render raw exception text. Response 02 introduces the model and migrates the diagnostics and selected Settings paths; remaining legacy screens are a staged migration, not yet globally audited.

## 5. Offline-first data

Target offline behavior:

- Feed renders from Room on cold launch and while offline.
- Post detail caches Markdown, polls, and top comments.
- Messenger caches inbox and recent messages per thread.
- Outbox queues sends, edits, reactions, and retries with deterministic `client_id` UUIDs.
- Drafts auto-save and recover after process death.
- Bookmarks and verification history are available offline.
- Cache TTL pruning keeps SQLite compact.
- Account switch wipes user-scoped tables, DataStore keys, Coil memory where appropriate, and ViewModel state.

## 6. Security

Target security controls:

- No service-role keys or server secrets in the app.
- Firebase ID tokens are refreshed through the claims bootstrap manager.
- Supabase calls use the publishable/anon key plus Firebase JWT.
- App Links and push payloads are validated before navigation.
- Admin/staff routes are server-RBAC gated.
- Biometric app lock for sensitive areas.
- Encrypted preferences for tokens and sensitive settings.
- Network security config denies cleartext.
- R8/ProGuard keeps Room, serialization, Compose routes, Firebase, and staff code intact.
- Release APK/AAB verification checks signature, version code, manifest, and assetlinks.

## 7. Observability

Current state: no crash-reporting SDK is configured. Response 02 adds structured log/crash-report interfaces and a strict attribute allowlist; Logcat receives only sanitized structured events, raw OkHttp URL logging is removed, and the default crash adapter remains disabled pending provider/privacy review.

Target state:

- Add a privacy-respecting crash reporter (Firebase Crashlytics or equivalent) behind a repository interface.
- Add structured logging with levels: debug, info, warning, error.
- Add breadcrumbs for navigation, auth gate, sync, push, media upload, and checkout.
- Add a System Diagnostics screen that reports:
  - app version and version code;
  - Android version and device class;
  - Supabase configuration status without secrets;
  - Firebase initialization status;
  - App Links verification status;
  - push token registration status;
  - Room/Coil storage usage;
  - last sync and outbox counts;
  - copyable diagnostics report with zero tokens.
- Add performance marks for cold start, first feed frame, image load, messenger open, and checkout.

## 8. Module dependency rules

- `:app` depends on all feature and core modules.
- Feature modules depend on `:core:model`, `:core:common`, `:core:designsystem`, and specific core modules they need.
- Feature modules must not depend on each other.
- `:core:designsystem` must not depend on repositories or network.
- `:core:database` must not depend on UI.
- `:core:network` must not depend on Compose.
- `:core:push` must not depend on feature screens; it emits destinations and events.
- `:feature:staff` must be reachable only through RBAC-gated navigation.
- Shared Bangladesh input/money rules belong in `:core:common`; reusable Markdown grammar/rendering belongs in `:core:designsystem`, not peer features.
- Response 02 adds `scripts/verify-module-dependencies.mjs` and negative fixture tests; detailed rules live in `13-module-boundaries.md`.

## 9. File-size and complexity rules

- New composable files should stay under 600 lines unless they are generated or data-heavy.
- Existing files over 1,000 lines should be split by feature in Responses 02–09.
- Repositories over 1,000 lines should be split by aggregate: feed, comments, reactions, bookmarks, trash.
- Screens should delegate to smaller section composables.
- Business rules belong in domain/use-case classes, not in composables.

## 10. Migration strategy

1. Response 01: navigation and deep-link lifecycle.
2. Response 02: interfaces, ViewModels, errors, observability, DI boundaries.
3. Response 03: design system and screen-state consistency.
4. Responses 04–09: feature-by-feature migration using the new patterns.
5. Response 10: release hardening and store launch.

This sequence avoids a risky big-bang rewrite while still reaching enterprise structure.

Response 02 has delivered the shared error/result/UI-state primitives, a fakeable System Diagnostics repository/use-case/ViewModel flow, the local-only `/system-check` screen, privacy-filtered structured logging, a disabled-by-default crash-report seam, and executable module/file-size checks. The diagnostics screen deliberately does not claim live backend/push health; remote probes and the global legacy raw-exception UI audit remain open follow-up work. See `08-response-02.md`, `12-response-02-tlr.json`, `12-large-file-split-plan.csv`, and `13-module-boundaries.md` for current evidence and blockers.
