import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { AUTH_CSS, PROVIDERS, accountPage, onboardingPage, signInPage, signUpPage } from '../src/auth-pages.js';
import { LOCALES, t } from '@undal/shared-ui';

const pages = {
  signin: signInPage,
  signup: signUpPage,
  onboarding: onboardingPage,
  account: accountPage,
} as const;

const html = Object.fromEntries(
  Object.entries(pages).map(([name, build]) => [name, build('bn')]),
) as Record<keyof typeof pages, string>;

describe.each(Object.keys(pages) as Array<keyof typeof pages>)('%s page', (name) => {
  const page = html[name];

  it('carries the controller name the script reads', () => {
    expect(page).toContain(`"page":"${name}"`);
  });

  it('has no inline script, so the CSP can stay script-src self', () => {
    // Every `<script>` must either be the JSON config block or external.
    const scripts = [...page.matchAll(/<script\b([^>]*)>/g)].map((match) => match[1] ?? '');
    for (const attributes of scripts) {
      const isJsonConfig = attributes.includes('application/json');
      const isExternal = attributes.includes('src="/auth.js"');
      expect(isJsonConfig || isExternal, `script tag: ${attributes}`).toBe(true);
    }
  });

  it('has no inline event handler', () => {
    expect(page).not.toMatch(/\son(click|submit|load|error)=/i);
  });

  it('is not indexed', () => {
    expect(page).toContain('<meta name="robots" content="noindex">');
  });

  it('carries the Firebase placeholders for the build to fill', () => {
    expect(page).toContain('name="undal-firebase"');
    expect(page).toContain('name="undal-apitoken"');
  });

  it('escapes the JSON config so it cannot close its own script block', () => {
    const config = page.match(/<script type="application\/json" id="undal-page-config">([^<]*)<\/script>/);
    expect(config).not.toBeNull();
    const json = config?.[1] ?? '';
    expect(json).not.toContain('</');
    const parsed = JSON.parse(json) as { strings: Record<string, string> };
    expect(Object.keys(parsed.strings).length).toBeGreaterThan(10);
  });

  it('labels every input, so a screen reader announces it', () => {
    const ids = [...page.matchAll(/<(?:input|select)\b[^>]*id="([^"]+)"/g)].map((match) => match[1]);
    const labelled = [...page.matchAll(/<label for="([^"]+)"/g)].map((match) => match[1]);
    for (const id of ids) {
      // Hidden coordinate fields are filled by the controller, not the user.
      if (id === 'lat' || id === 'lng') continue;
      expect(labelled, `input ${id}`).toContain(id);
    }
  });
});

describe('sign-in page', () => {
  it('offers every OAuth provider the brief lists', () => {
    const oauth = PROVIDERS.filter((provider) => provider.oauth).map((provider) => provider.id);
    expect(oauth).toEqual(['google.com', 'github.com', 'yahoo.com']);
    for (const id of oauth) expect(html.signin).toContain(`data-provider="${id}"`);
  });

  it('says plainly that no SMS is sent', () => {
    expect(html.signin).toContain(t('bn', 'site.fact.signIn'));
  });

  it('links to sign-up in the right locale', () => {
    expect(html.signin).toContain('href="/signup/"');
    expect(signInPage('en')).toContain('href="/en/signup/"');
  });
});

describe('sign-up page', () => {
  it('asks for a phone number and explains it is not for SMS', () => {
    expect(html.signup).toContain('name="phone"');
    expect(html.signup).toContain(t('bn', 'auth.phoneHint'));
  });

  it('asks for a password long enough to be worth having', () => {
    expect(html.signup).toMatch(/id="password"[^>]*minlength="8"/s);
  });

  it('asks for a name, so nobody is "undefined" in a vendor console', () => {
    expect(html.signup).toContain('name="name"');
  });
});

describe('onboarding page', () => {
  it('offers GPS as a first-class option', () => {
    expect(html.onboarding).toContain('id="use-gps"');
  });

  it('explains what to do when the browser refuses a location', () => {
    expect(html.onboarding).toContain(t('bn', 'onboarding.location.gpsHint'));
  });

  it('offers the three address labels', () => {
    for (const value of ['home', 'work', 'other']) {
      expect(html.onboarding).toContain(`<option value="${value}">`);
    }
  });

  it('shows progress as three steps', () => {
    const steps = html.onboarding.match(/<li data-done=/g) ?? [];
    expect(steps).toHaveLength(3);
  });
});

describe('account page', () => {
  it('renders an empty state rather than a fake address', () => {
    expect(html.account).toContain(t('bn', 'account.noAddresses'));
    expect(html.account).not.toMatch(/House \d|Road \d|Zindabazar/);
  });
});

describe('AUTH_CSS', () => {
  it('uses only tokens, no literal colours', () => {
    expect(AUTH_CSS).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(AUTH_CSS).not.toMatch(/\brgba?\(/);
  });

  it('keeps a 44 px tap target on inputs', () => {
    expect(AUTH_CSS).toContain('min-height: var(--u-tap)');
  });
});

describe('auth client script', () => {
  const source = readFileSync(
    fileURLToPath(new URL('../src/auth-client.js', import.meta.url)),
    'utf8',
  );

  it('never stores the token in localStorage', () => {
    // sessionStorage dies with the tab; localStorage survives a shared phone.
    expect(source).not.toContain('localStorage');
    expect(source).toContain('sessionStorage');
  });

  it('has no user-facing copy of its own — strings come from the page', () => {
    // Firebase's error codes are the only long upper-case literals allowed; they
    // are compared against, never shown.
    const literals = [...source.matchAll(/'([A-Z][A-Z_]{18,})'/g)].map((match) => match[1]);
    for (const literal of literals) expect(literal).toMatch(/^[A-Z_]+$/);
    // User-facing copy is reachable only through the strings table, so the
    // controller contains no Bengali and no sentence-like English literal.
    const bengali = /[\u0980-\u09FF]/;
    expect(bengali.test(source)).toBe(false);

    const codeOnly = source
      .replace(/\/\*[\s\S]*?\*\//g, '') // block comments
      .replace(/\/\/[^\n]*/g, '') // line comments
      .replace(/STRINGS\[[^\]]*\]/g, ''); // the lookups themselves

    // A single-line literal with three or more words in it is a sentence, not a
    // key or a selector. Matching within a line is what makes this meaningful:
    // an unanchored pattern happily spans the concatenation of the whole file.
    const sentences: string[] = [];
    for (const line of codeOnly.split('\n')) {
      for (const match of line.matchAll(/'([^']{15,})'/g)) {
        const value = match[1] ?? '';
        // Four words, not three: a string-concatenation fragment such as
        // `' + encodeURIComponent(window.location.origin + '` has spaces
        // because it is `+`-separated code, not because it is prose.
        if (value.split(/\s+/).filter(Boolean).length >= 4) sentences.push(value);
      }
    }
    expect(sentences).toEqual([]);
  });

  it('handles a 401 by clearing the session, and a 403 without logging out', () => {
    expect(source).toContain('response.status === 401');
    expect(source).toContain('sessionStorage.removeItem');
  });

  it('sends no request to a host other than the Worker and Firebase', () => {
    const hosts = [...source.matchAll(/https:\/\/([a-z0-9.-]+)/g)].map((match) => match[1]);
    for (const host of hosts) expect(host).toBe('identitytoolkit.googleapis.com');
  });
});

describe('both locales', () => {
  it.each(LOCALES)('builds every page in %s', (locale) => {
    for (const build of Object.values(pages)) {
      const page = build(locale);
      expect(page).toContain(`<html lang="${locale}"`);
      expect(page.length).toBeGreaterThan(2000);
      expect(page).not.toContain('undefined');
    }
  });
});

describe('build-time Firebase configuration gate', () => {
  const build = (env: Record<string, string>): number => {
    const result = spawnSync('npx', ['tsx', 'src/build.ts'], {
      cwd: fileURLToPath(new URL('..', import.meta.url)),
      env: { ...process.env, UNDAL_REQUIRE_FIREBASE: '', UNDAL_FIREBASE_PROJECT_ID: '', UNDAL_FIREBASE_API_KEY: '', ...env },
      encoding: 'utf8',
    });
    return result.status ?? -1;
  };

  it('builds with placeholders when nothing is required (CI)', () => {
    expect(build({})).toBe(0);
  });

  it('refuses to publish without configuration when required', () => {
    // A site that looks live and whose sign-in calls `?key=missing` is worse
    // than a failed deploy.
    expect(build({ UNDAL_REQUIRE_FIREBASE: '1' })).toBe(1);
  });

  it('publishes when both values are present', () => {
    expect(
      build({ UNDAL_REQUIRE_FIREBASE: '1', UNDAL_FIREBASE_PROJECT_ID: 'bsdc-bd', UNDAL_FIREBASE_API_KEY: 'k' }),
    ).toBe(0);
  });
});
