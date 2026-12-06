# 08 — State Machine Diagrams

> Mermaid diagrams of every machine specified in
> `04-ai-math-statemachines.md` §4 and implemented in
> `undal/packages/shared-math/src/lifecycle.ts`. These render on GitHub, in the
> admin panel's documentation view, and in generated PDFs. If a diagram and the
> code disagree, the code is wrong — the machines are the contract.

---

## 1. Order lifecycle

```mermaid
stateDiagram-v2
    [*] --> placed: customer checkout\n(QR token minted)

    placed --> confirmed: vendor accepts
    confirmed --> preparing: vendor starts cooking\n(prep minutes set, ≤200)
    preparing --> ready: vendor marks ready
    ready --> rider_assigned: dispatch offer accepted
    rider_assigned --> picked_up: rider scans vendor QR
    picked_up --> on_the_way: rider leaves vendor
    on_the_way --> delivered: rider drop-off verified\n(ledger written atomically)

    placed --> cancelled: reason required
    confirmed --> cancelled: reason required
    preparing --> cancelled: reason required
    ready --> cancelled: reason required
    rider_assigned --> cancelled: reason required
    picked_up --> cancelled: reason required
    on_the_way --> cancelled: reason required

    delivered --> refunded: admin only, dispute record

    delivered --> [*]
    cancelled --> [*]
    refunded --> [*]
```

**Actor rules (enforced twice — in `transitionOrder()` and in
`undal.transition_order()`):**

| Move | Who may do it |
|---|---|
| `placed → confirmed` | vendor, admin |
| `confirmed → preparing`, `preparing → ready` | vendor, admin |
| `ready → rider_assigned` | system (dispatch), admin |
| `rider_assigned → picked_up`, `picked_up → on_the_way`, `on_the_way → delivered` | rider, admin |
| any pre-delivery → `cancelled` | any participant with a reason; system only for `vendor_device_unreachable` / `timeout`; rider only as `rider_unavailable` |
| `delivered → refunded` | admin |

A wrong actor is `409 STATE_CONFLICT`; a missing reason is `422 BUSINESS_RULE`.

---

## 2. Vendor unreachability — the 2-minute timer

```mermaid
stateDiagram-v2
    state "awaiting vendor" as awaiting {
        [*] --> dispatched
        dispatched --> pinging: vendor offline/disconnected
        pinging --> pinging: every 15 s\n(FCM data-only, looping sound)
        pinging --> reachable: vendor heartbeat resumes
        pinging --> cancelled: 120 s elapsed\nVENDOR_DEVICE_UNREACHABLE
        reachable --> [*]: order continues normally
    }
```

The timer is recomputed from evidence, never "scheduled": a check-in at 119 s
cancels the countdown, and a vendor who drops again starts a fresh window from
the dispatch timestamp if the order is still waiting.

---

## 3. Presence — the 2-second detector

```mermaid
stateDiagram-v2
    [*] --> online: shift start / check-in
    online --> disconnected: no heartbeat for 2 s\nprompt "check in again"
    disconnected --> online: check-in accepted
    disconnected --> offline: 5 min elapsed\nD1 row purged
    online --> offline: rider taps Offline\nD1 row purged immediately
    offline --> online: shift start / check-in
```

| Transition | D1 effect | Push |
|---|---|---|
| `online → disconnected` | none (transient drop) | `checkin_prompt` |
| `disconnected → online` | none | — |
| `disconnected → offline` | `DELETE rider_locations` | — |
| `online → offline` (explicit) | `DELETE rider_locations` + `rider_sessions` | — |

Purge is immediate on an explicit tap: the D1 free tier is a budget, and a rider
who has gone home must not cost a read.

---

## 4. Dispatch offer

```mermaid
stateDiagram-v2
    [*] --> offered: dispatch scores riders,\noffers to the top one
    offered --> accepted: rider taps Accept
    offered --> rejected: rider gives a reason\nAND another rider is available
    offered --> expired: 60 s, no response
    expired --> offered: next candidate
    rejected --> offered: next candidate
    accepted --> [*]: order → rider_assigned
```

Guard: `availableRidersInZone >= 2` and a reason of at least 3 characters.
Otherwise `422 BUSINESS_RULE` with the sentence the rider sees: "another rider
must be available before you can decline".

---

## 5. Rider shift and COD remittance lock

```mermaid
stateDiagram-v2
    [*] --> offline
    offline --> online: start shift
    online --> on_delivery: accepted an offer
    on_delivery --> online: delivered / cancelled
    online --> paused: rider pauses
    paused --> online: resume
    online --> locked_pending_remittance: end shift with cash collected
    on_delivery --> locked_pending_remittance: end shift with cash collected
    locked_pending_remittance --> approved: admin approves remittance
    approved --> offline: rider may go online again
    online --> offline: end shift, no cash
```

While `locked_pending_remittance` the rider cannot receive offers: the FCM
channel is muted for dispatch and the app shows only the lock screen.

---

## 6. Invoice lifecycle

```mermaid
stateDiagram-v2
    [*] --> pending: Friday (rider) / Saturday (vendor)\nPDF rendered <1 MB → Cloudinary
    pending --> verified: admin checks the arithmetic
    verified --> paid: payout executed
    pending --> rejected: admin, with a reason
    verified --> rejected: admin, with a reason
    rejected --> pending: re-issued as a new invoice
    paid --> [*]
```

`paid` is terminal and never edited. A correction after payment is a new
adjustment invoice, so the ledger keeps its history.

---

## 7. Appeal: why two implementations of each machine

The database enforces these machines (`0155`) and TypeScript enforces them again
(`lifecycle.ts`). That is deliberate:

- The database is the last line: an admin script, a migration, or a future
  Worker cannot move an order to an illegal state, because the transition
  function refuses it and writes no history row.
- TypeScript is the first line: the API answers `409`/`422` with a sentence a
  screen can render, before a transaction is opened.
- The test suites hold them together: `shared-math/test/lifecycle.test.ts` for
  the TypeScript side, `undal/supabase/checks/prove.sql` for the SQL side. If
  one drifts, one of the two suites goes red.

---

*Response 2 of 30 · See `docs/undal/README.md` §7 for Commit / CI-CD Status.*
