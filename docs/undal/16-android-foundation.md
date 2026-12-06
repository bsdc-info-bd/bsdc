# 16 — Android foundation: four modules, one engine seam, and a queue that survives a basement

> **R31 of ten.** The first of the five Android responses. Nothing here is a screen; all of
> it is the ground the three apps stand on, and every piece is the answer to a failure that
> has already happened on this tree.
>
> The one-line version: **the shared code was in an Android source set, and the whole of it
> could only be tested by an Android build.** That is why R30's record says CI was the only
> thing that ever parsed a Kotlin file.

---

## 1. The split, and the arrow that only points one way

```
:core   pure Kotlin — Money, Clock, Countdown, Hours, Loyalty, Address, RejectReason
:data   OkHttp + kotlinx.serialization + the outbox. Depends on :core.
:ui     Compose theme and shared components. Depends on :core.
:app    customer, rider, vendor flavours. Depends on all three.
```

`settings.gradle.kts` declares it and `scripts/audit-android-modules.mjs` checks it, for a
reason that is specific to this repository: **Gradle enforces the layering at compile time
on a machine with a JDK, and the sandbox has none.** Gradle's enforcement is real but it
arrives minutes later, in a different tool, as `Unresolved reference: Money` on a file you
did not change. The audit runs in a second and says *which layer broke which rule*.

What the split buys, concretely:

| Before | After |
|---|---|
| `Money`, `Countdown`, `Hours` tested through the AGP test runtime | `:core` tests run on a plain JVM in about a second |
| One module: 53 files, every change recompiles everything | Three libraries, compiled once and cached |
| The money formatter can call `android.util.Log` | It cannot — `:core` has no Android on its classpath |
| A Compose component can fetch | It cannot — `:ui` has no OkHttp |

Those last two are the point. They are not style rules; they are rules the **compiler**
enforces because the dependency is absent.

### 1.1 What moved, and what had to move

`ThemeTokensTest` went with the theme, from `app/src/test` to `ui/src/test`. It is the test
that keeps the Kotlin palette and `packages/shared-ui/src/tokens.css` from disagreeing, so
it belongs to the module that owns the palette. Moving it broke its one brittle assumption —
`File(".")` walked up from the module directory — and the fix is written into the test
rather than into a Gradle flag alone: it tries both spellings, and `ui/build.gradle.kts`
pins the working directory anyway.

---

## 2. The engine seam: `Transport`

`ApiClient` no longer holds an `OkHttpClient`. It holds a `Transport`:

```kotlin
interface Transport { fun call(request: WireRequest): CallHandle }
```

Three implementations: `OkHttpTransport` (today), `ReplayTransport` (tests), and — when the
flavour can carry the native library — an Okronet transport that is **the same OkHttp client
with Cronet underneath it**. That last sentence is why the seam is worth having: the
brief asks for Okronet, Okronet is an OkHttp engine, and with this interface the change is
one factory in `AppContainer` rather than forty call sites.

The refactor is proved, not asserted. `TransportTest` drives the real client over a replay
transport and pins the three behaviours that were previously implicit in OkHttp:

1. the bearer header is added **after** the token provider is awaited;
2. one 401 triggers exactly **one** forced refresh and one retry;
3. a second 401 ends the session — two requests, never three.

### 2.1 One client per process

`OkHttpTransport.shared` is a `lazy` singleton. A client per `ApiClient` would give the
customer app two connection pools and two dispatcher thread sets against one host, and on a
2 GB Android Go handset — most of this platform's market — that is memory spent on nothing.
It also shares the TLS session cache, which is the difference between one handshake and two
at cold start.

---

## 3. The outbox: what a dead network must not lose

A rider's phone is offline exactly when it matters: a lift, a tin roof, a basement kitchen,
the Faridpur road. The operations that must survive are the ones the platform bills against.
The operations that must **never** be queued are the ones whose meaning expires.

That distinction is a property of the operation, not of the caller — `QueuedOperation.replayable`
— so a screen cannot decide to queue an offer acceptance. There is no way to construct one.

### 3.1 The four rules

| Rule | The accident it prevents |
|---|---|
| Order **within a key**, not globally | one stuck order stalls every rider's deliveries |
| The idempotency key is minted **at enqueue** | a retried delivery becomes two ledger rows |
| A **4xx is permanent**, 5xx and IOException are not | retrying a 409 forever drains a battery and hides the bug |
| The queue has a **ceiling and a TTL** | a flood of position pings fills a 400 MB phone |

`classify()` is a function, not a branch inside a coroutine, so the policy is testable:
`2xx` sent, `408`/`429` retry, other `4xx` refused, `5xx` and transport failure retry.

### 3.2 The idempotency contract

The header is `Idempotency-Key`. Any Worker that accepts a queued operation must dedupe on
it — the second attempt of a delivery that timed out is the normal case, not the exceptional
one. **This is a backend obligation created in R31 and discharged in R37**, when the order
lifecycle routes gain the dedupe table. Until then the client sends the header and the
server ignores it, which is safe in one direction only: no duplicate is *created* by the
header being ignored, and no retry is *lost* by it being present. The gap is recorded here
so R37 has to close it.

---

## 4. The gates this response adds

| Gate | What it does | Why it is not Gradle |
|---|---|---|
| `lint-kotlin.mjs` | brackets, strings, interpolations, packages — over every `.kt` | no JDK: the only parser so far was the Android workflow, minutes later |
| `audit-android-modules.mjs` | declared modules, build-file dependencies, imports per layer | catches the two mistakes a build does not: a dependency in the wrong module, an import in a layer that may not have it |

`lint-kotlin.mjs` found its own four bugs while being written — an interpolation brace that
was never pushed, a hex colour read as a character literal, a backticked test name read as
code, and a quote-in-prose heuristic that flagged legal Kotlin and was deleted rather than
tuned. That history is in the file, because the next person to extend the scanner will hit
the same four shapes.

**The twelve lint gates R31 added to run in `npm run lint`**, and `handover-scripts.test.ts` — the R30
test that keeps the documentation's numbers honest — failed on the change and was updated,
which is the check doing its job.

---

## 5. What this response did not do

- **No Cronet dependency yet.** Okronet is an OkHttp engine and adding it needs the native
  AAR in the flavour. The seam is built; the engine swap is one factory. Claiming it works
  would be a claim no test here can run.
- **No Room schema yet.** `Outbox` is pure and tested; persistence is a `:data` class that
  serialises it. That lands with the rider app's offline queue in R33, where the write path
  that needs it exists.
- **No screen touched.** The three flavours still build against the same APIs; only their
  imports resolved through new modules.
