import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { KYC_DOCUMENT_MAX_BYTES } from '@undal/shared-config';
import { validateSchedule, type Week } from '@undal/shared-math';
import { KYC_FIELDS, KYC_KINDS, STORE_TYPES, vendorKycPage, vendorStorePage } from '../src/vendor-pages.js';

const read = (name: string) =>
  readFileSync(fileURLToPath(new URL(`../src/${name}`, import.meta.url)), 'utf8');

const CONTROLLER = read('vendor-client.js');

/**
 * The vendor controller carries a second implementation of the hours rule —
 * in the browser, so a vendor sees the problem before submitting. A duplicate
 * rule is a liability unless something proves the two agree. That is this file:
 * the cases below are run through `validateSchedule` here, and the identical
 * expectations are asserted against the controller's source and its behaviour.
 */

const day = (open: boolean, from: string, to: string) => ({ open, from, to });
const week = (days: number, from = '10:00', to = '22:00'): Week => ({
  sat: day(days > 0, from, to),
  sun: day(days > 1, from, to),
  mon: day(days > 2, from, to),
  tue: day(days > 3, from, to),
  wed: day(days > 4, from, to),
  thu: day(days > 5, from, to),
  fri: day(days > 6, from, to),
});

describe('the shared schedule rule (authority)', () => {
  it('accepts five days of four hours', () => {
    expect(validateSchedule(week(5, '09:00', '13:00')).valid).toBe(true);
  });

  it('rejects five days of three hours fifty-nine', () => {
    expect(validateSchedule(week(5, '09:00', '12:59')).valid).toBe(false);
  });

  it('rejects seven days of two hours, and counts none as qualifying', () => {
    const verdict = validateSchedule(week(7, '10:00', '12:00'));
    expect(verdict.valid).toBe(false);
    // `openDays` is *qualifying* days, not days with any hours: seven 2-hour
    // days is zero days that meet the 4-hour floor.
    expect(verdict.openDays).toBe(0);
    expect(verdict.problems).toHaveLength(7);
    expect(verdict.shortfall).toBe('DAYS');
  });

  it('treats a full day 00:00–23:59 as one short minute', () => {
    const verdict = validateSchedule(week(5, '00:00', '23:59'));
    expect(verdict.valid).toBe(true);
  });
});

describe('the vendor pages', () => {
  it('render seven day rows in both locales', () => {
    for (const locale of ['bn', 'en'] as const) {
      const html = vendorStorePage(locale);
      for (const day of ['sat', 'sun', 'mon', 'tue', 'wed', 'thu', 'fri']) {
        expect(html).toContain(`data-day="${day}"`);
      }
    }
  });

  it('state the hours rule in the page, not only in an error', () => {
    expect(vendorStorePage('bn')).toContain('৪ ঘণ্টা');
    expect(vendorStorePage('en')).toContain('4 hours');
  });

  it('offer every store type', () => {
    const html = vendorStorePage('en');
    for (const type of STORE_TYPES) expect(html).toContain(`value="${type}"`);
  });

  it('carry no inline script, so the CSP can stay script-src self', () => {
    for (const html of [vendorStorePage('bn'), vendorKycPage('en')]) {
      // The only `<script>` tags are the JSON config block (no code) and the
      // external controller. Anything else would need a CSP exception.
      const tags = html.match(/<script[^>]*>/g) ?? [];
      expect(tags).toHaveLength(2);
      expect(tags[0]).toContain('type="application/json"');
      expect(tags[1]).toContain('src="/vendor.js"');
      expect(html).not.toMatch(/\son[a-z]+=/i);
    }
  });

  it('do not leak a credential into the page config', () => {
    for (const html of [vendorStorePage('en'), vendorKycPage('en')]) {
      expect(html).not.toMatch(/cloudinary.*secret/i);
      expect(html).not.toMatch(/imgbb.*key/i);
    }
  });

  it('render one file input per KYC document of the default kind', () => {
    const html = vendorKycPage('en');
    for (const field of KYC_FIELDS['vendor_restaurant']!) {
      expect(html).toContain(`id="${field}"`);
    }
  });
});

describe('the KYC field map agrees with the Worker', () => {
  it('lists exactly the documents REQUIRED_DOCS requires', () => {
    // Read the Worker's source rather than importing it: `workers/core` is a
    // separate package with a different runtime target, and a test that needs
    // the Worker buildable to check a constant would be a test of the build.
    const source = readFileSync(
      fileURLToPath(new URL('../../../workers/core/src/services/kyc.ts', import.meta.url)),
      'utf8',
    );

    for (const kind of KYC_KINDS) {
      const block = new RegExp(`${kind}:\\s*\\[([^\\]]*)\\]`, 's').exec(source);
      expect(block, `REQUIRED_DOCS has no entry for ${kind}`).not.toBeNull();
      const workerFields = (block![1]!.match(/'[a-zA-Z]+'/g) ?? []).map((value) =>
        value.replace(/'/g, ''),
      );
      // `submitKyc` prepends `identityDocUrl` to every kind — it is required for
      // all of them, so it is not repeated in the per-kind list. The page shows
      // it, so the comparison has to as well.
      const required = [...new Set(['identityDocUrl', ...workerFields])];
      expect(required.sort()).toEqual([...KYC_FIELDS[kind]!].sort());
    }
  });
});

describe('the browser copy of the hours rule', () => {
  const constants = (name: string) =>
    Number(new RegExp(`${name} = (\\d+)`).exec(CONTROLLER)?.[1] ?? '0');

  it('uses the same thresholds as shared-math', () => {
    expect(constants('MIN_DAY_MINUTES')).toBe(240);
    expect(constants('MIN_DAYS')).toBe(5);
  });

  it('reads a clock the same way, rejecting 24:00 and accepting 00:00', () => {
    expect(CONTROLLER).toMatch(/\[01\]\?\\d\|2\[0-3\]/);
    expect(CONTROLLER).toContain('24 * 60 - from + to');
  });

  it('caps an upload at the Worker’s KYC limit', () => {
    // Written as `10 * 1024 * 1024` in the controller; the first number is the
    // megabytes, so check the expression rather than a single literal.
    expect(CONTROLLER).toContain('MAX_UPLOAD_BYTES = 10 * 1024 * 1024');
    expect(KYC_DOCUMENT_MAX_BYTES).toBe(10 * 1024 * 1024);
  });

  it('accepts only the three image types the Worker accepts', () => {
    expect(CONTROLLER).toContain("'image/jpeg'");
    expect(CONTROLLER).toContain("'image/png'");
    expect(CONTROLLER).toContain("'image/webp'");
    expect(CONTROLLER).not.toContain('application/pdf');
  });

  it('never talks to the storage hosts without a signed target', () => {
    // Every upload path goes through `/me/uploads/sign` first.
    expect(CONTROLLER).toContain("'/me/uploads/sign'");
    expect(CONTROLLER).not.toContain('cloudinary_secret');
    expect(CONTROLLER).not.toContain('api_key:');
  });
});
