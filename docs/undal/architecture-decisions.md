# Undal architecture decisions and delivery plan

**Decision status:** planning baseline. Provider account configuration, paid/free eligibility, deployment and production behavior have not been verified. No Undal schema or production environment is created by this document.

## 1. Product boundary

Undal is a new product in the BSDC repository, not an upgrade to BSDC Marketplace. Treat `undal.bsdc.info.bd`, `admin.undal.bsdc.info.bd`, the Undal Pages projects, five Undal Worker services, auth clients, database schema, FCM topics/tokens, secrets, storage buckets/presets, telemetry, and mobile application IDs as separately namespaced and deployed. Shared code can be proposed only after proving it is generic, dependency-compatible, secure across tenants, licensed, and independently tested. Never query or mutate BSDC production business data from Undal.

The existing repo is not an empty scaffold: its README describes many separate Vite/React sites, a large Supabase schema, Cloudflare Pages Functions, one separate Worker, Firebase projects, and a native Android app. Inspect the present commit and dirty files before assuming exact current reality. Do not restructure or rewrite existing BSDC files to make room for Undal. Reserve separate directories and migrations, isolate CI path filters, and avoid changing shared root workflows until the Undal build can be added without weakening BSDC gates.

## 2. Decisions and conflicts to resolve explicitly

| ID      | Topic                          | Proposal / resolution gate                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------- | ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ADR-U01 | Relational database            | The written request first says share Supabase, then explicitly says CockroachDB and says not to use TiDB. Use **Undal-only CockroachDB/PostgreSQL wire-compatible source of truth provisionally**, because the later instruction is more specific. Confirm before implementation and verify current free-plan availability, connection limits, Postgres feature compatibility, pooling, schema/migration tooling, data export, backup and regional latency. Never silently reuse BSDC Supabase tables or apply Undal schema there.                                                                                     |
| ADR-U02 | Identity vs FCM                | Firebase Authentication may be reused only with distinct Undal client configuration, issuer/audience validation and explicit data/controller separation. Firebase is also the requested FCM provider. Do not allow a BSDC token to acquire Undal permissions just because UIDs match. The verified server-side identity is the authority; client role claims are not.                                                                                                                                                                                                                                                  |
| ADR-U03 | Backend topology               | Keep five independently observable Worker entrypoints: `core.api.undal.bsdc.info.bd`, `brain.api.undal.bsdc.info.bd`, `realtime.api.undal.bsdc.info.bd`, `notifications.api.undal.bsdc.info.bd`, `dispatch.api.undal.bsdc.info.bd`. Keep each service contract narrow and versioned. Pages can host the public app and admin panel, named projects `undal-mn-bsdc` and `undal-admin-bsdc`. Verify account quotas and domain/project access before wiring deploys. Avoid cross-worker public calls through localhost; browser APIs should use same-origin or configured HTTPS origins.                                  |
| ADR-U04 | AI/ranking                     | “Own AI” means transparent, bounded, deterministic ranking/dispatch/recommendation logic built from first-party event data, not an unsubstantiated claim of machine learning or world-best performance. Ship a rules-based, explainable baseline and shadow evaluation before any learned weights. No third-party AI API. Never infer protected characteristics. Provide opt-out, cold-start behavior, privacy limits and offline/no-history defaults.                                                                                                                                                                 |
| ADR-U05 | COD and weekly settlement      | Cash collection, vendor commissions, tax, rider fares, incentives, discounts, penalties, fee allocation and invoice timing need a signed-off financial rules table before code. Use integer poisha arithmetic, immutable ledger entries, idempotent posting and reconciliations. Scheduled Friday/Saturday work needs a reliable trigger (e.g. Actions schedule plus idempotent catch-up/admin retry) or an explicitly accepted on-demand generation model. “No cron” and guaranteed unattended weekly generation conflict; the system must not claim reliable automatic settlement without a scheduler/recovery path. |
| ADR-U06 | Push and alert sound           | Use FCM HTTP v1 with service-account credentials on a server-only boundary; send data-only payloads if required by the product, bounded payloads and short-lived opaque IDs rather than private order details. Android OS policy, force-stop behavior, Doze, notification permission, battery controls, network availability and Play policy prevent a guarantee that an app can always be woken or play an unlimited sound when killed/force-stopped. Design/test best-effort urgent delivery, channels and user-controlled sound; state the supported lifecycle explicitly. Never promise impossible behavior.       |
| ADR-U07 | Sensitive uploads              | Public menu/cover imagery may use ImgBB only after the upload is proxied/validated and the key is stored as a secret. Never place an API key (including one copied into an issue/prompt) into Vite/client code or documentation. Identity, KYC, banking and transaction evidence must be private, access-controlled, retention-limited and delivered only through authenticated authorization; an unsigned public Cloudinary upload preset is not adequate protection for sensitive records. Verify Cloudinary signed-upload/private-delivery configuration and provider plan before use.                              |
| ADR-U08 | Location freshness and cleanup | D1 can hold short-lived, minimized live location snapshots only, with authenticated writes, rate limits, timestamp/freshness and explicit delete-on-shift-end. Mobile location updates must respect Android permission/background restrictions and battery. 100 m thresholds are a client-side policy, not a guaranteed service interval. If a device disappears before requesting deletion, expiry/cleanup needs a trigger or opportunistic sweep; no background service/cron plus guaranteed immediate cleanup cannot all be promised simultaneously.                                                                |
| ADR-U09 | Routing/maps                   | OSM data requires attribution and a tile provider whose usage policy supports production. Public OSM raster tiles are not a free unlimited tile-hosting service. Validate current tile-use policy and OSRM/routing endpoint capacity, fair use, privacy, fallback and uptime; make provider endpoints configurable. Do not expose private addresses on public maps.                                                                                                                                                                                                                                                    |
| ADR-U10 | Scope claims                   | Do not target arbitrary “2,000+ working features”, “100,000 words”, “500k lines”, “20,000 lines each response”, “world's best”, “zero errors” or guaranteed exactly 30 agent turns. Maintain a traceable feature/test inventory. Count only verified, distinct, reachable behavior; code volume is not quality. Deliver in resumable small slices.                                                                                                                                                                                                                                                                     |
| ADR-U11 | Local CLI restriction          | The owner wants browser/GitHub Actions workflows from an Android tablet, not a desktop setup. Ensure deploy, migrations, Android builds, signing and release artifacts have documented Actions paths and approvals. Local CLI may be used by maintainers only when unavoidable and documented; never make it the only way the owner can perform routine releases. Keep signing credentials in GitHub secrets and never generate/reveal/store release private keys in source or public artifacts.                                                                                                                       |
| ADR-U12 | OAuth and phone auth           | Email/password, phone and Google/GitHub/Yahoo are requested but actual Firebase support, provider app approvals, phone/SMS costs, account linking, verification policy and app-review requirements must be checked. Do not fake unverified phone/email or add a provider until configured and tested. Clearly distinguish authentication from KYC and vendor/rider approval.                                                                                                                                                                                                                                           |

Any change to a provisional decision requires a recorded ADR: choice, alternatives, consequences, evidence, owner approval and migration/rollback impact.

## 3. Domain model and invariants

Define and review normalized entity and state diagrams before migrations. Initial domain boundaries likely include identity/profile, customer addresses, delivery polygons/coverage, vendor application and verification, vendor/store/hours/menu/category/inventory, basket/pricing quote, order/order lines, dispatch offers/attempts/assignment, pickup verification, route/location snapshots, delivery proof, reviews/support, money ledger, invoice/settlement, cash remittance, promotions, audit trail and notification outbox. Names and tables are proposals, not existing schema.

Required invariants:

- Money uses integer BDT poisha and a named rounding rule per calculation. Never use floating point to store or settle money.
- Every order has a server-authoritative immutable price quote snapshot with currency, component amounts, rule version, expiry, and traceable source. Recompute/reject stale quotes at checkout; never trust client totals.
- An order state transition is server-validated, authorized, idempotent, audited and atomic with its consequential ledger/outbox writes. Disallow skipped or repeated transitions except explicit safe retries.
- Vendor isolation, customer ownership, rider assignment, admin permissions and tenant/product boundaries are enforced in the database/service, not only in the UI.
- Empty stores and zones are valid; no fake fallback records or seeded demo orders.
- Every externally retried command has an idempotency key and bounded retry policy. Notification delivery is at-least-once with deduplication, not a false exactly-once claim.
- No raw document, phone, precise location, FCM token or payment evidence in logs or public payloads. Define retention, access audit and deletion policy before collecting data.
- Financial ledger entries are append-only corrections, not silent edits. Payout `verified` and `paid` are separate audited states, with immutable actor/timestamp/evidence.

## 4. Pricing/fare worksheet: block implementation until approved

The prose specifies: 25 BDT small-order fee only above a 100 BDT order threshold; 5 BDT of it to rider and 5 BDT to vendor; 15% partner commission; 5% tax; motorcycle 12 BDT/km and bicycle 8 BDT/km; 3% per-order rider bonus reportedly funded from vendor's 5% tax; SDR surge bands; rain 20% and storm 40% rider premiums; and traffic compensation per five minutes. These terms do not yet define a complete, unambiguous formula. They do not state whether tax applies to merchandise, delivery, commission, platform revenue or order subtotal; whether 15% commission is calculated before/after discounts; who bears 25% campaign discounts; precise inclusive/exclusive threshold; fare baseline, distance rounding, minimum fare, traffic multiplier/amount, surge selection in the stated ranges, surge payer/cap, batch reduction/bonus, cancellation fees, payout rounding or currency allocation.

Before charging money, produce an owner-approved table with input, formula, source, rounding, payer/payee, caps/floors, example and expected ledger postings for: ordinary, exactly 100 BDT, just above threshold, each vehicle, each weather, SDR boundary 0.5/1.0, empty orders/riders, traffic boundaries 4.99/5/5.01 minutes, discount/flash campaign, batch, vendor/rider cancellation, failed delivery, refund and manual adjustment. Add independent property and boundary tests plus conservation reconciliation: customer collected amount = all allocated amounts, tax/fees, vendor payable, rider payable and platform amounts, with every rounding remainder assigned explicitly. “100% accurate” is a target validated by these proofs, not a guarantee.

## 5. Security, privacy and abuse controls

- Threat-model every public endpoint and Worker-to-Worker credential. Validate Firebase JWT signature, issuer, audience, expiry and revocation strategy; use least-privilege DB roles and explicit request authorization.
- Strong staff RBAC, step-up authentication, short sessions, secure account recovery, no shared admin password, immutable audit events, dual-review for sensitive payouts/identity decisions and rate-limited emergency controls.
- Protect against IDOR, replay, duplicate checkout, order price tampering, rider location spoofing, QR replay/forgery, webhook spoofing, malicious image MIME/polyglot content, SSRF, open redirects, injection, abuse/rate exhaustion and service-account exposure.
- QR codes carry signed, short-lived, one-use opaque pickup tokens—not names, phone numbers, full order content or predictable order IDs. Pickup scans require server validation, correct rider/order/vendor, expiry and atomic single use.
- Use signed or otherwise private Cloudinary delivery for sensitive docs; signed upload authorization, size/type/magic-byte validation, private access control, lifecycle and delete process. Do not make IDs/bank documents publicly retrievable through an “unsigned preset”.
- Apply data minimization: show a rider only the customer/vendor details necessary for an accepted assigned task; customer sees rider location only while the delivery needs it; admin map accesses are role-scoped and audited. Default admin map to aggregates until an authorized, operationally necessary detail view is selected.
- Collect face/selfie verification only after a documented legal/privacy review and consent/retention design. A selfie image alone is not liveness or identity proof. Never upload sensitive verification selfies to a public image host.
- Test negative authorization paths against deployed-equivalent APIs and database policy. A UI-hidden control is not access control.

## 6. Bounded system layout

### Web: `undal-site/` and `undal-admin/`

Proposed independent React/Vite/TypeScript apps and separate Cloudflare Pages projects. Customer web must support iOS browser use, SEO/prerendered public vendor/category pages, Bengali and English, address selection and an empty-vendor state. Admin must be staff-only, noindex, secure, keyboard/touch usable, and keep the dispatch/live map separate from general reports. Avoid placing private user data in HTML metadata, shared caches, page source or public sitemap.

### Five Workers

- **Core** — versioned authenticated API; order/menu/vendor/customer commands and queries; server-side DB access; validation/idempotency.
- **Brain** — deterministic explainable recommendation/ranking and fare/dispatch scoring functions; no authority to post arbitrary orders or ledger entries.
- **Realtime** — short-lived location/presence snapshots and subscriptions; strict authorization, rate limits, freshness and lifecycle cleanup.
- **Notifications** — FCM HTTP v1 service-account boundary, outbox consumption, provider response tracking, retry/deduplication, token revocation.
- **Dispatch** — candidate selection and expiring rider offers, accept/reject/reason, assignment race handling, fallback/reassignment and audited manual overrides.

Confirm whether Cloudflare Durable Objects, Queues, D1, Workflows, Cron Triggers or other components are included in current free tiers and fit each consistency requirement. Do not assume five Workers imply five databases, free unlimited state, reliable cron, true WebSockets, or global low latency. Prefer transactional records in relational DB; D1 is deliberately limited to location snapshots if the owner confirms it. Keep Worker secrets distinct; never share a broad DB credential with a browser.

### Android customer/partner/rider experiences

Use repository-compatible native Kotlin/Compose only after inspecting current Android modules and Gradle versions. If multiple role apps are required, decide separate application IDs, signing, update channels, minimum Android version, Play policy and release ownership before copying modules. Vendor and rider are Android apps; iOS customer access is via web as requested. Use Room only for safe offline caches and queues, never as financial/order authority. Sensitive caches clear on sign-out and account switch.

### Release automation

Add isolated GitHub Actions path-filtered CI for each app/Worker, schema-from-empty tests and idempotency checks, contract/integration tests, browser tests, Android unit/instrumentation tests, artifact signing and SBOM/licence/security checks. Production deploys should require protected environments, explicit migration approval, staged rollout/health checks, safe rollback and a deploy summary. No raw secrets in build logs/artifacts. Do not change existing BSDC workflow semantics to shortcut an Undal deployment.

## 7. Build sequence: complete slices, not one enormous rewrite

### Planning response A — repository and product discovery

Read the BSDC architecture, current dirty-tree diff, every relevant workflow, Android app, Supabase/Firebase boundaries, licensing and security runbooks. Identify exactly what can be reused versus isolated. Confirm ADR-U01/U05/U06/U07 with the product owner. Produce system context, data-flow/threat model, route/entity/state map, provider free-tier evidence, unresolved decision register, migration/recovery plan and a test strategy. Do not claim that the entire platform is understood from a README.

### Planning response B — executable roadmap and acceptance contracts

Write short, versioned product/technical docs; schema/API/event contracts; order-state and fare worksheet; first domain migration plan; role matrix; location/FCM feasibility matrix; secret/provider checklist; design tokens/assets plan; CI matrix; dependency graph; release gates; owners and risks. For each slice declare exact tests and real account/config prerequisites. Stop for unresolved decisions rather than guessing at billing or security.

### Delivery slices (continue as needed; turn count is not a quality criterion)

1. Isolated Undal repository layout, domain glossary, tokens, logo exports, accessibility primitives, localization setup and empty-state contract.
2. Auth identity boundary, registration/login/account recovery, customer address setup, secure session transition and role/approval state.
3. Cockroach-compatible schema/migrations, DB role model, RLS/authorization strategy, audit/idempotency/outbox, empty-schema and replay tests.
4. Vendor/home-chef/rider onboarding, document checklist, private uploads, moderation review, map pin/geofence and hours. Keep drafts/resume and rejection reasons.
5. Catalog/menu/category search, inventory/hours/pause, discovery/search, ranking explainability and empty service area/vendors states.
6. Customer basket, price quote, COD checkout, delivery-vs-pickup (if supported), address confirmation and order confirmation with server-derived amount.
7. Partner incoming-order flow, alert delivery, preparation time 1–200 minute validation, availability/offline handling, acceptance/decline and unreachable-vendor recovery with bounded timer.
8. Dispatch/rider offer/accept/reject reason, eligibility, collision-safe assignment, route summary, pickup QR, status changes and fallback/reassignment.
9. Rider shift/selfie/availability/location, navigation intent, privacy/100m policy, D1 lifecycle/expiry and customer/vendor/admin authorized live view.
10. Financial ledger, approved exact fare/fee/tax/discount formulas, invoice generation, immutable statements, cash transfer submission/review and Friday/Saturday reconciliation.
11. Admin operations: role-specific queue, vendor/rider review, live order exceptions, zones/polygon validation, pricing controls, fleet map, intervention audit, user support and reports.
12. FCM HTTP v1, notification outbox, sound/channel UX, user permission settings, token lifecycle and lifecycle-specific Android integration tests.
13. Reviews/ratings/reminders/reorders, non-ad discovery recommendations, ranking quality measurement and privacy controls.
14. Web SEO/prerender, Android signing/artifact workflow, app links, WCAG/200–400 px responsiveness, performance/battery/network tests, release/runbooks and staged production verification.

A slice can be split further. Each slice must include a real integrated path, loading/empty/error/offline/permission-denied states, auth boundary tests, accessibility and deterministic tests. Never mark a feature complete because a button or table exists.

## 8. Objective testing and rollout gates

### Deterministic domain and accounting

Test property/boundary cases for all pricing and state machines, rounding, threshold edges, concurrency, idempotent retries, stale quote expiry, clock/time-zone boundaries, daylight/date handling, canceled/failed orders, duplicate/out-of-order provider events, and ledger balance/reconciliation. Test totals independently from UI implementation. Use Bangladesh time for business week cutoffs and record timezone explicitly.

### API/security/data

Build schema from empty, apply twice, assert least privilege and policy coverage, exercise two customers/two vendors/two riders plus admin roles, deny cross-tenant IDs, verify atomic transitions, test rate limits, malformed payloads/oversized bodies, secret redaction, replay, stale JWT, revoked tokens, QR reuse and sensitive-document access denial. Use synthetic records only in isolated tests; do not seed or expose fake production customer data.

### Browser/Android

Browser production build at 200, 320, 375, 768, 1024 and desktop widths; Bengali/English; keyboard/touch/screen reader/reduced motion; no vendors; no zone; offline/slow connection; denied location/camera/notification; refreshed deep links; checkout failure/retry; duplicate taps; interrupted uploads; account switch. Android test API levels and permission states, Doze, locked screen, force-stop, app swiped away, background restrictions, battery saver, connectivity loss, notification denial, channel disabled, FCM token rotation and OEM behavior. Record observed limits, not universal claims.

### Provider-backed release verification

Use a dedicated staging project and non-personal synthetic accounts. Verify database connectivity, FCM credentials, upload/privacy access controls, Pages hostnames, Worker bindings, D1 usage, push delivery and cleanup, routing provider policy, migrations and rollback. Production tests must avoid creating real orders, sending real cash, uploading identity documents or notifying real users without explicit approval.

Every gate records commit SHA, workflow/run link, environment, command/step, exact pass/fail and limitations. A green CI run does not establish free-plan availability, correctness of cloud secrets, production DNS, push reliability, policy compliance or delivered physical payments.

## 9. Release readiness checklist

- [ ] ADRs approved; provider accounts and free quotas verified from current provider sources.
- [ ] Undal isolated domains, project IDs, database, Firebase app, Worker secrets and media policies.
- [ ] Approved money formulas, settlement cutoffs, tax interpretation and signed-off sample reconciliations.
- [ ] Privacy/legal review for KYC, location, face images, personal data retention and COD handling.
- [ ] All data and endpoint roles tested positive and negative; audit, backup, restore and deletion rehearsed.
- [ ] No seeded/demo production data; empty customer/vendor state confirmed.
- [ ] Build/test/deploy workflows green; release signing secrets protected; artifacts reproducible and downloadable.
- [ ] FCM tested across documented lifecycle states; unsupported force-stop behavior honestly disclosed.
- [ ] Maps, tile attribution/terms, route provider capacity and actual service area validated.
- [ ] Rollback, incident contacts, stale location cleanup, failed notification, payout discrepancy and compromised secret runbooks rehearsed.
- [ ] Staged rollout approved; public launch claims limited to measured capabilities.
