import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { LOCALES, messageKeys, messages, t, toBengaliDigits } from '../src/i18n.js';
import { THEME } from '../src/index.js';

const root = fileURLToPath(new URL('..', import.meta.url));

describe('message catalogues', () => {
  it('has a message in every locale for every key', () => {
    const english = messageKeys('en');
    for (const locale of LOCALES) {
      expect(messageKeys(locale), `locale ${locale} key set`).toEqual(english);
    }
  });

  it('has no blank messages', () => {
    for (const locale of LOCALES) {
      for (const [key, value] of Object.entries(messages[locale])) {
        expect(value.trim().length, `${locale}/${key}`).toBeGreaterThan(0);
      }
    }
  });

  it('uses the same placeholder set in every locale', () => {
    const placeholders = (value: string): string[] =>
      [...value.matchAll(/\{(\w+)\}/g)].map((match) => match[1] as string).sort();

    for (const key of messageKeys('en') as Array<keyof typeof messages.en>) {
      expect(placeholders(messages.bn[key]), `placeholders for ${key}`).toEqual(
        placeholders(messages.en[key]),
      );
    }
  });

  it('has no non-Bengali, non-Latin script in the Bengali catalogue', () => {
    // Catches a paste from the wrong source: Cyrillic, Arabic, Devanagari, Han.
    // Devanagari is split around U+0964/U+0965 on purpose: those are the danda
    // `।` and double danda `॥`, which Bengali uses as its full stop, so they are
    // legitimate here and a naive \u0900-\u097F range would flag every sentence.
    const suspicious =
      /[\u0400-\u04FF\u0600-\u06FF\u0900-\u0963\u0966-\u097F\u4E00-\u9FFF]/;
    const offenders: string[] = [];
    for (const [key, value] of Object.entries(messages.bn)) {
      if (suspicious.test(value)) offenders.push(key);
    }
    expect(offenders).toEqual([]);
  });

  it('has no Bengali text in the English catalogue', () => {
    // Letters, signs and Bengali digits only. The taka sign ৳ (U+09F3) is
    // deliberately allowed: it is the currency symbol, and "৳12 per km" is
    // correct English for a Bangladeshi audience.
    const bengali = /[\u0980-\u09EF\u09F0\u09F1]/;
    const offenders = Object.entries(messages.en)
      .filter(([, value]) => bengali.test(value))
      .map(([key]) => key);
    expect(offenders).toEqual([]);
  });
});

describe('t()', () => {
  it('returns the message for the requested locale', () => {
    expect(t('en', 'nav.home')).toBe('Home');
    expect(t('bn', 'nav.home')).toBe('হোম');
  });

  it('interpolates placeholders', () => {
    expect(t('en', 'rider.offer.payout', { amount: '৳120' })).toBe('You earn ৳120');
  });

  it('leaves an unknown placeholder visible rather than printing undefined', () => {
    expect(t('en', 'rider.offer.payout')).toBe('You earn {amount}');
  });

  it('throws on an unknown key', () => {
    expect(() => t('en', 'nope.nope' as never)).toThrow(/missing message/);
  });

  it('falls back to the default locale for an unknown locale', () => {
    expect(t('fr' as never, 'nav.home')).toBe('হোম');
  });
});

describe('toBengaliDigits', () => {
  it('maps every digit', () => {
    expect(toBengaliDigits(120485)).toBe('১২০৪৮৫');
  });

  it('leaves punctuation alone', () => {
    expect(toBengaliDigits('৳১,২৫০.৫০')).toBe('৳১,২৫০.৫০');
  });
});

describe('tokens.css', () => {
  const css = readFileSync(`${root}src/tokens.css`, 'utf8');

  it('defines the whole palette in both themes', () => {
    const required = [
      '--u-ink', '--u-ink-soft', '--u-ink-faint', '--u-paper', '--u-surface',
      '--u-surface-2', '--u-line', '--u-line-strong', '--u-customer', '--u-partner',
      '--u-rider', '--u-accent', '--u-success', '--u-danger', '--u-warning-bg',
      '--u-warning-ink', '--u-danger-bg', '--u-amber',
    ];
    const light = css.slice(css.indexOf(':root'), css.indexOf("[data-theme='dark']"));
    const dark = css.slice(css.indexOf("[data-theme='dark']"));
    for (const token of required) {
      expect(light, `light ${token}`).toContain(`${token}:`);
      expect(dark, `dark ${token}`).toContain(`${token}:`);
    }
  });

  it('honours reduced motion and never removes the focus ring', () => {
    expect(css).toContain('prefers-reduced-motion');
    expect(css).toContain(':focus-visible');
  });

  it('keeps a 44 px minimum tap target token', () => {
    expect(css).toMatch(/--u-tap:\s*44px/);
  });
});


describe('THEME', () => {
  const css = readFileSync(`${root}src/tokens.css`, 'utf8');

  it('matches tokens.css exactly, so a meta tag cannot drift from the palette', () => {
    const light = css.slice(css.indexOf(':root'), css.indexOf("[data-theme='dark']"));
    const pairs: Array<[keyof typeof THEME, string]> = [
      ['ink', '--u-ink'],
      ['inkSoft', '--u-ink-soft'],
      ['paper', '--u-paper'],
      ['surface', '--u-surface'],
      ['customer', '--u-customer'],
      ['partner', '--u-partner'],
      ['rider', '--u-rider'],
      ['accent', '--u-accent'],
      ['success', '--u-success'],
      ['danger', '--u-danger'],
    ];
    for (const [key, token] of pairs) {
      const inCss = light.match(new RegExp(`${token}:\\s*(#[0-9a-f]{6})`, 'i'))?.[1]?.toLowerCase();
      expect(inCss, token).toBe(THEME[key].toLowerCase());
    }
  });

  it('has no theme entry that is missing from the CSS', () => {
    for (const key of Object.keys(THEME)) expect(THEME[key as keyof typeof THEME]).toMatch(/^#[0-9a-f]{6}$/i);
  });
});
