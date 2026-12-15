# 08 — Response 09: Settings, Staff, Badge & Account

## Objective

Complete account lifecycle, settings, staff RBAC, and verified badge flows.

## In scope

- Settings panels
- Security/biometric lock
- Privacy/data controls
- Staff console RBAC
- Moderation standing
- Verified badge offer/apply/status/history
- Sign-out everywhere
- Account deletion

## Out of scope

- Corporate web consoles
- New staff RPCs

## Primary files

- `android-app/feature/news/src/main/kotlin/bd/info/bsdc/app/feature/news/SettingsHubScreen.kt`
- `android-app/feature/staff/src/main/kotlin/bd/info/bsdc/app/feature/staff/*`
- `android-app/feature/badge/src/main/kotlin/bd/info/bsdc/app/feature/badge/*`
- `android-app/core/auth/src/main/kotlin/bd/info/bsdc/app/core/auth/*`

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

- BadgePolicyTest
- Staff RBAC tests
- Auth validator tests
- Session wipe tests
- Settings preference tests

## Acceptance criteria

- [ ] Staff console hidden from non-staff
- [ ] Demoted staff lose access immediately
- [ ] Badge renewal/apply states correct
- [ ] Sign-out everywhere revokes devices
- [ ] Account deletion is explicit and confirmed

## Rollback

Keep staff console read-only fallback if a panel fails; never fail open.

## Evidence to attach

- Test report summary
- Lint report
- Screenshots or screen recordings for changed screens
- Device matrix results
- Updated backlog status
