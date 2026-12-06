/**
 * Undal business constants — the numbers from the brief, in one place.
 *
 * These are the *rules* (what the business decided). Rates that an admin can
 * change at runtime live in `undal_pricing_rules` in the database and are read
 * by `advanced-brain-ai`; the values here are the defaults and the test oracle.
 *
 * Nothing in this file may be duplicated in an app or a Worker. If a screen
 * needs "25 BDT" it imports `SMALL_ORDER_FEE_POISHA`; if a Worker needs the
 * commission rate it imports `COMMISSION_RATE`. A test asserts that every
 * number appears exactly once in the workspace.
 */

/** The platform's money unit. 1 BDT = 100 poisha. */
export const POISHA_PER_BDT = 100;

/* -------------------------------------------------------------------------- */
/* Order economics                                                            */
/* -------------------------------------------------------------------------- */

/** Vendor commission per delivered order. */
export const COMMISSION_RATE = 0.15;

/** Tax collected from the vendor per delivered order. */
export const TAX_RATE = 0.05;

/**
 * Rider bonus paid out of the 5% tax — never charged to the customer. The
 * platform retains `TAX_RATE - RIDER_BONUS_RATE` (2%) of the order.
 */
export const RIDER_BONUS_RATE = 0.03;

/** Small-order fee: a fixed 25 BDT on orders strictly above 100 BDT. */
export const SMALL_ORDER_FEE_POISHA = 2500;
export const SMALL_ORDER_THRESHOLD_POISHA = 10000;

/** Of the 25 BDT fee: 5 BDT to the rider, 5 BDT to the vendor, 15 BDT platform. */
export const SMALL_ORDER_RIDER_SHARE_POISHA = 500;
export const SMALL_ORDER_VENDOR_SHARE_POISHA = 500;

/**
 * The minimum order, in poisha.
 *
 * Stored in config rather than per-store because the brief sets one number for
 * the platform and a per-store field would drift into "this vendor demands more",
 * which is exactly the complaint the brief's single minimum exists to prevent.
 */
export const DEFAULT_MIN_ORDER_POISHA = 5000;

/* -------------------------------------------------------------------------- */
/* Delivery fare                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Defaults for `quoteFare`, used when `undal_pricing_rules` has no active row.
 *
 * These are *fallbacks*, not the source of truth: an admin tunes the real values
 * in `undal_pricing_rules` (04 §3) and `undal-brain` reads them. They live here so
 * the catalog can show a delivery estimate on a store card, and so the tests have
 * one oracle.
 */
export const DEFAULT_BASE_FARE_BDT = 20;

/** How far a bicycle may be sent for a quote, and a motorbike, in km. */
export const DEFAULT_QUOTE_DISTANCE_KM = 3;

/** Beyond this the card says "check at checkout" instead of quoting a guess. */
export const MAX_QUOTED_DISTANCE_KM = 8;

/** Monthly listing fee. Zero, and it stays zero: there is no paid tier. */
export const MONTHLY_LISTING_FEE_POISHA = 0;

/** Customer-facing advertising and CPC bidding. Absent by product decision. */
export const CUSTOMER_ADS_ENABLED = false;

/* -------------------------------------------------------------------------- */
/* Rider pay                                                                  */
/* -------------------------------------------------------------------------- */

export const MOTORBIKE_RATE_POISHA_PER_KM = 1200;
export const BICYCLE_RATE_POISHA_PER_KM = 800;

/** Dispatch radius by vehicle, in km. Bicycles stay close so food arrives hot. */
export const MOTORBIKE_RADIUS_KM = { min: 4, max: 10 } as const;
export const BICYCLE_RADIUS_KM = { min: 3, max: 4 } as const;

/** Concurrent orders a rider may carry. */
export const MOTORBIKE_BATCH_CAPACITY = 3;
export const BICYCLE_BATCH_CAPACITY = 2;

/** Weather premium on the rider payout. */
export const RAIN_PREMIUM_RATE = 0.2;
export const STORM_PREMIUM_RATE = 0.4;

/** Traffic compensation: one block per 5 minutes of delay. */
export const TRAFFIC_BLOCK_MINUTES = 5;
export const TRAFFIC_PER_BLOCK_POISHA = 500;

/** Surge bounds (SDR bands live in `@undal/shared-math`). */
export const SURGE_CAP = 2.2;
export const SURGE_SEVERE_CEILING = 1.5;
export const SURGE_MODERATE_FLOOR = 1.2;

/* -------------------------------------------------------------------------- */
/* Time                                                                       */
/* -------------------------------------------------------------------------- */

/** A rider/vendor device with no heartbeat for this long is disconnected. */
export const DISCONNECT_AFTER_MS = 2000;
/** Disconnected for this long: offline, and the D1 row is purged. */
export const OFFLINE_AFTER_MS = 5 * 60 * 1000;
/** Client heartbeat cadence. */
export const HEARTBEAT_INTERVAL_MS = 1000;

/** An order whose vendor stays unreachable this long auto-cancels. */
export const VENDOR_UNREACHABLE_MS = 120_000;
/** How often the watchdog pings a silent vendor. */
export const VENDOR_PING_INTERVAL_MS = 15_000;

/** A dispatch offer expires after this long without an answer. */
export const OFFER_TTL_MS = 60_000;

/** QR pickup token lifetime. */
export const QR_TOKEN_TTL_MS = 30 * 60 * 1000;

/** Rider location is only written when it moved at least this far. */
export const TRACKING_DELTA_METRES = 100;

/* -------------------------------------------------------------------------- */
/* Prep time                                                                  */
/* -------------------------------------------------------------------------- */

export const PREP_MIN_MINUTES = 5;
export const PREP_MAX_MINUTES = 200;

/* -------------------------------------------------------------------------- */
/* Onboarding                                                                 */
/* -------------------------------------------------------------------------- */

/** A vendor must be open at least this many hours a day… */
export const VENDOR_MIN_HOURS_PER_DAY = 4;
/** …on at least this many days a week. */
export const VENDOR_MIN_DAYS_PER_WEEK = 5;

/** Riders must be at least this old. */
export const RIDER_MIN_AGE = 18;

/* -------------------------------------------------------------------------- */
/* Money movement                                                             */
/* -------------------------------------------------------------------------- */

/** COD remittance submissions. */
export const COD_SELFIE_REQUIRED = true;
export const COD_MAX_SCREENSHOTS = 3;
export const COD_ALERT_INTERVAL_MS = 900;

/** Invoices. */
export const INVOICE_PDF_MAX_BYTES = 1_000_000;
export const RIDER_INVOICE_DAY = 5; // Friday (0 = Sunday)
export const VENDOR_INVOICE_DAY = 6; // Saturday

/* -------------------------------------------------------------------------- */
/* Media                                                                     */
/* -------------------------------------------------------------------------- */

export const IMGBB_UPLOAD_URL = 'https://api.imgbb.com/1/upload';
export const CLOUDINARY_API_BASE = 'https://api.cloudinary.com/v1_1';

/** Clients compress before upload: a 12 MP phone photo is not a menu image. */
export const IMAGE_MAX_EDGE_PX = 1600;
export const IMAGE_TARGET_QUALITY = 0.82;
export const IMAGE_MAX_BYTES = 5_000_000;

/** imgbb's own ceiling for the free tier; a larger file is refused, not truncated. */
export const IMGBB_MAX_BYTES = 32_000_000;
/**
 * How long an imgbb image survives (seconds). A replaced menu photo should not
 * sit on the public internet forever, and imgbb's free tier deletes on expiry.
 * 30 days is longer than any menu photo realistically stays current.
 */
export const IMGBB_EXPIRING_SECONDS = 30 * 24 * 60 * 60;

/** Cloudinary folder prefix, so Undal's assets never mix with BSDC's. */
export const CLOUDINARY_UPLOAD_FOLDER = 'undal';

/** A KYC document may be larger than a menu photo; it is a scan of a document. */
export const KYC_DOCUMENT_MAX_BYTES = 10 * 1024 * 1024;

/* -------------------------------------------------------------------------- */
/* API surface                                                               */
/* -------------------------------------------------------------------------- */

/**
 * Every deployable's public origin. Apps import this instead of hardcoding a
 * hostname, so a domain move is one secret and one deploy
 * (docs/undal/05-cicd-secrets.md §2).
 */
export const WORKER_ORIGINS = {
  core: 'https://core.api.undal.bsdc.info.bd',
  brain: 'https://brain.api.undal.bsdc.info.bd',
  realtime: 'https://realtime.api.undal.bsdc.info.bd',
  notifications: 'https://notifications.api.undal.bsdc.info.bd',
  dispatch: 'https://dispatch.api.undal.bsdc.info.bd',
  tracking: 'https://tracking.api.undal.bsdc.info.bd',
  hybridCore: 'https://hybrid-core.api.undal.bsdc.info.bd',
  admin: 'https://admin.api.undal.bsdc.info.bd',
  advancedBrain: 'https://advanced-brain-ai.api.undal.bsdc.info.bd',
  hybrid: 'https://hybrid.api.undal.badc.info.bd',
} as const;

export type WorkerName = keyof typeof WORKER_ORIGINS;

/** The ten Workers, in the order they are deployed (leaves first). */
export const WORKER_DEPLOY_ORDER: readonly WorkerName[] = [
  'tracking',
  'notifications',
  'realtime',
  'brain',
  'advancedBrain',
  'core',
  'dispatch',
  'hybridCore',
  'admin',
  'hybrid',
];

/**
 * The host suffix every built-in Worker origin ends with.
 *
 * `WORKER_ORIGINS` is `<worker>.api.undal.bsdc.info.bd`. `UNDAL_HYBRID_DOMAIN`
 * carries the part that moves (`badc.info.bd` ↔ `bsdc.info.bd`, 05 §2), so the
 * gateway replaces only the domain and keeps `api.undal` — deriving the split by
 * counting labels would need the public suffix list, and `bsdc.info.bd` is three
 * labels where `example.com` is two.
 */
export const UNDAL_WORKER_HOST_SUFFIX = 'api.undal.bsdc.info.bd';

/** Public site origin (Pages). Overridden at build time by a secret. */
export const PUBLIC_ORIGIN = 'https://undal.bsdc.info.bd';
export const ADMIN_ORIGIN = 'https://admin.undal.bsdc.info.bd';

/** API version prefix on every route. */
export const API_VERSION = 'v1';

/** CORS: the only origins allowed to call the Workers from a browser. */
export const ALLOWED_ORIGINS: readonly string[] = [PUBLIC_ORIGIN, ADMIN_ORIGIN];

/**
 * Which Worker answers which public path prefix, for `hybrid.api` (§03 §11).
 *
 * A table, not a switch: the gateway's whole job is to know this and nothing else,
 * and a reviewer has to be able to read the routing off one screen. Order matters
 * only for overlapping prefixes, and none overlap — `/stores` belongs to `core` and
 * `/store` to the public site, which is the kind of near-miss this table makes
 * obvious. Prefixes are matched on whole segments, so `/orders` never captures
 * `/orders-archive`.
 *
 * `api` is a Worker name from `WORKER_ORIGINS`; `site` means the Pages app.
 */
export const GATEWAY_ROUTES: readonly { readonly prefix: string; readonly target: WorkerName }[] = [
  { prefix: '/v1/stores', target: 'core' },
  { prefix: '/v1/orders', target: 'core' },
  { prefix: '/v1/cart', target: 'core' },
  { prefix: '/v1/checkout', target: 'core' },
  { prefix: '/v1/me', target: 'core' },
  { prefix: '/v1/inbox', target: 'core' },
  { prefix: '/v1/reviews', target: 'core' },
  { prefix: '/v1/vendor', target: 'core' },
  { prefix: '/v1/admin', target: 'admin' },
  { prefix: '/v1/dispatch', target: 'dispatch' },
  { prefix: '/v1/tracking', target: 'tracking' },
  { prefix: '/v1/sync', target: 'hybridCore' },
  { prefix: '/v1/notifications', target: 'notifications' },
  { prefix: '/v1/realtime', target: 'realtime' },
  { prefix: '/v1/brain', target: 'core' },
];

/**
 * Prefixes that are never redirected: `/health` is this Worker's own answer, and a
 * gateway that redirected its own health check to a service that might be down
 * would report an outage it is meant to survive.
 */
export const GATEWAY_UNROUTED_PREFIXES: readonly string[] = ['/health', '/version', '/compat'];

/**
 * The App Links / Universal Links surface (R25, 06 §25).
 *
 * One table, three consumers: `assetlinks.json` (Android), the
 * `apple-app-site-association` file (iOS), and the tests that assert the two agree.
 * Written out rather than generated from the site's route list because a deep link is
 * a **promise to a shipped app**: the paths below are compiled into binaries on
 * people's phones, so adding one is a release decision, and removing one breaks an
 * install that will never update.
 *
 * `package` is the Android application id per flavour; the runner's `pathPrefix` is
 * the segment Prefix mobile apps join. Apple matches a prefix against the *whole*
 * path with a leading `/` and no wildcard beyond a trailing `*`, so the two formats
 * are not interchangeable — each is derived from this table by its own writer.
 */
export const DEEP_LINK_PACKAGES: readonly { readonly flavour: string; readonly package: string }[] = [
  { flavour: 'customer', package: 'bd.info.undal.app' },
  { flavour: 'vendor', package: 'bd.info.undal.app.vendor' },
  { flavour: 'rider', package: 'bd.info.undal.app.rider' },
];

/**
 * Which app opens which path, and which flavour actually implements it.
 *
 * A path appears once. `site` is the web fallback — the page a browser gets when no
 * app is installed — and it is the reason a link to a store is useful on a laptop.
 */
export const APP_LINK_PATHS: readonly {
  readonly path: string;
  readonly flavours: readonly string[];
  readonly title: string;
}[] = [
  { path: '/store', flavours: ['customer'], title: 'a store' },
  { path: '/order', flavours: ['customer', 'rider'], title: 'an order' },
  { path: '/orders', flavours: ['customer'], title: 'order history' },
  { path: '/vendor', flavours: ['vendor'], title: 'the vendor board' },
  { path: '/rider', flavours: ['rider'], title: 'a rider shift' },
  { path: '/invite', flavours: ['customer'], title: 'a referral' },
];

/**
 * The SHA-256 certificate fingerprints Android trusts for App Links.
 *
 * Two entries, and both are required: Play App Signing re-signs an upload with a
 * key the developer never sees, so the *upload* certificate alone passes on a debug
 * build and fails on every install from the store. The values arrive from the deploy
 * environment (`UNDAL_ANDROID_SHA256`, one per line) because a fingerprint belongs to
 * a signing key, not to this repository; an empty list is emitted as an explicit
 * unverified file rather than an empty `sha256_cert_fingerprints` array, which
 * Android treats as "trust nobody" while looking like a success.
 */
export const APPLE_TEAM_ID_PLACEHOLDER = '__APPLE_TEAM_ID__';

/**
 * How much a request's App Check score is worth.
 *
 * Firebase App Check answers "did this come from *our* app?" with a verdict on a header
 * a client attaches: `UNVERIFIED` means an attestation was present and failed,
 * `UNKNOWN` means a valid token was there but the verdict is not trusted yet (a new
 * device, a first install), and `NONE` means there was no header at all, which is what a
 * script holding a stolen token looks like. The three are charged differently rather than
 * refused, because a legitimate first launch is `UNKNOWN` for an hour and a lockout on
 * day one is a worse product than a slow day one.
 */
export const APP_CHECK_UNKNOWN_FACTOR = 3;
export const APP_CHECK_NONE_FACTOR = 2;

/** Rate limits, per uid (§03-api-contracts.md §1.4). */
export const RATE_LIMIT_READS_PER_MINUTE = 120;
export const RATE_LIMIT_WRITES_PER_MINUTE = 30;

/**
 * Inputs a caller can choose the size of.
 *
 * `MAX_REQUEST_BODY_BYTES` is the ceiling on any request body; the two exceptions are
 * deliberate and are the only routes that carry a payload a phone cannot make smaller —
 * a KYC bundle can be three photographs of a trade licence, and a signed upload request
 * lists the files it is about to send. Everything else is a form, and 256 KB of form is
 * already a bug.
 */
export const MAX_REQUEST_BODY_BYTES = 256 * 1024;
export const MAX_UPLOAD_BODY_BYTES = 1024 * 1024;
export const MAX_KYC_BODY_BYTES = 2 * 1024 * 1024;
export const MAX_RESPONSE_BODY_BYTES = 1024 * 1024;

/** Pagination. */
export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;
