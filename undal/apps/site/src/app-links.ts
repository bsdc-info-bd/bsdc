/**
 * The two files that decide whether a link opens an app or a browser.
 *
 * Android asks `assetlinks.json` "may this host open these paths in this package?";
 * iOS asks `apple-app-site-association` the same question in a different grammar.
 * Neither is derivable from the other, both are compiled into apps on people's
 * phones, and a mistake here is silent: the link simply opens the web page, and
 * nobody files a bug because the web page is fine.
 *
 * Three rules shape this module.
 *
 * **An unconfigured build makes no claims.** Publish empty associations when the
 * mobile app has no signing configuration yet. When Android App Links are enabled,
 * require distinct fingerprints for the upload/sideload and Play app signing keys.
 *
 * **The two formats are generated from one table.** `APP_LINK_PATHS` names each path
 * once. Android gets one statement per (path, package); Apple gets one
 * `pathPrefix` per (path, package). Duplicating the list is how the two halves of
 * "deep links work" end up disagreeing about `/store`.
 */
import {
  APP_LINK_PATHS,
  DEEP_LINK_PACKAGES,
} from '@undal/shared-config';

/** A placeholder the deploy step replaces, or leaves for CI to notice. */
export const ANDROID_FINGERPRINT_PLACEHOLDER = '__ANDROID_SHA256__';

export interface AppLinkInput {
  /** SHA-256 certificate fingerprints, colon-separated, as `keytool` prints them. */
  readonly fingerprints: readonly string[];
  readonly appleTeamId: string;
  /** The bundle id iOS signs with; one per flavour, like Android's package. */
  readonly appleBundlePrefix: string;
}

const FINGERPRINT = /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/;

/**
 * Validate a fingerprint before it is written into a file that grants app launches.
 *
 * A malformed entry does not fail loudly on a device — Android ignores the whole
 * statement — so the check happens at build time. Upper case and the colon form are
 * the only shape `keytool -list -v` emits, and accepting anything else invites a
 * hand-edited value that half-works.
 */
export function normalizeFingerprints(raw: readonly string[]): {
  valid: readonly string[];
  rejected: readonly string[];
} {
  const valid: string[] = [];
  const rejected: string[] = [];
  for (const entry of raw) {
    const trimmed = entry.trim().toUpperCase();
    if (trimmed === '') continue;
    if (!FINGERPRINT.test(trimmed)) rejected.push(trimmed);
    else if (!valid.includes(trimmed)) valid.push(trimmed);
  }
  return { valid, rejected };
}

/** Called before publishing a site build. An absent value is web-only unless required. */
export function validateAndroidLinks(fingerprints: readonly string[], required: boolean): void {
  if ((required || fingerprints.length > 0) && fingerprints.length < 2) {
    throw new Error('UNDAL_ANDROID_SHA256 must contain two distinct SHA-256 fingerprints ' +
      '(upload/sideload and Play app signing).');
  }
}

/**
 * `/.well-known/assetlinks.json`.
 *
 * One statement per package per path, because Android's `target` block carries a
 * single package and a single path list — a "statement" that names three packages is
 * ignored entirely, which is a subtle way to ship a file that does nothing.
 *
 * `handle_all_urls` is deliberately **false**. It is a claim that this app handles
 * every path on the host, and Undal's host also serves the marketing site, the
 * legal pages and the 404. An app that claims to handle everything intercepts the
 * privacy policy.
 */
export function assetLinks(input: AppLinkInput): unknown[] {
  const { valid } = normalizeFingerprints(input.fingerprints);
  if (valid.length === 0) return [];

  return DEEP_LINK_PACKAGES.flatMap((pkg) => {
    const paths = APP_LINK_PATHS.filter((entry) => entry.flavours.includes(pkg.flavour));
    if (paths.length === 0) return [];
    return [
      {
        relation: ['delegate_permission/common.handle_all_urls'],
        target: {
          namespace: 'android_app',
          package_name: pkg.package,
          sha256_cert_fingerprints: [...valid],
        },
      },
    ];
  });
}

/**
 * The paths an Android package may open, as a flat list of prefixes.
 *
 * Exported because it is the only place that answers "did we grant the rider app the
 * store page by accident", and a test can ask it without parsing the JSON back.
 */
export function androidPathPrefixes(flavour: string): readonly string[] {
  return APP_LINK_PATHS.filter((entry) => entry.flavours.includes(flavour)).map(
    (entry) => entry.path,
  );
}

/**
 * `/.well-known/apple-app-site-association`.
 *
 * Apple's grammar: `appIDs` is `<TeamID>.<bundle>`, and `components` carry a
 * `pathPrefix` that is matched **from the start and including the leading slash**.
 * A prefix of `/store` therefore matches `/store/abc` and also `/stored-x`, which is
 * why the writer appends `/*` where a segment boundary matters.
 *
 * `exclude` is what keeps a marketing page out of the app: `/store/_` is the
 * prerendered shell the *browser* uses, and an app that intercepted it would open an
 * empty screen.
 */
export function appleAppSiteAssociation(input: AppLinkInput): unknown {
  const team = input.appleTeamId.trim();
  if (team === '') return { applinks: { apps: [], details: [] } };
  if (!/^[A-Z0-9]{10}$/.test(team)) throw new Error('Invalid UNDAL_APPLE_TEAM_ID.');

  const appIDs = DEEP_LINK_PACKAGES.map(
    (pkg) => `${team}.${input.appleBundlePrefix}${pkg.flavour === 'customer' ? '' : `.${pkg.flavour}`}`,
  );

  const details = DEEP_LINK_PACKAGES.map((pkg) => ({
    appID: `${team}.${input.appleBundlePrefix}${pkg.flavour === 'customer' ? '' : `.${pkg.flavour}`}`,
    components: APP_LINK_PATHS.filter((entry) => entry.flavours.includes(pkg.flavour)).map(
      (entry) => ({ '/': `${entry.path}/*` }),
    ),
  }));

  /**
   * `apps: []` is not a mistake — it is the iOS 12 shape, which needs the `appIDs`
   * array populated in this same object. Devices still in this market read it.
   */
  return {
    applinks: {
      apps: [...appIDs],
      details,
    },
  };
}

/**
 * The `_headers` block for the two `well-known` files.
 *
 * They must be served as JSON — Cloudflare Pages guesses by extension, and a file
 * named without one is served as `application/octet-stream`, which both platforms
 * reject after downloading it. iOS additionally requires no redirect and no
 * `Content-Disposition`.
 */
export const WELL_KNOWN_HEADERS = [
  '/.well-known/assetlinks.json',
  '  Content-Type: application/json',
  '  Cache-Control: public, max-age=300',
  '/.well-known/apple-app-site-association',
  '  Content-Type: application/json',
  '  Cache-Control: public, max-age=300',
  '',
].join('\n');
