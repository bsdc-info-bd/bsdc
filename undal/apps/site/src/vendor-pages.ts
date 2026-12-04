/**
 * Vendor store onboarding, hours, and the KYC screen — prerendered markup.
 *
 * Same discipline as `auth-pages.ts`: no logic here, no inline script. The page
 * declares which controller to run and hands `vendor.js` the strings, the
 * category list and the current draft as JSON.
 *
 * The hours editor is the interesting one. The 4-hours-on-5-days rule is a
 * *business* rule, and the Worker is the only authority on it — but a vendor who
 * types 09:00–12:00 and only finds out on submit has already lost the context.
 * So the builder emits a live checklist whose *logic* lives in `vendor.js`, and
 * the labels come from the same i18n catalogue the Worker's messages do. One
 * rule, one wording, two places it is displayed.
 */
import { WORKER_ORIGINS } from '@undal/shared-config';
import { THEME, t, type Locale } from '@undal/shared-ui';

const escapeHtml = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const DAYS = ['sat', 'sun', 'mon', 'tue', 'wed', 'thu', 'fri'] as const;
type Day = (typeof DAYS)[number];

const DAY_LABEL: Record<Day, Record<Locale, string>> = {
  sat: { bn: 'শনিবার', en: 'Saturday' },
  sun: { bn: 'রবিবার', en: 'Sunday' },
  mon: { bn: 'সোমবার', en: 'Monday' },
  tue: { bn: 'মঙ্গলবার', en: 'Tuesday' },
  wed: { bn: 'বুধবার', en: 'Wednesday' },
  thu: { bn: 'বৃহস্পতিবার', en: 'Thursday' },
  fri: { bn: 'শুক্রবার', en: 'Friday' },
};

/** The store types, in the order the brief lists them. */
export const STORE_TYPES = ['restaurant', 'home_kitchen', 'cloud_kitchen'] as const;

/**
 * The KYC documents each kind needs.
 *
 * Mirrors `REQUIRED_DOCS` in `workers/core/src/services/kyc.ts` — but the Worker
 * is authoritative, and this copy exists so the page can render the right file
 * inputs before a round-trip. `kyc-fields.test.ts` asserts the two agree, which
 * is the only way a copy like this stays honest.
 */
/**
 * Keys mirror `KycKindSchema` in `@undal/shared-types` exactly. They are not the
 * store types: a home kitchen is a store type *and* a KYC kind, and renaming one
 * without the other is how a form starts sending a kind the Worker rejects.
 */
export const KYC_KINDS = [
  'vendor_restaurant',
  'vendor_home_kitchen',
  'rider_motorbike',
  'rider_bicycle',
] as const;
export type KycKindName = (typeof KYC_KINDS)[number];

/**
 * The document fields, as a union rather than `string`.
 *
 * `t()` is key-checked at compile time, and the label for a document is
 * `` `kyc.doc.${field}` ``. Typing the field as `string` would make that a
 * template of `string` and fail the key check; as a union it resolves to a union
 * of four real keys, and adding a fifth without a translation is a type error.
 */
export type KycDocField =
  | 'identityDocUrl'
  | 'tradeLicenseUrl'
  | 'tinUrl'
  | 'binUrl'
  | 'utilityBillUrl'
  | 'drivingLicenseUrl'
  | 'vehicleRegistrationUrl'
  | 'taxTokenUrl'
  | 'bicyclePhotoUrl';

export const KYC_FIELDS: Readonly<Record<KycKindName, readonly KycDocField[]>> = {
  vendor_restaurant: ['identityDocUrl', 'tradeLicenseUrl', 'tinUrl', 'binUrl'],
  vendor_home_kitchen: ['identityDocUrl', 'utilityBillUrl'],
  rider_motorbike: ['identityDocUrl', 'drivingLicenseUrl', 'vehicleRegistrationUrl', 'taxTokenUrl'],
  rider_bicycle: ['identityDocUrl', 'bicyclePhotoUrl'],
};

function controllerStrings(locale: Locale): Record<string, string> {
  return {
    errorGeneric: t(locale, 'error.generic'),
    errorNetwork: t(locale, 'error.network'),
    hoursRule: t(locale, 'store.hours.rule'),
    hoursNeedsDays: t(locale, 'store.hours.needsDays'),
    problemZero: t(locale, 'store.hours.problem.ZERO_LENGTH'),
    problemBadClock: t(locale, 'store.hours.problem.BAD_CLOCK'),
    problemShort: t(locale, 'store.hours.problem.TOO_SHORT'),
    uploadTooLarge: t(locale, 'kyc.upload.tooLarge'),
    uploadOnlyImages: t(locale, 'kyc.upload.onlyImages'),
    uploaded: t(locale, 'kyc.uploaded'),
    saved: t(locale, 'state.saved'),
    submitted: t(locale, 'store.draft.submitted'),
    createdPendingHours: t(locale, 'store.draft.createdPendingHours'),
    needCategory: t(locale, 'store.draft.needCategory'),
    needLocation: t(locale, 'store.draft.needLocation'),
    locationSet: t(locale, 'store.draft.locationSet'),
    needDocuments: t(locale, 'kyc.needDocuments'),
    hoursSummary: t(locale, 'store.hours.summary'),
    gpsDenied: t(locale, 'onboarding.location.gpsDenied'),
    gpsFailed: t(locale, 'onboarding.location.gpsFailed'),
    locating: t(locale, 'onboarding.location.locating'),
  };
}

function shell(options: {
  locale: Locale;
  title: string;
  body: string;
  page: 'vendor-store' | 'vendor-kyc';
  extra: Record<string, unknown>;
}): string {
  const config = {
    page: options.page,
    locale: options.locale,
    strings: controllerStrings(options.locale),
    endpoint: WORKER_ORIGINS.core,
    ...options.extra,
  };
  const json = JSON.stringify(config).replace(/</g, '\\u003c');

  return `<!doctype html>
<html lang="${options.locale}" dir="ltr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${escapeHtml(options.title)}</title>
<meta name="robots" content="noindex">
<meta name="theme-color" content="${THEME.ink}">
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
    <span>${escapeHtml(t(options.locale, 'app.name'))}</span>
  </a>
${options.body}
</main>
<script type="application/json" id="undal-page-config">${json}</script>
<script src="/vendor.js" defer></script>
</body>
</html>
`;
}

/** One row of the weekly hours editor. */
function hoursRow(locale: Locale, day: Day): string {
  const label = DAY_LABEL[day][locale];
  const closed = day === 'fri' ? ' checked' : '';
  return `
    <li class="hours__row" data-day="${day}">
      <label class="hours__day">
        <input type="checkbox" name="open-${day}"${closed}>
        <span>${escapeHtml(label)}</span>
      </label>
      <label class="hours__time">
        <span class="field__hint">${escapeHtml(t(locale, 'store.hours.from'))}</span>
        <input type="time" name="from-${day}" value="10:00" step="60">
      </label>
      <label class="hours__time">
        <span class="field__hint">${escapeHtml(t(locale, 'store.hours.to'))}</span>
        <input type="time" name="to-${day}" value="22:00" step="60">
      </label>
      <p class="hours__problem" data-problem="${day}" hidden></p>
    </li>`;
}

export function vendorStorePage(locale: Locale): string {
  const categories = [
    { id: 'restaurants', label: locale === 'bn' ? 'রেস্টুরেন্ট' : 'Restaurants' },
    { id: 'home-kitchen', label: locale === 'bn' ? 'হোম কিচেন' : 'Home Kitchen' },
    { id: 'biryani', label: locale === 'bn' ? 'বিরিয়ানি' : 'Biryani' },
    { id: 'fast-food', label: locale === 'bn' ? 'ফাস্ট ফুড' : 'Fast Food' },
    { id: 'dessert', label: locale === 'bn' ? 'মিষ্টি ও ডেজার্ট' : 'Sweets & Dessert' },
  ];

  const body = `
  <h1>${escapeHtml(t(locale, 'store.draft.title'))}</h1>

  <form id="store-draft" novalidate>
    <div class="field">
      <label for="store-name">${escapeHtml(t(locale, 'store.draft.name'))}</label>
      <input id="store-name" name="name" autocomplete="organization" required minlength="2" maxlength="120">
    </div>

    <div class="field">
      <label for="store-type">${escapeHtml(t(locale, 'store.draft.type'))}</label>
      <select id="store-type" name="type">
        ${STORE_TYPES.map(
          (type) =>
            `<option value="${type}">${escapeHtml(t(locale, `store.type.${type}`))}</option>`,
        ).join('\n        ')}
      </select>
    </div>

    <div class="field">
      <label for="store-phone">${escapeHtml(t(locale, 'store.draft.phone'))}</label>
      <input id="store-phone" name="phone" inputmode="tel" autocomplete="tel" required>
    </div>

    <div class="field">
      <label for="store-address">${escapeHtml(t(locale, 'store.draft.address'))}</label>
      <input id="store-address" name="address" autocomplete="street-address" required minlength="3">
    </div>

    <div class="field">
      <label for="store-description">${escapeHtml(t(locale, 'store.draft.description'))}</label>
      <input id="store-description" name="description" maxlength="1000">
    </div>

    <div class="field">
      <label for="store-prep">${escapeHtml(t(locale, 'store.draft.prepMinutes'))}</label>
      <input id="store-prep" name="prepBaseMinutes" type="number" min="5" max="200" value="20" required>
    </div>

    <fieldset class="field">
      <legend>${escapeHtml(t(locale, 'store.draft.categories'))}</legend>
      ${categories
        .map(
          (category) => `
      <label class="choice">
        <input type="checkbox" name="category" value="${escapeHtml(category.id)}">
        <span>${escapeHtml(category.label)}</span>
      </label>`,
        )
        .join('')}
    </fieldset>

    <div class="field">
      <label for="store-logo">${escapeHtml(t(locale, 'store.draft.logo'))}</label>
      <input id="store-logo" name="logo" type="file" accept="image/jpeg,image/png,image/webp" data-purpose="store_logo">
      <p class="field__hint" data-upload-note="logo" hidden></p>
    </div>

    <div class="field">
      <label for="store-cover">${escapeHtml(t(locale, 'store.draft.cover'))}</label>
      <input id="store-cover" name="cover" type="file" accept="image/jpeg,image/png,image/webp" data-purpose="store_cover">
      <p class="field__hint" data-upload-note="cover" hidden></p>
    </div>

    <div class="field">
      <button type="button" class="button button--quiet" id="use-location">
        ${escapeHtml(t(locale, 'store.draft.useLocation'))}
      </button>
      <p class="field__hint" id="location-note" role="status" aria-live="polite" hidden></p>
    </div>

    <h2>${escapeHtml(t(locale, 'store.hours.title'))}</h2>
    <p class="field__hint">${escapeHtml(t(locale, 'store.hours.rule'))}</p>
    <ul class="hours" id="hours">
      ${DAYS.map((day) => hoursRow(locale, day)).join('')}
    </ul>
    <p class="hours__summary" id="hours-summary" role="status" aria-live="polite"></p>

    <button type="submit" class="button">${escapeHtml(t(locale, 'store.draft.submit'))}</button>
    <p id="status" class="status" role="status" aria-live="polite" hidden></p>
  </form>
  `;

  return shell({ locale, title: t(locale, 'store.draft.title'), body, page: 'vendor-store', extra: {} });
}

export function vendorKycPage(locale: Locale): string {
  const body = `
  <h1>${escapeHtml(t(locale, 'kyc.title'))}</h1>
  <p class="field__hint">${escapeHtml(t(locale, 'kyc.subtitle'))}</p>

  <form id="kyc" novalidate>
    <div class="field">
      <label for="kyc-kind">${escapeHtml(t(locale, 'store.draft.type'))}</label>
      <select id="kyc-kind" name="kind">
        ${KYC_KINDS.map(
          (kind) => `<option value="${kind}">${escapeHtml(t(locale, `kyc.kind.${kind}`))}</option>`,
        ).join('\n        ')}
      </select>
    </div>

    <div id="kyc-fields">
      ${KYC_FIELDS['vendor_restaurant']!.map(
        (field) => `
      <div class="field" data-doc="${field}">
        <label for="${field}">${escapeHtml(t(locale, `kyc.doc.${field}`))}</label>
        <input id="${field}" name="${field}" type="file" accept="image/jpeg,image/png,image/webp" data-purpose="kyc_document">
        <p class="field__hint">${escapeHtml(t(locale, 'kyc.upload.hint'))}</p>
        <p class="field__hint" data-upload-note="${field}" hidden></p>
      </div>`,
      ).join('')}
    </div>

    <button type="submit" class="button">${escapeHtml(t(locale, 'kyc.submit'))}</button>
    <p id="status" class="status" role="status" aria-live="polite" hidden></p>
  </form>

  <p class="field__hint" id="kyc-current"></p>
  `;

  return shell({
    locale,
    title: t(locale, 'kyc.title'),
    body,
    page: 'vendor-kyc',
    // Send only the required extras: the form needs the per-kind document map,
    // and nothing else. A page config is JSON the browser can read, so it must
    // never carry more than what is already on the screen.
    extra: { kycFields: KYC_FIELDS },
  });
}
