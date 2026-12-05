# 12 — Launch: the hour the platform meets its first customer

> Response 29. The release put artifacts in place; this is the part that decides whether
> the first evening is a quiet one. Three things ship here and nothing else: a **cutover
> checklist** with a DNS step that has an undo, a **read-only launch check** that turns the
> list into one command, and a **monitoring** config with the five signals that actually
> move on day one.
>
> Everything in this file is reversible, and the undo sits beside the step. That rule is
> `11-release-runbook.md` §1's rule; it is restated because a cutover is the one procedure
> where an irreversible step is tempting.

---

## 1. What "launched" means, precisely

A launch is not a deploy. The deploy puts code where it can be reached; the launch decides
**which hostname customers, crawlers and the Android manifest now name**, and that is a
sequence with a point of no return in the middle of it.

| Stage | State | Reversible? |
|---|---|---|
| T-7 days | staging Workers + a scratch database, proofs green | yes — delete them |
| T-1 day | production Workers on their `*.undal.bsdc.info.bd` hosts, dark | yes — `wrangler rollback` |
| T-0, step 4 | DNS moves to the Pages project and the Worker routes | **yes, for the TTL window** |
| T-0, step 6 | an app is on Play `production` at 10% | halted, never uninstalled |
| T+1 day | rollout to 100% | no |

The only irreversible step is step 6, and it is irreversible for a reason that is not a
bug: a phone that installed 0.1.0 keeps it until 0.1.1 clears review. That is why the
launch ships the Android release **last**, after the web and the Workers have had a full
evening of real orders.

## 2. The cutover, in order

Each numbered step has the command and the undo. Nothing here is done from memory.

1. **Freeze the tree.** `git tag undal-v0.1.0` on the commit whose CI is green.
   *Undo:* delete the tag; nothing is deployed from it yet.
2. **Pre-flight.** `node undal/scripts/preflight.mjs --env-file .env.production`. Fatal
   lines stop the launch; degraded lines are printed and accepted in writing (App Link
   fingerprints and the tile URL are the two that are *allowed* to be missing).
3. **Database.** `node scripts/db-push.mjs --verify` against production, then the twenty
   proofs against a **scratch** database built from nothing. The proofs write; they never
   run against the database serving customers, which is why `11` §2 says so twice.
4. **Workers, leaves first.** `undal-deploy.yml` on `main`. `tracking` → … → `hybrid`.
   *Undo:* `wrangler rollback <name>` per Worker, gateway first on a routing fault.
5. **Pages.** The site build refuses to publish without Firebase and without two App Link
   fingerprints. *Undo:* redeploy the previous tag's `dist`.
6. **Android, 10%.** `publish-play --track production --fraction 0.1`. *Undo:* halt the
   staged rollout in Play Console; installed copies stay.
7. **Watch for one hour.** `12` §4's signals, then the launch check in §3.

**DNS is the step people skip the undo for.** The site is on Cloudflare Pages behind a
custom domain, so the undo is a record change and not a redeploy: keep the previous
`CNAME` in the cutover ticket, and keep the TTL at 300 s for the launch window. A DNS
change with a one-hour TTL and no recorded previous value is the only step in this
document that cannot be undone inside the hour it takes to notice a mistake.

## 3. The launch check: one command, read-only

```bash
node undal/scripts/launch-check.mjs                    # against $SUPABASE_DB_URL
node undal/scripts/launch-check.mjs --json             # for the launch report
node undal/scripts/launch-check.mjs --explain          # the query behind each number
```

It runs `undal/supabase/checks/launch-signals.sql` — **selects only** — and judges each
number against a threshold in `undal/packages/shared-config/src/launch.ts`. Three
severities, the same three the preflight uses:

| Severity | Meaning | Launch proceeds? |
|---|---|---|
| `go` | the number is what a healthy launch looks like | yes |
| `watch` | plausible, and named so someone looks at it in an hour | yes, with the line in the report |
| `stop` | a defect a customer will meet | **no** |

The thresholds are in TypeScript rather than in the SQL for one reason: the launch report,
the monitoring alert and the test that pins them all import the same table, so "no orders
for an hour" means one thing. A threshold written in a query and quoted in a dashboard is
two numbers that drift the first time either is tuned.

**The ledger balance is a `stop`.** Every delivered order's ledger rows must sum to
`total_poisha` — the sale, less commission and tax, plus the fee shares, equals what the
customer paid. It is a `stop` because an unbalanced order means somebody is being paid the
wrong number, and the cost of finding it on launch night is one SQL query while the cost of
finding it in a Saturday statement is a vendor who no longer trusts the platform.

## 4. Monitoring: five signals, and the reason for each

`undal/monitoring/alerts.yml` is configuration, not a dashboard. Each alert names a signal
from `launch-signals.sql`, the threshold, and the first action. Five and no more: a launch
week with twenty alerts is a launch week where nobody reads the twentieth.

| Signal | Alert when | First action |
|---|---|---|
| `/health` not `ok` on any Worker | 2 minutes | `11` §5 — roll that Worker back |
| `unaccepted_orders` | any, for 5 minutes | ring the vendor; `10` §8 |
| `push_failures_last_hour` | > 5% of sends | the FCM service account (`05` §4.3) |
| `approved_stores_with_menu` | 0 | the catalogue is empty; a customer sees nothing |
| `unbalanced_ledger_orders` | any | **stop the invoice run**; `10` §13 |

**Push failure is the one that hides.** A Worker with an expired service account answers
`200` to every send and records `failed` in `undal_notifications`, so the platform looks
healthy while no kitchen is being told anything. The rate is computed from that table
because it is the only place the failure is visible at all.

**`unaccepted_orders` is not "orders waiting".** It is orders past `accept_by` that are
still `placed`: the accept window has closed and the order has not been swept yet, which
means a vendor's phone never lit up. That is the single most common first-day failure and
it precedes every cancellation.

## 5. What is deliberately not here

- **No load test as a gate.** A launch gate that needs a synthetic flood measures the
  flood. The Workers are on a plan with a hard subrequest budget, and the honest limit is
  the rate limiter (`R26`), not a number from a load run on a laptop.
- **No third-party APM.** Sentry and its neighbours are a dependency, a per-request
  overhead and a data-processor to disclose. Cloudflare's own `[observability]` block is
  already on for all ten Workers, and `X-Request-Id` is on every response, which is what a
  trace needs.
- **No synthetic "canary order".** An order is a real object with money attached; a canary
  that fails halfway leaves a `placed` order in the tower and a vendor's phone ringing for
  nothing. The launch check reads what real orders did instead.
- **No automated DNS.** A record change with a TTL is the one step worth a human reading
  twice, and `flared`/`wrangler` can both do it — which is exactly why it is a documented
  manual step with the previous value recorded.

## 6. The first hour, as a checklist

- [ ] `curl -sS https://core.api.undal.bsdc.info.bd/health | jq` → `ok: true`, all bound
- [ ] `node scripts/preflight.mjs` → no fatal line (degraded lines quoted in the report)
- [ ] `node undal/scripts/launch-check.mjs` → no `stop`
- [ ] One real order placed on a real phone, from browse to `delivered`
- [ ] That order's ledger sums to its total (the `stop` above, read once by hand)
- [ ] A vendor's board shows it, and a rider's offer expired after 60 s as designed
- [ ] The site's `/category/biryani/` lists stores — the defect `R28` found, re-checked live
- [ ] `assetlinks.json` opens the app on a real install, not the browser
- [ ] The launch report written to `09-response-log.md` **before** the bridge closes

## 7. Rollback, restated for the launch

`11` §5 has the per-layer table. The launch adds one rule: **roll back the layer you
changed, in reverse order.** Gateway before Workers, Workers before Pages, DNS last because
it is the slowest to take effect and the first to blame. A launch where three layers are
rolled back at once has no evidence about which one was wrong, and the next attempt repeats
the guess.
