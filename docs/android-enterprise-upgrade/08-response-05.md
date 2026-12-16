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

## Acceptance criteria

- [ ] Offline sends queue and flush once
- [ ] No duplicate messages after reconnect
- [ ] Typing/presence degrades gracefully
- [ ] Conversation deep link opens exact thread
- [ ] No OOM on 3 GB device test

## Rollback

Keep polling fallback; realtime remains optional enhancement.

## Evidence to attach

- Test report summary
- Lint report
- Screenshots or screen recordings for changed screens
- Device matrix results
- Updated backlog status
