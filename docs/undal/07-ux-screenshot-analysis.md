# 07 — UX & Screenshot Analysis, Design System, Screen Inventory

> Source of truth for every visual decision in Responses 3–30. Derived from the
> four brand references in `brand/undal/`, measured rather than guessed: the ink
> and paper colours below were sampled from the JPEGs and the contrast ratios
> were computed from those samples (WCAG 2.2 relative luminance).
>
> Rule: no screen ships without the state table in §6, and no colour ships
> without a measured ratio in §2.3.

---

## 1. What the four references actually establish

| File | Role | Mascot cue | Wordmark |
|---|---|---|---|
| `undal-customer-reference.jpg` | Customer (primary) | Baseball cap, holding a ladle; parcel bag over the shoulder with a leaf | `undal` |
| `undal-customer-burgundy-reference.jpg` | Customer (alternate) | Identical drawing, burgundy ink | `undal` |
| `undal-partner-reference.jpg` | Vendor / Partner | Chef's hat with a flame badge, wok/steam above; same parcel bag | `undal` + `partner` |
| `undal-rider-reference.jpg` | Rider | Helmet with visor, riding a scooter, speed lines; same parcel bag | `undal` + `rider` |

Six things the drawings fix, and everything downstream must respect:

1. **One bird, one bag, four costumes.** Role is communicated by *headwear and
   prop*, not by a different animal. This is the whole identity system: an
   attribute swap on a single base illustration. Community/legal-flavoured
   "new art per role" is off-brand.
2. **The roundel is the app icon.** Circle, ink stroke, paper field, mascot above,
   wordmark below, role line beneath that. Everything needed for a 48 px icon
   (the role line is dropped below 64 px) and a 1024 px store listing.
3. **Lowercase, rounded, geometric wordmark.** Single word, generous bowl widths,
   friendly terminals. The closest open substitute is **Quicksand** (SIL OFL) for
   display and headings; the actual logo is an asset, never typeset (§1.1).
4. **The parcel bag with a leaf** is the recurring prop — it says "delivery" and
   "food" without a fork icon. Use it as the empty-state motif and the loading
   motif (bag travels, contents appear).
5. **Ink on paper, not white on vivid.** The references are printed-ink style:
   dark ink on a warm off-white field. The UI follows: warm paper background,
   ink text, one flat ink colour per surface. Not a saturated gradient app.
6. **The marks are line art with a flat fill.** No gradients, no drop shadows in
   the marks themselves. So: no gradient buttons, no glow, no glassmorphism.

### 1.1 Logo usage rules

- **Never typeset the wordmark.** Ship the four references as source art and
  derive: `mark-{role}.svg` (mascot only), `lockup-{role}.svg` (roundel),
  `icon-{role}.png` (192/512/1024), `mono-{role}.svg` (single-colour, for
  favicons and print). Derivation happens once in `undal/packages/shared-ui`
  as a build step; the JPEGs are never shipped to a client.
- **Clear space** = the height of the letter `u` on all sides. **Minimum lockup
  size** = 64 px; below that use the mascot-only mark; below 24 px use the bag.
- **Role line** (`partner`, `rider`) is part of the lockup, set at ~40% of the
  wordmark's cap height, centred, same ink.
- **The burgundy variant is an accent, not a second brand.** Use it for
  customer-facing *money and urgency* surfaces (offers, flash deals, COD lock,
  invoice totals) and for print invoices. It never replaces the primary ink in
  navigation or headers, so a screenshot cannot be mistaken for another role.
- **Do not recolour the marks.** No tinted, duotone, or gradient mascots. The
  only permitted variations are the four supplied inks + a single-colour mono
  for one-colour printing.

### 1.2 Measured ink and paper

| Role | Ink (sampled) | Paper (sampled) | Ink coverage |
|---|---|---|---|
| Customer | `#23302E` | `#CFCFCB` | 16.5% |
| Customer (burgundy) | `#721A26` | `#D5D1CF` | 14.3% |
| Partner | `#213D35` | `#CECFCB` | 18.5% |
| Rider | `#1F3C31` | `#D2D3CE` | 20.3% |

**Finding — do not ignore it:** partner `#213D35` and rider `#1F3C31` are ~2 units
apart per channel. In greyscale, on a cheap phone in sunlight, in a printed
invoice, they are **the same colour**. Role identity therefore may never rely on
hue: it relies on headwear, prop, and the role line, and the UI carries the role
in *layout and wordmark*, not in a coloured tab. This is also why the admin
command map cannot colour-code vehicle types by hue alone (§6.6).

---

## 2. Design tokens

### 2.1 The token file

`undal/packages/shared-ui/src/tokens.css` — one source, consumed by both Pages
apps and mirrored into Compose `Theme.kt` by hand (and diffed by a CI check that
the two token lists agree). No component may hardcode a hex value; a lint rule
(`undal/scripts/lint-tokens.mjs`, Response 3) fails on `#[0-9a-f]{6}` outside the
token file.

```css
:root {
  /* ink & paper — light */
  --u-ink:        #23302E;  /* primary text, mark, 12.66:1 on paper */
  --u-ink-soft:   #5B6360;  /* secondary text, 5.71:1 on paper */
  --u-ink-faint:  #8A918E;  /* disabled only, never body text */
  --u-paper:      #F7F6F2;  /* app background */
  --u-surface:    #FFFFFF;  /* cards, sheets */
  --u-surface-2:  #EFEEE8;  /* inset wells, skeletons */
  --u-line:       #E2E0D9;  /* hairlines, 1.22:1 — decoration only */
  --u-line-strong:#CFCEC6;  /* inputs, dividers that must be seen */

  /* role inks — sampled from the references */
  --u-customer:   #23302E;
  --u-partner:    #213D35;
  --u-rider:      #1F3C31;
  --u-accent:     #721A26;  /* burgundy: money & urgency, 10.27:1 on paper */

  /* semantic */
  --u-success:    #1F6B4F;  /* 6.41:1 on white */
  --u-danger:     #A32035;  /* 7.46:1 on white */
  --u-warning-bg: #FFF4D6;
  --u-warning-ink:#6B4A00;  /* 7.36:1 on warning bg */
  --u-amber:      #B47600;  /* 3.61:1 on ink — icons/indicator dots ONLY, never text */

  /* type */
  --u-font-display: "Quicksand", "Hind Siliguri", system-ui, sans-serif;
  --u-font-body:    "Hind Siliguri", "Noto Sans Bengali", system-ui, sans-serif;
  --u-font-mono:    "JetBrains Mono", ui-monospace, monospace; /* TxID, order no. */

  /* spacing — 4 px base */
  --u-1: 4px;  --u-2: 8px;  --u-3: 12px; --u-4: 16px;
  --u-5: 20px; --u-6: 24px; --u-8: 32px; --u-10: 40px; --u-12: 48px;

  /* radius */
  --u-r-sm: 8px; --u-r-md: 12px; --u-r-lg: 16px; --u-r-xl: 24px; --u-r-pill: 999px;

  /* elevation — two levels only, both soft and ink-tinted */
  --u-shadow-1: 0 1px 2px rgba(35,48,46,.06), 0 1px 1px rgba(35,48,46,.04);
  --u-shadow-2: 0 8px 24px rgba(35,48,46,.10), 0 2px 6px rgba(35,48,46,.06);

  /* motion */
  --u-ease: cubic-bezier(.2,.7,.3,1);
  --u-dur-fast: 120ms; --u-dur: 200ms; --u-dur-slow: 320ms;

  /* targets */
  --u-tap: 44px; /* minimum interactive size, both axes */
}

[data-theme="dark"] {
  --u-ink:        #EDEBE4;
  --u-ink-soft:   #A8AFAB;
  --u-ink-faint:  #7C8480;
  --u-paper:      #141917;
  --u-surface:    #1C2320;
  --u-surface-2:  #232B27;
  --u-line:       #2C3531;
  --u-line-strong:#3A443F;
  --u-customer:   #C9D3CF;
  --u-partner:    #BFD2C9;
  --u-rider:      #C2D6CB;
  --u-accent:     #E8A0A8;  /* burgundy lifted for dark field */
  --u-success:    #5FD1A0;
  --u-danger:     #F08398;
  --u-warning-bg: #2E2712;
  --u-warning-ink:#F3D08A;
}
```

### 2.2 Type scale (fluid, `clamp()` — never a fixed px that breaks at 50 px)

| Token | Size | Line | Use |
|---|---|---|---|
| `display` | `clamp(1.75rem, 1.2rem + 2.4vw, 3rem)` | 1.1 | Home hero, invoice total |
| `h1` | `clamp(1.375rem, 1.1rem + 1.2vw, 2rem)` | 1.2 | Page titles |
| `h2` | `clamp(1.125rem, 1rem + .7vw, 1.375rem)` | 1.3 | Section heads |
| `body` | `clamp(.9375rem, .9rem + .2vw, 1rem)` | 1.55 | Everything |
| `small` | `.8125rem` | 1.45 | Meta, helper |
| `micro` | `.6875rem` | 1.35 | Badges, uppercase tracking .06em |
| `money` | tabular-nums, `font-variant-numeric: tabular-nums` | — | Every price (columns must align) |

Bengali text runs ~8% longer than English at the same size: the `body` line
height of 1.55 is the *Bengali* value, not an English one. Numerals: Latin digits
by default in prices and timestamps (Bangladesh uses both), Bengali digits
(`০১২৩৪৫৬৭৮৯`) only in editorial copy via the `bn` locale. A user toggle exists
in Settings, stored per uid, never guessed from locale.

### 2.3 Contrast, measured (WCAG 2.2 AA = 4.5:1 body, 3:1 large/UI)

| Pair | Ratio | Verdict |
|---|---|---|
| ink `#23302E` on paper `#F7F6F2` | **12.66:1** | AAA |
| ink on white | **13.69:1** | AAA |
| accent `#721A26` on paper | **10.27:1** | AAA |
| white on accent | **11.10:1** | AAA |
| white on partner `#213D35` | **11.77:1** | AAA |
| white on rider `#1F3C31` | **12.01:1** | AAA |
| ink-soft `#5B6360` on paper | **5.71:1** | AA (body) |
| ink-soft on white | **6.18:1** | AA |
| danger `#A32035` on white | **7.46:1** | AAA |
| success `#1F6B4F` on white | **6.41:1** | AA+ |
| warning ink on warning bg | **7.36:1** | AAA |
| line `#E2E0D9` on paper | 1.22:1 | decoration only — never a boundary that carries meaning |
| amber `#B47600` on ink | 3.61:1 | **not text** — dots, icons, map blips only |

`undal/scripts/contrast-audit.mjs` (Response 3) re-measures the token pairs on
every push and fails the build if any pair drops below its stated verdict. A
token added without a row in this table fails review.

---

## 3. Structure, spacing and responsive behaviour

### 3.1 Breakpoints and the 50 px requirement

The brief requires no structural breakage from **50 px to ultrawide**. 50 px is
not a phone; it is a split-view pane or a watch-sized embed. The layout degrades
in steps, and each step is a *different arrangement*, not a squashed one.

| Viewport | Layout | Navigation | Notable |
|---|---|---|---|
| 50–159 px | Single column, 8 px gutter, no images, icon-only | Bottom bar of 3 icons, 44 px | Prices on their own line; QR and map hidden, replaced by "open in app" |
| 160–239 px | Single column, 12 px gutter | Bottom bar, icon + micro label | Cards lose cover images, keep initials avatar |
| 240–319 px | Single column, 16 px gutter | Bottom bar 4 icons | Cover image 16:9, one-line title clamp |
| 320–479 px | Single column standard mobile | Bottom bar 5 icons + FAB cart | The primary target (BD Android fleet is 360 dp) |
| 480–767 px | Two-column card grid | Bottom bar → rail on tablets | Cart becomes a side sheet |
| 768–1023 px | 3-column grid, 720 px content max | Left rail 72 px (icons) | Admin command map enters split view |
| 1024–1439 px | 4-column, 1080 px max | Rail expanded 240 px | Vendor board becomes 3 lanes |
| 1440–2559 px | 5-column, 1320 px max | Rail 264 px | Admin map full-bleed with floating panels |
| 2560 px+ | Content max 1600 px, centred | Rail 264 px | Admin map fills the width; panels dock to edges |

Rules: never horizontal-scroll a page (only intentional rails); no fixed pixel
widths except icons; every grid uses `minmax(0, 1fr)` so long Bengali words wrap
instead of overflowing; `overflow-wrap: anywhere` on names and addresses.

### 3.2 Component inventory (`undal/packages/shared-ui`)

Buttons (primary ink, secondary outline, ghost, destructive accent, icon-only),
inputs (text, phone, OTP-less password, address search, OSM pin, file, camera),
choice (segmented vehicle mode, radio, checkbox, schedule picker), feedback
(inline error, toast, empty state, skeleton, progress, offline banner), data
(price row, order summary, ledger line, invoice table, KPI tile), navigation
(app bar, bottom bar, rail, breadcrumb, tabs, slide-over), domain (store card,
menu item row, cart line, order card, order timeline, rider offer card, prep-time
stepper, QR frame, COD lock panel, map canvas, entity blip, geofence editor).

Each component ships with: light/dark, all states (§6), `44 px` targets, focus
ring (`outline: 2px solid var(--u-ink); offset 2px`), `prefers-reduced-motion`
fallback, Bengali + English strings, and a screenshot test at 320 px and 1024 px.

### 3.3 Motion rules

- Enter 200 ms, exit 120 ms, `--u-ease` only. No bounce, no parallax.
- **The bag motif** is the one loading animation: the bag slides in, the leaf
  pulses once, content fades. 600 ms maximum, then a static skeleton.
- **Looping alert sound** (dispatch offer, COD lock) is *not* motion: it must
  survive `prefers-reduced-motion` and silent-mode exceptions (§5.2).
- Reduced motion: replace transforms with opacity, freeze the bag, keep the
  alert ring as a static border.
- Never animate a price, a total, or a countdown by counting digits — a rider
  reading "৳108.21" while it scrolls from 0 is a rider who misreads a fare.

---

## 4. Screen inventory

### 4.1 Customer (web + Android flavour) — 12 screens

| # | Screen | Primary action | Critical states |
|---|---|---|---|
| C1 | Onboarding / auth | Continue with Google/GitHub/Yahoo, email+password, phone+password | No OTP path exists (constraint); show "password, not a code" |
| C2 | Location setup | Search (OSM Nominatim), current GPS, drop a pin | Permission denied, GPS off, outside service area |
| C3 | Home | Browse categories (100+), ranked stores | **Empty state**: no vendors in area |
| C4 | Category / search results | Filter (open now, distance, rating, fee) | Zero results, filter-too-narrow |
| C5 | Store page | Add to cart | Closed, suspended, item unavailable, prep 200 min cap |
| C6 | Cart | Quantity, note, go to checkout | Price changed since added, item went unavailable |
| C7 | Checkout | Place order (COD default) | Address missing, store closed mid-checkout, fee quote expired |
| C8 | Order tracking | Call rider, view live map | Rider offline (2 s), vendor unreachable (2 min), cancelled |
| C9 | Orders history | Reorder, review | No orders yet |
| C10 | Review | Stars + text | Already reviewed |
| C11 | Profile / addresses | Save address, push toggle | — |
| C12 | Notifications inbox | Open deep link | Empty |

### 4.2 Vendor / Partner (web + Android) — 8 screens

| # | Screen | Primary action | Critical states |
|---|---|---|---|
| V1 | Onboarding & KYC | Upload licence, NID, TIN/BIN, bank proof | Pending, rejected with reason, approved |
| V2 | Menu manager | Add item, price, photo (imgbb), availability | 200-line cap per file applies to code, not menu; empty menu |
| V3 | Orders board | Accept, prep, mark ready | **2 min countdown to auto-cancel**, offline banner |
| V4 | Prep-time control | `+`/`−` stepper, cap 200 min | Smart default shown with "why" (store avg, order size, weather) |
| V5 | QR pickup | Show QR full-screen, brightness up | QR expired (30 min), already scanned |
| V6 | Store profile & hours | Schedule ≥4 h/day, ≥5 d/week | Below minimum → warning + cannot go live |
| V7 | Earnings & invoices | View Saturday invoice PDF | Pending / verified / paid |
| V8 | Promotions | Vendor-funded flash (e.g. 25%) | Discount exceeds margin guard |

### 4.3 Rider (Android only; iOS uses web) — 7 screens

| # | Screen | Primary action | Critical states |
|---|---|---|---|
| R1 | Onboarding & KYC | Selfie, NID/BC, DL/RC/Tax Token or bicycle, payout account | Rejected with reason |
| R2 | Shift start / zone | Go online, choose zone | Outside zone, 18+ check, camera unavailable |
| R3 | Offer card | Accept, or reject **with reason** | Reject refused (no alternative rider), offer expired (60 s) |
| R4 | Active delivery | Navigate (Google Maps deep link), QR scan pickup, slide to deliver | Offline mid-delivery, customer unreachable |
| R5 | Earnings | Today/week, bonus breakdown | — |
| R6 | **COD lock** | Selfie + bKash TxID + screenshots + sender | Cannot dismiss; ticking alert until submitted |
| R7 | Friday invoice | View/download PDF | Pending / verified / paid |

### 4.4 Super Admin (web) — 7 screens

| # | Screen | Primary action | Critical states |
|---|---|---|---|
| A1 | Overview | KPIs, exception queue | No data today → explicit zero, not blank |
| A2 | Command map | Inspect entity, draw geofence | Stale rider (no point in 60 s), offline cluster |
| A3 | Live order tower | Intervene, cancel, refund | Refund requires dispute record |
| A4 | KYC / moderation | Approve, reject with reason | Bulk decision with audit entry |
| A5 | Pricing rules | Surge cap, fees, small-order fee | Change preview shows effect on a sample order |
| A6 | Invoices & remittances | Verify, mark paid, reject | Unverified COD blocks rider's next shift |
| A7 | Audit & disputes | Search immutable log | — |

---

## 5. The three moments that define the product

### 5.1 The 2-minute vendor countdown (V3)

The vendor sees a persistent bar: **"1:47 left — accept this order"**, ink on
warning background (`--u-warning-ink` on `--u-warning-bg`, 7.36:1), with the
remaining time also in the app bar so it is visible from any tab. At 0:00 the
order leaves the board and becomes `cancelled / VENDOR_DEVICE_UNREACHABLE`; the
screen says so plainly rather than vanishing. The countdown never animates
digits; it updates once per second in tabular numerals.

### 5.2 The COD lock (R6)

Full-screen, not a sheet. No close button, no back gesture, no notification
dismiss. A ring around the selfie frame pulses at 1 Hz (static border under
reduced motion) and the tick sound loops at low volume — the brief's `tik tik`
— every 900 ms, stopping only when a submission succeeds. Fields: live selfie
(camera only, no gallery — a gallery pick is not a "live selfie"), bKash TxID
(mono font, uppercase-normalised), 0–3 screenshots (optional), sender number,
sender name. Submit is disabled until selfie + TxID + number + name are valid.
Copy above the fields: "You collected ৳{amount} in cash. Undal cannot release
your next shift until an admin verifies this remittance."

### 5.3 The rider offer (R3)

Card shows vendor name and pin, customer area (not full address until accepted),
distance, ETA, estimated payout broken into base + surge + weather + traffic +
bonus, and one primary button. Reject opens a *reason list* (too far, vehicle
issue, unsafe area, other) and the button is disabled with the explanation
"Another rider must be available before you can decline" when the guard fails —
the rider is told the rule, never silently blocked.

---

## 6. State matrices (every screen must define all six)

| State | Rule | Visual |
|---|---|---|
| Loading | Skeletons matching final layout, never a spinner over an empty page | `--u-surface-2` blocks, bag motif once |
| Empty | Text only, specific, actionable | Mascot + one sentence + one action |
| Error | Says what failed and what to do; never a stack trace or `Error 500` | Danger text, retry button |
| Offline | Persistent bar, queued actions listed | Ink bar with amber dot; never a modal |
| Partial | Some data available — show it, mark the rest | Section-level skeleton, not page-level |
| Success | Confirmation with the next step | Toast + state change, no confetti |

### 6.1 Empty-state copy (final, bilingual)

| Context | English | বাংলা |
|---|---|---|
| No vendors in area | No vendors available in your area yet. | আপনার এলাকায় এখনো কোনো বিক্রেতা নেই। |
| No menu items | This store has not added any items yet. | এই দোকান এখনো কোনো আইটেম যোগ করেনি। |
| No orders (customer) | You have not ordered yet. | আপনি এখনো অর্ডার করেননি। |
| No orders (vendor) | No orders right now. New orders appear here. | এখন কোনো অর্ডার নেই। নতুন অর্ডার এখানে আসবে। |
| No riders nearby | No riders are available right now. Try again in a moment. | এখন কোনো রাইডার নেই। একটু পরে আবার চেষ্টা করুন। |
| No notifications | Nothing new. | নতুন কিছু নেই। |
| No invoices yet | Your first invoice arrives on {Friday/Saturday}. | আপনার প্রথম ইনভয়েস {শুক্র/শনি}বার আসবে। |
| Outside service area | Undal does not deliver to this address yet. | এই ঠিকানায় এখনো আন্ডাল ডেলিভারি করে না। |

These strings are assets: they live in `undal/packages/shared-ui/src/i18n/` and a
test asserts every key exists in both languages and that no empty state in any
screen is a bare blank region.

### 6.2 The 50 px test

At 50 px the app must still (a) show who is signed in, (b) show the cart count or
the active order status, and (c) offer one way to reach help. Implemented as an
icon-only bottom bar.

**As-built status (Response 30), because the original text overstated it.** It
said this was "verified by a Playwright viewport test in `undal-ci.yml`". There
is no browser in this build and no headless one in CI, so there was no such test.
Three corrections:

1. **The customer surface is the web app, not an Android app.** `undal/android`
   ships the rider and vendor apps; there is no customer APK, so "the app" here
   means `apps/site` rendered on a narrow phone.
2. **Nothing asserted the three requirements.** `scripts/audit-narrow.mjs` now
   checks what is static: a fixed `min-width` wider than 50 px, and
   `white-space: nowrap` outside value and tab-strip exemptions — the two causes
   of a sideways-scrolling page. It found one real defect, `min-width: 10rem` on
   the admin dispute filter, now `min-width: 0` in a wrapping row.
3. **The rest is still unverified**, and is listed as an open item in
   `14-handover.md`: no browser, so no test proves (a), (b) or (c) above. The
   bottom bar is built; it is not proven at 50 px.

### 6.3 Offline and reconnection

Offline banner text: "You are offline. Showing the last data we had." Actions
that need the network are disabled with a reason, not queued silently — except
rider location points, which queue locally and flush on reconnect (the 100 m
delta rule means the queue is tiny by construction).

### 6.4 The 2-second disconnect (vendor and rider)

When the heartbeat lapses 2 s: a non-blocking bar appears — "Connection lost.
Checking…" — and the app does **not** pretend to be online. On reconnect within
5 minutes, a check-in dialog: "You are back. Go online again?" Confirming calls
`POST /presence/checkin`. This is deliberately *not* automatic: a rider who
walked away should not silently resume receiving offers.

### 6.5 Money presentation rules

- Always `৳` then the amount, tabular numerals, two decimals only when the value
  has poisha (`৳108.21`, `৳105`).
- A fare breakdown is always shown as additive lines summing to the total; the
  total is never presented as a single opaque number to a rider.
- Negative amounts (penalties, payouts) use a true minus `−`, not a hyphen, and
  are not coloured red on invoices (red implies error; a penalty is a fact).
- Commission/tax lines are labelled with their rate: `Commission 15%`,
  `Tax 5%`, `Rider bonus 3% (funded from tax)`.

### 6.6 Admin command map — entity legibility without hue

Vehicle type is shown by **shape and silhouette** (motorbike vs bicycle SVG at
24/32 px), not colour. Status is a ring (online = solid, disconnected = dashed,
locked = double). Vendor pins are square, customer pins are circles, rider pins
are the vehicle silhouette. A legend is always visible in a corner and is
readable in greyscale. Clustering engages above 200 blips; a cluster shows a
count and the worst status inside it.

---

## 7. Sound and haptics

| Event | Sound | Haptics | Notes |
|---|---|---|---|
| New order (vendor) | Looping chime, 3 s period, stops on interaction | Long-short-long | Channel `undal_vendor_orders` high importance |
| Dispatch offer (rider) | Looping two-tone, 2 s period | Double pulse | Must wake a locked screen: full-screen intent |
| COD lock | `tik tik`, 900 ms, quiet | None | Stops only on successful submit |
| Order delivered (customer) | Single soft note | None | Respects silent mode |
| Error | None | Single short | Never a buzzer |

Sound assets are generated tones shipped as small OGG files — not licensed
music. All loop until acknowledged, per the brief.

---

## 8. Accessibility floor (enforced, not aspirational)

- 4.5:1 body text, 3:1 large text and UI boundaries (line tokens that carry
  meaning are `--u-line-strong`, not `--u-line`).
- 44×44 px targets, 8 px minimum spacing between adjacent targets.
- Full keyboard operation on web, visible focus ring, no focus traps outside
  modals, `Esc` closes every slide-over.
- Screen-reader labels on every icon-only control; live regions for the
  countdown, the offline banner, and the COD lock status.
- 200% zoom without loss of function; `prefers-reduced-motion` honoured.
- No information conveyed by colour alone anywhere — verified in greyscale.

---

## 9. What Response 3 must instantiate from this document

1. `tokens.css` exactly as §2.1, plus the dark block, plus `Theme.kt` mirror.
2. The component list in §3.2 with all six states from §6.
3. The i18n catalogue from §6.1, complete in both languages.
4. The breakpoint table from §3.1 as container queries, plus the 50 px test.
5. `contrast-audit.mjs` and `lint-tokens.mjs` wired into `undal-ci.yml`.
6. Logo derivation from `brand/undal/*.jpg` into `shared-ui/src/brand/`.

No screen from §4 ships before its state table exists. A screen with an
undefined empty state is not designed yet.

---

*Response 2 of 30 · See `docs/undal/README.md` §7 for Commit / CI-CD Status.*
