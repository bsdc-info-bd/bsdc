# 18 — The rider app: earnings that reconcile, a QR that means something, cash that is counted

> **R33 of ten.** The third Android response, and the first that is mostly *screens*. R31
> built the ground, R32 made the phone ring; this is what the rider does between the rings.
>
> The brief asks for four things and this response is organised around them:
> **earnings**, **QR pickup scan**, **maps handoff**, **remittance**. Each is a screen, and
> each has one sentence in it that has to be right or a rider loses a minute, a bag, or
> money.

---

## 1. Earnings: two implementations of money, on purpose, with a proof

A rider checks their earnings standing over a bike in a basement. A Worker cannot run on a
phone, so the running total is computed **on the phone**, from cached rows. That means the
money rules exist twice:

- `packages/shared-math/src/invoice.ts` — the Friday invoice, which is what the platform
  pays;
- `android/core/.../Earnings.kt` — the running total, which is what the rider reads.

Two implementations of money is normally a defect. Here it is a decision with a proof
attached, and the proof is the interesting engineering in this response:

```
shared-math  ──gen-earnings-parity.mjs──▶  earnings-parity.csv  ──▶  EarningsTest
     ▲                                         │
     └── rider-earnings-parity.test.ts ─────────┘
```

The generator runs the TypeScript over 30 subtotals and 8 periods, chosen at the edges, and
writes the answers to a CSV. `EarningsTest` (in `:core`, plain JVM) recomputes every row with
the Kotlin. `rider-earnings-parity.test.ts` regenerates the CSV and **also recomputes every
row independently of the generator**, so a bug in the generator cannot make both sides agree
on the wrong answer. If a single poisha differs, one of the two tests is red.

### 1.1 Why the edges, and not random numbers

| Case | Why it is in the fixture |
|---|---|
| 10 poisha at 5% = exactly 0.5 | the rounding mode. `Math.round` is half-up; `roundToLong` is **half-even**. This is the row that fails if someone "simplifies" the Kotlin to `Math.round`'s cousin. |
| 1 poisha | anything below half a poisha rounds to zero, and a formula that pays 1 is worse than one that pays 0 |
| ৳7,777,777 | 777,777,700 poisha is inside `Int`; a year of weeks is not. Every Kotlin amount is a `Long`. |
| a period that nets negative | `invoice.ts` **throws**; the phone must not crash. It renders `isIssueable = false` and explains. |
| a zero-order week | division by zero in the average |

The Kotlin's rounding is written out longhand (`floor` + comparison) because
`Double.roundToLong` is half-even and would disagree with the Worker on exact halves — one
poisha per every other order, visible by Friday.

### 1.2 What the screen shows, and what it refuses to show

- **This week's total** with the period it covers. Never without the dates: a number with no
  period is a number a rider will argue with.
- **A stale marker.** When the last fetch failed, the number stays and is labelled *"From
  your last connection — not live"*. Emptying a total in a basement is worse than an
  hour-old one, because the rider's immediate decision — one more order or not — is still
  answerable.
- **Cash in hand**, because that is the number that gets a remittance refused.
- **The per-order lines**, with penalties as their own visible negative line. A rider who
  sees ৳85 and a net of ৳73 must be able to find the ৳12 without asking support.

The refusal path is deliberately asymmetric: an **offline** or **transient** failure keeps
the cache (the data is still true, only old); a **403** or an **expired session** does not,
because in both of those cases the rows on screen may not be this rider's.

## 2. QR pickup: the three refusals are the feature

The vendor shows a QR. The rider scans it. That scan is what distinguishes *"you collected
this"* from *"you say you collected this"*.

The token is 20 characters, CSPRNG, stored only as `sha256`, single-use, valid 30 minutes
(R7). **The phone cannot decide on its own whether it is valid** — only the server knows if
it has been consumed — so every scan is a network call, and the outcomes are:

| Server answer | What the rider reads | Why that exact sentence |
|---|---|---|
| `ok: true` | "Picked up. The platform knows you have it." | names the fact, not the action |
| `CONSUMED` | "This was already marked picked up. Check the order before you ride." | usually a double-scan at the counter; the risk is riding with the wrong bag |
| `EXPIRED` | "This code is more than 30 minutes old. Ask the vendor to re-issue it." | a different action from re-scanning |
| `MISMATCH` | "That code is for a different order. Check the bag you are carrying." | at a counter with four bags this is common, and "invalid" wastes a delivery |
| offline | "No connection. Scan again when you have signal — the code is still valid." | **the token is not consumed by a failed request**; sending the rider to the vendor for a new code is the expensive mistake |

A 20-character code typed by hand goes through the same path. The camera fails — steam,
cracked lens, a permission denied once and never re-granted — and the typist is slower, not
less trustworthy. `normalise()` upper-cases and strips whitespace, because the QR is upper
and the alphabet deliberately excludes the characters people confuse.

## 3. Maps handoff: four outcomes, all honest

`MapsHandoff` is a pure function in `:core` that returns a **decision**, not a URI to parse:

| Plan | When | Why |
|---|---|---|
| `Native(geo:…)` | a maps app answers | `q=`, not `d=`: a *destination*, not a route from the phone's last known position — which is often stale, and a route from the wrong origin is worse than a pin |
| `Web(https://…)` | only a browser answers | a worse drive is not nothing |
| `Clipboard(text)` | neither answers | a rider can always read the coordinates to somebody with a phone |
| `Refused(reason)` | the destination is not in Bangladesh | **`0.0,0.0` is the Gulf of Guinea.** The envelope is 20.5–26.7 N × 88.0–92.7 E: Sylhet, Chattogram and the Sundarbans pass; a zero, a null-island default and a swapped lat/lng pair all fail. |

Bangla is left as UTF-8 in the query string. Percent-encoding a shop's name into hex makes
it unreadable in the search box of the app that receives it, and every maps app in this
market handles it.

## 4. Remittance: the difference is computed before submission

A COD rider collects cash all day and owes it to the platform. The screen:

1. shows **expected** from `/me/cod` — the ledger's number, not a guess;
2. recomputes the difference live as the rider types, using `Earnings.CashCheck` — the same
   arithmetic the server's guard uses;
3. **refuses locally** when the amount is short or over and there is no note, so the guard's
   refusal is never the first time the rider learns it.

Both directions need a note, and for different reasons: a **shortfall** is money missing; an
**excess** is money that is not theirs, usually an order closed twice on a second phone. A
note that is never asked for is a note that is never written.

### 4.1 The amount is parsed from a string, not a double

`Money.fromTaka` splits at the decimal point. `"1850"` → 185000, `"1850.5"` → 185050,
`"1850.555"` → **null**. `"1850.555".toDouble()` parses happily and then the poisha are a
floating-point approximation of money. A half-typed `"1850."` keeps the string, so the field
does not fight the thumb.

An offline submission says **"nothing was submitted"**, because nothing was: the guard is
transactional and a failed request wrote nothing.

## 5. What is wired, and one honest gap

`RiderApi` gained a third client (`core`) — `/me/cod`, `/me/earnings`, the remittance and
`/pickup/verify` are not all on the same Worker, and one `API_URL` was already wrong for half
of the existing calls.

**The gap:** `GET /v1/me/earnings` does not exist in the registry yet. The registry has
`/me/invoices` — the *issued* Friday statement — and the running total needs the orders since
then. R33 writes the call against the shape the screen needs, and the screen renders the
resulting `404` as *"No earnings have been settled for this week yet"*. That is a deliberate,
visible gap listed here rather than hidden behind a stub that always succeeds (which the
zero-mock gate would refuse anyway). **R39 settles the route.**

## 6. Defects this response found in its own work

1. **`EarningsViewModel.stateFrom` was an instance method**, so testing the conversion meant
   constructing a ViewModel with a `GlobalScope` that existed only to be thrown away. It
   became a pure top-level function, `earningsStateFrom(page, codDue)` — the test then calls
   the arithmetic directly and the plumbing is not in the way.
2. **A second money formatter.** The earnings screen had its own `formatted()` for the ৳
   symbol while `:core` already owned `MoneyFormat`. Two formatters disagree about padding
   within a release, so the screen now calls the canonical one — which is also why `:ui` and
   `:app` may not have their own.
3. **`RiderPalette` names invented at the call site** (`warningSurface`, `muted`) that do not
   exist; the real names are `warningBg` and `inkSoft`. Caught by reading the palette rather
   than by a compiler, which this sandbox does not have.

## 6a. R42: the delivery is provable and the week is booked

Two screens, both of which exist because a rule lives in the database and a rider standing at
a door cannot discover it by being refused.

### The proof of delivery (`rider/dropoff/`)

`DropoffViewModel` asks `GET /delivery/:id/proof-rules` and renders **the server's** list: a
PIN above ৳2,000, a photo when the address or the note says "leave it", a signature at a
reception desk, or nothing for a cheap handover. `DeliveryProof` in `:core` mirrors that table
so the first frame is right with no signal — and `delivery-proof-parity.test.ts` extracts the
threshold and the contactless pattern from `0189` and fails if either language drifts.

Three decisions that are the screen's rather than the server's:

- **The PIN is checked, then the proof is filed.** One call would make a mistyped digit either
  a failed proof (which is idempotent per order, so permanently un-completable) or a lost
  attempt. Two calls make the second digit a retry.
- **The commit is a swipe at 100%.** A tap is what a thumb does taking the phone out of a
  pocket; the ledger cannot be un-written.
- **A refusal and a network failure are different sentences.** `Refused` is not retryable —
  the same bytes will fail again. `Offline` says *nothing has been sent*, because the proof is
  idempotent and a rider in a lift needs to know to walk outside.

### The bookable week (`rider/shifts/`)

`ShiftsViewModel` lists `GET /shifts` with `places_left` counted by the database, and refuses
locally three things the server would also refuse: a full row, a row starting inside the
30-minute lead time, and a row that clashes with one the rider already holds. A repeated tap
does not book twice, and a server `409` shows the database's own sentence ("that shift is
full") rather than "error".

### Wired, end to end

`RiderApi` gained six calls — `proofRules`, `checkPin`, `recordProof`, `shifts`, `bookShift`
and `dropoff` — and the shell gained two tabs (Book, Deliver). The shell is now four tabs plus
the offer card, which is the last comfortable size for a bottom bar on a 360 dp phone.

## 6b. R47: the run sheet — which stop is next

`rider/sheet/` is three files and one question: a rider carrying three bags used to have three
orders in a list and no sequence. The sequence, the distances and the arrival times all come from
`0210`; the phone decides nothing about them, which is the whole design.

### What the screen shows (`RunSheetScreen`)

The order a rider asks the questions in — **which stop am I on**, **how long do I have**, **what is
after it**, **did my tap count** — and money is *not* the headline the way it is on the offer card,
because the payout was decided at accept and does not change as stops close.

- **The next stop is a 56dp button that says what closing means**: "Collected from the kitchen" or
  "Delivered", never "Done". "Done" on a door the customer has not opened is how an order gets
  marked delivered early.
- **Cancelled doors are listed, not hidden.** A rider told to carry three bags who is carrying two
  needs to know which one went, or they stand at a gate waiting for a customer who is not coming.
  The row is kept in the database for the same reason, with the `planned_seq` it was going to have.
- **Nothing is coloured alone.** Every banner tone carries a leading word — Done, Refused, Waiting
  — because a colour-blind rider and a rider in direct sun are the same rider.
- **Minutes are rounded up.** `5.6` renders as "6 min": the arrive-by number is a promise the
  platform made to a customer, and the copy has to sit on the generous side of it.

### What the state machine does (`RunSheetViewModel`)

Three refusals are not failures, and rendering one as an error is the bug:

- **"Already done" is progress.** A double tap, or a retry after a timeout that landed. It reloads
  and says so in green; red here teaches a rider to distrust the button.
- **"Out of sequence" means the phone's copy is stale**, so it re-reads rather than patching
  locally. The server's sentence is shown verbatim, because its SQL hint names the stop that *is*
  next and a paraphrase loses exactly the useful part.
- **A tap with no signal is kept and shown**, then sent on the next read. Losing it means the rider
  arrives, taps, sees nothing happen, and drives on with an open stop that a payout is read from.
  A timeout is held the same way, because the request may have landed.

### The wire contract it depends on

`ApiClient` now lifts `fields[{path:'reason'}]` onto `ApiError.Refused.reason`, defaulted to null so
every existing construction site still compiles. A screen that switches on a sentence breaks the
first time somebody improves the sentence; `RunSheetRefusal` switches on the name, and a refusal
this build has never seen falls through to `Unknown` and renders the server's own words rather than
a blank banner.

### Wired, and one honest gap

`AppContainer` gained `runSheetApi` (sharing the dispatch client rather than opening a third
connection pool) and the shell gained a fifth tab. **Sheet** is a tab where **Deliver** is not:
Deliver stays a state of the Offer tab because a rider with *one* order is on that order until it is
delivered, while a rider with a *batch* is on a sequence and has to leave the proof screen to drive
between doors. `GET /me/sheet` opens the sheet if accepting never did, so the resume path needs
nothing but a session.

The gap this shipped with was that `RiderApi` had no `/batch/` call, so the rider app could not
*accept* a batch and the tab was reachable and correctly empty. R48 closed it — see §6c.

## 6c. R48: the batch card — taking three orders at once

Three files, and no new route: the Worker had served `GET /batch/current`, `POST /batch/:id/accept`
and `POST /batch/:id/reject` since R36, and nothing on a phone had ever called them.

### What the card shows (`BatchOfferScreen`)

Money is the headline here and is *not* the headline on the run sheet, which is the opposite of an
inconsistency: this is the screen where the rider decides, and the sheet is the screen where the
decision has been made. Three numbers, in the order a rider decides with them — what the batch
pays, what **one order in it** pays (so it can be compared with the single-order card), and how
many kilometres the batching saved. The countdown is amber, because `RiderPalette.urgent` is the
countdown colour and never a brand colour. Every tone carries a leading word — `Accepted`, `Held`,
`Expired`, `Refused` — for the same reason the sheet's do.

### The state machine (`BatchOfferViewModel`)

Eight states, and the one that earns its place is **`Held`**: a rider taps Accept in a lift, the
request lands and the response does not. Retrying is wrong (`accept_batch` answers "too late" on a
batch the rider already owns, so the screen would report a failure for a success); saying "no
batch" is wrong the other way (the rider walks out of a kitchen with three bags and an app that
claims they have none). So the tap is held and the next refresh resolves it by reading the run
sheet — which R47's `myRunSheet` opens on read for an accepted batch. The sheet is the only
authority on whether the batch is the rider's, and asking it is a read the app was making anyway.
Three outcomes, three tests: landed, not landed (the offer comes back with a note that says the
accept did not reach the platform), still offline (the hold stays).

Capacity is refused **before the phone sends anything**: `BatchVehicle` carries motorbike 3 and
bicycle 2, and a vehicle this build has never heard of has capacity 0 and refuses rather than
guesses. Guessing high puts three bags on a bicycle; guessing low loses a batch the platform
already planned. The same two numbers are in `0181`'s `v_capacity` `case` and in
`shared-math`'s `CAPACITY`, and `undal/test/android-capacity-parity.test.ts` reads all three back
out of their own sources and compares them — including the `else 0` / `Unknown.capacity = 0`
agreement, which is the same decision written twice.

### Wired, end to end

`AppContainer` gained `batchApi` on the existing dispatch client (three features, still two OkHttp
clients). The **Offer** tab shows one card and never both: a batch fills the bag, so a rider who has
one has no capacity for a single order. The batch card owns the tab whenever there is a batch story
to tell — live, held, accepted, expired, refused — and the single-order card is what a rider sees
for the rest of the shift. Accepting hands over to **Sheet**, which re-reads `/me/sheet`, so the
flow also works when the batch was accepted on another device.

**Not proven:** no HTTP request has reached these three routes from a phone in any environment, and
no Worker has ever been deployed. There is no JDK here, so the six new Kotlin files have been read
by `lint-kotlin.mjs` and by nothing that typechecks; CI is the compiler of record. The card has
never been rendered — no device, no emulator, no screenshot.

## 7. Test counts

**133 files / 2644 tests**, all green; typecheck clean; 15 lint gates. The Kotlin half of R33
is `EarningsTest`, `EarningsParityTest`, `MapsHandoffTest`, `EarningsViewModelTest`,
`PickupRemitTest` — 67 cases across five files, every one of them about a refusal, a
rounding boundary, or an offline path. R47 added `RunSheetViewModelTest` (13),
`RunSheetPresenterTest` (9) and `RunSheetFixtures`; R48 added `BatchOfferViewModelTest` (24),
`BatchOfferPresenterTest` (10) and `BatchOfferFixtures` — 183 Kotlin files in total, and the
batch fixtures deliberately reuse the run sheet's, so an accepted offer and the sheet it hands
over to are the same batch with the same payout.
