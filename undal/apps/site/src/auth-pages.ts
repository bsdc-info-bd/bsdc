/**
 * Sign-in, sign-up, onboarding and account pages — prerendered markup only.
 *
 * No logic lives here. The page says which controller to run and hands it the
 * strings it needs as JSON; `/auth.js` does the rest. That split is what lets
 * the pages carry a strict `script-src 'self'` CSP: there is no inline script
 * anywhere in this file, so nothing has to be allowed through the policy.
 *
 * The two values the controller needs that are deployment-specific — the
 * Firebase project and its public API key — arrive as `<meta>` tags filled in by
 * the build from the environment, so a project migration is a secret change and
 * not a code change.
 */
import { WORKER_ORIGINS } from '@undal/shared-config';
import { THEME, t, type Locale } from '@undal/shared-ui';

const escapeHtml = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The four ways in, exactly as the brief lists them. */
export const PROVIDERS: ReadonlyArray<{ id: string; label: Record<Locale, string>; oauth: boolean }> = [
  { id: 'password', label: { bn: 'ইমেইল ও পাসওয়ার্ড', en: 'Email and password' }, oauth: false },
  { id: 'phone', label: { bn: 'ফোন ও পাসওয়ার্ড', en: 'Phone and password' }, oauth: false },
  { id: 'google.com', label: { bn: 'Google', en: 'Google' }, oauth: true },
  { id: 'github.com', label: { bn: 'GitHub', en: 'GitHub' }, oauth: true },
  { id: 'yahoo.com', label: { bn: 'Yahoo', en: 'Yahoo' }, oauth: true },
];

/** Strings the controller needs, keyed so `auth.js` can read them by name. */
function controllerStrings(locale: Locale): Record<string, string> {
  return {
    errorCredentials: t(locale, 'auth.error.credentials'),
    errorExists: t(locale, 'auth.error.exists'),
    errorWeak: t(locale, 'auth.error.weak'),
    errorTooMany: t(locale, 'auth.error.tooMany'),
    errorDisabled: t(locale, 'auth.error.disabled'),
    errorNetwork: t(locale, 'error.network'),
    errorGeneric: t(locale, 'error.generic'),
    errorSession: t(locale, 'error.session'),
    errorOauth: t(locale, 'auth.error.oauth'),
    errorName: t(locale, 'auth.error.name'),
    errorPhone: t(locale, 'auth.error.phone'),
    gpsUnsupported: t(locale, 'onboarding.location.gpsUnsupported'),
    gpsDenied: t(locale, 'onboarding.location.gpsDenied'),
    gpsFailed: t(locale, 'onboarding.location.gpsFailed'),
    locating: t(locale, 'onboarding.location.locating'),
    gpsDone: t(locale, 'onboarding.location.gpsDone'),
    outsideArea: t(locale, 'empty.outsideArea'),
    available: t(locale, 'onboarding.location.available'),
    needPin: t(locale, 'onboarding.location.needPin'),
    isDefault: t(locale, 'onboarding.location.default'),
  };
}

function pageShell(options: {
  locale: Locale;
  title: string;
  body: string;
  page: 'signin' | 'signup' | 'onboarding' | 'account';
}): string {
  const { locale, title, body, page } = options;
  const config = {
    page,
    locale,
    strings: controllerStrings(locale),
    endpoint: WORKER_ORIGINS.core,
  };
  // `</script>` inside JSON would close the block early; escaping `<` is the
  // standard fix and costs nothing.
  const json = JSON.stringify(config).replace(/</g, '\\u003c');

  return `<!doctype html>
<html lang="${locale}" dir="ltr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${escapeHtml(title)}</title>
<meta name="robots" content="noindex">
<meta name="theme-color" content="${THEME.ink}">
<!-- Filled by the build from the deploy environment. Public values only:
     a Firebase API key is an identifier, not a secret, and it must reach the
     browser for any Firebase sign-in to work. -->
<meta name="undal-firebase" content="__FIREBASE_PROJECT_ID__">
<meta name="undal-apitoken" content="__FIREBASE_API_KEY__">
<link rel="stylesheet" href="/tokens.css">
<link rel="stylesheet" href="/site.css">
<link rel="stylesheet" href="/auth.css">
</head>
<body>
<main class="auth">
  <a class="auth__brand" href="/">
    <img src="/brand/undal/customer.jpg" alt="" width="32" height="32" decoding="async">
    <span>${escapeHtml(t(locale, 'app.name'))}</span>
  </a>
${body}
</main>
<script type="application/json" id="undal-page-config">${json}</script>
<script src="/auth.js" defer></script>
</body>
</html>
`;
}

export function signInPage(locale: Locale): string {
  const body = `
  <h1>${escapeHtml(t(locale, 'action.signIn'))}</h1>
  <p class="field__hint">${escapeHtml(t(locale, 'site.fact.signIn'))}</p>

  <form id="signin" novalidate>
    <div class="field">
      <label for="email">${escapeHtml(t(locale, 'auth.email'))}</label>
      <input id="email" name="email" type="email" autocomplete="email" required
             inputmode="email" spellcheck="false">
    </div>
    <div class="field">
      <label for="password">${escapeHtml(t(locale, 'auth.password'))}</label>
      <input id="password" name="password" type="password" autocomplete="current-password"
             required minlength="6">
      <p class="field__hint">${escapeHtml(t(locale, 'auth.passwordHint'))}</p>
    </div>
    <p class="status" id="status" data-kind="error" hidden role="alert"></p>
    <button class="btn" type="submit">${escapeHtml(t(locale, 'action.signIn'))}</button>
  </form>

  <p class="divider">${escapeHtml(t(locale, 'auth.or'))}</p>

  <div class="oauth">
${PROVIDERS.filter((provider) => provider.oauth)
  .map(
    (provider) =>
      `    <button class="btn btn--ghost" type="button" data-provider="${provider.id}">${escapeHtml(
        provider.label[locale],
      )}</button>`,
  )
  .join('\n')}
  </div>

  <p class="field__hint auth__foot">
    ${escapeHtml(t(locale, 'auth.newHere'))}
    <a href="${locale === 'en' ? '/en' : ''}/signup/">${escapeHtml(t(locale, 'auth.createAccount'))}</a>
  </p>`;

  return pageShell({
    locale,
    page: 'signin',
    title: `${t(locale, 'action.signIn')} — ${t(locale, 'app.name')}`,
    body,
  });
}

export function signUpPage(locale: Locale): string {
  const body = `
  <h1>${escapeHtml(t(locale, 'auth.createAccount'))}</h1>
  <p class="field__hint">${escapeHtml(t(locale, 'auth.signupHint'))}</p>

  <form id="signup" novalidate>
    <div class="field">
      <label for="name">${escapeHtml(t(locale, 'auth.name'))}</label>
      <input id="name" name="name" type="text" autocomplete="name" required minlength="2" maxlength="80">
    </div>
    <div class="field">
      <label for="phone">${escapeHtml(t(locale, 'auth.phone'))}</label>
      <input id="phone" name="phone" type="tel" autocomplete="tel" required
             inputmode="tel" placeholder="01712345678">
      <p class="field__hint">${escapeHtml(t(locale, 'auth.phoneHint'))}</p>
    </div>
    <div class="field">
      <label for="email">${escapeHtml(t(locale, 'auth.email'))}</label>
      <input id="email" name="email" type="email" autocomplete="email" required
             inputmode="email" spellcheck="false">
    </div>
    <div class="field">
      <label for="password">${escapeHtml(t(locale, 'auth.password'))}</label>
      <input id="password" name="password" type="password" autocomplete="new-password"
             required minlength="8">
      <p class="field__hint">${escapeHtml(t(locale, 'auth.passwordNewHint'))}</p>
    </div>
    <p class="status" id="status" data-kind="error" hidden role="alert"></p>
    <button class="btn" type="submit">${escapeHtml(t(locale, 'auth.createAccount'))}</button>
  </form>

  <p class="field__hint auth__foot">
    ${escapeHtml(t(locale, 'auth.haveAccount'))}
    <a href="${locale === 'en' ? '/en' : ''}/signin/">${escapeHtml(t(locale, 'action.signIn'))}</a>
  </p>`;

  return pageShell({
    locale,
    page: 'signup',
    title: `${t(locale, 'auth.createAccount')} — ${t(locale, 'app.name')}`,
    body,
  });
}

/**
 * The location step.
 *
 * Three ways to place a pin, as the brief requires: type an address, take the
 * GPS fix, or (on a device with a geolocation-free path) a pin the app places
 * from the typed address. There is no map widget because Leaflet and its tiles
 * are 150 KB and most customers use the GPS button.
 */
export function onboardingPage(locale: Locale): string {
  const steps = ['account', 'location', 'profile']
    .map(
      (step, index) =>
        `    <li data-done="${index === 0 ? 'true' : 'false'}"><span class="u-sr-only">${escapeHtml(step)}</span></li>`,
    )
    .join('\n');

  const body = `
  <ol class="steps" aria-label="${escapeHtml(t(locale, 'onboarding.progress'))}">
${steps}
  </ol>

  <h1>${escapeHtml(t(locale, 'onboarding.location.title'))}</h1>
  <p class="field__hint">${escapeHtml(t(locale, 'onboarding.location.body'))}</p>

  <p class="status" id="status" data-kind="info" hidden role="status"></p>

  <form id="location" novalidate>
    <div class="field">
      <label for="address">${escapeHtml(t(locale, 'onboarding.location.address'))}</label>
      <input id="address" name="address" type="text" autocomplete="street-address"
             required minlength="3" maxlength="300">
    </div>

    <button class="btn btn--ghost btn--full" type="button" id="use-gps">
      ${escapeHtml(t(locale, 'onboarding.location.useGps'))}
    </button>
    <p class="field__hint" id="gps-hint">${escapeHtml(t(locale, 'onboarding.location.gpsHint'))}</p>

    <div class="field">
      <label for="label">${escapeHtml(t(locale, 'onboarding.location.label'))}</label>
      <select id="label" name="label">
        <option value="home">${escapeHtml(t(locale, 'onboarding.location.home'))}</option>
        <option value="work">${escapeHtml(t(locale, 'onboarding.location.work'))}</option>
        <option value="other">${escapeHtml(t(locale, 'onboarding.location.other'))}</option>
      </select>
    </div>

    <input type="hidden" name="lat" id="lat">
    <input type="hidden" name="lng" id="lng">

    <button class="btn btn--full" type="submit">${escapeHtml(t(locale, 'action.continue'))}</button>
  </form>

  <p class="field__hint auth__foot">${escapeHtml(t(locale, 'onboarding.location.skip'))}</p>`;

  return pageShell({
    locale,
    page: 'onboarding',
    title: `${t(locale, 'onboarding.location.title')} — ${t(locale, 'app.name')}`,
    body,
  });
}

/**
 * The account page: who you are, the addresses on file, and how to add another.
 *
 * Deliberately server-empty. It is prerendered with an empty state and filled by
 * one fetch after sign-in, because a cached "Welcome, Rina" from a previous user
 * on a shared phone is a privacy problem, not a convenience.
 */
export function accountPage(locale: Locale): string {
  const body = `
  <h1>${escapeHtml(t(locale, 'account.title'))}</h1>

  <p class="status" id="greeting" data-kind="info" hidden role="status"></p>

  <h2>${escapeHtml(t(locale, 'account.addresses'))}</h2>
  <p class="field__hint" id="address-empty" hidden>
    ${escapeHtml(t(locale, 'account.noAddresses'))}
  </p>
  <ul id="addresses" class="addresses"></ul>

  <a class="btn btn--ghost btn--full auth__foot" href="${locale === 'en' ? '/en' : ''}/onboarding/">
    ${escapeHtml(t(locale, 'onboarding.location.title'))}
  </a>`;

  return pageShell({
    locale,
    page: 'account',
    title: `${t(locale, 'account.title')} — ${t(locale, 'app.name')}`,
    body,
  });
}

/** Chrome for the auth pages, served as `/auth.css`. */
export const AUTH_CSS = `/* Auth and onboarding chrome. Every colour is a token. */
.auth { max-width: 26rem; margin: 0 auto; padding: var(--u-8) var(--u-4) var(--u-12); }
.auth__brand {
  display: inline-flex; align-items: center; gap: var(--u-2);
  margin-bottom: var(--u-6); font-family: var(--u-font-display); font-weight: 600;
  text-decoration: none;
}
.auth__brand img { border-radius: var(--u-r-sm); }
.auth__foot { margin-top: var(--u-6); }

.field { margin-bottom: var(--u-4); }
.field label { display: block; font-weight: 600; margin-bottom: var(--u-1); }
.field input, .field select {
  width: 100%; min-height: var(--u-tap); padding: 0 var(--u-3);
  border: 1px solid var(--u-line-strong); border-radius: var(--u-r-md);
  background: var(--u-surface); color: var(--u-ink); font: inherit;
}
.field__hint { color: var(--u-ink-soft); font-size: 0.8125rem; margin-top: var(--u-1); }

.btn--full { width: 100%; }
.oauth { display: grid; gap: var(--u-2); }

.divider {
  display: flex; align-items: center; gap: var(--u-3);
  color: var(--u-ink-soft); margin: var(--u-5) 0; font-size: 0.8125rem;
}
.divider::before, .divider::after { content: ''; flex: 1; height: 1px; background: var(--u-line); }

.status { padding: var(--u-3) var(--u-4); border-radius: var(--u-r-md); margin-bottom: var(--u-4); }
.status[data-kind='error'] { background: var(--u-warning-bg); color: var(--u-warning-ink); }
.status[data-kind='info'] { background: var(--u-surface-2); }

.steps { display: flex; gap: var(--u-2); margin-bottom: var(--u-6); list-style: none; padding: 0; }
.steps li { flex: 1; height: 4px; border-radius: var(--u-r-pill); background: var(--u-line); }
.steps li[data-done='true'] { background: var(--u-ink); }

.addresses { list-style: none; padding: 0; display: grid; gap: var(--u-2); }
.address {
  padding: var(--u-3) var(--u-4); border: 1px solid var(--u-line);
  border-radius: var(--u-r-md); background: var(--u-surface);
}
.address p { margin: var(--u-1) 0 0; }
`;
