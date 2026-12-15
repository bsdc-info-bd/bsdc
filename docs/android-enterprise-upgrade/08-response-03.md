# 08 — Response 03: Design System & UX Polish

## Objective

Unify every screen under one token-driven Material 3 system with BN/EN, accessibility, and adaptive layout.

## In scope

- Design tokens
- Standard components
- Motion system
- Accessibility audit
- BN/EN string audit
- Adaptive phone/tablet layouts
- Loading/empty/error/offline states
- Screenshot/contract tests

## Out of scope

- New business features
- Backend changes
- Payment flows

## Primary files

- `android-app/core/designsystem/src/main/kotlin/bd/info/bsdc/app/core/designsystem/*`
- `android-app/app/src/main/res/values/strings.xml`
- `android-app/app/src/main/res/values-bn/strings.xml`
- `android-app/app/src/main/kotlin/bd/info/bsdc/app/ui/BsdcAppShell.kt`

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

- Design token tests
- Component contract tests
- Accessibility checks
- BN/EN string completeness checks
- Screenshot/golden tests if adopted

## Acceptance criteria

- [ ] No hardcoded colors/spacing in new code
- [ ] 48dp targets and TalkBack labels
- [ ] Reduced motion respected
- [ ] All five tabs pass state matrix
- [ ] Tablet rail layout works

## Rollback

Tokens are additive; keep old components until screens migrate.

## Evidence to attach

- Test report summary
- Lint report
- Screenshots or screen recordings for changed screens
- Device matrix results
- Updated backlog status
