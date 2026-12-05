/**
 * `@undal/shared-ui` — tokens, i18n and the colour contract.
 *
 * Deliberately framework-free: the customer app is React, the vendor console is
 * React, the public site is prerendered HTML, and all three must draw the same
 * button. Tokens + a string table are the smallest shared surface that makes
 * that true.
 */
export { EMPTY_STATES, type EmptyState } from './empty-states.js';

export {
  DEFAULT_LOCALE,
  LOCALES,
  messageKeys,
  messages,
  t,
  toBengaliDigits,
  type Locale,
  type MessageKey,
} from './i18n.js';

/** Mirrors `--u-tap`; components use the constant so lint can see it. */
export const TAP_TARGET_PX = 44;

/** Mirrors `--u-r-pill` — a pill is a shape decision, not a spacing one. */
export const PILL_RADIUS = 999;

/**
 * The palette as data, for the places HTML needs a colour but CSS cannot reach:
 * `<meta name="theme-color">`, a manifest, an email shell. Kept in sync with
 * `tokens.css` by `test/tokens.test.ts`, which parses the CSS and compares.
 */
export const THEME = {
  ink: '#23302e',
  inkSoft: '#5b6360',
  paper: '#f7f6f2',
  surface: '#ffffff',
  customer: '#23302e',
  partner: '#213d35',
  rider: '#1f3c31',
  accent: '#721a26',
  success: '#1f6b4f',
  danger: '#a32035',
} as const;
