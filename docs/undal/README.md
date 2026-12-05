# Undal — Response 1: Master Architecture & Execution Blueprint

**Status:** architecture baseline; the first implementation slice is the read-only core catalog in `workers/undal-core/` with schema migration `0154`.
**Scope:** standalone delivery product in the BSDC repository and shared Supabase/Firebase projects, with strict `undal` data isolation.  
**Planning follow-up:** `05-response-02-repository-audit-and-ux-spec.md` records the deeper source audit, role-specific UX flows and the Response 3 entry gates.
**Repository baseline inspected:** branch `arena/34be6c3f-bsdc`, base `ce3d5f2`; the pre-Undal baseline had 153 ordered Supabase migrations through `0153`; this implementation adds `0154`, native Android is in `android-app/`, existing customer/community web is `main-site/`, the staff console is `admin-site/`, the existing FCM worker is `push-worker/`, and deploy/test workflows already exist under `.github/workflows/`. No Undal delivery worker suite or Undal applications were found in the inspected tree. This plan therefore treats Undal as a new product, not an extension of BSDC marketplace tables or screens.

## Decision record — constraints reconciled before implementation

1. **Database:** use the requested shared Supabase PostgreSQL project and a private `undal` schema. One later paragraph says CockroachDB; that conflicts with the repeated “Supabase primary database / no CockroachDB” requirements and is rejected. No marketplace tables are reused for Undal business data. Firebase may be shared for authentication/FCM, with separate Undal app identities, roles, topics, and token records.
2. **Workers:** the latest detailed topology specifies 10 workers; an earlier paragraph says 5. Plan for 10 logical services, but do not deploy ten copies of shared code or claim ten are required for scale. Separate deployables should be justified by security, release, and ownership boundaries. `hybrid.api.undal.badc.info.bd` contains a likely `badc` typo; configure the supplied intended domain only after owner confirmation. Until then, use the canonical `hybrid.api.undal.bsdc.info.bd`.
3. **Repository fit:** preserve existing BSDC product behavior and workflows. Add Undal-specific directories (`apps/`, `workers/`, `packages/`, `android/`, `supabase/undal/`) only when the implementation response creates real code; for the current plan, the design uses the repository's existing `main-site`, `admin-site`, `android-app`, and `supabase/migrations` conventions and proposes isolated product directories below.
4. **Unverifiable guarantees:** “zero latency”, “no errors”, “world’s best/proven”, 500,000 lines, and thousands of genuinely working screens are not testable acceptance criteria. No code-count or screen-count quota will be used. A feature is done when its contract, threat model, implementation, tests, observability, and recovery behavior pass. Keep every source file under 700 lines (CI-enforced); use a lower preferred ceiling of 350 lines for business logic.
5. **Android/FCM limits:** an app cannot guarantee sound after the user force-stops it, disables notifications, revokes permissions, or the OS/FCM suppresses delivery. High-priority data-only FCM is best-effort, not an always-on socket or guaranteed wake lock. A looping audible alert requires a delivered message, a permitted notification channel and user-visible notification, and a compliant foreground/service or activity path; Android 13+ notification permission and Android background execution rules apply. No design will promise sound while the app is killed in every condition. Test supported states on physical Android versions and show a durable in-app order queue as the source of truth.
6. **Presence:** a server cannot proactively detect a two-second disconnect without receiving missed-heartbeat evidence and running a timer/alarm. Workers have no perpetual process. Use client heartbeat + lease expiry, and present “stale / presumed offline” at `last_seen + 2 seconds`; push an update on the next request, stream event, or supported Durable Object alarm. Never represent a network partition as certain device shutdown.
7. **Weekly jobs:** “automatic, no cron” conflicts with a guaranteed Friday/Saturday invoice generation time. Avoid a fragile scheduled-only ledger. Keep immutable order-level ledger entries, then materialize each weekly statement idempotently on first weekly request/closeout and via an explicit admin action; if calendar-time automatic generation is a hard requirement, approve a scheduled trigger (GitHub Actions schedule or platform cron) with catch-up. The invoice is never the accounting source of truth.
8. **Private uploads:** an unsigned Cloudinary preset is not a secure private-document boundary. Sensitive KYC and invoices must be uploaded using a short-lived, server-signed authenticated upload or a narrowly scoped signed upload policy; private/authenticated delivery URLs and access controls must be verified. Public ImgBB is only for explicitly public imagery. Never put provider keys in app bundles. The API key embedded in the request text is treated as exposed input and is not copied into repository files; rotate it if it is a live credential.
9. **Pricing/legal:** the prompt leaves tax base, tax jurisdiction, discount funding, traffic compensation amount/cap, and surge selection inside ranges undefined. This plan adopts explicit provisional formulas in `03-state-and-math.md` so tests can exist, but production launch requires Bangladesh accounting/legal approval and a versioned signed-off pricing policy.
10. **License:** the requested PASVL_LOSDA URL is the intended license reference, not a license text copied into this repository. Before applying it to new files, verify the exact terms, compatibility with the repository’s existing root license and dependencies, and the required notices. Do not silently replace root `LICENSE`.

## Product boundaries and ownership

- **Customer web:** `apps/undal-web/` (React + Vite + TypeScript, Cloudflare Pages project `undal-mn-bsdc`). Search, empty-state discovery, cart, COD checkout, order timeline, live map while assigned, account, reviews, support, and SEO-rendered public landing/category/store pages. No advertising or paid ranking slots.
- **Admin web:** `apps/undal-admin/` (React + Vite + TypeScript, Pages project `undal-admin-bsdc`). RBAC-gated operational console; live map, dispatch/order tower, onboarding/KYC decisions, catalog moderation, zones, pricing, disputes, ledger/invoices, audit, reporting. Deep links never authorize an action; every action rechecks server permissions.
- **Android:** proposed `android/` product modules (or a clearly isolated `android-app/undal` module if Gradle topology makes that safer). Three app flavors/build targets: customer, partner, rider. Native Kotlin/Compose, Room offline queue, camera/QR scanning, app links. Build product modules separately from existing BSDC app. HTTP/3 is an optimization, never a correctness dependency; use a tested OkHttp/Retrofit fallback and WebSocket/reconnect backoff.
- **Services:** `workers/{core,brain,realtime,notifications,dispatch,tracking,hybrid-core,admin,advanced-brain-ai,hybrid}/` with shared `packages/contracts`, `packages/auth`, `packages/money`, `packages/geo`, `packages/observability`.
- **Database:** append-only ordered migration files in existing `supabase/migrations/` with `undal` schema-only migrations and local proof coverage. Ephemeral rider coordinates reside only in D1; Supabase stores no live coordinate history.
- **Brand:** inspect the existing four files under `brand/undal/` as logo/reference assets before making new artwork. Do not use raster JPEG logo art as an application icon without checking source resolution, crop, transparency, and trademark approval.

## Visual/reference review (assets actually present in this checkout)

The repository contains four square, photographed/embossed-style logo references, not Foodpanda/Uber Eats screen captures: a dark green `undal` customer mark, a crimson/burgundy variant, a green `undal partner` chef identity, and a green `undal rider` helmet/bicycle identity. Their common motif is a friendly bird carrying a tied food bag inside a circular border, with role cues in chef hat / rider helmet and clear role wordmarks. Use the motif as recognition, not as a claim that these are approved vector launcher assets. The images have paper/texture, perspective/lighting, and embedded wordmarks; create or obtain production SVG/adaptive icon variants with legibility testing rather than tracing unseen details.

Use the proposed tokens as semantic roles: crimson-coral `#E21B70` for brand/action; dispatch green `#06C167` only for positive/available states; charcoal `#141414` for text/surfaces; alabaster `#FAFAFA` for canvas; plus accessible success/warning/error/info tokens. Check WCAG contrast and do not rely on color alone. Avoid Foodpanda/Uber trade dress copying. Responsive target widths are a stress test, not a promise that every 50px viewport can display full workflows: at 50–199px collapse to icons/stacked controls, hide nonessential columns, preserve accessible names, and allow intentional vertical scrolling. No horizontal page overflow at supported viewport tests; minimum comfortable interactive target sizes still apply.

## Proposed directory layout (implementation target, not all created in Response 1)

```text
apps/
  undal-web/                 # Customer web + public SEO routes, Pages project
  undal-admin/               # RBAC console, Pages project
workers/
  undal-core/ brain/ realtime/ notifications/ dispatch/
  tracking/ hybrid-core/ admin/ advanced-brain-ai/ hybrid/
packages/
  contracts/ auth/ money/ geo/ ranking/ ui/ observability/ testkit/
android/
  customer/ partner/ rider/ shared/{network,data,design,auth,location}/
supabase/
  migrations/                # existing ordered migration stream; undal schema only
  tests/undal/               # RLS and transaction proof suites
  undal/README.md            # product-specific data ownership and runbook
cloudflare/
  tracking-d1/migrations/     # D1 schema and purge invariants
.github/workflows/
  undal-ci.yml undal-deploy.yml undal-android.yml undal-db.yml
  # Names are proposals: reuse or split existing workflows after audit.
docs/undal/
  README.md                  # this blueprint and index
  02-data-and-contracts.md
  03-state-and-math.md
  04-delivery-security-and-release.md
  05-response-02-repository-audit-and-ux-spec.md
  06-response-03-core-catalog.md
```

**File rule:** Undal CI must scan source, SQL, configuration, and workflow files for the 700-line hard ceiling; generated build output is excluded. Migrations are also kept below 700 lines and split by concern. Any generated contract/client has a reproducible generator and checked-in source schema; do not manually edit generated output. Secrets, keys, Firebase JSON, keystore, PII exports, invoices and production data are always excluded from Git.

## Delivery sequence (30-response cadence interpreted as review gates, not volume quotas)

- **1–2: plan.** Response 1 records architecture, contract, math, threat boundaries, and pipeline plan. Response 2 audits the actual reference assets, existing migration/auth/workflow conventions, and turns unresolved policy into explicit ADRs / launch gates.
- **3–6: foundations.** Typed contracts/error envelope; migration/RLS proof harness; money/geo/pricing package; CI guardrails and preview-only shells with accessible empty states.
- **7–10: customer vertical slice.** Account/profile/location, merchant search, real catalog reads, cart/quote/checkout and idempotent COD order creation; integration proofs with no seed data.
- **11–14: partner.** Multi-step application, private evidence upload, compliance review state, store hours/menu/inventory, order accept/prep updates and realtime events.
- **15–18: rider/dispatch/tracking.** Eligibility/onboarding, shift/selfie, lease presence, dispatch offers/accept/reject, QR pickup, D1 location lifecycle and customer/rider map updates.
- **19–22: money/notifications.** Financial ledger, cod remittance evidence/approval, immutable weekly statements, PDF generation/verification/private upload, FCM v1 token lifecycle and observable delivery outcomes.
- **23–26: admin/brain.** RBAC/audit, zone geometry, map command view, disputes/analytics, deterministic ranking and assignment heuristics with shadow evaluation and rollback.
- **27–30: hardening/release.** Accessibility, 200px/320px/tablet/wide responsive tests, Android device matrix, chaos/failure recovery, privacy/data retention, migration rollback/catch-up, signed release artifacts, staged deploy and evidence-based launch checklist.

Each response should land one coherent, reviewable vertical slice with exact changed files, test results, deployment state and any unresolved blocker. No fabricated CI status, production credentials, deployment success or numerical feature counts.
