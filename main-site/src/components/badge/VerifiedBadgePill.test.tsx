import { render, screen } from '@testing-library/react';
import type * as I18nModule from 'react-i18next';
import { describe, expect, it, vi } from 'vitest';
import { formatAbsoluteDate } from '@/lib/format';
import { bn } from '@/i18n/locales/bn';
import { en } from '@/i18n/locales/en';
import { VerifiedBadgePill } from './VerifiedBadgePill';

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof I18nModule>();
  return {
    ...actual,
    // Interpolation is kept, as a visible marker, because the whole point of the
    // accessible name is that it carries the date and not just the word.
    useTranslation: () => ({
      t: (key: string, options?: Record<string, string | number>) =>
        options === undefined ? key : `${key}|${Object.values(options).join('|')}`,
      i18n: { language: 'en' },
    }),
  };
});

/** Resolve a dotted key in a locale, or undefined when it is absent or blank. */
function lookupKey(locale: unknown, key: string): string | undefined {
  let node: unknown = locale;
  for (const part of key.split('.')) {
    if (typeof node !== 'object' || node === null) return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === 'string' && node.trim() !== '' ? node : undefined;
}

// Built relative to the clock rather than written as fixed dates: a hardcoded
// "live" timestamp quietly becomes an expired one on the day it passes, and the
// suite would then start failing for a reason that has nothing to do with the code.
const DAY = 86_400_000;
const liveDate = new Date(Date.now() + 40 * DAY);
const LIVE = liveDate.toISOString();
const ENDED = new Date(Date.now() - 40 * DAY).toISOString();
/** The labels the pill is expected to produce, from the formatter it uses. */
const LIVE_LABEL_EN = formatAbsoluteDate(liveDate, 'en');
const LIVE_LABEL_BN = formatAbsoluteDate(liveDate, 'bn');

/**
 * The badge beside a name.
 *
 * The interesting cases are the ones where it renders nothing. A pill that
 * appeared for cover that had already ended would be the one visible lie this
 * feature could tell, and it would be told on somebody else's profile, where the
 * member cannot see it and cannot correct it.
 */
describe('VerifiedBadgePill', () => {
  it('renders nothing at all for a member who never bought cover', () => {
    const { container } = render(<VerifiedBadgePill verifiedUntil={null} language="en" />);
    expect(container).toBeEmptyDOMElement();
    expect(screen.queryByText('badge.pill.verified')).not.toBeInTheDocument();
  });

  it('renders nothing once the cover has ended, rather than a stale badge', () => {
    const { container } = render(<VerifiedBadgePill verifiedUntil={ENDED} language="en" />);
    expect(container).toBeEmptyDOMElement();
  });

  it('renders nothing for a timestamp it cannot read instead of guessing', () => {
    // Guessing here has no safe direction: treating it as live would show a badge
    // nobody paid for, and the pill is drawn on other members' surfaces.
    const { container } = render(<VerifiedBadgePill verifiedUntil="not-a-date" language="en" />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows the badge while the cover is live', () => {
    render(<VerifiedBadgePill verifiedUntil={LIVE} language="en" />);
    expect(screen.getByText('badge.pill.verified')).toBeInTheDocument();
  });

  it('speaks the end date as well as showing it', () => {
    const { container } = render(<VerifiedBadgePill verifiedUntil={LIVE} language="en" />);
    // What a listener hears is "Verified until <date>", which is the part that
    // decides whether the badge means anything today.
    expect(screen.getByText(`badge.pill.verifiedUntilSr|${LIVE_LABEL_EN}`)).toHaveClass(
      'fab-sr-only',
    );
    // A pointer user gets the same date from the tooltip.
    expect(screen.getByTitle(`badge.pill.verifiedTooltip|${LIVE_LABEL_EN}`)).toBeInTheDocument();
    // And nothing here is an aria-label. `Badge` is a span with no role, and an
    // aria-label on one is not reliably exposed, so it would have satisfied a
    // query in this file and still never been spoken by a screen reader.
    expect(container.querySelector('[aria-label]')).toBeNull();
  });

  it('reads the date in the language the page is in', () => {
    render(<VerifiedBadgePill verifiedUntil={LIVE} language="bn" />);
    // Bangla digits and Bangla month names, from the same formatter the rest of
    // the platform uses — not a second, Latin-digit rendering of one date.
    expect(screen.getByText(`badge.pill.verifiedUntilSr|${LIVE_LABEL_BN}`)).toBeInTheDocument();
    expect(screen.queryByText(`badge.pill.verifiedUntilSr|${LIVE_LABEL_EN}`)).toBeNull();
  });

  it('uses copy that exists in both languages', () => {
    // The pill renders on surfaces all over the platform, so a missing key would
    // show raw text next to a great many names rather than in one place.
    for (const key of [
      'badge.pill.verified',
      'badge.pill.verifiedUntilSr',
      'badge.pill.verifiedTooltip',
    ]) {
      expect(lookupKey(en, key), `English has no copy for ${key}`).toBeDefined();
      expect(lookupKey(bn, key), `Bangla has no copy for ${key}`).toBeDefined();
    }
  });
});
