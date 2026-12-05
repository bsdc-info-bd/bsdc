# Undal data model, RLS, D1, and API contracts

This file defines the planned v1 data boundaries and wire contract. It is a design specification, not an applied migration. IDs are UUIDs unless marked otherwise. Money is integer **poisha** (`1 BDT = 100 poisha`); never use SQL `real` / JavaScript `number` for persisted money. Timestamps are UTC `timestamptz`. All transition-writing functions are transactional, idempotent, and append audit/ledger rows.

## 1. Supabase ownership and tables

Create schema `undal AUTHORIZATION <migration_owner>`; revoke `ALL` from `PUBLIC`, `anon`, and `authenticated` by default. Do not grant clients schema `USAGE` or table writes wholesale. Expose only reviewed read views and narrow RPC functions. Use shared Firebase-authenticated Supabase JWT claims only after verifying the existing BSDC Firebase→Supabase trust integration; map the immutable Firebase subject to `undal.identity.firebase_uid text UNIQUE`. Do not assume Firebase UID is a UUID or equate `auth.uid()` with it. `undal.actor_uid()` must fail closed when absent/invalid. Keep all Undal authorization independent of BSDC marketplace roles.

| Table | Key columns and invariants |
|---|---|
| `undal.identity` | `id uuid PK`, `firebase_uid text UNIQUE NOT NULL`, `account_state`, `created_at`, `deleted_at`; identity link only, no credentials. |
| `undal.customer_profile` | `identity_id PK/FK`, display name, contact visibility preference, locale, created/updated; no raw precise location history. |
| `undal.address` | `id`, `owner_id`, label, address text, geog point, geohash, delivery notes, active; customer can CRUD only own addresses. Snapshot destination into order at checkout. |
| `undal.vendor_application` | applicant, type (`restaurant`,`home_kitchen`,`cloud_kitchen`), legal/public names, contacts, geo point, zone, hours JSON validated, terms version, review status/reviewer/times; only applicant may draft/update before submission; staff decisions RPC only. |
| `undal.vendor_document` | vendor/application FK, kind enum, secure provider asset id, checksum, MIME/size, expiry/status, access metadata; never expose URL broadly. RLS denies direct select; short-lived signed retrieval via authorized RPC. |
| `undal.vendor` | `id`, owner, public name, type, verified state, coordinate, zone, public media URLs, hours, operational state/version, service radius, created/updated. Public listing view exposes only active/approved fields. |
| `undal.vendor_member` | vendor, identity, role, permissions; unique vendor+identity; vendor owner/admin management via checked RPC. |
| `undal.category` | stable key, parent, localized labels, active, sort; staff-managed; no hardcoded client category arrays. |
| `undal.menu_item` | vendor, category, name/description, price_poisha > 0, availability, dietary metadata, public image URL, revision, deleted_at; only active vendor members edit; order snapshots preserve purchased values. |
| `undal.menu_option_group`, `undal.menu_option` | menu item, required/min/max selection constraints, option prices in poisha, active; server validates cart selections and price snapshots. |
| `undal.zone` | name, `geometry(Polygon,4326)` / multipolygon, service state, version; validate non-self-intersection, SRID, area/bounds and boundary semantics; staff RPC only. PostGIS availability is checked at migration time. |
| `undal.zone_pricing_policy` | zone, policy version, effective range, JSONB validated against typed policy; immutable after use; new policy rows supersede. |
| `undal.cart` / `undal.cart_line` | customer, vendor (one vendor/cart for v1), quantity constraints, item+option refs; checkout always re-quotes in transaction. |
| `undal.order` | UUID, public order number, customer/vendor/zone, currency `BDT`, status enum, idempotency key (customer unique), pricing policy/version snapshot, address snapshot, fee/tax/commission/discount totals in poisha, timestamps/version; state changes through transition RPC only. |
| `undal.order_line` | order, item name/option/price snapshot, quantity, line totals, vendor-funded discount attribution; immutable after accepted except audited adjustment flow. |
| `undal.order_event` | order, monotonically increasing sequence, prior/next state, actor kind/id, reason, payload allowlist, occurred_at; append-only. |
| `undal.dispatch_offer` | order, rider, attempt number, offer expiry, status, score/policy version, rejection reason; unique order+rider+attempt. Never reveal another rider's PII. |
| `undal.assignment` | order, rider, accepted/finished times, batch id nullable, state; enforce one active assignment/order and rider capacity through transaction/lock. |
| `undal.delivery_batch` | vendor/zone, rider, state, bounded order IDs via child rows, route snapshot; no arbitrary multi-vendor batching in v1 unless compatibility checks pass. |
| `undal.financial_ledger` | immutable balanced entries: account, order/statement refs, signed `amount_poisha`, kind, funding party, idempotency key unique, effective_at; reversals are new opposite entries, never UPDATE/DELETE. Deferred constraint/transaction verifies each journal batch sums to zero. |
| `undal.cod_remittance` | rider/shift, expected cash, reported amount, transaction ID, sender number/name, evidence asset IDs, state `DUE/SUBMITTED/NEEDS_INFO/APPROVED/REJECTED`, reviewer; no shift resume until policy-approved state. Protect sender details. |
| `undal.weekly_statement` / `undal.statement_line` | participant, participant type, period boundaries, totals, policy version, immutable ledger cutoff, pdf secure asset id/hash/bytes, status `PENDING/VERIFIED/PAID/REJECTED`; unique participant+period+version; regeneration creates a new version and never mutates approved artifacts. |
| `undal.review` | order/customer/vendor, stars 1–5, text/moderation state; unique eligible order+customer; only completed eligible orders. |
| `undal.device_token` | identity, app role, FCM token encrypted at rest if supported, platform/app version, last_seen, revoked_at; token is not an authorization credential. |
| `undal.outbox` | event id, kind, aggregate, payload schema version, created/delivery attempt/lease/result; transactional outbox, no PII in push payload. |
| `undal.admin_role`, `undal.admin_permission` | identity, role, scope (global/zone), permissions, grantor, expiry; all elevated changes require audit. |
| `undal.audit_log` | append-only actor, action, object, before/after digests or redacted diff, request id, server time, reason, IP hash/retention policy; no raw auth secrets. |
| `undal.support_case` | order, reporter, category, status, assigned staff, resolution, timestamps; scoped PII and audit. |

Indexes: every FK; `(vendor_id, active, category_id)` for listings; GiST on vendor/address/zone geographies; order `(customer_id, created_at desc)`, `(vendor_id,status,created_at)`, `(zone_id,status,created_at)`, dispatch offer `(rider_id,status,expires_at)`; ledger `(participant_id,effective_at)` and unique idempotency; outbox `(delivered_at,created_at)`; statement period/state. Use partial indexes for current/active rows and document each query plan. Avoid indexing personal fields without need.

## 2. RLS and privileged mutation rules

- Default deny. Every exposed table gets RLS enabled and forced where supported. Anonymous access is through public listing views/RPCs that exclude owner contacts, documents, private addresses, orders and precise live locations.
- Authenticated customer reads own profile/address/cart/orders/reviews only. Vendor members read their own vendor/menu and only orders assigned to that vendor. Riders read only their own profile/shift/offers/assignments and the minimum customer/order fields needed for an accepted/active delivery. Staff access requires explicit scoped permission and an audit row.
- Clients cannot set role, verification, price snapshot, status, totals, assignment, ledger, invoice state, review eligibility, or audit columns. Use `SECURITY DEFINER` RPCs with fixed `search_path`, explicit actor extraction, strict argument validation, one business transition per RPC, row locks, idempotency keys, and no dynamic SQL from caller input. Test as `anon`, customer A/B, vendor A/B, rider A/B, each admin role, and DB owner.
- Do not expose `service_role` in Android, Pages JS, or a public Worker binding. Workers validate identity JWT (issuer, audience, signature/keys, expiry, role) then call narrow database commands. Prefer a dedicated DB role with function-only grants; if the Supabase service key is unavoidable for a specific worker, isolate it in that worker's encrypted secret, limit its routes, rate-limit, audit, rotate it, and do not duplicate it to all ten Workers.
- Retention: no precise location persisted in Supabase. Define legally reviewed retention periods for identity verification documents, order/accounting ledgers, audit records and support cases; account deletion must retain only legally required financial records in pseudonymized form.

## 3. Cloudflare D1 live-location model

Only active shift / active assignment locations are in D1. No continuous route breadcrumbs are retained by default. Coordinates are ephemeral and are purged immediately on a successful offline/end-shift operation, shift termination, account suspension, and when the maximum lease expires. A failed purge is a critical alert and retryable tombstone; status must not show “offline complete” until the deletion transaction is committed. Privacy scope is “authorized recipients of an active order” and designated admin dispatchers, not all vendors/customers.

```sql
CREATE TABLE active_rider_location (
  rider_id TEXT PRIMARY KEY,
  shift_id TEXT NOT NULL,
  latitude REAL NOT NULL CHECK(latitude BETWEEN -90 AND 90),
  longitude REAL NOT NULL CHECK(longitude BETWEEN -180 AND 180),
  accuracy_m REAL NOT NULL CHECK(accuracy_m >= 0 AND accuracy_m <= 1000),
  heading_deg REAL CHECK(heading_deg IS NULL OR heading_deg BETWEEN 0 AND 360),
  speed_mps REAL CHECK(speed_mps IS NULL OR speed_mps >= 0),
  sequence INTEGER NOT NULL CHECK(sequence >= 0),
  observed_at_ms INTEGER NOT NULL,
  lease_until_ms INTEGER NOT NULL,
  updated_at_ms INTEGER NOT NULL
);
CREATE INDEX active_rider_location_lease ON active_rider_location(lease_until_ms);
CREATE TABLE location_purge_tombstone (
  rider_id TEXT PRIMARY KEY,
  requested_at_ms INTEGER NOT NULL,
  reason TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0
);
```

Use D1 batch transaction for sequence-checked upsert and purge. Reject lower/duplicate sequence and stale timestamps. A client emits an update after >=100m movement **or** after a bounded freshness interval while on active delivery; movement threshold alone leaves a stationary rider indefinitely stale. Enforce a configured maximum sampling interval and accuracy gate. Never accept a client `rider_id` without verifying it matches authenticated subject and current active shift. D1 lease expiry is evaluated on reads/updates and cleanup opportunities; a true timed deletion guarantee requires a supported scheduled/alarm mechanism. If no scheduled trigger is permitted, disclose the bounded residual row window and delete on every subsequent access; do not claim instant expiration after a dead client. Restrict D1 bindings and endpoint authorization; never expose D1 credentials to clients.

## 4. Shared API envelope

All APIs use HTTPS, JSON UTF-8, versioned path `/v1`, request ID, strict max body size, content type, schema validation, and per-identity/IP rate limit. Monetary amounts are integer poisha. Use RFC 3339 timestamps. Error format:

```json
{"error":{"code":"ORDER_STATE_CONFLICT","message":"This order changed. Refresh to continue.","request_id":"uuid","retryable":false,"details":{}}}
```

Successful response format is endpoint-specific and typed; pagination uses opaque `cursor` + bounded `limit` (default 25, max 100). Mutations require `Idempotency-Key` (UUID) and `If-Match`/version for concurrent edits. Return `429` with retry-after, `409` for stale/state conflict, `422` for invalid business input, `401/403` for auth/permission, `503` for dependency outage. Never include stack traces, service-account data, exact private document URLs or other users' contact/location data.

### Common authentication and observability contract

- `Authorization: Bearer <Firebase-issued JWT accepted by configured Supabase trust>` for signed-in calls. Admin APIs also enforce server-side scoped RBAC. OAuth provider availability is configured and tested in Firebase; do not promise Yahoo/GitHub login until each provider is enabled and verified. Phone+password without OTP can be supported only if Firebase provider configuration and abuse controls allow it; no SMS verification is implied.
- `X-Request-ID` is accepted only if valid UUID, otherwise server-generated. `traceparent` may be forwarded. Structured logs are sampled and redact auth headers, coordinates, contact values, document identifiers, payment transaction IDs and raw FCM payloads.
- Push payload contains only event ID, type, aggregate ID, version and expiry; client fetches authorized details after opening. FCM is a wake-up hint, never the order database.

## 5. Worker route contracts and resource budgets

Budgets below are engineering targets for the **free-tier-safe** request path, not provider guarantees. Cloudflare's current plan, subrequest, CPU, D1, Durable Objects, egress and Supabase quotas must be verified before launch. Each route should normally do one database RPC and at most one downstream request; no unbounded fan-out, sequential polling, or network work inside CPU loops. Authenticate before expensive reads. Set pagination and route-point caps. Public endpoints use per-IP abuse protection; authenticated mutation quotas are policy-configurable.

| Worker | Required v1 routes / contract | Bounded work + ownership |
|---|---|---|
| `core` | `GET /v1/catalog?lat&lon&zone&cursor`; `GET /v1/vendors/{id}`; `GET /v1/vendors/{id}/menu`; `POST /v1/quotes`; `POST /v1/orders` `{quote_id,delivery_address_id,payment_method:"COD",idempotency_key}` → `{order_id,number,status,totals,version}`; `GET /v1/orders/{id}`; `POST /v1/orders/{id}/cancel` `{reason,version}`. | 1 indexed read/RPC for lists, max 3 initial query batches; checkout is one serializable transaction/RPC with immutable price snapshot and outbox event. Page max100, body≤64 KiB. Empty catalog returns `{items:[], availability:"NO_VENDORS", message_key:"catalog.no_vendors"}`. |
| `brain` | `POST /v1/ranking` `{lat,lon,zone_id,category?,session_features?,cursor?}` → ordered candidate IDs + reason codes + model/policy version; `POST /v1/eta` `{vendor_id,zone_id,order_size_bucket}`. | Candidate prefilter bounded to 100; deterministic CPU scoring; no paid AI call, no hidden user profile inference; location permission/consent. Max 2 DB reads; no LLM/network call. |
| `realtime` | `POST /v1/presence/heartbeat` `{app_role,device_id,sequence,client_state}`; `POST /v1/presence/end` `{reason}`; `GET /v1/presence/{participant}` restricted. WS `GET /v1/stream?scope=...` authorized narrow channels; events carry monotonic seq. | Heartbeat rate limit and lease update; stale transitions are best-effort on subscription/read/alarm. Disconnect closes sockets, exponential reconnect + jitter; reconcile from source of truth. No 2-sec status promise across partitions. |
| `notifications` | `POST /internal/v1/push` `{outbox_event_id}` internal authenticated; admin health endpoint without secret leakage. | Dequeue a bounded batch, obtain OAuth2 service-account access token using WebCrypto, send FCM HTTP v1 data-only payloads, persist accepted/rejected outcome. Deduplicate event/device pair, exponential retry with ceiling and dead-letter. Keep Firebase service account solely here; never expose FCM endpoint to clients. |
| `dispatch` | `POST /internal/v1/orders/{id}/offer-next`; `POST /v1/offers/{id}/accept` `{version}`; `POST /v1/offers/{id}/reject` `{reason_code,notes?,version}`; `POST /v1/orders/{id}/pickup/verify` `{qr_token,version}`; `POST /v1/orders/{id}/delivered` `{proof?,version}`. | Candidate set max50 and bounded query; deterministic matching; signed short-lived opaque QR token with order/expiry/nonce; one-use transaction. Reject allowed only if at least one other eligible candidate exists; rejection reason mandatory. Vendor capacity/time windows checked transactionally. |
| `tracking` | `POST /v1/shifts/{id}/location` `{sequence,lat,lon,accuracy_m,heading?,speed?,observed_at}`; `DELETE /v1/shifts/{id}/location` `{reason}`; `GET /v1/orders/{id}/rider-location`. | One D1 batch per accepted location update, movement >=100m or stale interval; D1 row only while online/assigned. Read authorization checks relationship. Fanout only to authorized subscribers; no historical endpoint. Max body 8 KiB. |
| `hybrid-core` | Internal idempotent orchestration `POST /internal/v1/events/{eventId}/consume`; `GET /internal/v1/health/dependencies`. | Bridges DB outbox state to push/realtime/D1 lifecycle via signed worker-to-worker calls; acts as saga coordinator, never distributed transaction. Persist step status and retry. No forwarding arbitrary URLs/body. |
| `admin` | `GET /v1/admin/map?zone&bounds&cursor`; `POST /v1/admin/zones` `{geometry,policy}`; `POST /v1/admin/vendors/{id}/decision`; `POST /v1/admin/orders/{id}/intervention`; `GET /v1/admin/finance/statements`; `POST /v1/admin/statements/{id}/verify|pay`; dispute and audit routes. | RBAC permission per route + resource scope, required reason and audit transaction. Map bounded viewport + max500 markers/response; cluster server-side. No public endpoint returns everyone’s exact location. Finance state transition is maker/checker for sensitive amounts. |
| `advanced-brain-ai` | `POST /internal/v1/fare/quote` `{zone,route_meters,traffic_delay_s,orders,riders,weather,vehicle,policy_version}`; `POST /internal/v1/batch/score` capped orders/riders. | Pure deterministic policy engine, bounded route/candidate count; response includes exact component breakdown, caps, input snapshot hash and policy version. It does not call external AI. |
| `hybrid` | `GET /health`; route compatibility aliases to canonical `undal.bsdc.info.bd` origins; `OPTIONS` configured CORS; deprecation response for old path. | Narrow allowlisted routing only; strips hop-by-hop headers, forbids open proxy behavior and cross-tenant auth forwarding. Canonical host/domain must be configured via allowlist, not arbitrary user secret value. |

## 6. Pages app contracts

- **Customer `undal-mn-bsdc`:** React/Vite/TypeScript, Pages static assets + Pages Functions only for safe server-side SSR/SEO/data proxy if needed. Pre-render canonical public landing, category and approved public vendor pages where build-time data supports it; render personalized state client-side after auth. Pages must produce useful non-empty HTML for crawlers and humans with JavaScript disabled; avoid leaking private vendor fields into prerender snapshots. `<meta>` canonical/OG tags use an allowlisted origin setting. Deep links use Android App Links with `assetlinks.json`; website remains full fallback. All API calls use relative `/api/` routing or configured HTTPS API host, never browser `localhost`.
- **Admin `undal-admin-bsdc`:** static SPA with real sign-in and server-protected admin APIs. No privilege derived from hidden routes or client-side role flags. Require CSP, no inline unsafe script, `frame-ancestors 'none'`, `nosniff`, strict referrer policy; stronger session policy and confirmation for irreversible actions. Map tiles/provider attribution are mandatory; map keys are not authorization secrets. Both apps must show no-vendors/no-orders/no-riders empty states cleanly and visibly distinguish loading, stale, error and genuinely empty data.
