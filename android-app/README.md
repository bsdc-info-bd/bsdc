# BSDC Native Android (`bd.info.bsdc.app`)

100% pure native Android application for the **Bangladesh Software Development Community (BSDC)** built from scratch with **Kotlin 2.0 + Java 21 + Jetpack Compose (Material 3)**.

Zero Capacitor, zero Flutter, zero web wrappers (except the isolated `news.bsdc.info.bd` reader), zero Cloudinary, and zero legacy VAPID. Role-gated `:feature:staff` parity (visible strictly to server-verified `my_role()` staff) is tracked in [`../docs/upgrade-ledger.md`](../docs/upgrade-ledger.md) (Response 9).

## Architecture Overview

- `:app` — Application shell (`bd.info.bsdc.app`), edge-to-edge `MainActivity`, adaptive `NavigationBar` / `NavigationRail`, verified Android App Links (`www.bsdc.info.bd`, `bsdc.info.bd`, `vf.main.bsdc.info.bd`, `vf.bsdc.info.bd`), routed news links, `bsdc://`, R8 release configuration, and environment-driven Play Store signing.
- `:core:model` — Pure domain contracts, verification states, reaction enums, ImgBB-only media contracts, notification taxonomy, and route destinations.
- `:core:common` — Deterministic **Java 21** core engines:
  - `DocCodeChecksum.java` (100% parity with `vf-site` / Postgres `bsdc.card_check_digit()`, automatic `O -> 4` / `I -> 8` repair)
  - `AppLinkUriRouter.java` (strict host validation routing BSDC & `vf.*` natively, `news.bsdc.info.bd` to isolated `NewsReaderScreen`, classifying `/admin*` as staff-only for the RBAC-gated native console, and refusing unsafe schemes; the shell ignores arbitrary external exported intents, while explicit external actions use `ExternalLinkHandler`)
  - `PdfSha256Verifier.java` (streaming `SHA-256` performance report verifier)
  - `BanglaDigitFormatter.java` (`০–৯` localization)
  - `AppVersionResolver.java` (tag/CI version computation)
- `:core:designsystem` — Exact BSDC fixed-light emerald color system matching `main-site/src/styles/base.css`, vector shield mark matching `Logo.tsx`, reduced-motion physics, shimmer skeletons, and reusable Compose primitives.
- `:core:permissions` — Play-Store-compliant runtime permission state machine (`PermissionStateMachine.java`), DataStore request tracking, `PermissionCoordinator`, persistent non-blocking readiness banner, and Android Settings fallback sheet (`POST_NOTIFICATIONS`, `ACCESS_COARSE_LOCATION`, `ACCESS_FINE_LOCATION`, `CAMERA`). Voice search delegates directly to Android's system recognizer (`ACTION_RECOGNIZE_SPEECH`), so `RECORD_AUDIO` is intentionally **not** declared in `AndroidManifest.xml`.
- `:core:network` — Ktor OkHttp client (`BsdcHttpClientFactory`), PostgREST + RPC client (`SupabaseRestClient`), 2-decimal city rounding (`GeoCoordinatePrivacy.java`), fault-tolerant `ProfileRowCoercer`, and `BsdcPlatformApi` (`/api/auth/claims`, `/api/geo/reverse`, `profiles`, `claim_username`).
- `:core:auth` — Firebase Auth (`Email/Password`, Credential Manager `Google`, `GitHub OAuth`), single-flight JWT `role = "authenticated"` bootstrap (`DataAccessBootstrapManager`), password scorer & username/claims validators (`AuthDomainValidators.java`), and atomic sign-out.
- `:core:media` — ImgBB-only media pipeline (`ImageSignatureInspector.java` magic bytes, `ImgbbUrlAllowlist.java` host guard + Cloudinary/audio blocker, `ImageResizeTranscoder.java` EXIF + WebP compression, `/api/media/upload` + `record_media_asset`, Coil 3 `BsdcImgbbImage` + pinch-zoom lightbox).
- `:core:database` — Room SQLite offline-first store (`CachedPostEntity`, `BookmarkEntity`, `PendingDraftEntity`, `PendingOutboxMessageEntity`, `CachedThreadEntity`, `CachedMessageEntity`, `VerificationHistoryEntity`, `SavedSearchEntity`) + atomic sign-out wipe.
- `:core:sync` — WorkManager smart offline feed prefetcher (`OfflineSyncPolicy.java`, `OfflineSyncPreferencesStore`, `FeedPrefetchService`, `FeedAutoSyncWorker`, `SyncScheduler`) + outbox message flush (`send_message_once`).
- `:feature:onboarding` — Bilingual Sign In / Sign Up (4-bar strength bar) / Password Reset / Email Verification gate + 4-step Profile & Device Readiness onboarding wizard with one-tap approximate city lookup.
- `:feature:feed` — Native Home Feed (`FeedRankingEngine.java` 4-stage parity with `main-site`), horizontal algorithm/format tabs (`For You`, `Following`, `Latest`, `Questions`, `Polls`, `Snippets`) with automatic `published_at` cursor pagination (`FeedPagination` + `FeedPagingChrome`: four-item lead, deduped append, load-more footer, floating jump-to-top - the same machinery pages the tag timeline on `published_at` through the `post_tags` join and the bookmark shelf on the bookmark row's own `created_at`, and all three feed-shaped lists cap their reading width at 760dp so they match on a tablet or in landscape), Trash Bin recovery sheet, pull-to-refresh, new-post badge, animated 5-reaction spring dock (`ReactionDock`), interactive Poll voting, Markdown & copyable syntax-highlighted code snippets, native `PostDetailScreen` with nested threaded Comments (`depth <= 3`), accepted-answer toggle, Follow/Block/Report abuse modal, and offline Room/Bookmark integration.
- `:feature:compose` — Rich bilingual Post/Article/Question/Poll/Snippet Composer & Unified Directory Hub (`ComposerValidationEngine.java`, live Markdown preview, Room draft auto-save/resume, ImgBB multi-photo uploader with progress & retry, curated tag autocomplete & `#tag`/`@mention` extraction, plus Event, Job, Freelance Gig, Open-Source Project w/ screenshots, and Community Group creation).
- `:feature:messenger` — Native Real-Time Messenger (`MessengerEngine.java`, Supabase Phoenix Realtime WebSocket transport + polling fallback, Room `threads_cache`/`messages_cache`/`pending_outbox_messages` w/ `send_message_once` UUID idempotency, direct & group chat creation, live typing signal, swipe-to-reply, 6-emoji reactions, pins, starred saved messages, in-thread search highlights, code snippets, and ImgBB photo chat — zero voice/audio notes).
- `:core:push` & `:feature:notifications` — Native FCM HTTP v1 Engine (`BsdcFirebaseMessagingService`, `BsdcPushRegistrationManager` w/ `register_fcm_token('android')` + Firestore mirror, 5 Android O+ channels aligned with `push-worker/src/fcm.ts`, `MessagingStyle` grouped alerts + `RemoteInput` inline lock-screen reply, `OPEN_URL` safe deep-link router, and bilingual Notifications Inbox w/ per-category mute & device revocation).
- `:feature:verify` — Merged Native `vf-site` Verification Hub (`VerificationInputEngine.java`, live CameraX + MLKit Barcode QR scanner w/ torch toggle & runtime camera permission flow, `verify_code` RPC + `DocCodeChecksum` offline guard + ZXing QR share card, `verify_performance_report` + streaming PDF SHA-256 verification via `PdfSha256Verifier.java`, `notice_feed` + `acknowledge_notice` notice board, and Room offline `verification_history`).
- `:feature:discover` — Native Discover, Search + Voice Search & Opportunities Hub (`DiscoverSearchEngine.java`, `global_search` + Android `RecognizerIntent` voice query + Room `saved_searches` + GPS city reverse-geocode `/api/geo/reverse`, Groups join/leave, Events RSVP, Jobs application, Freelance Gigs bidding, Open-Source Projects starring, Courses + interactive Quizzes + Certificates, and native `/@username` Member Profiles w/ Follow/Block/Edit).
- `:feature:market` — Play-Store-Compliant COD Marketplace, Vendor Console & Self-Service Ads (`MkLogic`, `MkRepository`, native `osmdroid` maps in `map/`, `MkVendorConsoleScreen` + `MkVendorCatalogPanel`, `AdsDashboardScreen` + `AdsCampaignBuilderScreen` + `AdsPaymentScreen`, product catalog, cart, addresses, order tracking, vendor order alarm via `OrderAlarmService`).
- `:feature:news` — Isolated Sandboxed Smart News Reader + System Diagnostics (`NewsWebSecurityEngine.java` enforcing strict `https://news.bsdc.info.bd` navigation isolation with zero `@JavascriptInterface` token bridge, font zoom, share sheet, and native App Settings/Diagnostics).

## Building & Signing (GitHub Actions / Android Studio)

- **Android Studio:** Open `android-app/` directly (JDK 21 + Android SDK 35). Debug builds generate a non-secret placeholder `app/google-services.json` via `node scripts/prepare-firebase.mjs`.
- **Backend configuration (required for any networked screen):** `BuildConfig.SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` are read from the `ANDROID_SUPABASE_URL` and `ANDROID_SUPABASE_PUBLISHABLE_KEY` **environment variables** at build time and default to **empty**. An empty config still assembles, but at runtime `SupabaseRestClient` throws `503 "Supabase is not configured in this build"` on every call, so the feed, jobs, gigs, events, projects, market, messenger and staff console all render their "could not be loaded" empty state — the screen looks blank even though navigation and the back button are fine. CI resolves both from GitHub Secrets via `node scripts/prepare-backend-env.mjs` (that script writes to `GITHUB_ENV`, so it is **CI-only** and does nothing for a local shell); release builds refuse to assemble without them (`--require-supabase`). For a **local debug build, export them yourself first** — the project's Supabase URL and its `publishable`/`anon` key:
  ```bash
  export ANDROID_SUPABASE_URL="https://<project-ref>.supabase.co"
  export ANDROID_SUPABASE_PUBLISHABLE_KEY="<publishable-or-anon-key>"
  ```
  `:app:assembleDebug` prints a `BSDC:` warning when either is missing, so a blank debug build is never silent.
- **Debug APK & Unit Tests:**
  ```bash
  node scripts/prepare-firebase.mjs
  # export ANDROID_SUPABASE_URL / ANDROID_SUPABASE_PUBLISHABLE_KEY first (see Backend configuration)
  ./gradlew test testDebugUnitTest :app:lintDebug :app:assembleDebug
  ```
- **Signed Release APK & Play Store AAB:**
  Requires real `ANDROID_GOOGLE_SERVICES_JSON` and signing keystore variables (`BSDC_KEYSTORE_PATH`, `BSDC_KEYSTORE_PASSWORD`, `BSDC_KEY_ALIAS`, `BSDC_KEY_PASSWORD`):
  ```bash
  node scripts/prepare-firebase.mjs --require-real-firebase
  ./gradlew assembleRelease bundleRelease
  ```
