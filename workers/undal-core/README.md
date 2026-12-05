# Undal Core Worker — first real vertical slice

This Worker is the initial customer discovery service, not the complete Undal core. It implements a read-only, public, bounded catalog search backed by the `0154_undal_catalog_foundation.sql` RPC. There is no vendor seed data, checkout, menu, order mutation, authentication-dependent private API, or live production configuration in this slice.

## Routes

### `GET /health`

Returns a minimal JSON health response and does not call Supabase.

### `GET /v1/catalog?lat=<decimal>&lon=<decimal>[&category=<key>][&limit=1..50][&cursor=<opaque>]`

- Uses validated WGS84 decimal coordinates; rejects missing, duplicate, malformed, non-finite and out-of-range parameters.
- Retrieves only verified/approved and online vendor listings whose configured **straight-line** distance is within the service radius. This is a discovery prefilter, not road distance, zone geofencing or an order quote. No exact vendor coordinates are exposed in the response.
- Uses an indexed category/state filter and keyset paging by computed distance + UUID. Page size is bounded to 50 and cursor is bounded/validated.
- Empty data returns `items: []`, `availability: "NO_VENDORS"` and `message_key: "catalog.no_vendors"`. The UI must render the real empty state, not fixture cards.
- Calls only `public.undal_public_catalog_v1` with the Supabase publishable/anon key. No service-role credential is present or needed.
- Applies an exact CORS origin allowlist, no-store response caching, structured request IDs and redacted upstream failure responses. Before public launch, configure a provider-side request-rate rule for catalog reads; this first slice does not pretend to have a distributed rate limiter.

Example response shape (illustrative schema only; it is not seeded data):

```json
{
  "items": [],
  "has_more": false,
  "next_cursor": null,
  "availability": "NO_VENDORS",
  "message_key": "catalog.no_vendors"
}
```

## Required runtime configuration

- `SUPABASE_URL`: HTTPS root project URL; no path, query, credentials or fragment.
- `SUPABASE_ANON_KEY`: Supabase publishable/anon key only. This is not a service-role key.
- `ALLOWED_ORIGINS`: comma-delimited exact HTTPS origins; `wrangler.toml` currently lists the requested public Undal origin. Preview origins require a separate preview environment value; do not use wildcard `*` with credentials.

Production deployment still requires the Cloudflare account, custom domain, Supabase RPC migration, project API exposure of `public`, and protected Actions environment/secrets to be configured. The repository cannot prove those provider-side settings exist. The route binds to the requested `core.api.undal.bsdc.info.bd` custom domain; do not deploy until DNS/zone ownership and required API token scopes are confirmed.

## Database and trust boundary

The database migration creates private `undal.identity`, `undal.category`, and `undal.vendor` tables with RLS enabled and forced, no client table grants and no seed rows. The public RPC returns a deliberately narrow projection. It withholds exact coordinates, which is important for home kitchens. Future KYC/onboarding insert/update functions must be separate, authenticated and audited; do not add table grants to make an onboarding screen work.

The catalog's initial range filter uses Haversine straight-line distance and each vendor's configured radius. Before live checkout, replace/augment this with approved polygon/zone serviceability and road-routing contracts; the Worker currently does not produce delivery fee, ETA, price quote or order. OSM tile services and OSRM must have attribution, timeout, cache and provider-policy review.

## Verification

The package is discovered by the repository's existing package CI matrix. CI runs TypeScript strict typecheck, Prettier, Vitest and build checks. The SQL proof harness `main-site/scripts/db-prove/t114.mjs` replays migrations in a disposable database and exercises empty data, RLS, eligibility, coordinate privacy and cursor continuation. No proof fixture is inserted in production.
