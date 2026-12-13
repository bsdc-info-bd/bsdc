# 25 — Customer wallet and reorder (R49)

## Scope

The customer Android flavour now has a wallet view and a reorder entry point, using existing
`GET /me/wallet`, `GET /orders`, and `POST /orders/:id/reorder` routes. The You tab opens the
wallet. `MoneyApiContract` separates the network calls from the view model; the core API client is
shared with the rest of the customer flavour. Money remains in poisha until formatting.

A failed wallet read shows an error; a failed order-history read leaves the returned wallet visible
and explains that history did not load. Unknown credit kinds are displayed as Other. The server's
summary is used for the balance and breakdown; entry group subtotals are presentation of the
returned rows. Wallet and reorder DTO summary fields are required so a missing field cannot silently
turn into a zero balance or an empty reorder report.

## Reorder safety and limitations

`undal.reorder` in migration 0187 **replaces the current cart** before inserting available items at
current prices. It reads item, name and quantity, not previous option selections or notes. The
screen therefore asks for confirmation and warns that choices and notes may not be restored. When
nothing is available the RPC raises a refusal rather than returning an empty successful result.
Partial results show skipped lines. The order-list API returns raw order rows, not the enriched
detail shape; store name, item count and other detail labels may therefore be absent. The empty-success handling in the phone is defensive, not a
claim that the current RPC returns that shape.

A timeout, unreadable response or network failure does not prove the write failed. The screen says
the outcome is unknown and prevents another reorder until the customer explicitly acknowledges
checking the basket. This hold is **in memory only**; process death loses it, and acknowledgement is
not proof that the basket was inspected. A durable idempotency/reconciliation contract remains
needed. Leaving the wallet requests a fresh cart, but this has not been verified on a device.

The Worker previously called that RPC with its service-role client even though the RPC checks
`current_uid()` against the order owner. The route now forwards the verified caller token through
`deps.as(token)`; a route test checks the outgoing authorization and RPC payload. This is a mocked
HTTP boundary test, not evidence that the deployed PostgREST accepts Firebase tokens. Firebase
third-party JWT verification and the real RPC must be verified in the target environment.

## Balance limitation

The wallet service currently computes its summary from **at most the newest 200 credit entries**.
When 200 entries are returned, the app labels the displayed figure as potentially incomplete and
suppresses the figure on the You tab. That warning does not repair the server balance. An
uncapped authoritative total and pagination are still needed; the credit-at-checkout integration
is not implemented in this increment.

## Checks and evidence

`undal/test/android-wallet-parity.test.ts` compares the Kotlin wire names and fixture data with
TypeScript shared math and checks route and field-name shapes. It is a source-level parity check,
not a Kotlin compiler, an HTTP integration test, or a proof of UI rendering. Undal CI runs the
root-level `test/*.test.ts` files explicitly; `npm test` alone only runs workspace tests. The
root-only run passed 7 files / 224 tests locally. The Kotlin presenter
and view-model tests require Android CI. See `09-response-log.md` R49 for the current execution
results; no claim about a CI run should be inferred from the presence of a test file.

Neither wallet nor reorder has been exercised from a phone in an environment. No device rendering
has been inspected. The existing app container defaults to an unauthenticated token provider, so a
real sign-in/token integration is also necessary for authenticated calls. The workers have not
been deployed successfully; the deployment health checks remain blocked by 403 responses.

## Deferred

Tipping needs server-side eligibility and prior-tip visibility before the app can present accurate
state: the current tip RPC consults ledger and delivery history that the order detail does not
expose. Favourites, lifecycle/item edits, cancel-line, tier, refund progress, and full
cart-to-payment validation also remain outside this increment. The existing unregistered
customer-surface SQL proof has not been shown passing; no PostgreSQL end-to-end proof for these
phone calls is claimed.
