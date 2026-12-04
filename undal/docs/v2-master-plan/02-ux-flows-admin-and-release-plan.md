# UNDAL v2 — Deep UX Flows, Interactive Admin Map & 28-Build Release Plan (Response 2 of 30)

---

## 1. Multi-Screen UX & Empty-State Architecture (50px–5000px Responsive)

Every client (Customer Web/iOS PWA, Customer Android, Partner Android, Rider Android, Super Admin Web) follows a zero-demo-data contract:

1. **Customer App & Public Web (`undal.bsdc.info.bd` / `app-customer`):**
   - **Screen 1 — Multi-Provider Auth & Location Onboarding:** Email/Password, Phone+Password (zero SMS OTP cost), Google, GitHub, Yahoo OAuth -> immediately routes to GPS / Nominatim search / OSM pin-drop screen.
   - **Screen 2 — Discovery Feed (10-Stage Undal AI):** Searchable 104-cuisine chips, `Open Now`, `Order Again`, `Try New`, and `25% Flash Box` rails; renders clean empty state (*"No vendors active in your delivery zone yet"*) when zero verified vendors exist.
   - **Screen 3 — Storefront & Menu Builder:** Item modifiers, quantity controls, exact paisa subtotal, automatic `25.00 BDT` small-order fee notice when `subtotal > 100.00 BDT`, and COD checkout.
   - **Screen 4 — Live Order Tracking Timeline:** `PENDING -> ACCEPTED (Prep Countdown) -> RIDER_ASSIGNED -> PICKED_UP (Live D1 Map + OSRM Polyline) -> DELIVERED` + post-delivery vendor/rider rating prompt.

2. **Partner / Vendor App (`app-partner`):**
   - **Screen 1 — Track A (Restaurant) / Track B (Home Kitchen) 5-Step KYC Wizard:** Enforces `>= 4h/day, >= 5d/week` schedule, ImgBB storefront/kitchen/menu uploads, and Cloudinary Trade License / NID / TIN-BIN / Utility Bill / Payout proof uploads.
   - **Screen 2 — Live Order Desk & Continuous Alarm:** 2-second heartbeat pill, full-screen looping `USAGE_ALARM` overlay on incoming order with tactile `+` / `-` prep-time adjuster (up to `200 min`), Accept/Reject controls, and dynamic `QR-...` pickup code display.
   - **Screen 3 — Menu & 25% Flash Box Manager + Saturday Invoice Ledger:** Toggle item availability, set 25% Flash Box deals, and download Saturday Cloudinary PDF invoices.

3. **Rider App (`app-rider`, Android Only):**
   - **Screen 1 — Eligibility & Onboarding:** Age `>= 18`, front-camera selfie test, Motorbike (NID + Driving License + Registration + Tax Token) vs Bicycle (NID + bicycle photo, locked to 3–4 km radius), OSM zone check.
   - **Screen 2 — Shift Console & Live Dispatch:** Shift-start live selfie (ImgBB) creates D1 channel; incoming order alarm shows items, addresses, net payout, and zero-backup rejection guard; CameraX/ML Kit QR pickup scanner; one-tap Google Maps navigation (`rider -> vendor -> customer`); `>= 100m` GPS delta uploads; immediate D1 hard-delete on End Shift.
   - **Screen 3 — Mandatory COD Remittance Lock Screen:** Looping ticking alert (`tik tik`) until live selfie (ImgBB) + bKash `TrxID` + screenshot (ImgBB) + sender phone & name are submitted and approved by Admin.

4. **Super Admin Command Center (`admin.undal.bsdc.info.bd`):**
   - **Full-Screen Live Super Map + Slide-Over Inspector Drawer:** Click any active D1 rider (rotated motorbike/bicycle SVG), vendor pin, or customer pin to open a slide-over inspector showing active order, OSRM polyline, COD cash held, direct call/message, and one-click manual intervention (reassign/unassign/cancel).
   - **Interactive Domain Tables:** KYC Approval Queue (inline Cloudinary document viewer), Weekly Friday/Saturday Invoice Desk (`GENERATED -> VERIFIED -> PAID` + PDF preview), COD Settlement Approval Queue (inline ImgBB selfie + bKash screenshot viewer), Polygon Geofence Drawer (City Core / University Belt / Suburban Ring templates), and Immutable WORM Audit Log Explorer.

---

## 2. 28-Build Master Execution Matrix (Responses 3–30)

- **Responses 3–6:** Upgrade Worker #10 (`hybrid.api.undal.badc.info.bd`), Worker #9 (`advanced-brain-ai.api.undal.bsdc.info.bd`), Admin Geofence/Pricing/Order-Intervention endpoints, and full Vitest + Pytest contract coverage.
- **Responses 7–12:** Deepen Public Customer Web (`undal-mn-bsdc`) with full Storefront/Menu modal, Live COD Checkout & Order Tracking Timeline, and interactive 5-Step Vendor Onboarding UI.
- **Responses 13–18:** Deepen Super Admin Command Center (`undal-admin-bsdc`) with Slide-Over Super Map Inspector Drawer, interactive KYC/COD/Invoice approval tables, Polygon Geofence Editor, and WORM Audit Explorer.
- **Responses 19–26:** Add Android Gradle Wrapper (`gradlew`), full multi-screen Jetpack Compose navigation across `app-customer`, `app-partner` (5-step KYC + QR display + menu manager), and `app-rider` (live CameraX QR scanner + Google Maps intent + ticking COD lock screen).
- **Responses 27–30:** Full E2E contract verification, CI/CD workflow validation, 700-line & zero-placeholder audit, and final production release sign-off.
