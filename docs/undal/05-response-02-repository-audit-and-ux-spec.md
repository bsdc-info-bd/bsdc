# Undal — Response 2: Repository Audit, Reference Review, UX Flows & Build Gates

**Purpose:** close the two-response architecture/planning stage with repository-grounded integration decisions and role-by-role experience definitions. This is an audit/specification, not an assertion that Undal runtime features exist. It complements `README.md`, `02-data-and-contracts.md`, `03-state-and-math.md`, and `04-delivery-security-and-release.md`.

## 1. Audited baseline and integration map

### Repository facts verified from this checkout

- The current source repository already contains BSDC products; it is not an empty monorepo. Existing top-level web apps include `main-site`, `admin-site` and a suite of other separate Pages apps. Existing deployment workflow `.github/workflows/deploy.yml` deploys a 14-app Pages matrix plus the BSDC `push-worker`; it does not contain Undal Pages projects or the ten Undal workers.
- `supabase/migrations/` contains **153** ordered SQL migrations (latest inspected: `0153_touch_all_mutable_updated_at_records.sql`). Migrations are shared-project migrations, so Undal changes must be carefully namespaced and replay-tested; adding a parallel unrelated database bootstrap is not the repository pattern.
- Existing database identity helper `bsdc.current_uid()` reads Firebase JWT claim `sub` as **text**. BSDC uses custom Firebase JWT trust with Supabase/PostgREST. This is the appropriate integration seam to evaluate; do not cast Firebase UIDs to UUID, rewrite BSDC role helpers, or make Undal vendor/rider flags depend on BSDC marketplace claims.
- Native Android currently has a modular Gradle project under `android-app/`: `core/{auth,common,database,designsystem,media,model,network,permissions,push,sync}` and features including discover, market, onboarding, messenger and verify. Its application ID is `bd.info.bsdc.app`; it is one BSDC application, not three Undal Android apps. Existing Android CI targets Java 21 / API 35 in inspected workflow config.
- Existing Android offline persistence is Room, but its entities are BSDC feed, messenger, verification and draft records. Undal should not add delivery state into those entities without a clear app/account isolation boundary.
- Existing native Android maps use `osmdroid` (`6.1.20`) in `feature/market`, with explicit audit checks against WebView maps. Existing map work is not MapLibre. No `cronet-okhttp`, Retrofit, or MapLibre dependency was found in the inspected Android paths. These dependencies are proposed requirements, not already-completed integration.
- Existing Android push implementation (`core/push`) handles BSDC notifications and includes an `OrderAlarmService` foreground media-playback service. The code starts from FCM, loops audio and attempts alarm-volume adjustment, a full-screen intent and a public lock-screen notification. This cannot simply be copied into Undal: review Android target-SDK policies, notification-permission behavior, foreground-service type restrictions, user sound/volume preference, full-screen-intent eligibility, privacy exposure on lock screens, event deduplication scope, and vendor/rider app separation. The current code's product-specific implementation is not evidence that every OEM/device will behave identically.
- Existing `push-worker/` has FCM HTTP v1 service-account token logic, but its current deployment and data models are BSDC push infrastructure. Audit token claims, recipient isolation, input route, dedupe, retries, and app targets before reuse. Undal event IDs and FCM topics/tokens must remain tenant/product scoped.
- Existing CI (`ci.yml`) already discovers package apps, runs TS type/lint/format/tests/build, includes a database proof path, and has worker/Android checks. `database.yml` applies/proves ordered SQL migrations. `android.yml` builds the existing BSDC Android project. Extend these rather than adding near-duplicate pipelines.
- Existing Pages workflow deploys production from `main`, PR previews, and explicit workflow dispatch. Undal must add controlled project identifiers, paths, origins, secrets validation, route bindings and preview routing; do not deploy a new Pages project simply because the name is specified in a prompt.
- Existing `docs/deploying.md` includes manual dashboard setup and older local CLI instructions. New Undal operator docs should be browser-first and explicitly identify the handful of provider-console configuration steps, without rewriting or invalidating BSDC's existing instructions.
- The current checkout contains no Undal product source, service bindings, D1 migrations, or production Undal cloud configuration. No credentials or live provider connectivity were used in this review. “Configured in Actions secrets” cannot be verified from repository source and must not be stated as a fact.

### Safe integration map

| Concern | Reuse/inspect | Undal isolation boundary |
|---|---|---|
| Firebase identity | Existing Firebase UID/JWT `sub` conventions and account bootstrap only after auth-flow audit | Undal identity + product roles in schema `undal`; never infer customer/vendor/rider from BSDC `bsdc_role`. |
| Supabase | Shared project, Postgres/PostGIS/extensions, ordered migration proof framework | Dedicated schema, grants, RLS, RPCs, policies, migration names and `undal_` namespaced database objects where cross-schema naming is required. |
| Push | FCM HTTP v1 signing and proven client service patterns | Separate Undal app registrations/tokens, typed event vocabulary, audiences and dedupe keys; server sends data-only with minimal opaque event fields. |
| Android build | Gradle conventions, dependency catalog, Room, Compose, CI signing workflow | Separate product IDs/flavors, app links, Firebase app configs, databases, notifications, Room DB names/encryption/access policies, and release signing lifecycle. |
| Pages / Workers | Wrangler, action environment, preview/production gates | Named Undal projects and custom domains only after account/zone/plan confirmation; no cross-product cache or auth leakage. |
| Media | Existing ImgBB server proxy only as a pattern | Explicit public-vs-sensitive policy. No direct client secret; never upload KYC or private invoices to a publicly resolvable ImgBB URL. |
| Brand | Existing Undal role-reference JPEGs | Build accessible UI assets from approved source vectors; preserve attribution/ownership and retain BSDC brand assets unchanged. |

## 2. Asset and brand reference examination

The inspected assets are `brand/undal/undal-customer-reference.jpg`, `undal-customer-burgundy-reference.jpg`, `undal-partner-reference.jpg`, and `undal-rider-reference.jpg`. They are square photographic images with a light neutral background and an embossed/raised appearance, not app screenshots or vector originals.

- **Shared mark:** a circular enclosing ring with generous negative space; a friendly bird character carries a tied food bag. The lowercase rounded “undal” wordmark sits below the character inside the ring. The overall silhouette is centered and high-recognition at large sizes, but the fine feather, bag, outline and letter counters may merge at notification-icon scale.
- **Customer green reference:** dark green/near-black mark and wordmark against an off-white textured ground; no explicit “customer” sublabel. Clean master candidate for customer identity if contrast and background are remastered.
- **Customer burgundy reference:** same main customer composition in burgundy/crimson. It aligns more closely with proposed `#E21B70` than the dark green version, but the pictured hue is not proven to be the exact token. Treat as a colorway reference rather than extracting the brand hex from a photograph.
- **Partner:** same circular family, chef hat with steam/flame detail, bird/bag symbol, “undal partner” wordmark; dark forest-green treatment. Role cue is instantly legible and should be reflected in vendor app icon/header/avatar without changing the parent brand.
- **Rider:** same circle and bag, helmet and wheels/motion marks, “undal rider” wordmark; dark forest-green treatment. The vehicle shown is a bicycle-like wheeled icon; it is not enough to define all vehicle types. Motorbike and bicycle must be distinguishable in the actual map legend using separate simple SVG paths with text labels.
- **Production art requirements:** source/vector originals, transparent foreground, adaptive icon masks and monochrome notification glyphs are absent from these four files. Obtain/author approved SVG/PNG variants; keep the mark recognizable at 24dp, 48dp, launcher adaptive crop and favicon; do not ship the paper/emboss texture as a flat icon without accessibility and contrast checks. Create a branded but restrained interface, not photo-embossed controls.

**Evidence limit:** these are Undal logo references only. No Foodpanda/Uber Eats UI screenshots were found in the repository attachments inspected, so there is no evidentiary basis to claim detailed screenshot-by-screenshot analysis or copy competitor screen composition. The following UX specification is an original product design grounded in the supplied operational requirements and the role-mark assets.

## 3. Shared UI system and accessibility rules

### Design tokens and layout

- Primary `undal.crimson = #E21B70`; dispatch/positive `undal.emerald = #06C167`; ink `#141414`; canvas `#FAFAFA`. Additional semantic tokens use contrast-tested dark/light variants; emerald is not used as text on white unless it passes contrast. Disabled, loading, stale, error, offline and blocked states each have both icon/text and color treatment.
- Typography: system-native display/title/body hierarchy with Bangla + Latin fallback; verify numerals, currency, punctuation and line-height in Bengali before launch. Money always displayed as `৳` with locale formatting, while API/database keeps integer poisha.
- Components: role-aware top app bar, location selector, status pill, typed search, image card, distance/ETA/fee summary, stepper, bottom navigation, consent prompt, error banner, confirm sheet, skeleton, and distinct no-data empty state. Animation communicates state change only, respects `prefers-reduced-motion` / Android animator setting, and never obscures an order confirmation.
- Responsive: design first for mobile 320–430 CSS px, then 200px stress, tablet 768/1024, desktop 1280, 2560 and 5000. At 200px use one-column cards, icon+accessible-label controls, collapsed navigation and no fixed-width panels. At 50px treat as graceful overflow/fallback stress only; do not claim a usable full shopping/dispatch workflow at 50px. Large screens use bounded readable content width and map/list split rather than stretching text across 5000px.
- Accessibility: WCAG AA contrast, keyboard navigation, semantic labels, focus order, 44dp/44px target preference where feasible, screen-reader announcements for order state, no color-only status, text scaling up to 200%, captions for audio-alert controls and haptic alternatives. Push sound is opt-in/configurable where policy allows and cannot be the only signal.

### Customer web + Android surface map

1. **Welcome / consent / sign-in:** email/password, phone+password only if provider and abuse policy permit, Google/GitHub/Yahoo only once each OAuth provider is configured and validated; state plain-language that OTP/email verification is not used if that remains the approved flow. Provide password reset and account recovery.
2. **Location setup:** type/search address, current location permission, map pin adjustment, address label, save. Explain why precise location is requested; allow approximate/manual entry and make no-location state actionable.
3. **Discovery:** address chip, search, category browsing from server catalog, available/open filters, transparent estimated delivery, ranked stores with clear sponsored-free policy. If API returns zero eligible results, show “No vendors available in this area yet,” explain how to edit location, and provide retry; never put mock merchants in the list.
4. **Vendor/menu:** approved public identity, open/closed state, serviceability, item search/category, price, item options, stock state, allergen information if supplied/verified, minimum/fee transparency. Do not display unsupported claims (dietary certification, ratings, prep accuracy).
5. **Cart / quote:** server-refreshed item/option price, fee details, order threshold at exact `> ৳100`, discounts separated by funder, delivery estimate, COD due total, and quote expiry. Show vendor-only basket constraint in v1; no hidden fees.
6. **Place order / status:** idempotent checkout confirmation, order number, cancel availability/policy, accepted/preparing/ready/rider assigned/picked-up/delivered timeline. Retry fetch uses order ID, not resubmit with a new idempotency key. Live rider map is shown only after assignment and authorized scope; if tracking stale, show last-update age and vendor/order support action.
7. **Completion:** delivery confirmation, item/order issue help, eligible review prompt, reorder from a real prior order, privacy controls and account deletion.

### Partner / vendor Android surface map

1. **Application entry:** choose restaurant vs home/cloud kitchen; explain required documents and review process before capture.
2. **Step A — owner/contact:** legal representative, contact details, age/legal agreement if applicable, save/resume draft.
3. **Step B — documents:** conditional checklist (restaurant trade license/NID/TIN/BIN/bank-or-wallet proof/menu; home kitchen NID/utility bill/bank-or-wallet/menu); secure capture with crop/retake, file limits, upload progress, retry, and explicit private-document purpose. A missing optional document is not silently represented as verified.
4. **Step C — public profile:** public brand, 100+ categories from live server taxonomy (search, select, no hardcoded fake category inventory), description, store/kitchen images via public image pipeline, location search/current GPS/map pin and zone result.
5. **Step D — operations:** hours editor with validation for >=4 hours/day on >=5 days/week, time zone, on-demand rules and exception messaging; submit review and view status/needs-information feedback.
6. **Store readiness/dashboard:** approved/pending state, open/paused toggle with visible confirmation, current menu/inventory, add/edit/deactivate/delete with archive semantics, daily order counts from real backend only, empty state for no orders/items.
7. **Incoming order:** persistent order queue is canonical; alert opens order detail, dedupe by order ID/version, accepts/declines with server policy; explicit prep-time `− / value / +` bounded 1–200 minutes and safe default explained. Vendor can raise prep estimate before READY; never let a local timer mutate server state alone.
8. **Fulfilment:** preparation/ready action, signed pickup QR display scoped to one order with short expiry, order status and delivery issue/support. No customer personal data beyond operational need.
9. **Payouts:** order-level transaction ledger summaries, weekend/weekly statement status, PDF download through authenticated short-lived link, remittance/support; state changes are admin-only.

### Rider Android surface map

1. **Eligibility/onboarding:** Android-only account, age confirmation/eligibility review, front-camera capability, personal payout method, rider vehicle selection, location search/map pin and zone availability. Motorbike and bicycle document checklist differs as specified; do not show “approved” before staff decision.
2. **Start shift:** permissions rationale, online checklist, selfie capture and verification status, safety checklist, current cash due and alert preference. Reject start when account/cash lock policy blocks it, with a path to resolve.
3. **Home/shift:** large online/offline control, current status + last server sync, assigned deliveries, COD balance, location freshness; if network is lost show stale state and disable unsafe actions. End Shift sends explicit API request, purges D1 location and confirms server outcome.
4. **Offer card:** time-limited offer, vendor and customer distance/route estimate, total items and key handling info, prep readiness, fare breakdown, vehicle/batch details, accept/reject. Before acceptance reveal only minimum information; precise customer address/contact should be deferred to accepted active assignment unless a reviewed safety basis requires otherwise. Reject requires reason and only permitted when alternatives exist; server remains authoritative.
5. **Navigation:** open external map app with vendor destination, then customer destination after pickup; default app selection and manual fallback; no hidden route upload. Show OSRM route provenance and map attribution.
6. **Pickup:** order QR scanner with camera permission, torch, manual recovery only through audited server flow; duplicate/expired/wrong-order QR receives explicit refusal; mark pickup only after server verification.
7. **Delivery:** customer/contact guidance, delivery completion action with permitted evidence, network retry safe/idempotent, no false delivered state offline.
8. **Shift close / cash reconciliation:** amount expected from server ledger, bKash/Nagad/bank choice according to policy, sender details, transaction ID, evidence upload restricted by privacy policy, review status and immutable receipt. Cash lock survives app restart and offline operation; support/appeal route is available.

### Super Admin Web surface map

1. **Sign-in/session:** MFA/TOTP or equivalent supported provider requirement for staff, session timeout, re-auth for high-risk action. If MFA unavailable, launch gate; do not claim SSO/SAML without paid/configured provider.
2. **Command map:** full-height map with service-zone outline, active riders and active order/vendor markers only; location layer toggle, age/freshness badge, cluster counts, zone/time/status filters, zoom-to-fit, list alternative. Markers use distinct SVG + label/legend; clicking opens a keyboard-accessible inspector. Avoid showing every past customer coordinate: customer marker exists only where an active operational/order relationship authorizes it.
3. **Entity inspector:** current order(s), state sequence and timestamps, vendor/rider contact proxy, last coordinate age, route details and event log. Scope and redact according to staff role; no broad live location access for finance/compliance roles without explicit permission.
4. **Order tower:** real-time event stream reconciled against DB, filter by exception, server-backed event ordering, stale connection banner, manual intervention with reason + confirmation and immediate audit.
5. **Onboarding queue:** KYC type-specific checklist, document preview via expiring authorized retrieval, compare submitted vs required, request-more-info/reject/approve with reason; prevent self-approval where maker/checker applies.
6. **Zone/pricing editor:** polygon drawing/editing, geometry validation and preview; version, effective date, test quote, reviewer approval; cannot modify a policy already snapshotted on orders.
7. **Finance:** reconciled ledger, COD due/received, statement preview and reconciliation detail, maker/checker verification/payment, PDF artifact hash/size/private link and payment reference; filters never expose unmasked payout credentials.
8. **Support/analytics/audit:** scoped search, disputes, moderation, aggregate performance, immutable audit. Export is audited, bounded, redacted and role-authorized.

## 4. Cross-role empty, loading, offline, and error semantics

| State | Required behavior |
|---|---|
| Empty database / no matching zone | Plain “No vendors available” explanation, edit location/search/try later action; zero fabricated content or seed defaults. |
| Empty menu | Vendor page remains valid with “Menu coming soon” only if vendor explicitly configured that state; otherwise distinguish unavailable menu / data error. |
| No incoming orders | Calm empty dashboard, last sync indicator; never synthesize sample order cards. |
| No eligible rider | Show dispatch pending / no rider available state, retry/backoff and operator exception; do not expose a false assignment. |
| Offline/stale | Preserve locally queued safe read state; mark stale age; disable financial/state-changing controls unless they are safely queued with idempotency and server reconciliation. Location update queue is ephemeral and must expire; do not replay coordinates after shift ended. |
| API error | Human-readable localized message, request ID and retry affordance. Do not convert HTTP errors into empty data. |
| Push absent | Order/inbox state reconciles from authenticated API when opened/reconnected; no push delivery assumption. |
| Permission denied | User can proceed with manually entered location where service policy permits; explicitly indicate disabled feature, never prompt-loop. |

All dynamic strings require English/Bengali parity tests. Empty state copy must not imply a service is available in a zone if no active verified vendors exist.

## 5. Architecture decisions to lock before Response 3 code

1. **Product packaging:** choose three Android application IDs vs one multi-role/flavor ID. Recommendation: three app IDs for clearer permissions, role-specific push, customer/vendor/rider release identities and Play listing; reuse shared Kotlin modules but isolate account/session cache and Firebase registration. Final decision depends on Firebase project app quotas, Play distribution and signing.
2. **Web source:** create actual `apps/undal-web` + `apps/undal-admin` or follow the existing root-per-app pattern (`undal-site`, `undal-admin-site`). Do not create both empty parallel skeletons. CI app discovery must not accidentally treat docs/tools as deployable applications.
3. **Worker count:** implement bounded domain modules first, deploy separately only for binding/permission/independent release reasons. Ten deployments increase secrets, quotas, cross-worker failure and monitoring burden. Confirm exact Cloudflare plan limits and whether D1/Queues/Durable Objects are enabled before selecting lease timers, alarm and event fanout.
4. **Data/API access:** prove Firebase JWT accepted by Supabase and app issuer/audience claims in an isolated test project. Decide whether all Workers use signed user JWT + anon key/RPC or a restricted server-side role; no blanket service-role binding duplicated across ten services.
5. **Map/routing stack:** Web Leaflet can serve the admin map with public OSM tiles and attribution, subject to tile usage policy; Android currently uses osmdroid. Evaluate MapLibre Native versus existing map before dependency adoption. OSRM routing and OSM tiles are external public services with availability/usage limits; implement timeout, cache policy, attribution and straight-line-estimate labeling; never promise sub-50ms globally.
6. **Pricing:** sign off exact small-order threshold allocation, what 5% tax applies to, the base for 3% rider bonus, which party funds discounts, traffic compensation per five minutes and cap, and whether rider payout is added to customer delivery fee or subsidized. These determine checkout and ledger semantics; do not silently make policy from code.
7. **Cash remittance evidence:** decide which artifacts can be public versus confidential. Because transfer receipts and identity images can expose financial/private information, default to authenticated private Cloudinary assets (or another explicitly private approved store), not ImgBB. Verify private media retrieval/auth and retention before onboarding.
8. **Invoice scheduling:** decide if a scheduled GitHub Actions trigger / allowed Worker cron is permitted. If “no cron” is absolute, accept demand-driven materialization + admin closeout and document that weekly invoices may not be created at the exact boundary until an event/request occurs.
9. **OAuth:** verify GitHub, Google and Yahoo provider availability/configuration and callback origins in Firebase; do not present buttons for providers that cannot complete a real test sign-in. Phone/password without SMS OTP needs a supported login method and credential recovery threat review.
10. **License/artwork:** verify PASVL terms and parent project licensing compatibility, then add exact license/notice per legal review. Existing photographs are not necessarily source art; request vector/license ownership evidence before redistributing transformed marks.

## 6. Response 3 entry criteria (start implementation only when satisfied)

- The PR containing Response 1/2 plan is reviewable and not silently merged while required CI is pending.
- An ADR settles app IDs, directory convention, canonical API/domain names (including `badc` typo), policy version semantics and authentication integration.
- Pricing rules have a documented provisional policy owner and unresolved fields are explicitly prevented from billing; legal approval is required before live COD settlement.
- A first vertical slice is selected: recommended is actual catalog discovery → no-vendor state → verified-vendor read → quote/checkout transaction in test schema, with typed API contract and real RLS proofs. Do not begin with ten empty Workers or fake screens.
- Each implementation response includes real changed file paths, automated test output, `git diff --check`, source line count, actual CI state if queried, and a clear list of what remains unimplemented. No requested code-line quota overrides correctness, privacy or maintainability.
