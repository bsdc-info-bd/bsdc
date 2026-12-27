# Forem reaction and feed parity

## 1. Wire contract and picker compatibility

The shared Forem wire vocabulary has nine values, in enum order:

`like`, `insightful`, `celebrate`, `support`, `curious`, `unicorn`,
`exploding_head`, `raised_hands`, `fire`.

The original five-value picker is a compatibility surface, not a restriction on
the database or wire contract. Web exposes all nine values as `REACTIONS` and
keeps the five original values as `PICKER_REACTIONS`; `ReactionBar` renders the
latter. Android has nine `ReactionKind` and visual-metadata entries, while its
dock uses the five-value legacy picker. Older clients can therefore continue to
read and write the original values without losing the newer values in summaries.

A reaction row is unique per member, reactable, and kind. Switching or removing
one kind must not delete the member's other kinds.

## 2. Database and achievement upgrade

- `0219` adds the four newer reaction values and the Forem article/organization
  read and publishing contracts.
- `0220` provides kind-scoped `set_post_reaction` and `set_comment_reaction`,
  kind-scoped legacy removal, `post_reaction_summary` and
  `comment_reaction_summary`, reaction-row totals, feeds, reading lists, and
  threaded comments. Summary responses include `total`, per-kind `counts`, and
  the viewer's complete `viewerReactions` set.
- `post_interaction_state` intentionally remains row-shaped for old clients and
  exposes only a primary reaction. New clients must use a summary RPC when they
  need the complete viewer set or per-kind counts.
- `0222` is the forward achievement upgrade. It adds four rungs for each of the
  four new kinds, updates legacy reaction copy, and makes `reaction-variety`
  (`Full Palette`) require nine distinct kinds. It uses stable slugs and
  `on conflict` updates, preserves existing member grants, and is replay-safe.
  The original `0213` seed remains the historical five-kind starting point.
- `0223` completes the forward permission repair without changing role grants:
  it catalogs `community.trusted`, `moderation.spam`, and `tags.manage`, keeps
  the complete bilingual permission-copy table, and explicitly grants execute
  on the five governance routines to `authenticated` and `service_role` while
  leaving anonymous access revoked.

## 3. Client behavior

Web keeps the five-value picker while its state and repository accept all nine
wire values. Its existing comment heart calls the kind-scoped `like` setter and
retains every viewer kind instead of toggling away a member's other reactions.
Android's post and comment paths use the kind-scoped setters and retain the
complete viewer set and optional per-kind counts. The legacy primary reaction is
a projection for old UI/callers, not a second source of truth; non-like kinds use
lexical wire order when no `like` is present.

Optimistic reaction and bookmark state have independent mutation tokens. A late
response must not replace a newer tap, and a bookmark response must not cancel
an in-flight reaction. Unknown reaction values or malformed reaction envelopes
must not be silently rendered as valid counts.

The legacy `toggle_reaction` and `toggle_comment_reaction` methods remain only
for compatibility. The active Android post and comment paths call the new
setters; the legacy batch state RPC remains available for older callers.

## 4. Security and deployment boundaries

PostgreSQL RLS, visibility checks, block checks, active-member checks, and
execute grants remain authoritative. A client parser or a passing typecheck is
not an authorization control. In particular, summary reads must not expose a
private or blocked post/comment, and mutation RPCs must retain their
authenticated and readable-target checks.

Corporate RTDB is a separate `bsdc-second` deployment boundary. The repository
contains documentation-only gates for a live ruleset, membership mapping,
separate deployment, and allow/deny verification. No corporate RTDB
authorization or deployment is established by the Forem SQL/client work.

## 5. Verification and rollout gates

Current checkpoints, not a completion claim:

- `node main-site/scripts/db-prove/t213.mjs`: **39/39 passed**, including nine
  reaction ladders, Full Palette threshold 9, actual nine-kind awarding, and
  idempotent `0222` replay.
- Fresh complete `npm run db:prove`: **111 of 111 harnesses passed** with
  `0223` included (process `database-proofs-final-0223-rev2-2dd1338c`). This
  includes `t220` and the final RLS proof; the earlier direct `t220` checkpoint
  was **53/53 passed**.
- After `0223`, the focused privilege/replay checks pass: `t20` **39/39**,
  `t26` **12/12**, `t48` **33/33**, `t81` **29/29**, `t98` **63/63**, and
  `rls-proof-run.mjs` passes. These direct results are distinct from the full
  replay result above.
- `node scripts/check-parity.mjs --check`: **PASS** with **173 migrations /
  575 public functions**, zero undefined Web or Android RPCs, and zero unwaived
  reaction drift after Android invoked the four new RPCs directly.
- Web full `npm test`: **193 files / 2031 tests passed**; main-site typecheck,
  ESLint, and the production build (17 prerendered routes) passed after the
  latest client edits. The build retains the existing large-chunk warning.
- Corporate-kit full `npm test`: **24 files / 408 tests passed**; its typecheck,
  ESLint, and production TypeScript build passed. This does not authorize the
  separate corporate RTDB project.
- Android has source-level contract and syntax checks only: the changed Kotlin
  files parse with **133 files / 0 errors**, and the nine wire values match
  exactly. No JDK, Android SDK, Gradle build, or device/UI test has run in this
  sandbox. The pinned offline fallback remains a bounded 45-row Room read;
  continuation-cache and device paging behavior still require an Android
  build/device verification.
- The full replay result is green, but the Android build/device and live
  corporate RTDB authorization/deployment gates remain open; see the boundary
  above. No production deployment is implied by these local proofs.

Do not deploy or report the migration, reaction/feed parity, corporate-kit,
Firebase, Pages, manifest, commit, or Android work complete until the full
replay, effective-privilege checks, client tests/builds, and the relevant
external authorization gates have passed.
