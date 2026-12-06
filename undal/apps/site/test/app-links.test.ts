/**
 * The App Link files, and the promise they make to an installed app.
 *
 * A deep link that does not work produces no error anywhere: the browser opens the
 * page, which is a perfectly good outcome for a visitor and an invisible regression
 * for the product. That is why these assertions exist — they are the only place the
 * mistake is visible before a customer taps a link.
 *
 * The last block reads the Android manifests. Those files are the *other* half of the
 * same promise, and they live in XML that no TypeScript compiler will ever look at.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { APP_LINK_PATHS, DEEP_LINK_PACKAGES, PUBLIC_ORIGIN } from '@undal/shared-config';
import {
  androidPathPrefixes,
  appleAppSiteAssociation,
  assetLinks,
  normalizeFingerprints,
  validateAndroidLinks,
} from '../src/app-links.js';
import { localeUrl, robotsTxt, sitemap } from '../src/seo.js';

const FP_A = `${'AB:'.repeat(31)}AB`;
const FP_B = `${'CD:'.repeat(31)}CD`;

const input = { fingerprints: [FP_A, FP_B], appleTeamId: 'ABCDE12345', appleBundlePrefix: 'bd.info.undal.app' };

describe('normalizeFingerprints', () => {
  it('accepts the shape keytool prints, and upper-cases a lower-case paste', () => {
    const { valid, rejected } = normalizeFingerprints([FP_A.toLowerCase(), FP_B]);
    expect(valid).toEqual([FP_A, FP_B]);
    expect(rejected).toEqual([]);
  });

  it('rejects a truncated or dash-separated fingerprint instead of writing a file Android ignores', () => {
    const { valid, rejected } = normalizeFingerprints([
      'AB:CD',
      'AB-CD-EF',
      FP_A,
    ]);
    expect(valid).toEqual([FP_A]);
    expect(rejected).toHaveLength(2);
  });

  it('treats a blank line as nothing rather than as an invalid value', () => {
    expect(normalizeFingerprints(['', '  '])).toEqual({ valid: [], rejected: [] });
  });
});

describe('production Android App Links policy', () => {
  it('allows a web-only build unless Android App Links are required', () => {
    expect(() => validateAndroidLinks([], false)).not.toThrow();
    expect(() => validateAndroidLinks([], true)).toThrow('two distinct');
  });

  it('rejects partial configuration and duplicate fingerprints', () => {
    const { valid } = normalizeFingerprints([FP_A, FP_A.toLowerCase()]);
    expect(valid).toEqual([FP_A]);
    expect(() => validateAndroidLinks(valid, false)).toThrow('two distinct');
    expect(() => validateAndroidLinks([FP_A, FP_B], true)).not.toThrow();
  });
});

describe('assetLinks', () => {
  it('emits one statement per package, each carrying every fingerprint', () => {
    const statements = assetLinks(input) as Array<{
      target: { package_name: string; sha256_cert_fingerprints: string[] };
    }>;
    expect(statements.map((s) => s.target.package_name)).toEqual(
      DEEP_LINK_PACKAGES.map((pkg) => pkg.package),
    );
    for (const statement of statements) {
      expect(statement.target.sha256_cert_fingerprints).toEqual([FP_A, FP_B]);
    }
  });

  it('writes an empty array rather than inventing a certificate when none is configured', () => {
    expect(assetLinks({ ...input, fingerprints: [] })).toEqual([]);
  });

  it('never claims to handle every URL on the host', () => {
    // `handle_all_urls` is granted per path by the intent filter, not by the file;
    // a statement that claimed otherwise would intercept the privacy policy.
    const statements = assetLinks(input) as Array<{ relation: string[] }>;
    expect(statements[0]?.relation).toEqual(['delegate_permission/common.handle_all_urls']);
    expect(JSON.stringify(statements)).not.toContain('"*"');
  });
});

describe('appleAppSiteAssociation', () => {
  it('names a team-scoped appID for each flavour, and the customer bundle has no suffix', () => {
    const file = appleAppSiteAssociation(input) as {
      applinks: { apps: string[]; details: Array<{ appID: string; components: Array<{ '/': string }> }> };
    };
    expect(file.applinks.apps).toEqual([
      'ABCDE12345.bd.info.undal.app',
      'ABCDE12345.bd.info.undal.app.vendor',
      'ABCDE12345.bd.info.undal.app.rider',
    ]);
    expect(file.applinks.details).toHaveLength(3);
  });

  it('gives a prefix a trailing wildcard, because Apple matches from the start', () => {
    const file = appleAppSiteAssociation(input) as {
      applinks: { details: Array<{ components: Array<{ '/': string }> }> };
    };
    const rider = file.applinks.details[2];
    expect(rider?.components.map((c) => c['/'])).toEqual(['/order/*', '/rider/*']);
  });

  it('makes no iOS association when signing is unconfigured and rejects malformed configuration', () => {
    expect(appleAppSiteAssociation({ ...input, appleTeamId: '' })).toEqual({ applinks: { apps: [], details: [] } });
    expect(() => appleAppSiteAssociation({ ...input, appleTeamId: 'bad' })).toThrow('Invalid UNDAL_APPLE_TEAM_ID');
  });
});

describe('the two formats agree', () => {
  it('grants each path to exactly the flavours the table names', () => {
    for (const entry of APP_LINK_PATHS) {
      for (const pkg of DEEP_LINK_PACKAGES) {
        const granted = androidPathPrefixes(pkg.flavour).includes(entry.path);
        expect(granted, `${pkg.flavour} → ${entry.path}`).toBe(
          entry.flavours.includes(pkg.flavour),
        );
      }
    }
  });

  it('never grants a flavour that no package exists for', () => {
    const packages = new Set(DEEP_LINK_PACKAGES.map((pkg) => pkg.flavour));
    for (const entry of APP_LINK_PATHS) {
      for (const flavour of entry.flavours) expect(packages.has(flavour)).toBe(true);
    }
  });
});

describe('the Android manifests match the table', () => {
  const here = fileURLToPath(new URL('.', import.meta.url));
  // One manifest per flavour, each carrying only its own launcher and filters: a
  // `customer` build that declared the vendor activity would link against a class
  // that flavour does not compile.
  const read = (flavour: string) =>
    readFileSync(`${here}../../../android/app/src/${flavour}/AndroidManifest.xml`, 'utf8');

  it('declares autoVerify on every flavour', () => {
    for (const flavour of ['customer', 'vendor', 'rider']) {
      expect(read(flavour), flavour).toContain('android:autoVerify="true"');
    }
  });

  it('declares exactly the prefixes the route table grants', () => {
    for (const flavour of ['customer', 'vendor', 'rider']) {
      const manifest = read(flavour);
      const declared = [...manifest.matchAll(/android:pathPrefix="([^"]+)"/g)].map((m) => m[1]);
      expect(new Set(declared), flavour).toEqual(new Set(androidPathPrefixes(flavour)));
    }
  });

  it('pins the host to the public origin, so a domain switch is a deliberate edit', () => {
    const host = new URL(PUBLIC_ORIGIN).host;
    for (const flavour of ['customer', 'vendor', 'rider']) {
      expect(read(flavour), flavour).toContain(`android:host="${host}"`);
    }
  });
});

describe('sitemap', () => {
  it('lists every locale of a page, with alternates on each', () => {
    const xml = sitemap([{ path: '/', locales: ['bn', 'en'], priority: 1 }]);
    expect(xml.match(/<url>/g)).toHaveLength(2);
    expect(xml).toContain('<loc>https://undal.bsdc.info.bd/</loc>');
    expect(xml).toContain('<loc>https://undal.bsdc.info.bd/en/</loc>');
    expect(xml.match(/hreflang="x-default"/g)).toHaveLength(2);
  });

  it('emits no alternate block for a page that exists in one language', () => {
    const xml = sitemap([{ path: '/terms/', locales: ['bn'] }]);
    expect(xml).not.toContain('xhtml:link');
  });

  it('joins a category path without doubling a slash', () => {
    expect(localeUrl('/category/biryani/', 'en')).toBe(
      'https://undal.bsdc.info.bd/en/category/biryani/',
    );
    expect(localeUrl('/', 'bn')).toBe('https://undal.bsdc.info.bd/');
  });
});

describe('robots.txt', () => {
  it('keeps the app-only surfaces out of the index and points at the sitemap', () => {
    const txt = robotsTxt();
    for (const path of ['/vendor/', '/rider/', '/admin/']) {
      expect(txt).toContain(`Disallow: ${path}`);
    }
    expect(txt).toContain(`Sitemap: ${PUBLIC_ORIGIN}/sitemap.xml`);
    expect(txt.startsWith('User-agent: *')).toBe(true);
  });
});
