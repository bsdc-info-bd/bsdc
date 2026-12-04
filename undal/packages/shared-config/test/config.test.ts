import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  ALLOWED_ORIGINS,
  BICYCLE_BATCH_CAPACITY,
  COMMISSION_RATE,
  CUSTOMER_ADS_ENABLED,
  MONTHLY_LISTING_FEE_POISHA,
  MOTORBIKE_BATCH_CAPACITY,
  RIDER_BONUS_RATE,
  SMALL_ORDER_FEE_POISHA,
  SMALL_ORDER_RIDER_SHARE_POISHA,
  SMALL_ORDER_THRESHOLD_POISHA,
  SMALL_ORDER_VENDOR_SHARE_POISHA,
  TAX_RATE,
  WORKER_DEPLOY_ORDER,
  WORKER_ORIGINS,
} from '../src/constants.js';
import { CAPABILITIES, ROLES, ROLE_CAPABILITIES, can, isRole, rolesWith } from '../src/roles.js';

describe('the business numbers match the brief', () => {
  it('fee, commission, tax and bonus', () => {
    expect(SMALL_ORDER_FEE_POISHA).toBe(2500);
    expect(SMALL_ORDER_THRESHOLD_POISHA).toBe(10000);
    expect(SMALL_ORDER_RIDER_SHARE_POISHA).toBe(500);
    expect(SMALL_ORDER_VENDOR_SHARE_POISHA).toBe(500);
    expect(COMMISSION_RATE).toBe(0.15);
    expect(TAX_RATE).toBe(0.05);
    expect(RIDER_BONUS_RATE).toBe(0.03);
  });

  it('the fee shares do not exceed the fee', () => {
    const allocated = SMALL_ORDER_RIDER_SHARE_POISHA + SMALL_ORDER_VENDOR_SHARE_POISHA;
    expect(allocated).toBeLessThan(SMALL_ORDER_FEE_POISHA);
    expect(SMALL_ORDER_FEE_POISHA - allocated).toBe(1500); // platform remainder
  });

  it('the rider bonus is funded by the tax, never exceeds it', () => {
    expect(RIDER_BONUS_RATE).toBeLessThan(TAX_RATE);
  });

  it('there is no listing fee and no customer advertising', () => {
    expect(MONTHLY_LISTING_FEE_POISHA).toBe(0);
    expect(CUSTOMER_ADS_ENABLED).toBe(false);
  });

  it('a motorbike carries more than a bicycle', () => {
    expect(MOTORBIKE_BATCH_CAPACITY).toBeGreaterThan(BICYCLE_BATCH_CAPACITY);
  });
});

describe('deployables', () => {
  it('defines exactly ten Workers', () => {
    expect(Object.keys(WORKER_ORIGINS)).toHaveLength(10);
    expect(WORKER_DEPLOY_ORDER).toHaveLength(10);
    expect(new Set(WORKER_DEPLOY_ORDER).size).toBe(10);
  });

  it('every origin is https and unique', () => {
    const origins = Object.values(WORKER_ORIGINS);
    for (const origin of origins) expect(origin.startsWith('https://')).toBe(true);
    expect(new Set(origins).size).toBe(origins.length);
  });

  it('CORS allows only the two first-party origins', () => {
    expect(ALLOWED_ORIGINS).toHaveLength(2);
    expect(ALLOWED_ORIGINS.every((origin) => origin.startsWith('https://'))).toBe(true);
  });
});

describe('roles and capabilities', () => {
  it('narrows untrusted values', () => {
    expect(isRole('admin')).toBe(true);
    expect(isRole('superuser')).toBe(false);
    expect(isRole(undefined)).toBe(false);
    expect(isRole(7)).toBe(false);
  });

  it('declares a capability list for every role and nothing outside ROLES', () => {
    for (const role of ROLES) {
      expect(Array.isArray(ROLE_CAPABILITIES[role])).toBe(true);
      for (const capability of ROLE_CAPABILITIES[role]) {
        expect(CAPABILITIES).toContain(capability);
      }
    }
  });

  it('no duplicate capabilities within a role', () => {
    for (const role of ROLES) {
      const list = ROLE_CAPABILITIES[role];
      expect(new Set(list).size).toBe(list.length);
    }
  });

  it('an admin is not a superset: it cannot place an order or go on shift', () => {
    // This is a design decision, not an oversight: those actions carry an
    // identity (a rating, a COD remittance) an admin account cannot own.
    expect(can('admin', 'order.place')).toBe(false);
    expect(can('admin', 'shift.start')).toBe(false);
    expect(can('admin', 'tracking.write')).toBe(false);
  });

  it('customers cannot accept orders, riders cannot refund, vendors cannot verify invoices', () => {
    expect(can('customer', 'order.accept')).toBe(false);
    expect(can('rider', 'order.refund')).toBe(false);
    expect(can('vendor', 'admin.invoices.decide')).toBe(false);
  });

  it('the capabilities a screen depends on are held by the right role', () => {
    expect(can('customer', 'order.place')).toBe(true);
    expect(can('vendor', 'order.accept')).toBe(true);
    expect(can('rider', 'pickup.verify')).toBe(true);
    expect(can('admin', 'admin.remittances.decide')).toBe(true);
    expect(rolesWith('order.refund')).toEqual(['admin']);
    expect(rolesWith('kyc.submit').sort()).toEqual(['rider', 'vendor']);
  });
});

describe('the constants are not duplicated elsewhere', () => {
  const SRC = join(import.meta.dirname, '..', '..', '..');

  function sources(dir: string, found: string[] = []): string[] {
    for (const entry of readdirSync(dir)) {
      if (['node_modules', 'dist', '.gradle', 'build'].includes(entry)) continue;
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) sources(full, found);
      else if (/\.(ts|tsx)$/.test(entry) && !full.includes(join('shared-config', 'src'))) {
        if (!full.includes(join('shared-config', 'test'))) found.push(full);
      }
    }
    return found;
  }

  it('no other source file redeclares the commission rate or the fee', () => {
    // A second definition is how a UI ends up showing 14% and charging 15%.
    const offenders: string[] = [];
    for (const file of sources(SRC)) {
      const text = readFileSync(file, 'utf8');
      if (/const\s+COMMISSION_RATE\s*=/.test(text)) offenders.push(file);
      if (/const\s+SMALL_ORDER_FEE_POISHA\s*=/.test(text)) offenders.push(file);
    }
    expect(offenders).toEqual([]);
  });
});
