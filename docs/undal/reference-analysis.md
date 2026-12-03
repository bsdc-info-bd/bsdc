# Undal supplied-image analysis

## Scope and evidence

Four supplied square JPEGs are included in `brand/undal/`. They show photographed raised/embossed logo plaques on an off-white surface. The lettering and mascot are visible; the photographs do **not** establish exact brand hex values, font family, vector paths, animation behavior, app navigation, food ordering screens, rider workflows, map behavior, checkout, or the appearance of Foodpanda/Uber Eats apps. Only these four logo references were supplied here. Avoid presenting inferred app screens as screenshot-derived facts.

## Shared visual language

All four use a thick circular enclosing ring and a friendly stylized bird carrying a tied bundle. The bird is the brand's memorable character: open beak/smile, expressive eyes, wing and feet, with a delivery parcel. The heavy rounded lowercase `undal` wordmark is visually central. The round badge reads well as a compact identity and as a family of role marks. The images have a tactile laser-cut/embossed or molded sign appearance, soft shadows, slight texture, and off-white negative space. That material effect is a photo treatment, not an instruction to add heavy shadows to every interface.

The design should translate the mark into crisp flat vector geometry at small sizes, preserve generous whitespace and approachable rounded forms, and use restrained motion (parcel bob, courier motion accent, subtle food-card reveal) with reduced-motion support. Use the mascot selectively: onboarding, empty states, confirmation, and store/rider role identity—not as repetitive decoration in dense operations tables.

## Image-by-image details

### 1. `undal-customer-reference.jpg` — primary customer candidate

Deep green/near-black circular outline, bird wearing a forward baseball-style cap, bundle tied behind it, and a large `undal` wordmark beneath. The bird has no chef or courier headgear. Strong silhouette and compact one-color treatment make it the best supplied customer/public-facing starting point. The off-white photograph background is not transparent.

### 2. `undal-customer-burgundy-reference.jpg` — alternate customer colorway

Same cap-wearing delivery bird and `undal` lettering, primarily burgundy/red with pale interior details. It demonstrates a warmer promotional colorway, not a second role. The lower wordmark is partly cropped by the photograph, which is a reason to redraw/crop the source to a proper safe area rather than ship this JPEG as-is.

### 3. `undal-partner-reference.jpg` — partner role mark

Green circular badge; the bird wears a chef's toque, a small flame/food cue appears on the hat, and the wordmark is stacked with `partner` below. The bundle remains part of the shared delivery identity. The ring is interrupted at the top to accommodate rising steam, so vector redraw should retain a deliberate opening and not accidentally close it.

### 4. `undal-rider-reference.jpg` — courier role mark

Green circular badge; the bird wears a delivery helmet, the bundle is carried, two wheels appear below, and horizontal motion strokes imply speed. `rider` sits beneath `undal`. Preserve the wheels and motion cue as role differentiation; avoid making this look like an unsupported promise of vehicle type (the planned service has bicycle and motorcycle riders).

## Recommended brand system (proposal, not extracted color data)

- **Primary:** deep evergreen, sampled visually from the customer/partner/rider plaques. Define a single canonical token after extracting it from a clean vector source; do not claim an exact sampled hex from the compressed, shaded JPEGs.
- **Neutral:** warm white / soft ivory surfaces and ink-dark text. Keep page backgrounds clean and legible; do not use the JPEG wall color as a required background.
- **Accent:** berry/burgundy inspired by the alternate customer mark. Use for a limited promotional or emphasis role, not as a competing primary palette.
- **Food warmth:** optional restrained saffron/citrus accent only after contrast and brand review; it is not present as a dominant color in the supplied assets.
- **Typography:** select a licensed, high-legibility rounded sans with reliable Bengali glyph coverage and numeric clarity. Verify Bengali shaping, taka amounts, fallback behavior and line wrapping on actual Android/browser devices.
- **Accessibility:** establish semantic foreground/surface pairs and validate WCAG contrast in light and dark modes. Never rely on green/burgundy alone to convey an order state; add labels/icons. Support keyboard, screen readers, 200–400% zoom, reduced motion and narrow viewports.

## UX implications that can be safely drawn

The role badges suggest a single recognizable parent brand with distinct customer, partner and courier experiences. They do not justify three disconnected products or inconsistent terminology. Use a shared order identity and status vocabulary, but tailor navigation, permission requests and task density to each role:

- Customers: discover, search/filter, vendor/menu detail, cart, delivery or pickup choice, address/map confirmation, cash-on-delivery confirmation, active order timeline, support, reorder and rating.
- Partners: onboarding/progress, store availability, menu/inventory, incoming-order attention, preparation-time controls, handoff/QR scan coordination, operating hours, statements and support.
- Riders: eligibility and document flow, availability/shift, privacy-aware location permission, offer details, accept/decline reason, pickup verification, navigation handoff, delivery confirmation, cash reconciliation and earnings.

These are requirements from the written brief, **not observed screens in the supplied images**. All screens need loading, empty, permission-denied, offline, retry, blocked, and success states. The visual references cannot prove production functionality.

## Asset readiness checklist

Before release, produce reviewed vector master(s) and raster exports for light/dark backgrounds, monochrome, adaptive Android launcher icons, notification small icons, web favicon, social/OG use and high-density displays. Ensure transparent backgrounds, safe-area padding, correct ring/role-label legibility at 24–48 px, SVG sanitization, no embedded raster wall, documented source/licensing, and file-size budgets. Keep both customer colorways only if a documented brand rule explains their contexts. Use separate customer/partner/rider variants without distorting the mascot.
