import { describe, expect, it } from 'vitest';
import { buildApp, call, requests } from './vendor-harness.js';

/**
 * The onboarding interview over HTTP — R45, `0201`.
 *
 * `prove-onboarding-flow.sql` pins the SQL; this pins the seam. The assertions worth reading:
 *
 *   * the checklist arrives with a `stage` and a sentence, which is the whole reason a
 *     twenty-screen flow can resume after a reinstall;
 *   * `PUT` saves a value and `POST` performs an act, and a refused act comes back as the
 *     operator's sentence rather than a 500;
 *   * the pin preview is a `GET` and is `no-store`, because it is where somebody's kitchen is;
 *   * a customer cannot reach any of it, and only a vendor can open a storefront.
 */

const STEP_STATE = {
  kind: 'vendor_restaurant',
  isVendor: true,
  steps: [
    { key: 'kind', label: 'Restaurant or home kitchen', done: true },
    { key: 'profile', label: 'Name, contact and payout', done: false },
    { key: 'device', label: 'Your Android phone', done: false },
    { key: 'cuisines', label: 'What you cook', done: false },
    { key: 'pin', label: 'Where you are', done: false },
    { key: 'hours', label: 'When you are open', done: false },
    { key: 'documents', label: 'Your documents', done: false },
    { key: 'agreement', label: 'The partner agreement', done: false },
    { key: 'submit', label: 'Send it to us', done: false },
  ],
  stage: 1,
  stageLabel: 'Name, contact and payout',
  percent: 11,
  profile: null,
  location: null,
  hours: { openDays: 0, hours: 0, shortestDayHours: 0, minDays: 5, minHoursPerDay: 4, meetsFloor: false, line: 'Tell us when you are open.' },
  requirements: null,
  draft: null,
  application: null,
  submission: null,
  agreementVersion: '2026-12',
  minApi: 26,
  line: 'Next: name, contact and payout',
};

describe('GET /onboarding/state', () => {
  it('answers where the applicant is, in one read', async () => {
    const app = buildApp({ uid: 'vend-1', role: 'vendor', script: [{ match: /rpc\/onboarding_state/, body: STEP_STATE }] });
    const response = await call(app, '/onboarding/state');
    expect(response.status).toBe(200);
    const payload = (await response.json()) as typeof STEP_STATE;
    expect(payload.stage).toBe(1);
    expect(payload.stageLabel).toBe('Name, contact and payout');
    expect(payload.steps).toHaveLength(9);
    expect(payload.minApi).toBe(26);
    // A screen re-reads this after every save; five seconds absorbs the double tap.
    expect(response.headers.get('cache-control')).toContain('private');
  });

  it('is not reachable without a session', async () => {
    const app = buildApp({ uid: 'vend-1', role: null, script: [] });
    // With no role the router still authenticates; the handler's own SQL raises 42501.
    const response = await call(app, '/onboarding/state');
    expect([401, 403, 500]).toContain(response.status);
  });
});

describe('PUT /onboarding/profile', () => {
  it('saves the checklist and says where the money goes', async () => {
    const app = buildApp({
      uid: 'vend-1',
      role: 'vendor',
      script: [
        {
          match: /rpc\/save_onboarding_profile/,
          body: {
            kind: 'vendor_restaurant',
            phone: '+8801712345678',
            payoutMethod: 'bkash',
            cuisines: 2,
            line: 'Saved. Undal pays by bKash every Friday; the cash-out charge is on us.',
          },
        },
      ],
    });

    const response = await call(app, '/onboarding/profile', {
      method: 'PUT',
      body: {
        kind: 'vendor_restaurant',
        displayName: 'The Burger Junction',
        phone: '01712-345678',
        cuisines: ['fast-burger', 'fast-fries'],
        payoutMethod: 'bkash',
        payoutName: 'Karim Ahmed',
        payoutNumber: '01712345678',
      },
    });
    expect(response.status).toBe(200);
    const payload = (await response.json()) as { phone: string; line: string };
    expect(payload.phone).toBe('+8801712345678');
    expect(payload.line).toContain('cash-out charge is on us');
  });

  it('refuses a kind the platform does not onboard before any round trip', async () => {
    const app = buildApp({ uid: 'vend-1', role: 'vendor', script: [] });
    const response = await call(app, '/onboarding/profile', {
      method: 'PUT',
      body: { kind: 'rider_tuktuk', phone: '01712345678' },
    });
    expect(response.status).toBe(400);
    expect(requests.filter((entry) => /rpc\//.test(entry.url))).toHaveLength(0);
  });
});

describe('PUT /onboarding/device', () => {
  it('passes the platform’s Android-only rule through as the partner’s sentence', async () => {
    const app = buildApp({
      uid: 'vend-1',
      role: 'vendor',
      script: [
        {
          match: /rpc\/save_onboarding_device/,
          status: 400,
          body: {
            code: '22023',
            message: 'Undal for partners is Android only. Customers can order from the website.',
          },
        },
      ],
    });

    const response = await call(app, '/onboarding/device', {
      method: 'PUT',
      body: { platform: 'ios', os: 18, hasFrontCamera: true },
    });
    expect(response.status).toBe(400);
    expect(await response.text()).toContain('Android only');
  });
});

describe('PUT /onboarding/hours', () => {
  it('saves the week and answers with the floor it clears', async () => {
    const app = buildApp({
      uid: 'vend-1',
      role: 'vendor',
      script: [
        {
          match: /rpc\/save_onboarding_hours/,
          body: {
            openDays: 6,
            hours: 72,
            shortestDayHours: 10,
            minDays: 5,
            minHoursPerDay: 4,
            meetsFloor: true,
            line: 'Open 6 days, 72 hours a week. That clears the floor.',
          },
        },
      ],
    });

    const response = await call(app, '/onboarding/hours', {
      method: 'PUT',
      body: {
        kind: 'vendor_restaurant',
        days: [
          { weekday: 0, opensAt: '10:00', closesAt: '22:00' },
          { weekday: 1, opensAt: '10:00', closesAt: '22:00' },
          { weekday: 2, opensAt: '00:00', closesAt: '00:00', closed: true },
        ],
      },
    });
    expect(response.status).toBe(200);
    expect(((await response.json()) as { meetsFloor: boolean }).meetsFloor).toBe(true);
  });

  it('refuses a weekday outside the week and a time that is not HH:MM', async () => {
    const app = buildApp({ uid: 'vend-1', role: 'vendor', script: [] });
    for (const body of [
      { kind: 'vendor_restaurant', days: [{ weekday: 9, opensAt: '10:00', closesAt: '22:00' }] },
      { kind: 'vendor_restaurant', days: [{ weekday: 1, opensAt: '10am', closesAt: '22:00' }] },
      { kind: 'vendor_restaurant', days: [] },
    ]) {
      expect((await call(app, '/onboarding/hours', { method: 'PUT', body })).status).toBe(400);
    }
  });
});

describe('GET /onboarding/pin', () => {
  it('answers what a pin means, and never caches where a kitchen is', async () => {
    const app = buildApp({
      uid: 'vend-1',
      role: 'vendor',
      script: [
        {
          match: /rpc\/resolve_pin/,
          body: {
            lat: 24.8949,
            lng: 91.8687,
            zoneId: '11111111-1111-4111-8111-111111111111',
            zoneName: 'Sylhet city',
            delivers: true,
            nearestStoreKm: 1.2,
            nearestStoreName: 'Burger Junction',
            line: 'Sylhet city. The nearest kitchen is 1.2 km away.',
          },
        },
      ],
    });

    const response = await call(app, '/onboarding/pin?lat=24.8949&lng=91.8687');
    expect(response.status).toBe(200);
    const payload = (await response.json()) as { delivers: boolean; line: string };
    expect(payload.delivers).toBe(true);
    expect(payload.line).toContain('1.2 km');
    expect(response.headers.get('cache-control')).toContain('no-store');
  });

  it('needs both coordinates', async () => {
    const app = buildApp({ uid: 'vend-1', role: 'vendor', script: [] });
    expect((await call(app, '/onboarding/pin?lat=24.9')).status).toBe(400);
  });
});

describe('PUT /onboarding/pin', () => {
  it('refuses a pin outside every zone, in the map’s own words', async () => {
    const app = buildApp({
      uid: 'vend-1',
      role: 'vendor',
      script: [
        {
          match: /rpc\/set_onboarding_pin/,
          status: 400,
          body: {
            code: '22023',
            message: 'Undal does not deliver here yet. Move the pin, or apply and we will call you when it opens.',
          },
        },
      ],
    });

    const response = await call(app, '/onboarding/pin', {
      method: 'PUT',
      body: { lat: 23.8, lng: 90.4, address: 'Somewhere else' },
    });
    expect(response.status).toBe(400);
    expect(await response.text()).toContain('does not deliver here yet');
  });
});

describe('PUT /onboarding/agreement', () => {
  it('records the version the partner accepted', async () => {
    const app = buildApp({
      uid: 'vend-1',
      role: 'vendor',
      script: [{ match: /rpc\/accept_onboarding_agreement/, body: { version: '2026-12', accepted: true } }],
    });
    const response = await call(app, '/onboarding/agreement', {
      method: 'PUT',
      body: { version: '2026-12' },
    });
    expect(response.status).toBe(200);
    expect(((await response.json()) as { accepted: boolean }).accepted).toBe(true);
  });

  it('refuses a version that is not the current one', async () => {
    const app = buildApp({
      uid: 'vend-1',
      role: 'vendor',
      script: [
        {
          match: /rpc\/accept_onboarding_agreement/,
          status: 400,
          body: { code: '22023', message: 'the agreement has changed; read the current one' },
        },
      ],
    });
    const response = await call(app, '/onboarding/agreement', {
      method: 'PUT',
      body: { version: '2024-01' },
    });
    expect(response.status).toBe(400);
  });
});

describe('POST /onboarding/flow/submit', () => {
  it('sends the whole file and returns the intake sentence', async () => {
    const app = buildApp({
      uid: 'vend-1',
      role: 'vendor',
      script: [
        {
          match: /rpc\/submit_onboarding/,
          body: {
            submissionId: '22222222-2222-4222-8222-222222222222',
            kind: 'vendor_restaurant',
            status: 'pending',
            documents: 7,
            line: 'Sent. A restaurant is usually decided within two working days; we will call the number you gave.',
          },
        },
      ],
    });
    const response = await call(app, '/onboarding/flow/submit', { method: 'POST' });
    expect(response.status).toBe(200);
    expect(((await response.json()) as { documents: number }).documents).toBe(7);
  });

  it('refuses with the first unfinished step, not a list of them', async () => {
    const app = buildApp({
      uid: 'vend-1',
      role: 'vendor',
      script: [
        {
          match: /rpc\/submit_onboarding/,
          status: 400,
          body: { code: '22023', message: 'Still to do: when you are open.' },
        },
      ],
    });
    const response = await call(app, '/onboarding/flow/submit', { method: 'POST' });
    expect(response.status).toBe(400);
    expect(await response.text()).toContain('Still to do: when you are open.');
  });
});

describe('POST /onboarding/store', () => {
  it('creates a pending storefront for a vendor', async () => {
    const app = buildApp({
      uid: 'vend-1',
      role: 'vendor',
      script: [
        {
          match: /rpc\/open_store_from_onboarding/,
          body: {
            storeId: '33333333-3333-4333-8333-333333333333',
            status: 'pending',
            line: 'Your storefront is created and waiting for a catalog check.',
          },
        },
      ],
    });
    const response = await call(app, '/onboarding/store', { method: 'POST' });
    expect(response.status).toBe(201);
  });

  it('is not reachable by a customer', async () => {
    const app = buildApp({ uid: 'cust-1', role: 'customer', script: [] });
    expect((await call(app, '/onboarding/store', { method: 'POST' })).status).toBe(403);
  });
});

describe('GET /me/cash/gate', () => {
  it('answers the rider’s lock screen with the amount and the number', async () => {
    const app = buildApp({
      uid: 'rider-1',
      role: 'rider',
      script: [
        {
          match: /rpc\/cash_gate/,
          body: {
            blocked: true,
            cashPoisha: 185000,
            owedPoisha: 185000,
            shortfallPoisha: 0,
            lockedShifts: 2,
            oldestDays: 1,
            depositNumber: '01712345678',
            depositMethod: 'bkash',
            cashOutChargeOnUsPoisha: 0,
            line: 'Send ৳1850 to 01712345678 as Send Money before your next shift. Undal pays the cash-out charge.',
          },
        },
      ],
    });

    const response = await call(app, '/me/cash/gate');
    expect(response.status).toBe(200);
    const payload = (await response.json()) as { blocked: boolean; depositNumber: string };
    expect(payload.blocked).toBe(true);
    expect(payload.depositNumber).toBe('01712345678');
  });

  it('is not reachable by a customer', async () => {
    const app = buildApp({ uid: 'cust-1', role: 'customer', script: [] });
    expect((await call(app, '/me/cash/gate')).status).toBe(403);
  });
});

describe('GET /onboarding/cuisines', () => {
  it('offers the leaf catalogue, and says when the deployment is short of a hundred', async () => {
    const app = buildApp({
      uid: 'vend-1',
      role: 'vendor',
      script: [
        {
          match: /rpc\/cuisine_catalogue/,
          body: [
            { slug: 'fast-burger', label: 'Burger', labelBn: 'বার্গার', section: 'fast-food', sectionLabel: 'Fast food', sort: 10 },
            { slug: 'biryani-kacchi', label: 'Kacchi biryani', labelBn: 'কাচ্চি', section: 'biryani', sectionLabel: 'Biryani', sort: 10 },
          ],
        },
        { match: /rpc\/cuisine_count/, body: 196 },
      ],
    });

    const response = await call(app, '/onboarding/cuisines');
    expect(response.status).toBe(200);
    const payload = (await response.json()) as { count: number; complete: boolean; items: unknown[] };
    expect(payload.count).toBe(196);
    expect(payload.complete).toBe(true);
    expect(payload.items).toHaveLength(2);
    // The catalogue changes when a migration runs, not when a vendor types.
    expect(response.headers.get('cache-control')).toContain('max-age=60');
  });

  it('searches in English and Bengali through the server, not an index in the app', async () => {
    const app = buildApp({
      uid: 'vend-1',
      role: 'vendor',
      script: [
        { match: /rpc\/cuisine_catalogue/, body: [] },
        { match: /rpc\/cuisine_count/, body: 196 },
      ],
    });
    const response = await call(app, '/onboarding/cuisines?q=%E0%A6%AC%E0%A6%BE%E0%A6%B0%E0%A7%8D%E0%A6%97%E0%A6%BE%E0%A6%B0');
    expect(response.status).toBe(200);
    const payload = (await response.json()) as { line: string };
    expect(payload.line).toContain('বার্গার');
    expect(payload.line).toBe('0 cuisines match “বার্গার”.');
  });

  it('refuses a “search” that is really a body of text', async () => {
    const app = buildApp({ uid: 'vend-1', role: 'vendor', script: [] });
    const long = 'x'.repeat(61);
    expect((await call(app, `/onboarding/cuisines?q=${long}`)).status).toBe(400);
  });
});
