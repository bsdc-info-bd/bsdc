# Undal Platform — Plan 2 of 2 (Part 3): UI/UX Design System, 50px–5000px Breakpoints & Android Architecture

---

## 1. Visual Identity & Brand Assets

- **Brand Logo Assets (Repository):**
  - Customer App & Public Web: `brand/undal/undal-customer-reference.jpg` & `brand/undal/undal-customer-burgundy-reference.jpg`
  - Vendor/Partner App: `brand/undal/undal-partner-reference.jpg`
  - Rider App: `brand/undal/undal-rider-reference.jpg`
- **Color Tokens (Foodpanda Energy + Uber Eats Precision):**
  - Primary Brand Accent: **Undal Crimson-Coral `#E21B70`** (Hover `#C4135F`, Soft Tint `#FDE8F1`)
  - Dispatch & Online Accent: **Emerald Dispatch Green `#06C167`**
  - Deep Surface / Ink: **Obsidian Charcoal `#141414`**
  - Clean Canvas: **Crisp Alabaster `#FAFAFA`** & Pure White `#FFFFFF`
  - Semantic Status: Warning `#F59E0B`, Danger `#DC2626`, Info `#2563EB`
- **Typography:** `Plus Jakarta Sans` (display/headings) + `Inter` (UI/body) + `JetBrains Mono` (order codes, paisa ledgers, TrxIDs).

---

## 2. Ultra-Responsive Breakpoints (`50px` to `5000px`)

Every web page (`undal-mn-bsdc`, `undal-admin-bsdc`) and Jetpack Compose screen adapts fluidly with zero horizontal overflow:

| Tier | Viewport Width | Layout Behavior |
|---|---|---|
| Micro / Split | `50px – 239px` | Single-column icon-first compact stack, fluid `clamp()` font scaling, collapsible bottom drawer |
| Compact Mobile | `240px – 479px` | 1-column cards, sticky bottom navigation bar, full-width primary CTAs |
| Large Mobile | `480px – 767px` | 1–2 column adaptive grid, slide-over cart sheet |
| Tablet | `768px – 1023px` | 2–3 column grid, persistent side rail in Admin, split map + inspector |
| Desktop | `1024px – 1919px` | 3–4 column discovery grid, full-screen Super Map with 380px inspector sidebar |
| Ultra-Wide / 5K | `1920px – 5000px` | Max-width fluid container (`min(96vw, 2400px)`) for Customer Web; full-bleed multi-pane Command Center for Admin |

---

## 3. Zero-Demo-Data Empty-State Catalog

Every screen renders polished, actionable empty states when the database has zero rows:
- **Customer Discovery:** *"No vendors active in your delivery zone yet"* with zone change button + "Become a Partner" link.
- **Vendor Orders:** *"You're Online & Listening — New orders will ring immediately"* with live 2-second green heartbeat indicator.
- **Rider Shift:** *"Waiting for nearby orders in your zone"* with live GPS accuracy badge & COD wallet meter (`৳0.00`).
- **Admin Super Map:** Live OSM map centered on Bangladesh with *"0 active riders / 0 pending orders"* telemetry bar and quick-action *"Draw First Delivery Zone"* button.

---

## 4. Android Technical Stack (Kotlin + Jetpack Compose)

- **HTTP/3 Networking (`core-network`):** `com.google.net.cronet:cronet-okhttp` bridging OkHttp 4 + Retrofit 2 over Google Cronet (QUIC/HTTP/3) for sub-50ms Wi-Fi/cellular migration, plus OkHttp WebSockets for `realtime.api`.
- **Offline-First Storage (`core-database`):** Room Database caching menus, active orders, queued GPS breadcrumbs, and offline action replay.
- **Maps & Routing (`core-maps`):** MapLibre Native Android rendering free OpenStreetMap tiles, PostGIS delivery zone polygons, smooth-interpolated heading-rotated rider markers, and OSRM polylines, plus client-side Haversine `>= 100m` GPS filter.
- **QR Scanner (`app-rider`):** CameraX + ZXing/ML Kit scanning Vendor's dynamic `pickup_qr_token`.
