# 05 — Design System and UX

## 1. Design intent

BSDC Android should feel like one product across feed, messenger, discover, verify, market, settings, staff, and badge flows:

- emerald BSDC identity;
- calm, dense, professional information hierarchy;
- tactile motion that respects reduced-motion settings;
- Bengali and English parity;
- accessible touch targets and contrast;
- adaptive layouts for phones, foldables, and tablets;
- predictable back navigation and screen states.

## 2. Tokens

Tokenize the following in `:core:designsystem`:

| Token group | Examples |
|---|---|
| Color | primary, onPrimary, surface, surfaceVariant, background, outline, success, warning, error, info, verified badge, online dot. |
| Typography | display, headline, title, body, label, caption; Bengali line-height and letter-spacing adjustments. |
| Spacing | 4dp base grid: 4, 8, 12, 16, 20, 24, 32, 48. |
| Radius | 8, 12, 16, 20, 24, full. |
| Elevation | card, sheet, dialog, snackbar, floating action. |
| Motion | instant, fade, slide, spring, shared element, skeleton shimmer. |
| Size | avatar, icon, touch target, max reading width, rail width. |

No screen should hardcode a color, radius, or spacing that already exists as a token.

## 3. Components

Standardize these components across all features:

- `BsdcTopBar` with back button, title, subtitle, actions;
- `BsdcBackButton` as the only back glyph;
- `BsdcAvatar` with online dot and verified mark;
- `BsdcVerifiedMark`;
- `BsdcEmptyState`;
- `BsdcErrorState` with retry;
- `BsdcOfflineBanner`;
- `BsdcSkeletonCard`;
- `BsdcChip`, `BsdcTagChip`, `BsdcKindBadge`;
- `BsdcPrimaryButton`, `BsdcSecondaryButton`, `BsdcDangerButton`;
- `BsdcTextField`, `BsdcPasswordField`, `BsdcSearchField`;
- `BsdcBottomSheet` scaffold;
- `BsdcConfirmDialog`;
- `BsdcSnackbarHost`;
- `BsdcImage` with thumbnail-first loading and error fallback;
- `BsdcProgressRing` for uploads;
- `BsdcPermissionBanner`;
- `BsdcSmartAlertIsland`.

## 4. Motion

Motion rules:

- Full 3D/spatial motion is opt-in through `MotionPreference.FULL_3D`.
- Reduced motion collapses transitions to instant or short fades.
- Navigation transitions stay under 220ms.
- Reaction dock uses spring physics but must not block input.
- Skeleton shimmer must pause under reduced motion.
- Shared-element transitions are used only where they clarify hierarchy: post card to post detail, product card to product detail, avatar to profile.
- No animation should delay the first meaningful frame.

## 5. Accessibility

Every screen must meet:

- minimum 48dp touch targets;
- TalkBack content descriptions for icon buttons;
- visible focus indicators for keyboard/switch access;
- color contrast at least WCAG AA for text;
- font scaling up to 200% without clipped primary actions;
- reduced-motion support;
- no information conveyed by color alone;
- error messages associated with fields;
- bottom navigation labels, not icons alone;
- safe-area and edge-to-edge insets handled.

## 6. Bengali and English

- All strings live in `strings.xml` and `values-bn/strings.xml`.
- Digits use `BanglaDigitFormatter` in Bengali mode.
- Dates and relative times are localized.
- Currency and counts are localized.
- Layout must survive Bengali text expansion.
- `supportsRtl` remains false unless a full RTL audit is done; Bengali is LTR but text length still needs testing.
- Error messages are translated; raw exception text is never shown.

## 7. Adaptive layout

- Phone: bottom navigation, single column, max reading width 760dp for feed-like lists.
- Tablet/foldable: navigation rail at 600dp+, two-pane where useful:
  - messenger inbox + conversation;
  - discover list + detail;
  - market catalog + product detail;
  - settings list + panel.
- Landscape: top bars and primary actions remain reachable; no clipped bottom sheets.
- Large font: cards wrap; bottom sheets scroll; primary actions stay visible.

## 8. Screen states

Every screen should implement:

| State | Pattern |
|---|---|
| Loading | Skeleton matching the final layout; no spinner-only screens for content. |
| Empty | Illustration/icon, localized title, helpful action. |
| Error | Localized message, retry button, diagnostics copy where useful. |
| Offline | Cached content plus subtle banner; actions that need network are disabled with explanation. |
| Unauthorized | Sign-in prompt with return-to-destination after login. |
| Forbidden | RBAC message for staff/moderation areas. |
| Success | Confirmation with next action. |

## 9. UX polish priorities by feature

| Feature | Polish focus |
|---|---|
| Feed | Skeleton cards, new-post pill, impression accuracy, reaction spring, poll animation, offline banner. |
| Post detail | Shared element, threaded comments, markdown, code copy, image lightbox, report/block. |
| Composer | Draft autosave, upload progress, tag autocomplete, markdown preview, validation, edit mode. |
| Messenger | Typing indicator, presence, swipe-to-reply, reactions, pins, search highlight, outbox status. |
| Discover | Search filters, voice waveform, saved searches, opportunity cards, RSVP/apply states. |
| Verify | QR framing, torch, haptic/audio feedback, code checksum, PDF hash progress, history. |
| Market | Product cards, cart quantity, checkout steps, order timeline, vendor console, ads analytics. |
| Settings | Grouped panels, search, biometric lock, storage inspector, diagnostics, account danger zone. |
| Staff | Dense tables, RBAC badges, audit trail, bulk actions, SLA timers. |
| Badge | Offer comparison, plan selection, payment status, analytics, renewal. |

## 10. Design acceptance criteria

- No hardcoded colors/spacing in new code.
- Every icon button has a content description.
- Every screen has loading/empty/error/offline states.
- Every screen works in BN and EN.
- Every screen works in light, dark, and system theme.
- Every screen respects reduced motion.
- Every screen is reachable by system back.
- Screenshot/contract tests cover the five tabs and all detail screens.
