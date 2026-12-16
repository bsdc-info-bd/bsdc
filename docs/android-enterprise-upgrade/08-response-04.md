# 08 — Response 04: Feed, Post Detail & Composer

## Objective

Make the core community loop fast, reliable, and delightful.

## In scope

- Feed ranking/pagination and Room-backed offline cache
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
- `android-app/core/database/src/main/kotlin/bd/info/bsdc/app/core/database/*`
- `android-app/core/media/src/main/kotlin/bd/info/bsdc/app/core/media/*`
- `supabase/migrations/0212_bsdc_poll_vote_upsert.sql`

## Implementation steps

1. Read the current implementation and existing tests for the touched modules.
2. Add or update interfaces and UiState models before changing composables.
3. Implement behavior behind the existing public screen APIs where possible.
4. Add BN and EN strings for every new user-facing message.
5. Add loading, empty, error, offline, and unauthorized states.
6. Add or update unit tests for business rules and state transitions.
7. Add or update Compose UI/contract tests for navigation and back behavior.
8. Run module tests, lint, manifest checks, and emulator instrumentation.
9. Update `06-screen-inventory.csv`, `07-feature-parity-matrix.csv`, and `10-execution-backlog.json`.

## Current implementation slice — 2026-12-15

Response 04 is **in progress**; source and test changes are not acceptance evidence until they pass on the pushed PR head.

- Room is now schema version 5. Migration 4→5 adds nullable `draftOptionsJson` without replacing existing draft rows. The composer maps visibility, channel (including whether it was explicitly touched), cover, sensitivity, comment policy, tags, poll choices, and completed media through the local draft codec.
- The draft autosave observes the whole draft value. Selected upload sources are copied into app-private `noBackupFilesDir` storage, synced before the Room row is written, and the upload starts only after that durable URI is saved. A process-restored in-flight/failed attachment becomes a localized retryable failure; deleting a draft, removing a staged image, completing an upload, or signing out removes its private staged bytes.
- Feed new-post counts parse strictly and retain the last verified count after an unavailable or invalid RPC response. The count poll repeats every 25 seconds while the feed is active.
- Poll ballot retries now use one `INSERT … ON CONFLICT … DO UPDATE` in the new Supabase migration. The vote-count trigger changes totals only when the selected option changes.
- Focused unit/contract tests and API 35 instrumentation are authored, including a reconstructed-v4 schema test that inserts a draft under the v5 schema, removes only `draftOptionsJson`, sets `user_version=4`, and verifies Room's real 4→5 migration preserves the row. These tests have **not yet been run** against this worktree. The poll migration has **not been confirmed deployed**. Real backend upload/retry and physical process-death checks remain open.

On head `4c450c0`, Android runs `49721419777` (push) and `49721425841` (PR) passed Response 04 validators, module unit tests, Android Lint, compilation, and debug/unsigned-release builds; KVM setup completed, but the API 35 emulator instrumentation action failed. Hosted log retrieval returned EOF, leaving the cause unknown. The emulator script now explicitly changes into `android-app` and requests Gradle stack traces; a fresh run is required. Do not infer that migration instrumentation or physical process-death recovery passed. The migration test remains unrun locally, and live upload/retry, backend deployment, and external release gates remain open.

## Acceptance criteria

- [ ] **R04-AC-01:** Feed reads the Room snapshot when network refresh fails and does not discard cached rows while appending pages.
- [ ] **R04-AC-02:** The new-post indicator displays only a validated count and preserves the last verified value on RPC failure; a later success replaces it.
- [ ] **R04-AC-03:** Repeating the same poll vote is safe and keeps vote totals stable; changing options moves one ballot and updates both totals once.
- [ ] **R04-AC-04:** A local composer draft restores all editable fields and poll choices after database close/reopen, while Room migration preserves pre-v5 draft rows.
- [ ] **R04-AC-05:** A selected image remains available for retry after upload failure or app-process death, without depending on a temporary picker URI grant; private staged files are removed after completion/removal/sign-out.

## Tests and required evidence

- `FeedNewPostCountTest` and `FeedPagingContractTest` cover strict response parsing, repeated polling, error retention, and the Room offline fallback contract.
- `PollVoteIdempotencyContractTest` checks the SQL upsert/trigger contract. A deployed-database retry/count check is still required.
- `ComposerDraftPersistenceTest` covers draft-option round-trip, legacy defaults, corrupt option metadata, whole-draft autosave wiring, and migration registration.
- `ComposerUploadRetryContractTest` checks durable staging-before-upload and the same-file retry path.
- `ComposerDraftRecoveryInstrumentedTest` closes/reopens Room and verifies the options payload and staged file URI remain readable. This is a database/file reopen test, **not yet a demonstrated forced process kill on a physical device**.
- Required next evidence: fresh Android CI unit tests/lint/build; emulator instrumentation; a migration test against an actual v4 database; deployed SQL migration and repeated-vote verification; offline airplane-mode feed check; forced process-death draft/upload retry; representative phone/tablet/device screenshots and accessibility checks.

## Rollback

Keep existing repositories and the prior draft columns. Revert the Room schema bump only with a forward migration or a verified backup plan; do not use destructive migration to roll back member drafts. Reverting the poll SQL requires a compatible backend rollout before removing the client-side retry behavior.

## Evidence to attach

- Passing Android CI run for the exact PR head, including emulator instrumentation results
- SQL migration deployment/retry/count evidence
- Room v4→v5 migration and process-death recovery evidence
- Offline feed and image retry device checks
- Screenshots or recordings for changed screens and the accessibility/device matrix
- Updated backlog and traceability ledger
