# 08 — Response 08: Marketplace, Vendor & Ads

## Objective

Make commerce reliable from catalog to payout.

## In scope

- Shop/catalog
- Cart/wishlist/recently viewed
- Checkout/COD
- Orders/tracking
- Vendor console
- Ads builder/dashboard
- OSM maps
- Order alarm
- Wallet/payouts

## Out of scope

- Online payment gateway changes
- Admin marketplace settings

## Primary files

- `android-app/feature/market/src/main/kotlin/bd/info/bsdc/app/feature/market/*`
- `android-app/feature/market/src/main/kotlin/bd/info/bsdc/app/feature/market/map/*`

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

- MkLogicTest
- MkVendorFlowTest
- MkMapsLinkTest
- AdsBuilderLogicTest
- Checkout validation tests

## Acceptance criteria

- [ ] Cart survives restart and account switch correctly
- [ ] Checkout validates address/payment/COD
- [ ] Order alarm respects Android 14+ rules
- [ ] Vendor console shows orders/balance/ledger
- [ ] Ads analytics load without blocking dashboard

## Rollback

Keep existing market repository; migrate checkout behind explicit state machine.

## Evidence to attach

- Test report summary
- Lint report
- Screenshots or screen recordings for changed screens
- Device matrix results
- Updated backlog status
