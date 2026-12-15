# 02 — Android Current State

## 1. App shell and navigation

`MainActivity` is an edge-to-edge `AppCompatActivity` that:

- installs the splash screen;
- reads language, theme, and motion preferences from `AppUiPreferences`;
- applies per-app locales through `AppCompatDelegate`;
- enables the highest refresh rate at the active resolution;
- resolves incoming intents through `AppLinkUriRouter`;
- hosts `BsdcAppShell` inside `BsdcTheme`.

`BsdcAppShell` owns:

- `NavController` and the type-safe `BsdcRoute` graph;
- five main tabs: Home, Verify, Create, Messages, Explore;
- auth gates: initializing, email verification, onboarding, profile-load failure, signed-out auth;
- account drawer, command palette, permission sheet;
- unread badges for notifications and messages;
- deep-link/push destination handling;
- staff role resolution through `my_role()`.

### Routes

The current graph has 38 destinations:

`TabRoot`, `PostDetail`, `Notifications`, `ChannelFeed`, `GroupDetail`, `EventDetail`, `JobDetail`, `GigDetail`, `ProjectDetail`, `MemberProfile`, `NewsReader`, `Marketplace`, `AdsDashboard`, `Settings`, `TagFeed`, `Bookmarks`, `Trash`, `EditPost`, `MediaGallery`, `Playground`, `MyJobApplications`, `JobApplications`, `GigProposals`, `ProjectEdit`, `SavedOpportunities`, `SettingsPanel`, `UserModeration`, `AccessRestricted`, `LegalPage`, `MarketShop`, `MarketVendor`, `MarketProduct`, `MarketCheckout`, `StaffConsole`, `BadgeOffer`, `BadgeApply`, `BadgeStatus`, `BadgeHistory`.

## 2. Dependency injection

`BsdcAppContainer` is a manual application-scoped container. It lazily creates:

- backend config from `BuildConfig`;
- OkHttp and Ktor clients;
- Firebase Auth;
- Supabase REST client and platform API;
- claims bootstrap manager;
- auth repository;
- Room database;
- media repository and Coil `ImageLoader`;
- sync preferences and feed prefetch service;
- feed, compose, messenger, notifications, verify, discover, ads, market, staff, and badge repositories.

Hilt and Hilt Navigation Compose are present in the version catalog, but no `@HiltAndroidApp`, `@AndroidEntryPoint`, `@Module`, or `@Provides` usage was found. The upgrade should introduce interfaces and testable boundaries first, then migrate to Hilt incrementally if desired.

## 3. State management

The app uses a mix of:

- `StateFlow` in repositories such as `AuthRepository`, `BsdcSmartAlertsEngine`, `BsdcPresenceManager`, and `MkSavedStore`;
- `collectAsStateWithLifecycle` in the shell and messenger;
- `collectAsState` in several feature screens;
- `rememberSaveable` for tab, guest browsing, auth modal, permission sheet, command palette, account sheet, discover section, messenger target, and handled nonce;
- transient `remember` for cached post detail and channel target.

Enterprise target: each feature screen should expose a `UiState` sealed interface and a ViewModel or screen-level state holder. Repositories should not leak DTOs into composables.

## 4. Data and offline

Room entities include cached posts, post details, threads, messages, pending outbox messages, pending drafts, bookmarks, verification history, news bookmarks, and saved searches. WorkManager handles feed prefetch and outbox flush. Sync policy supports Wi-Fi/unmetered, smart lite, and manual refresh. Battery-saver throttling and storage inspection exist.

Gaps to close:

- cache TTL and eviction should be explicit and tested;
- account-switch wipe must be proven for every user-scoped table and DataStore key;
- draft recovery after process death needs a dedicated test;
- outbox idempotency needs reconnect simulation tests;
- storage inspector should show Room, Coil, and WorkManager state separately.

## 5. Media

The media pipeline is ImgBB-only:

- `ImageSignatureInspector` validates magic bytes;
- `ImageResizeTranscoder` normalizes EXIF orientation and compresses;
- `ImgbbUrlAllowlist` rejects Cloudinary and non-ImgBB hosts;
- upload goes to `POST https://www.bsdc.info.bd/api/media/upload` with Firebase ID token;
- `record_media_asset` persists provider, URL, thumbnail, dimensions, bytes, and MIME type;
- Coil loads thumbnails first and falls back to the edge proxy;
- gallery picker uses Android Photo Picker without broad storage permissions.

Enterprise target: upload progress, retry queue, quota warning, alt-text prompt, crop/rotate, lightbox, save-to-gallery, and failure recovery should be consistent across composer, messenger, marketplace, and profile flows.

## 6. Push and notifications

`core:push` includes:

- `BsdcFirebaseMessagingService`;
- `BsdcPushRegistrationManager`;
- `PushChannelManager`;
- `PushEventBus`;
- `PushRegistrationSyncWorker`;
- `OrderAlarmService`;
- `NotificationReplyReceiver`;
- `PushNotificationRouter`.

Notification channels are aligned with the push worker. Inline reply uses `RemoteInput`. Order alarm uses a media foreground service and full-screen intent where permitted.

Enterprise target: channel settings, per-kind mute, device revocation, deep-link payload validation, and Doze/background behavior must be tested on Android 13–15.

## 7. Design system

`core:designsystem` already contains:

- BSDC emerald palette and theme;
- typography;
- motion specs and spatial 3D primitives;
- components and form kit;
- logo mark and verified mark;
- smart alert island and suggestions engine;
- date/time picker sheet.

Enterprise target: tokenize spacing, radius, elevation, color, motion, and typography; add screenshot tests; enforce 48dp targets, TalkBack labels, contrast, reduced motion, and adaptive layouts.

## 8. Tests

There are 68 unit test files and no instrumented test files. Coverage is strongest in:

- `feature:feed` — 13 test files;
- `feature:discover` — 11;
- `feature:market` — 6;
- `feature:compose` — 6;
- `core:media` — 6;
- `core:common` — 6;
- `core:network` — 5;
- `:app` — 4.

Notable structural tests:

- `AppLinkUriRouterTest` covers native hosts, news isolation, admin isolation, unsafe schemes, push payloads, hostile IDs, and ImgBB hosts.
- `BackNavigationContractTest` scans sources to ensure every screen has a way back.
- `AppRoutingContractTest` verifies package ID, hosts, admin isolation, and version resolution.
- `BaselineProfileContractTest` and `VerifiedMarkContractTest` protect startup and trust UI.

Enterprise target: add Compose UI tests for navigation, auth gates, deep links, feed states, composer validation, messenger outbox, and marketplace checkout.

## 9. Performance

Current performance assets:

- baseline profile;
- strong skipping;
- highest refresh rate selection;
- Coil disk/memory cache tuning;
- Room-backed feed;
- feed pagination by `published_at` cursor;
- image prefetch policy;
- StrictMode in debug builds.

Enterprise target: define budgets for cold start, first frame, feed scroll jank, image load, messenger open, and low-RAM behavior; add Macrobenchmark-style smoke tests in CI.

## 10. Current-state verdict

The Android app is not a prototype. It is a mature native implementation with strong security, offline, media, and navigation foundations. The upgrade should preserve those foundations and fix the seams that affect users most: App Links, auth-gated navigation, testability, design consistency, and release evidence.
