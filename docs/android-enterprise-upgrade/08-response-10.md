# 08 — Response 10: Release Hardening & Store Launch

## Objective

Ship a signed, verified, staged Play Store release with rollback readiness.

## In scope

- Performance budgets
- Security review
- Play compliance
- AAB/APK verification
- Assetlinks verification
- Staged rollout
- Rollback runbook
- Release notes

## Out of scope

- New features
- Backend schema changes

## Primary files

- `android-app/app/build.gradle.kts`
- `android-app/app/proguard-rules.pro`
- `android-app/scripts/verify-release-apk.mjs`
- `.github/workflows/android.yml`
- `docs/play-store-compliance.md`
- `docs/release-readiness.md`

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

- Full unit test suite
- Lint debug/release
- Manifest invariants
- App Links device matrix
- Performance smoke tests
- Security checklist

## Acceptance criteria

- [ ] Signed AAB/APK verified
- [ ] Version code monotonic
- [ ] Assetlinks passes on device
- [ ] No P0/P1 defects open
- [ ] Rollback plan tested

## Rollback

Staged rollout halt and previous stable AAB promotion.

## Evidence to attach

- Test report summary
- Lint report
- Screenshots or screen recordings for changed screens
- Device matrix results
- Updated backlog status
