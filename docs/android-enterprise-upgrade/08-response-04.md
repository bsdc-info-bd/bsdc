# 08 — Response 04: Feed, Post Detail & Composer

## Objective

Make the core community loop fast, reliable, and delightful.

## In scope

- Feed ranking/pagination
- Post detail
- Comments and replies
- Reactions and polls
- Bookmarks/trash
- Composer drafts and media upload
- Edit post
- Markdown/code rendering

## Out of scope

- Messenger realtime
- Marketplace checkout
- Staff console

## Primary files

- `android-app/feature/feed/src/main/kotlin/bd/info/bsdc/app/feature/feed/*`
- `android-app/feature/compose/src/main/kotlin/bd/info/bsdc/app/feature/compose/*`
- `android-app/core/media/src/main/kotlin/bd/info/bsdc/app/core/media/*`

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

- Feed pagination tests
- Reaction/poll tests
- Comment payload tests
- Draft recovery tests
- Media upload retry tests
- Markdown parse tests

## Acceptance criteria

- [ ] Feed renders from Room offline
- [ ] New-post pill accurate
- [ ] Poll vote idempotent
- [ ] Draft survives process death
- [ ] Image upload retry works

## Rollback

Keep existing repositories; migrate screen state behind UiState incrementally.

## Evidence to attach

- Test report summary
- Lint report
- Screenshots or screen recordings for changed screens
- Device matrix results
- Updated backlog status
