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

## Current branch progress — in progress

- Added contrast-specific text/fill tokens for blue, danger, and warning in the fixed light theme, aligned with the existing web semantic palette. Authored Material role WCAG AA contrast contract tests; forced-colors remains a browser accessibility override rather than a separate application theme.
- Raised the shared icon-pill control and Markdown code-copy/line-number actions to accessible 48dp targets. The line-number toggle has an explicit accessible label, and copy feedback is Bengali/English.
- The theme now observes system animator-scale changes while composed; added a pure reduced-motion policy test.
- Centralized compact/medium/expanded width classes and the 600dp navigation-rail policy with boundary tests.
- Moved the Markdown syntax highlighter into `core:designsystem` with direct behavior tests and corrected Web↔Android test references. On head `4c450c0`, Android runs `49721419777` (push) and `49721425841` (PR) passed the Response 03 Node TLR gate, compilation, module unit tests, Android Lint, and debug/unsigned-release builds; KVM setup completed, but emulator lifecycle instrumentation failed. The hosted log download returned EOF, so the exact failure is unknown. The emulator script now changes to `android-app` and requests stack traces; a fresh run is pending. Tablet/device and visual evidence remain open.
- Added `14-response-03-tlr.json` and a Node validator/negative tests. Local TLR suite passed **5/5** and the CLI maps 3 in-progress feature rows and 2 lifecycle scenarios while keeping all 3 release gates open.
- Remaining: audit all app touch targets and TalkBack labels; exercise all five tabs across loading/empty/error/offline/unauthorized states; verify reduced motion and the rail on emulator/tablet/physical devices; collect screenshots, Gradle tests, and lint. These gaps keep all formal acceptance criteria open.

## Acceptance criteria

- [ ] **R03-AC-01:** New/revised UI uses semantic tokens, and relevant text/fill pairs meet WCAG AA in the fixed light theme.
- [ ] **R03-AC-02:** Interactive actions have 48dp touch targets and accurate TalkBack labels.
- [ ] **R03-AC-03:** System reduced-motion changes take effect while the app is active and motion remains disabled where required.
- [ ] **R03-AC-04:** All five tabs pass the loading/empty/error/offline/unauthorized state matrix.
- [ ] **R03-AC-05:** Tablet rail and adaptive content layout work in the emulator and device matrix.

## Rollback

Tokens are additive; keep old components until screens migrate.

## Evidence to attach

- Test report summary
- Lint report
- Screenshots or screen recordings for changed screens
- Device matrix results
- Updated backlog status
