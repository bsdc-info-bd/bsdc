# 08 — Response 07: Verify, News, Notifications & Push

## Objective

Make trust verification and notifications production-grade.

## In scope

- QR scanner
- Code verification
- PDF SHA-256
- Notice board
- News reader isolation
- Notification inbox
- FCM channels
- Inline reply
- Order alarm

## Out of scope

- Web Push worker redesign
- New verification RPCs

## Primary files

- `android-app/feature/verify/src/main/kotlin/bd/info/bsdc/app/feature/verify/*`
- `android-app/feature/news/src/main/kotlin/bd/info/bsdc/app/feature/news/*`
- `android-app/feature/notifications/src/main/kotlin/bd/info/bsdc/app/feature/notifications/*`
- `android-app/core/push/src/main/kotlin/bd/info/bsdc/app/core/push/*`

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

- VerificationInputEngineTest
- PdfSha256VerifierTest
- NewsWebSecurityEngineTest
- NotificationsFilterEngineTest
- Push router tests

## Acceptance criteria

- [ ] QR scan works with torch and low light
- [ ] Checksum rejects invalid codes offline
- [ ] News WebView cannot navigate off-host
- [ ] Push tap opens exact destination
- [ ] Inline reply works from lock screen

## Rollback

Keep web verification portal as fallback; native verify remains additive.

## Evidence to attach

- Test report summary
- Lint report
- Screenshots or screen recordings for changed screens
- Device matrix results
- Updated backlog status
