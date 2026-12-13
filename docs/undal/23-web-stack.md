# 23 — Web stack: adopting the BSDC platform's, with the prerender kept

> The specification behind decision 1 in `22-r45-plan.md` §1. The brief asked for React +
> Vite + TypeScript **and** for full prerendered HTML that a crawler can read. The tree had
> a hand-rolled prerender with no framework and no runtime JS, whose header argues that
> "9 KB of HTML loads on a 3G connection in Sylhet better than 300 KB of hydration". The
> owner's answer — use the stack the BSDC platform uses — resolves the conflict, because
> `main-site` already does both: it is a React app whose build ends in a prerender step.
>
> Everything here is copied from `main-site` at `4809380`, not invented. Where Undal must
> differ, the difference and its reason are stated.

---

## 1. The stack, exact versions

Taken from `main-site/package.json`. Undal pins the same versions so one `npm audit`, one
ESLint rule set and one Vite behaviour cover both platforms, and so a fix in one is portable
to the other.

| Package | Version | Role |
|---|---|---|
| `react` / `react-dom` | 18.3.1 | UI |
| `react-router-dom` | 7.18.7 | Routing |
| `vite` | 6.4.6 | Build |
| `@vitejs/plugin-react` | as in `main-site` | React fast refresh + JSX |
| `typescript` | 5.6.2 | Types, `--noEmit` before build |
| `tailwindcss` | 3.4.13 | Styling, with `postcss`, `autoprefixer`, `postcss-import` |
| `clsx` + `tailwind-merge` | as in `main-site` | Class composition |
| `@tanstack/react-query` | 5.59.0 | Server state |
| `zustand` | 4.5.5 | Client state |
| `zod` | 4.6.7 | Runtime validation at every edge |
| `react-hook-form` + `@hookform/resolvers` | as in `main-site` | Forms, resolved by zod |
| `i18next` + `react-i18next` | 26.3.4 | bn and en |
| `framer-motion` | 11.5.4 | Motion |
| `lucide-react` | as in `main-site` | Icons |
| `sonner` | as in `main-site` | Toasts |
| `leaflet` | as in `main-site` | Maps — the command map and the geofence drawing tool |
| `dompurify` + `marked` | as in `main-site` | Any HTML rendered from user text |
| `@supabase/supabase-js` | 2.117.2 | Supabase client |
| `firebase` | as in `main-site` | FCM web token registration only |
| `react-helmet-async` | as in `main-site` | Per-route `<head>` |
| `react-error-boundary` | as in `main-site` | Boundaries |

Testing and linting, same versions: `vitest` 4.1.12, `jsdom`, `@testing-library/react`,
`@testing-library/user-event`, `@testing-library/jest-dom`, `@vitest/coverage-v8`,
`playwright-core`, `eslint` 8.57.1 with `@typescript-eslint/*`, `eslint-plugin-jsx-a11y`,
`eslint-plugin-react`, `eslint-plugin-react-hooks`, `eslint-plugin-react-refresh`, and
`prettier`. `main-site/.eslintrc.cjs` is the starting point for both new apps' configs.

### 1.1 What Undal does **not** take from `main-site`

- **No `corporate-kit` dependency yet.** `corporate-kit` is BSDC's own design system and
  carries BSDC's brand. R53 builds Undal's equivalent from `@undal/shared-ui`, which
  already owns the palette and the strings the prerender uses — importing BSDC's kit would
  put two design systems in one product.
- **No push service worker plugin** in `apps/web` at first. `main-site`'s `vite.config.ts`
  has `pushServiceWorkerPlugin()`; Undal's push path is data-only FCM through
  `workers/notifications`, and a web push service worker is a separate decision, not an
  inherited one.
- **No `@electric-sql/pglite` in the app.** It stays a `main-site` dev dependency for the
  proof harnesses.

---

## 2. Two new apps, and what happens to the third

| Directory | Pages project | Purpose | Status today |
|---|---|---|---|
| `undal/apps/site` | `undal-site` | The existing hand-rolled prerender | **Stays and keeps deploying** until `apps/web` proves itself. It is the fallback and the SEO baseline to beat. |
| `undal/apps/web` | `undal-mn-bsdc` | The customer-facing site on the BSDC stack | Does not exist. `deploy-edge.py` L20 already names it and L66 skips it for want of a `package.json`. |
| `undal/apps/admin` | `undal-admin-bsdc` | The operator's panel | Does not exist. Same wiring, same skip. |

No change to `deploy-edge.py` is needed to publish either app — creating the directory with
a `package.json` is what turns it on. That is deliberate: the deploy plan was written
expecting them.

`apps/admin` talks to the `undal-admin` worker from R46 at
`admin.api.undal.bsdc.info.bd`. `apps/web` talks to `core` at
`core.api.undal.bsdc.info.bd`, and to `dispatch`, `realtime`, `tracking` and
`notifications` on the same convention — all seven patterns were read from
`workers/*/wrangler.toml` and each is
`<worker>.api.undal.bsdc.info.bd`, so the eighth follows without inventing a name.

---

## 3. The prerender contract

Copied from `main-site/scripts/prerender.mjs` (456 lines), whose own header states the
property that matters:

> Outputs (into dist/): one index.html per route, sitemap.xml, robots.txt.

and whose `static-routes.json` carries the reason the file exists:

> Read by src/lib/seo at runtime and by scripts/prerender.mjs at build time, so the HTML a
> crawler receives and the HTML a browser renders cannot describe the page differently.

That is the invariant Undal adopts. One JSON file describes a route; the prerenderer and the
running app both read it; they cannot drift.

### 3.1 `src/lib/seo/static-routes.json`

The shape `main-site` uses, field for field:

```jsonc
{
  "comment": "…why this file is the single source of truth…",
  "routes": [
    {
      "path": "/",
      "component": "HomePage",
      "title": "Undal — food, home-kitchen and grocery delivery in Sylhet",
      "description": "…",
      "changefreq": "hourly",
      "priority": 1.0,
      "heading": "…",
      "summary": "…"
    }
  ],
  "disallow": ["…paths a crawler must not index…"]
}
```

`component` names a file at `src/routes/${route.component}.tsx` — the prerenderer resolves
that path at L148, so a route naming a component that does not exist fails the build rather
than emitting a blank page.

### 3.2 Build pipeline

`main-site`'s build is:

```
tsc --noEmit && node scripts/write-build-id.mjs && vite build && node scripts/prerender.mjs
```

Undal uses the same four steps. The order is the point: types are checked before anything is
emitted, and the prerender runs **after** `vite build` so it renders the real bundle's
markup into `dist/`, injecting into `<div id="root">` (L374) and adding a preload link
before `</head>` (L434). Output per route is `dist/<path>/index.html`, plus
`sitemap-static.xml` (L448) and `robots.txt`.

Two locales: `apps/site` today emits 67 HTML files for ~34 paths across bn (root) and en
(`/en/…`). `apps/web` must emit at least the same coverage, and the route list is what makes
that countable — a route present for bn and absent for en is a diff in
`static-routes.json`, not a silent hole.

### 3.3 The three assertions the migration has to pass

1. **No route renders an empty `#root`.** The prerendered HTML must contain the page's real
   content. This is checkable without a browser: parse `dist/**/index.html`, and fail on any
   whose `#root` has no element children. `apps/site`'s current output is the baseline that
   passes this.
2. **The 50 px gate still passes.** `audit-narrow.mjs` checks for a fixed `min-width` over
   50 px and stray `white-space: nowrap`, and it already caught a real one (`min-width:
   10rem` on the admin dispute filter). Tailwind makes this easier to violate, not harder —
   `min-w-*` utilities are the same mistake in a shorter spelling, so the gate's patterns
   are extended to the generated class names in R51.
3. **`audit-bundle.mjs` reports the new bundle and stays inside its budget.** The honest
   cost of this decision is bytes: a React app is larger than 9 KB of HTML. The budget is
   recorded before and after, the delta is published in the response log, and the
   mitigation is the same one `main-site` uses — route-level code splitting and a preloaded
   critical path, not a smaller framework.

---

## 4. Directory layout for both apps

Follows `main-site/src` so a developer who knows one knows the other:

```
undal/apps/web/
  package.json            # name @undal/web; the file that turns the Pages project on
  vite.config.ts          # alias '@' -> ./src; outDir ./dist
  tailwind.config.ts
  postcss.config.js
  tsconfig.json
  .eslintrc.cjs
  scripts/prerender.mjs   # copied from main-site, adjusted for Undal's routes
  src/
    main.tsx              # hydrateRoot into #root
    App.tsx               # the router, built from static-routes.json
    routes/               # one file per route component; the prerenderer resolves these
    components/           # shared, small, one concern each
    features/             # browse, cart, checkout, orders, account, help
    lib/
      seo/static-routes.json
      api/                # one module per worker, typed against @undal/shared-types
      supabase/
      i18n/               # bn.json, en.json — generated from the existing string ledger
    stores/               # zustand
    styles/
  test/                   # vitest + Testing Library
```

`apps/admin` has the same skeleton with `features/` reflecting the operator's jobs — fleet,
dispatch, pricing, governance, money, disputes, exports, audit — and no public SEO surface:
an operator panel is `disallow`ed wholesale in `robots.txt` and its routes are not
prerendered beyond a shell, because there is nothing for a crawler to read behind a login.

Every one of those directories is where the file count in `22` §2.1 comes from: one component
per file, one zod schema per file, one query per file, one test per unit.

---

## 5. Gates this adds

`npm run lint` in `undal/` is fourteen scripts today. R51 adds to that list rather than
replacing any of it:

| Gate | What it proves |
|---|---|
| `eslint` with `jsx-a11y` and `react-hooks` | Accessibility and hook-order defects fail the build instead of shipping. `main-site` already runs this configuration. |
| `tsc --noEmit` | Already a gate; now covers two more apps. |
| `vitest run` with `jsdom` + Testing Library | Component behaviour, not snapshots of markup. |
| empty-`#root` assertion (§3.3.1) | The prerender is real content. New. |
| `audit-narrow.mjs` extended to Tailwind class names | 50 px still holds after the migration. Extended. |
| `audit-bundle.mjs` with a published before/after | The byte cost is measured, not hoped about. Extended. |
| `feature-registry.mjs --check` | Page modules are registered — it already counts them, and the count changes when `apps/web` lands. |

A browser job for Undal in Actions is **R55**, not R51: it is the only way to prove a
rendered layout, and `14-handover.md` §3.1 says so plainly. Until it exists, every layout
claim in R51–R54 is marked as a claim in the response log.

---

## 6. What is explicitly not part of this decision

- **No SSR server.** The prerender is a build step producing static files for Pages. Adding
  a Node server would add a runtime to keep warm on a free tier, which `PASVL-1.0` exists to
  avoid.
- **No third-party UI kit.** Tailwind plus Undal's own components, as `main-site` does.
- **No client-side-only routing.** Every route is prerendered or deliberately `disallow`ed;
  a route that is neither is a build failure.
- **No rewrite of `apps/site` in place.** It keeps deploying as `undal-site` while
  `apps/web` is built, so a bad migration is a rollback of one Pages project rather than an
  outage, and the SEO position is never without an owner.

## 7. R51 bounded implementation (not replacement-ready)

`apps/web` is a bilingual React/Vite catalog-browsing preview. The home view reads the
real public categories and stores; store pages read the real menu. It has loading,
empty, failure, retry, filtering and pagination states, validates responses with the
shared schemas, and never supplies invented stores. It cannot sign in, order, pay, or
track an order. The hero image is an editorial illustration, not a store or menu image.
The category service itself limits category-matched IDs to 200; the API's maximum
store offset is 10,000. These limitations are not solved in this UI.

Four static pages (`/`, `/en/`, `/store/`, `/en/store/`) are rendered at build time;
store shells hydrate before switching to the actual ID. Dynamic store menus remain
client-fetched, so this is **not** the complete SEO/prerender contract in §3. The
output uses `noindex`, a disallow-all robots file, and explicit store rewrites. It does
not establish correct indexed metadata, canonical URLs, dynamic-page status codes,
SEO parity, or accessible interaction in actual browsers and devices.

The Pages Function allows only the three necessary public GET routes; it drops caller
credentials, rejects unknown query keys, limits upstream time and body size, and uses
same-origin `/api/v1`. Wrangler's local `pages functions build` has compiled it with
an `/api/*` route; that is packaging evidence, **not** evidence of a Pages deployment,
proxy reachability, or working live catalog. Vite's local dev proxy is separate. The
usual deployment script invokes Wrangler from the app directory so it can discover
`functions/`, but the opt-in is disabled both in the deployment plan and on a direct
script invocation. `apps/site` remains the active fallback. Do not flip the opt-in
until checkout/auth, browser/accessibility, SEO, deployment and operational gates
have actually been satisfied. The earlier sections describe the planned target, not
claims that R51 delivered all of its gates (including jsx-a11y and bundle auditing).
