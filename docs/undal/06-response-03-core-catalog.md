# Response 3 — Core catalog implementation slice

## Delivered behavior

This is the first Undal runtime slice. `workers/undal-core/` exposes a read-only `/v1/catalog` endpoint that validates user coordinates and filters, calls one narrowly granted Supabase RPC, validates the RPC response contract, applies strict configured CORS, and returns a structured real empty state when no vendors qualify. It returns only approved, online vendors within their configured straight-line radius; precise vendor coordinates are not part of the public response. Keyset pagination is bounded to 50 entries.

`supabase/migrations/0154_undal_catalog_foundation.sql` creates private `undal.identity`, `undal.category` and `undal.vendor` tables, constraints/indexes, RLS, updated-at triggers, and `public.undal_public_catalog_v1`. The migration inserts **no** vendors or categories. Client roles have no direct table/schema access; only the public catalog function is executable by `anon` and `authenticated`. The RPC caps input/page size independently and returns a narrow projection.

## Security and correctness details

- Supabase calls use the publishable/anon key and function-only database boundary; no service-role key or private provider key exists in the Worker package.
- Query parameters have strict coordinate/category/page/cursor validation, duplicate-parameter rejection, and limits. Provider response bodies/details are not forwarded to public callers.
- CORS uses exact allowed origins, not wildcard. Responses use `no-store`, request IDs and safe typed error codes.
- Home-kitchen and restaurant exact coordinates remain private in the table; the RPC returns distance only.
- Empty result is explicit (`NO_VENDORS`, `catalog.no_vendors`), not an error and not a fabricated list.
- Haversine distance is an initial crow-fly radius filter only. It is **not** an OSM road route, polygon service zone, delivery ETA, delivery quote or authorization for checkout. Those must be implemented and tested before accepting orders.

## Verification performed for this response

- Worker strict TypeScript check: passed.
- Worker Prettier check: passed.
- Worker Vitest: 29 tests passed across HTTP contracts, query validation/keyset cursor, and isolated migration/RLS/catalog proof.
- TypeScript build check: passed.
- Repository SQL schema reference check: `0 problem(s) across 154 file(s)`.
- New SQL migration replayed and exercised in an isolated PGlite database; the repository database proof registry also includes `t114.mjs` for full migration replay, RLS, privacy and pagination assertions.
- All newly added Worker/source/SQL/test/doc files are below the 700-line ceiling. Local dependency install artifacts are ignored and are not deliverables.

## Not claimed / next slice

No vendor application, category admin editor, menu, user login, frontend, Pages project, order creation, commercial fee calculation, PostGIS zone, OSRM integration, tracking, FCM, private document upload, admin console, production database apply or Cloudflare deployment is included in this response. Production vendor/category records must enter through the reviewed onboarding/administration flows later; there is no seed data. The Worker is ready for automated CI, but deployment is deliberately not claimed until release wiring, provider settings and protected secrets are validated.

## Next implementation focus

Build the customer web discovery shell against the real catalog endpoint, with location entry/permission fallback, loading/error/stale states, bilingual empty state, SEO-safe public shell and viewport/accessibility tests. Keep the catalog endpoint the source of truth and do not invent category entries or store cards.
