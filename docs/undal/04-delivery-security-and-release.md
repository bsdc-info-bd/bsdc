# Undal CI/CD, security, testing, deployment and launch gates

## 1. GitHub Actions delivery design

This is a browser-operated release workflow: maintainers use GitHub Actions UI / pull requests and encrypted repository or environment secrets; the workflows perform build, test, deploy and artifact publication. Do not require the maintainer to install a local SDK, run a terminal command, or upload a production secret into source. GitHub runner commands are implementation details of automation, not manual operator steps. Use pinned action SHAs for supply-chain-critical third-party actions, minimal job permissions, protected production environment approval, concurrency groups, and no secrets in fork PR jobs.

| Workflow (planned; reconcile with existing names) | Trigger / gates | Output |
|---|---|---|
| `undal-ci.yml` | PR/push/workflow_dispatch; format, lint, TS strict typecheck, unit/property tests, coverage floor, dependency audit/SBOM, secret scan, source line ceiling, contract compatibility, web build, Worker tests, D1 migration tests, SQL replay/RLS proofs, accessibility and responsive browser suite. No production secrets on PR. | Check summary + test/build artifacts; never deploy production from arbitrary feature branch. |
| `undal-db.yml` | `workflow_dispatch` protected environment; migration dry-run/proof first, checksum/order check, lock/timeouts, preflight backup/recovery gate, then apply ordered migration via approved Supabase connection; post-migration assertions and audit evidence. Production requires approval. | Applied migration revision and proof artifact; stop on mismatch; no auto-destructive rollback. |
| `undal-deploy.yml` | PR creates Pages/Workers preview only where configured; protected main/tag release deploys Pages + ten Workers from the same commit SHA, with per-service scope and staged rollout. Validate custom domains/route bindings and secrets preflight. | Deployment URLs, deployed SHA, health checks and rollback target in run summary. |
| `undal-android.yml` | PR: debug build, tests, lint, Compose screenshot/UI tests, dependency checks, Room migration tests. Protected release dispatch/tag: build customer/partner/rider APK + AAB, sign with existing/approved keystore, verify signatures/package IDs, generate checksums/provenance, upload to GitHub Release/Actions artifact. | APK/AAB artifacts and mapping files; never publish if signing secrets absent or signature verification fails. |
| `undal-policy-eval.yml` (optional) | Manual or scheduled shadow scoring once genuine consented datasets exist. No sample/fake seed data. | Aggregate metrics only; no personal location export. Scheduling is not part of the no-cron operational guarantee. |

Prefer adapting proven existing workflows (`ci.yml`, `deploy.yml`, `database.yml`, `android.yml`) rather than duplicating their environment setup. Current repo already runs TypeScript tests, migration proofs, Android CI and Pages/Worker deployments, and uses ordered Supabase migrations through `0153`; audit the current workflow matrix and branch gates before adding Undal jobs. Pin exact Node/JDK/Gradle, action versions, npm lockfiles and Gradle dependency verification. Avoid `latest` and unreviewed floating tags.

### Android signing pipeline

- Create/retain a release keystore in a protected workflow only when absent; keystore bytes are stored as a GitHub Actions encrypted secret (base64 transport is acceptable only inside workflow, never logged) with `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`. If generated in Actions, persist it immediately as an encrypted GitHub secret using GitHub API permission only when repository policy allows; otherwise use an approved offline secret provisioning screen. Never publish a newly generated key as an artifact, and never regenerate the production key after Play distribution.
- Use separate package IDs and Firebase app registrations per Undal role; check app signing certificate fingerprints, Android App Links SHA-256 association, target SDK and Play policy. The workflow produces signed `.apk` and `.aab`; run `apksigner verify`, inspect package/version, verify AAB signature, archive R8 mapping and checksum. Signing credentials never appear in logs or build metadata.
- Workflows may execute Gradle/SDK commands on GitHub-hosted runners. The no-CLI requirement means the tablet user only uses browser UI; it does not mean builds can occur without a runner/toolchain.
- FCM runtime alert design: service account JSON is an Actions/Cloudflare secret, private key redacted; HTTP v1 OAuth2 token minting uses a vetted implementation. A data-only alert is not an OS-guaranteed notification/sound. Provide fallback in-app inbox + visible notification when allowed; test foreground, background, process-death (not force-stopped), locked, Doze, permission denied, token rotation, offline reconnect and app upgrade. Do not design abusive/unbounded looping audio; user controls, channels, accessibility, sound duration and battery/privacy compliance are mandatory.

## 2. Secret checklist (names only; values never committed)

GitHub Actions repository/environment secrets; split by protected environment and by least-privilege deploy target:

- `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` with only Pages/Workers/deployment binding permissions needed.
- `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_DB_URL` (transaction-pooler connection for migrations; production protected environment). Avoid `SUPABASE_SERVICE_ROLE_KEY` unless documented route-specific necessity, never in client build.
- `FIREBASE_PROJECT_ID`, Firebase app IDs / web config (public config is not an authorization secret); OAuth provider configuration completed in Firebase console.
- `FCM_SERVICE_ACCOUNT_JSON` (only notifications Worker deployment/runtime), `FCM_PROJECT_ID`; support key rotation and service-account minimum role.
- `IMGBB_API_KEY` for explicitly public image upload only, kept server-side and rate-limited; do not commit or hardcode the user-supplied key. Treat any disclosed live value as compromised and rotate.
- `CLOUDINARY_CLOUD_NAME`, secure signed-upload credentials (`CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` only server side), `CLOUDINARY_PRIVATE_UPLOAD_PRESET` if actually compatible with authenticated/private upload. Unsigned upload preset may be restricted to public media only; verify policy before using.
- `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`; encrypted long-term backup and release process documented without storing backup in repository.
- `UNDAL_PUBLIC_ORIGIN`, `UNDAL_ADMIN_ORIGIN`, API origin allowlist, `ANDROID_APP_LINK_CERT_FINGERPRINTS`, worker deployment names/domains and non-secret feature configuration. Origins must be validated against explicit allowed domains to prevent arbitrary host injection.
- Admin break-glass account bootstrap must use Firebase console/approved provisioning, MFA, limited account, and audited role grant. Never place email/password in workflow text or source.

Never expose any secret under `VITE_*`, `BuildConfig`, D1 binding to browser, public Pages asset, APK resource, URL query (except required vendor API key request format strictly from server), log, artifact or generated docs. CI includes a secret scanner with allowlisted false-positive rationale and dependency/license inventory.

## 3. D1 and Supabase migration/deploy rules

- Every migration has a unique increasing prefix, transaction where supported, explicit lock/index plan, idempotency where safe, and a test for upgrade from the currently checked-in schema. Avoid modifying an already applied migration. `undal` migration must not touch `public`/`bsdc` marketplace tables except a specifically reviewed auth trust integration.
- D1 schema migrations are separate from Supabase and are tested against a local in-memory D1 emulator in CI, then applied to preview/staging binding before production. D1 stores only ephemeral rider live position. Deploy Worker code only after bindings/secret presence and compatibility checks.
- Backward-compatible rollout: expand columns/functions → deploy dual-compatible code → backfill only real data if approved → switch reads/writes → remove unused schema in a later reviewed migration. For destructive operation, stop and require human approval; backups and restore proof precede production change.
- Pages and Workers deploy from the same commit; health checks verify build SHA, migration compatibility, public empty state, protected admin denial, CORS/CSP, and dependency readiness. Roll back code to known-good revision while leaving forward-safe schema in place; never blindly reverse accounting data.

## 4. Required automated test layers

1. **Static:** formatter, lint, TS `strict`, Kotlin lint, SQL lint, 700-line guard, dependency pin/license scan, Android permissions/manifest policy, no secret literals.
2. **Unit/property:** money/rational rounding, fees, ranking determinism and invariants, route geometry, timezone periods, state transitions, idempotency, QR expiry/replay, FCM signing/serialization, image upload validation and redaction.
3. **Database proof:** replay all migrations from clean schema; role matrix RLS tests; view/RPC allowlists; concurrent order checkout; offer race; journal balanced constraint; deadlock/lock timeout behavior; audit append-only; privacy/deletion behavior. No seed or demo fixtures in deployed environments; tests can use disposable synthetic records only in isolated ephemeral test DB and must assert isolation/cleanup.
4. **Integration:** Workers bound to Supabase/D1 emulators or fakes with exact contract; injected timeout, 429, invalid JWT, stale policy, retry, duplicate outbox, D1 purge failure; verify no secret-bearing payload.
5. **Web UI:** Playwright at 200px, 320px, 768px, 1024px, 2560px and 5000px; overflow detection, keyboard/screen reader semantics, loading/error/empty states, admin authorization, route map interactions, public SEO markup. 50px is exploratory stress, not supported full usability. Map has list/table fallback and respects reduced motion.
6. **Android:** Compose tests per role, Room migrations/offline replay/account switching, deep links, location permission denial/background changes, QR scan invalid/replay, FCM process states and notification permission; device/emulator matrix for min supported and current Android. Physical-device release acceptance required for OEM battery restrictions and actual push behavior.
7. **Operational:** synthetic health endpoints contain no PII; alert on queue/outbox age, FCM failures, DB connection exhaustion, purge failures, stale device rate, unmatched ledger journal, statement mismatch, error budget. Test backup/restore and release rollback. Do not call a CI build “production verified” until real provider integrations are exercised in protected staging.

## 5. Deploy/release topology matrix

| Product/service | Cloudflare target / domain | Required config / data boundary |
|---|---|---|
| Customer web | Pages `undal-mn-bsdc`, `undal.bsdc.info.bd` | API origin allowlist, Supabase public settings as applicable, canonical SEO origin; public route data is safe to cache. |
| Admin web | Pages `undal-admin-bsdc`, `admin.undal.bsdc.info.bd` | No admin bypass credentials in bundle; admin API only; no authenticated/private content in shared cache. |
| Core | Worker `core`, `core.api.undal.bsdc.info.bd` | Supabase URL/publishable key, narrowly restricted database RPC credential if required; order/catalog contract. |
| Brain | Worker `brain`, `brain.api.undal.bsdc.info.bd` | Policy versions and explicit ranking config; no external AI API key. |
| Realtime | Worker `realtime`, `realtime.api.undal.bsdc.info.bd` | Auth verification, presence lease/stream bindings and alarm capability if chosen. |
| Notifications | Worker `notifications`, `notifications.api.undal.bsdc.info.bd` | FCM service account only; no notification payload; strict outbox signing. |
| Dispatch | Worker `dispatch`, `dispatch.api.undal.bsdc.info.bd` | Dispatch secrets/DB command permissions; candidate/offer policy. |
| Tracking | Worker `tracking`, `tracking.api.undal.bsdc.info.bd` | D1 binding; no Supabase location writes; lifecycle purge tests. |
| Hybrid core | Worker `hybrid-core`, `hybrid-core.api.undal.bsdc.info.bd` | Internal service auth, bounded workflow/outbox state. |
| Admin API | Worker `admin`, `admin.api.undal.bsdc.info.bd` | RBAC, audit, finance maker/checker; no bypass from browser. |
| Advanced brain | Worker `advanced-brain-ai`, `advanced-brain-ai.api.undal.bsdc.info.bd` | Versioned fare/batch rules; output math breakdown; no paid AI API. |
| Compatibility gateway | Worker `hybrid`, intended canonical Undal host (confirm `badc` typo) | Strict allowlist; no open proxy; deprecation/route contract. |

Before deployment, confirm each domain is owned/authorized, custom host routes resolve, CORS origins exactly match deployed Pages origins, Pages project has required functions routing, and Cloudflare plan supports bindings/alarms needed. Don't deploy all services just because the prompt lists ten; staged rollout and free-tier budget evidence are required.

## 6. Acceptance gates / no-go conditions

No production launch if: (a) RLS role-matrix proof is incomplete; (b) tax/commission/bonus/discount policy is unsigned; (c) private KYC is reachable from a public URL; (d) live rider location can be read by an unauthorized customer/vendor; (e) rider coordinates remain in Supabase or survive confirmed end-shift purge without an alert; (f) an order can charge amounts not recomputed server-side; (g) FCM failure can silently lose an order (database order queue is source of truth); (h) mobile force-stop sound is claimed as guaranteed; (i) weekly settlement is not reproducible from ledger; (j) an APK/AAB is unsigned or release signing key is not safely preserved; (k) domain/OAuth deep link ownership and privacy disclosures are incomplete; (l) actual empty database shows fake vendors or seed content; (m) any tracked source file exceeds 700 lines; (n) preview/production tests cannot identify exact deployed commit.

## 7. Operator guide outline (browser-only)

The future production guide must document the exact GitHub UI path for Actions secrets/environments, required protected approvals, Firebase OAuth app/provider setup, Supabase project auth trust and migration workflow, Cloudflare Pages/Worker binding/domain setup, D1 creation/binding/migrations, Cloudinary secure upload settings, ImgBB public-only secret configuration, Android signing key creation/backup, DNS/app-link verification, and rollback/escalation. It must clearly label one-time dashboard setup that cannot be automated safely. Never ask operators to paste credentials into chat or commit them. Every “green” step needs a machine-verifiable check and recovery instructions.
