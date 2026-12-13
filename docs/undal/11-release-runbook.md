# 11 — Release Runbook

> What to do, in order, to put Undal in front of a real customer — and what to do at
> 02:00 when something is wrong. Written to be followed by someone who did not build it.
>
> **One rule above the rest:** every step here is reversible, and the rollback for it is on
> the same page. A release procedure whose undo lives in somebody's memory is a procedure
> that gets skipped at the moment it matters.


> **Release hold (Response 55):** core Worker checkout does not bind a trustworthy quote
> or require confirmation of changed prices; admin backend authorization does not bind
> MFA to the current session. `deploy-edge.py` and the Undal Deploy Worker job refuse
> targets containing either Worker, before Cloudflare access or D1 writes. Planning and
> dry runs still work; Pages-only and hybrid-only remain allowed. This is not a universal
> infrastructure lock: direct Wrangler/API calls, other workflows and database migrations
> can bypass it. Do not bypass the hold to release unfinished functionality.

---

## 1. Release commits and tags

| Thing | Version source | Tag |
|---|---|---|
| Workers + Pages | `undal/package.json` `version` | `undal-vX.Y.Z` |
| Android (all three flavours) | `versionCode` / `versionName` in `app/build.gradle.kts` | `undal-android-vX.Y.Z` |
| Database | the migration number, `supabase/migrations/0175_…` | — (forward-only) |

`undal-deploy.yml` deploys from `main`; a tag records the commit that produced the
artifacts but is not enforced as the deployment input. Android's tag carries the AAB
for all three flavours; the Workers' tag carries nothing but the note, because Cloudflare
keeps its own version history and `wrangler rollback` is the undo.

`versionCode` moves by exactly one per release attempt, including a re-upload after a
rejection. Play refuses a code that has been used, and finding that out after a 40-minute
build is a wasted morning.

## 2. Pre-flight (the part that catches 90% of bad releases)

```bash
cd undal
npm run lint            # file size, no mock data, tokens, search_path, licences, writes
npm run typecheck
npx vitest run          # 1382 tests
npm run build           # prerenders both locales to apps/site/dist
node scripts/audit-bundle.mjs   # every local reference resolves; weight budgets

# Against a scratch database, never production:
export SUPABASE_DB_URL=postgresql://…
psql "$SUPABASE_DB_URL" -q -c "drop schema if exists undal cascade"
node ../scripts/db-push.mjs --verify          # every migration, applied twice
for proof in ../undal/supabase/checks/prove*.sql; do
  psql "$SUPABASE_DB_URL" -q -v ON_ERROR_STOP=1 --single-transaction -f "$proof" || exit 1
done                                          # 19/19
```

A release is **not** ready if the proofs ran against the database you are about to migrate.
`db-push --verify` applies every migration twice on purpose: a migration that is not
replay-safe fails on the second run, and a production migration that is not replay-safe
fails at the worst possible time — halfway, with the schema partially advanced.

## 3. Configuration, before the first byte ships

Configure production credentials in Actions (`05-cicd-secrets.md` §4), not in Git.
Mobile signing settings are separate from the storefront: before the mobile rollout the
website can publish with empty associations and a warning. For an Android rollout, set
the Actions variable `UNDAL_REQUIRE_ANDROID_APP_LINKS=1` so missing fingerprints block publication.

| Secret | Absent means |
|---|---|
| `FIREBASE_PROJECT_ID`, `FIREBASE_API_KEY` | sign-in cannot work; the deploy **fails** |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY` | nothing loads; the deploy **fails** |
| `UNDAL_ANDROID_SHA256` (two distinct fingerprints) | web-only with a warning when absent; fails when required, partial, or malformed |
| `UNDAL_APPLE_TEAM_ID` | iOS links do not verify; loud warning |
| `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` | nothing deploys |
| `ANDROID_KEYSTORE_BASE64` + three passwords | no signed artifact; the job **fails** |
| `UNDAL_INTERNAL_SECRET` | every service-to-service call is a `403`; `no_secret` is reported |

The two that are easy to forget and impossible to notice: `UNDAL_INTERNAL_SECRET` must be
the *same* value on every Worker that calls another (one name, one secret, no per-Worker
copy), and `UNDAL_ANDROID_SHA256` must hold **both** the upload key and Play App Signing's
— an upload/sideload key alone cannot verify a Play-signed install.

## 4. Deploy order

1. **Database** — run `Undal Database` first when an edge release needs pending
   Supabase migrations. `Undal Deploy` explicitly resolves tracking's D1 binding and
   applies the idempotent D1 schema before a real Worker upload.
2. **Workers** — the plan validates actual Wrangler configs. On a fresh account,
   missing service-binding targets are created as private 503 responders (no routes,
   previews, or cron); only then are full scripts deployed with their real bindings and
   secrets. Existing scripts are not bootstrapped over. The gateway is deployed last,
   and `/health` checks the expected Worker and bindings on each custom domain.
3. **Pages** — independently builds each provisioned app in the tree, creates a missing
   project with `main` as its production branch, then verifies the exact production
   deployment URL (and the site's two association files). Set up any additional Pages
   custom domains and DNS in Cloudflare. A site with missing production Firebase
   configuration does not publish.
4. **Android** — by hand, from the tagged release. A Play upload is reviewed, so it is not
   part of an automated deploy; the tag produces the AAB and a human taps publish.

For a retry, open **Actions → Undal Deploy → Run workflow**, select `main`, then
choose `all`, `workers`, `pages` or `hybrid`. A new custom domain may need time for DNS
and TLS. If the retries expire, check that its Worker Custom Domain is active and the
certificate covers the exact hostname; do not bypass TLS or treat a successful upload
as a successful smoke test.

### 4.1 Check the release hold

From the repository root, run `python3 undal/scripts/deploy-edge.py plan --target all`
for a read-only plan and `python3 undal/scripts/deploy-edge.py gate --target workers` to
check the Worker hold. Currently the second command exits nonzero. The hold is source
controlled, not an environment override: remove each entry only in a reviewed change that
implements the fix and provides independent end-to-end proof. Resolve quote integrity,
expiry, atomic placement, changed-price consent and session-bound backend MFA first.
This check is not a substitute for CI, production approval, backup, or rollback rehearsal.

The production database workflow is separately controlled and is **not** covered by this
hold. Plan every migration independently; never run fixture-writing proofs on production.
`monitoring/alerts.yml` describes alerts but does not provision schedules, receivers or
notification delivery. Confirm a real monitor, on-call route and a test page before launch.

## 5. Rollback, per layer

| Layer | Undo | Time | What it does not undo |
|---|---|---|---|
| Pages | redeploy the previous tag's `dist` | minutes | a cached HTML page at the edge until TTL |
| Worker | `wrangler rollback <name>` | seconds | a message already handed to a queue |
| Gateway | roll back `hybrid` **first** on a routing fault | seconds | in-flight requests |
| Migration | **forward only.** Write `0176` and deploy it. | one release | never a `drop`; the data is gone |
| Android | halt the staged rollout in Play | minutes | an install already on a phone |

**A migration is never rolled back by reverting the file.** The file has already run in
production; deleting it changes what a fresh database looks like and nothing about the one
that is live. The honest undo is a new migration that moves the shape forward, and that is
a release, which is why migrations are additive in the first place.

**A staged Android rollout is the real rollback.** Play's staged percentages exist so that
a defect reaches 5% of installs before it reaches all of them; a halt stops the next
percentage but cannot uninstall. That is the argument for the first stage being 5% and for
watching crash-free sessions for a day rather than an hour.

## 6. What "healthy" looks like, in the first hour

| Signal | Where | Bad value means |
|---|---|---|
| `/health` on all **eight** Workers | `curl` | a binding is missing; the JSON names which |
| `X-Request-Id` present on every response | any client | the kernel did not handle the request |
| 401 rate | logs | a client shipped with the wrong Firebase project |
| 429 rate | logs | the limiter is doing its job, or a client is looping — check `Retry-After` |
| `X-App-Check` on responses | logs | a large `NONE` share means the app is not attesting |
| `undal_notifications.detail` | SQL | `unregistered` climbing means tokens are stale after an update |
| `prove` on a read replica | SQL | **never** the proofs: they write. Run `db-health` instead |

The four numbers that turn a bad release into a support queue, in order of how often they
have actually been wrong: the Firebase project id, the Supabase anon key, the internal
secret's *name*, and one missing migration. Every one of them is checked by a step above.

The current deploy plan includes **eight** Workers: `admin`, `core`, `dispatch`,
`hybrid`, `hybrid-core`, `notifications`, `realtime` and `tracking`. A plan is not proof
that any of them is deployed or reachable. `brain` and `advanced-brain` are not separate
Workers in this tree.

Set `SUPABASE_DB_URL` in a protected environment, then run
`node scripts/launch-check.mjs --json`. It uses a repeatable-read, read-only transaction
and returns `go` (0), `watch` (1), or `stop` (2), including missing/invalid signals. Avoid
`--dsn` because it exposes the connection string in the launching process arguments; the
child receives it in its environment, which is still accessible to privileged processes.
Only on an empty disposable database, `UNDAL_SCRATCH_DB_URL=… node
scripts/prove-launch-signals.mjs` exercises missing/mismatched ledgers and pending retry
ages, then rolls back. Never run that fixture-writing proof against production.

## 7. The 02:00 page

1. **Is it us?** `curl -sS https://core.api.undal.bsdc.info.bd/v1/health | jq`.
   A `200` with `ok: true` means the Worker is up and the problem is a route, a client, or a
   binding it reports as missing.
2. **What changed?** `gh release list --limit 5` and the deploy log for the last tag. If the
   page began within an hour of a deploy, roll the gateway and Pages back first — that is
   under a minute and answers "was it this release" without reading any code.
3. **Is the database up?** `node scripts/db-health.mjs`. It is read-only on purpose; the
   proofs write fixtures and are for CI.
4. **If money is involved** — a COD lock, a remittance, an invoice — stop. `10-as-built.md`
   §12 and §13 describe the refusals; `adjust_remittance` and `open_dispute` are the two
   audited doors. A finance fix typed directly into the database is the one action with no
   rollback and no audit entry.
5. **When it is fixed**, write the entry in `09-response-log.md` *before* closing the
   incident. The next person to read it is the person on call next month.

## 8. The queue page: `outbox-dead`

A dead letter is the only state the delivery queue cannot recover from, so this page is read
differently from the others: something has *already* failed permanently and the question is
not "is it up" but "who was never told".

1. **Open `/admin/insight/` → Delivery queue.** The dead letters are under the five counters,
   with the message kind, the attempt count and FCM's own reason. The reason is FCM's, truncated
   at 300 characters at write time — it never contains a customer's address.
2. **Read the reason before doing anything.** `unregistered` is a phone that was wiped: the
   customer will re-register on next sign-in and there is nothing to fix. A `4xx` on a payload
   is a code defect that will repeat for every order. A `5xx` that ended in `dead` means the row
   exhausted `max_attempts` — five attempts, `2, 4, 8, 16 …` seconds apart, capped at ten
   minutes.
3. **Check the breaker before re-sending anything.** A channel that was open when a row was
   claimed leaves the row `inflight` rather than retried, and `reap_stale_outbox` counts the
   attempt two minutes later. If `/admin/insight/` shows a queue that is growing and a channel
   that is not draining, the dependency is still down and a manual retry only spends the same
   budget again.
4. **The lease tells you whether the drain is running at all.** `outbox.drain` should be taken
   for 45 seconds every minute. A lease that is held with an expiry in the past is an instance
   that died mid-run; a lease nobody has ever taken is a cron that is not firing — and those two
   need different phone calls.
5. **The settlement page is the other half.** `Settle this window` freezes the ledger for a
   window; a window that is already settled comes back as "already settled" rather than as an
   error, because the second click after a click that did not seem to land is the correct thing
   to do. The daily run settles yesterday on its own.

## 9. Handover checklist

- [ ] Every secret in §3 set in the `production` environment, and no secret in a tracked file.
- [ ] `wrangler rollback` practised once on a Worker nobody minds.
- [ ] Play: all three flavours exist, the first AAB is on `internal`, and staged rollout is 5%.
- [ ] App Links verified: `assetlinks.json` lists two fingerprints, and a link on a real
      phone opens the app rather than the browser.
- [ ] `/help/`, `/terms/`, `/privacy/`, `/licence/` reachable in both languages.
- [ ] The **44** proofs reviewed and green on a database built from nothing this morning, and
      `node scripts/launch-check.mjs` says `go` against the live database.
- [ ] `npm run lint` green — fifteen gates, including `lint-docs`, `lint-txn` and the
      generated-file checks (`gen-android-channels`, `gen-earnings-parity`).
- [ ] The suite at **124 files / 2426 tests**, and `feature-registry.mjs --check` (**278 routes**).
- [ ] LOSDA signed. Without it there is no commercial operation to release (`14-handover.md` §3.3).
- [ ] This page printed and in the same drawer as the phone.

`14-handover.md` is the successor's entry point; this page is the procedure it points at.

### Governance hold (Response 56)

The 44 SQL proof files are not all green or registered. In particular, the broader
`prove-governance.sql` still fails; do not interpret the focused audit proof as payout
release approval. Service-role calls do not propagate the staff JWT to SQL audit and
scope readers, and session-bound MFA is absent. Payouts now reserve each ledger row uniquely, but actor binding and
net settlement remain unproven. The balance is a gross eligible-row preview, not a
reconciled amount, and its two reads do not share a snapshot. Keep admin deployment held.
The launch scripts accept single-host PostgreSQL URLs with a limited set of libpq
query options; unsupported options fail closed. Split credentials are passed to psql
in its environment, not argv, but privileged local processes may inspect them.
Do not run the scratch proofs against production. The separate database workflow is
not covered by the Worker deployment hold.

### Payout claims migration review (Response 57)

`0214` obtains a write lock on payouts, rejects overlapping active payout ledger rows,
null/duplicate/empty arrays and missing references, then backfills reservations. A failure
means finance must reconcile the historical rows; do not suppress it or pick a winner
automatically. Validate a production-sized copy and plan lock time before any apply.
Pending, approved and paid payouts reserve their rows; rejected payouts release them.
The database constraint covers concurrent row reuse, not actor identity, an external bank
transfer, negative adjustments, ledger edits by privileged roles, or all settlement paths.
The preview fails closed above 500 source rows or active payouts or on missing exact counts.
Do not run either payout proof against production: both commit and delete scratch fixtures.
