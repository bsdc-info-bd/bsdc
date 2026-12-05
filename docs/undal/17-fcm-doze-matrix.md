# 17 — FCM data-only: the doze/kill matrix, and the loop that has to stop by itself

> **R32 of ten.** The second Android response. R31 built the ground; this is the first thing
> that has to work when the phone is in a pocket in a basement.
>
> The brief asks for *"data-only FCM looping sound verified across doze/kill states"*. The
> word **verified** is the interesting one, and this document spends most of its length on
> what can be verified here and what cannot. Six of the ten device states need a handset;
> this repository does not have one. They are marked as claims, and the tests assert the
> *platform preconditions* each claim depends on, so a Worker change that breaks a claim
> fails CI even though the claim itself is unproven.

---

## 1. Why data-only, in one paragraph

A `notification` payload is rendered by the operating system. It appears when the app is
killed, it appears when the app was never installed-and-opened, and it cannot run a line of
our code. For a dispatch offer that is the worst possible behaviour: a vendor sees a banner
for an order they cannot accept, taps it, and lands on a screen that has to explain that the
offer expired ninety seconds ago. A **data** payload wakes the client's own service, which
is the only thing that can check whether the offer is still live, start the tone, and put an
Accept button behind it. So the Worker never sets `message.notification`, and
`fcm-channels.test.ts` asserts that for all thirteen types.

## 2. The matrix

| # | State | Client must | Platform must | Verifiable here |
|---|---|---|---|---|
| 1 | `foreground` | Update state, in-app banner, no system notification | Deliver on the live connection | **yes** |
| 2 | `background_active` | Start the loop, post with the collapse key | `priority: high` on dispatch types | **yes** |
| 3 | `doze_light` | Same as 2; the service gets a short slice | High priority overrides the window; TTL ≥ the offer | no |
| 4 | `doze_deep` | Same as 2; the local ceiling bounds the sound | High priority is exempt from deferral | no |
| 5 | `app_standby` | Nothing it can do; ceiling and TTL bound the damage | High priority may lift the bucket (best-effort) | no |
| 6 | `killed_swiped` | `onMessageReceived` still runs; start and post | Data-only, no `notification` block | no |
| 7 | `killed_force_stopped` | **Nothing. FCM cannot start a stopped app.** | None exists | no |
| 8 | `no_network` | On reconnect: drain the outbox, reconcile | TTL so a 60 s offer is never delivered late | **yes** |
| 9 | `token_rotated` | Upload on launch and on `onNewToken` | `UNREGISTERED` deletes the row, not retries | **yes** |
| 10 | `battery_saver` | In-app offer screen is the fallback | None. Stated as a known degradation | no |

Rows 1, 2, 8 and 9 are proved by tests in this repository. Rows 3–7 and 10 are **claims**,
and `fcm-channels.test.ts` pins that number at four and six so a claim cannot be quietly
promoted.

### 2.1 Row 7 is the one that must never be fixed by pretending

Force-stop — from Settings, or by the OEM "cleaner" on a Xiaomi or a Realme, which is most
of this market — puts the app in a state where **no push of any kind is delivered**. Not
data, not notification, not high priority. The app is not running and the platform is not
allowed to start it. There is no clever payload that changes this.

The brief says "verified across kill states". Only two of the three kill states are
reachable: swipe-away (row 6) is survivable, force-stop (row 7) is not. The honest design
answer is not a payload, it is a **reconciliation on resume**: the rider's home screen asks
"what offers are live for me?" every time it gains focus, and the outbox drains. A rider who
force-stops the app therefore loses the sound and the banner, but not the offer, as long as
they open the app inside the 60 s window. That is what row 7's guarantee column says, and it
is the only thing that can be said.

## 3. The loop

The client starts a looping tone for a dispatch offer. The tone stops on the first of:

1. a terminal message — `delivered`, `cancelled`, or `rider_assigned` (another rider won);
2. the offer's TTL;
3. **45 seconds**, locally, with no message involved.

Rule 3 is the one that makes the feature safe. Rules 1 and 2 are messages, and the failure
mode under discussion is *messages that never arrive*. `LoopController` (in `:core`, pure
Kotlin, tested on a plain JVM) holds rule 3 and the arithmetic around it:

| Property | Why |
|---|---|
| re-sending the offer does **not** restart the clock | the dispatch loop re-offers every 20 s; otherwise the ceiling extends itself forever |
| the deadline is **inclusive** (`>=`) | an off-by-one keeps a tone alive for one extra tick, which at 3 AM is the difference between a ring and a complaint |
| a stop for an unknown key is a **no-op** | the stop arrives twice routinely — socket, then resumed screen |
| a stop for a **different** key is ignored | two riders' phones are not one state machine |
| `rider_assigned` stops the tone | the losing rider's phone rings for an order that no longer exists if it does not |

`LOOP_CEILING_MS = 45_000` against `ttlSecondsFor('dispatch_offer') = 60`: the tone stops
15 s before the button goes dead, so the rider never learns to press blindly at the last
second. The test asserts the inequality, not just the constant.

## 4. The channel table is generated, not written twice

The Worker decides `android.notification.channel_id`; the phone must have created that
channel or Android **drops the notification silently** — FCM returns 200, the Worker logs
"delivered", the rider hears nothing. There is no exception anywhere in that path.

So there is one table, in `packages/shared-edge/src/fcm-channels.ts`, and
`scripts/gen-android-channels.mjs` writes `:core`'s `NotificationChannels.kt` from it. The
Kotlin is committed, and `npm run lint` runs the generator in `--check` mode: a table edit
that forgets the client is a red build in the same second.

Four channels, because Android only lets a user silence what it can see:

| Channel | Importance | Sound | Loops | Used by |
|---|---|---|---|---|
| `dispatch` | 5 (head-up) | yes | **yes, 45 s** | `dispatch_offer`, `cod_lock_required` |
| `order_updates` | 3 | yes | no | the order lifecycle |
| `account` | 2 (silent) | no | no | invoices, KYC, disputes |
| `checkin` | 4 | yes | no | store open/close prompts |

`checkin` is its own channel for a reason that is easy to miss: a vendor who silences order
sounds must not thereby silence the prompt that closes their store for the day. One channel
for everything is how an app gets muted entirely.

### 4.1 The collapse key

Offers collapse **per rider**, not per order: a rider may hold only one live offer, so a
second banner for a second order is never correct. The key is `offer:<uid>`, truncated to 32
characters against FCM's 64-byte limit. Order updates deliberately do **not** collapse —
"picked up" then "on the way" is a sequence the customer reads in order, and collapsing them
loses one. `fcm-channels.test.ts` asserts the collapse key exists on exactly two types and on
no others.

## 5. What R32 does not claim

- **No device run.** Six matrix rows are claims, by name, and the test pins the count.
- **No `MediaPlayer`.** `LoopController` is policy; the service that owns the player lands
  with the rider flavour in R33, where the screen that shows the Accept button also exists.
- **No exact-alarm scheduling.** A rider app that wakes the CPU every 20 s to poll gets
  uninstalled or killed by the OEM. The design leans on FCM priority and on resume-time
  reconciliation, not on a timer the OS will suppress anyway.

## 6. The gate bugs this response found

`lint-kotlin.mjs`'s "first statement is not a `package`" check had never worked. It skipped
the line that *opens* a block comment and then treated the comment's second line as code, so
every file with a header longer than one line was reported as missing its package line — or,
rather, would have been, except that no Kotlin file had been added since the check was
written. The generated `NotificationChannels.kt` was the first, and it failed immediately.
A gate that has never seen a new file is not a gate. It is now a small state machine
(`firstCodeOutsideComments`) with three tests: header-then-package passes, code-without-
package still fails, and a file that is only comments returns `-1` rather than line 0.
