# 08 — Response 05: Messenger & Realtime

## Objective

Make messaging reliable on flaky networks and low-RAM devices.

## In scope

- Inbox and conversation
- Realtime reconnect
- Presence/typing
- Outbox idempotency
- Search/pins/stars/reactions
- Image chat
- Swipe-to-reply
- Low-RAM safety

## Out of scope

- Voice notes (prohibited by ImgBB-only policy)
- Push channel redesign

## Primary files

- `android-app/feature/messenger/src/main/kotlin/bd/info/bsdc/app/feature/messenger/*`
- `android-app/core/database/src/main/kotlin/bd/info/bsdc/app/core/database/*`
- `android-app/core/sync/src/main/kotlin/bd/info/bsdc/app/core/sync/*`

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

- MessengerEngineTest
- Outbox idempotency tests
- Reconnect tests
- Search tests
- Room DAO tests

## Execution status — CI passed; behavioral acceptance pending

The Response 05 slice now has a durable Room outbox with stable client IDs, connected-network recovery, realtime envelope/presence parsing and generation-guarded reconnects, exact-thread push aliases, bounded image reads/cache policy, and focused unit/contract tests. The integrated PR head passes the required PR checks, including Android push and pull-request runs: Response 01–05 validators, module JVM unit tests, lint, debug and unsigned-release APK builds, and native manifest/map checks.

Android CI also completed the API 36 emulator `connectedDebugAndroidTest` step; the instrumented artifact could not be downloaded in this sandbox, so individual instrumentation results are not claimed here. Live `send_message_once`/Realtime verification, offline reconnect/process-death tests, exact-thread device navigation, and the 3 GB no-OOM run remain pending. The five criteria below therefore stay unchecked and `release_complete` remains false in `16-response-05-tlr.json`; signed release/Play AAB publication and production deployment remain skipped.

The inbox and conversation remain hosted by the existing Messages tab; this patch adds no new navigation route or screen-inventory entry. ImgBB remains the only remote media host, voice notes remain excluded, push-channel redesign remains out of scope, and polling fallback remains available when Realtime is unavailable.

## Acceptance criteria

- [ ] **R05-AC-01:** Offline sends queue and flush once.
- [ ] **R05-AC-02:** Reconnect creates no duplicate messages.
- [ ] **R05-AC-03:** Typing/presence degrades gracefully when Realtime is unavailable.
- [ ] **R05-AC-04:** A conversation deep link opens the exact thread, with malformed or conflicting destinations failing closed.
- [ ] **R05-AC-05:** A 3 GB device test completes without OOM.

## Rollback

Keep polling fallback; realtime remains optional enhancement.

## Evidence to attach

- Test report summary
- Lint report
- Screenshots or screen recordings for changed screens
- Device matrix results
- Updated backlog status
