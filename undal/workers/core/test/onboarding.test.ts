import { describe, expect, it } from 'vitest';
import { buildApp, call, requests } from './vendor-harness.js';

/**
 * Onboarding over HTTP — R44f, `0198`.
 *
 * `prove-onboarding.sql` pins the SQL; this pins the seam, and the assertions that matter are
 * these:
 *
 *   * a draft is saved **with only the fields uploaded so far** and comes back with the next
 *     step, because an interrupted form is the normal case;
 *   * the refusal after a missing document is the **form's sentence** — "we still need your tax
 *     token" — rather than a 500 or a list of column names;
 *   * a rejection without a reason is refused **before the round trip**, with the same sentence
 *     the SQL would raise;
 *   * the queue reports its own age, so a Friday backlog is a number;
 *   * no route accepts a uid: every body is about the caller's own application.
 */

const APPLICATION = '88888888-8888-4888-8888-888888888888';

const MOTORBIKE = {
  kind: 'rider_motorbike',
  label: 'Motorbike rider',
  required: [
    'identityDocUrl',
    'drivingLicenseUrl',
    'vehicleRegistrationUrl',
    'taxTokenUrl',
  ],
  optional: ['bicyclePhotoUrl'],
  note: 'A motorbike needs your licence, the bike’s registration and its tax token.',
};

function failure(message: string, code = '22023') {
  return {
    method: 'POST' as const,
    match: /rpc\//,
    status: 400,
    body: { code, message, details: null, hint: null },
  };
}

describe('GET /onboarding', () => {
  it('returns the next step, spelled out', async () => {
    const app = buildApp({
      uid: 'rider-1',
      role: 'rider',
      script: [
        {
          method: 'POST',
          match: /rpc\/my_onboarding/,
          body: {
            role: 'rider',
            canStart: false,
            canOnboard: false,
            line: 'Next: your tax token',
            application: {
              id: APPLICATION,
              vehicle: 'motorbike',
              area: 'Zindabazar',
              radiusKm: 8,
              hoursPerWeek: 20,
              status: 'draft',
              reason: '',
            },
            draft: {
              kind: 'rider_motorbike',
              next: { field: 'taxTokenUrl', missing: 1, label: 'the tax token' },
              have: 3,
              updatedAt: '2026-12-04T10:00:00.000Z',
            },
            requirements: MOTORBIKE,
            submission: null,
          },
        },
      ],
    });

    const response = await call(app, '/onboarding');
    expect(response.status).toBe(200);
    const payload = (await response.json()) as {
      line: string;
      draft: { next: { label: string } };
      canOnboard: boolean;
    };
    expect(payload.line).toContain('tax token');
    expect(payload.draft.next.label).toBe('the tax token');
    expect(payload.canOnboard).toBe(false);
  });

  it('is a state and not a 404 for an account that has not started', async () => {
    const app = buildApp({
      uid: 'new-1',
      role: 'customer',
      script: [
        {
          method: 'POST',
          match: /rpc\/my_onboarding/,
          body: {
            role: 'customer',
            canStart: true,
            canOnboard: false,
            line: 'Tell us how you will ride, and we will ask for the documents.',
            application: null,
            draft: null,
            requirements: null,
            submission: null,
          },
        },
      ],
    });

    const response = await call(app, '/onboarding');
    expect(response.status).toBe(200);
    expect(((await response.json()) as { canStart: boolean }).canStart).toBe(true);
  });
});

describe('GET /onboarding/requirements', () => {
  it('returns the fields in the order they are asked, with labels', async () => {
    const app = buildApp({
      uid: 'rider-1',
      role: 'rider',
      script: [{ method: 'POST', match: /rpc\/kyc_requirements/, body: MOTORBIKE }],
    });

    const response = await call(app, '/onboarding/requirements?kind=rider_motorbike');
    expect(response.status).toBe(200);
    const payload = (await response.json()) as {
      fields: Array<{ field: string; label: string; required: boolean }>;
    };
    expect(payload.fields[0]!.field).toBe('identityDocUrl');
    expect(payload.fields[0]!.label).toBe('your national ID');
    expect(payload.fields[0]!.required).toBe(true);
    // The optional one is last and marked, so a form can render it as an extra.
    expect(payload.fields.at(-1)!.required).toBe(false);
  });

  it('refuses a kind it does not have requirements for, without a round trip', async () => {
    const app = buildApp({ uid: 'rider-1', role: 'rider', script: [] });
    const response = await call(app, '/onboarding/requirements?kind=rider_tuktuk');
    expect(response.status).toBe(400);
    expect(requests.filter((entry) => /rpc\//.test(entry.url))).toHaveLength(0);
  });
});

describe('PUT /onboarding/draft', () => {
  it('saves a partial form and returns the next step', async () => {
    const app = buildApp({
      uid: 'rider-1',
      role: 'rider',
      script: [
        {
          method: 'POST',
          match: /rpc\/save_kyc_draft/,
          body: {
            kind: 'rider_motorbike',
            saved: true,
            have: 1,
            next: { field: 'drivingLicenseUrl', missing: 3, label: 'your driving licence' },
          },
        },
      ],
    });

    const response = await call(app, '/onboarding/draft', {
      method: 'PUT',
      body: {
        kind: 'rider_motorbike',
        documents: { identityDocUrl: 'https://res.cloudinary.com/undal/nid.jpg' },
        note: '',
        vehicle: 'motorbike',
      },
    });
    expect(response.status).toBe(200);
    const payload = (await response.json()) as {
      have: number;
      next: { label: string; missing: number };
    };
    expect(payload.have).toBe(1);
    expect(payload.next.label).toBe('your driving licence');
    expect(payload.next.missing).toBe(3);

    const sent = requests.find((entry) => /save_kyc_draft/.test(entry.url));
    const sentBody = sent?.body as { p_documents: Record<string, string> };
    // Only the field that was uploaded travels; empty strings are dropped here rather than
    // stored as "a document whose URL is nothing".
    expect(Object.keys(sentBody.p_documents)).toEqual(['identityDocUrl']);
  });

  it('drops blank document fields instead of saving them', async () => {
    const app = buildApp({
      uid: 'rider-1',
      role: 'rider',
      script: [
        {
          method: 'POST',
          match: /rpc\/save_kyc_draft/,
          body: { kind: 'rider_bicycle', saved: true, have: 0, next: null },
        },
      ],
    });

    await call(app, '/onboarding/draft', {
      method: 'PUT',
      body: {
        kind: 'rider_bicycle',
        documents: { identityDocUrl: '  ', bicyclePhotoUrl: 'https://x/bike.jpg' },
      },
    });

    const sent = requests.find((entry) => /save_kyc_draft/.test(entry.url));
    const sentBody = sent?.body as { p_documents: Record<string, string> };
    expect(sentBody.p_documents).toEqual({ bicyclePhotoUrl: 'https://x/bike.jpg' });
  });
});

describe('POST /onboarding/submit', () => {
  it('says the review sentence the applicant reads', async () => {
    const app = buildApp({
      uid: 'rider-1',
      role: 'rider',
      script: [
        {
          method: 'POST',
          match: /rpc\/submit_kyc_application/,
          body: {
            submissionId: 'sub-1',
            kind: 'rider_motorbike',
            status: 'pending',
            documents: 4,
            line: 'Sent for review. Most applications are decided within two working days.',
          },
        },
      ],
    });

    const response = await call(app, '/onboarding/submit', { method: 'POST' });
    expect(response.status).toBe(201);
    const payload = (await response.json()) as { documents: number; line: string };
    expect(payload.documents).toBe(4);
    expect(payload.line).toContain('two working days');
  });

  it('passes the missing-document refusal through as the form’s sentence', async () => {
    const app = buildApp({
      uid: 'rider-1',
      role: 'rider',
      script: [failure('we still need the tax token', '22023')],
    });

    const response = await call(app, '/onboarding/submit', { method: 'POST' });
    expect(response.status).toBe(400);
    expect(await response.text()).toContain('we still need the tax token');
  });
});

describe('PUT /onboarding/rider', () => {
  it('saves the vehicle, area, radius and hours', async () => {
    const app = buildApp({
      uid: 'rider-1',
      role: 'rider',
      script: [
        {
          method: 'POST',
          match: /rpc\/save_rider_application/,
          body: {
            applicationId: APPLICATION,
            status: 'draft',
            kind: 'rider_motorbike',
            line: 'Saved. Next: your documents.',
          },
        },
      ],
    });

    const response = await call(app, '/onboarding/rider', {
      method: 'PUT',
      body: { vehicle: 'motorbike', area: 'Zindabazar', radiusKm: 8, hoursPerWeek: 20 },
    });
    expect(response.status).toBe(200);
    expect(((await response.json()) as { kind: string }).kind).toBe('rider_motorbike');
  });

  it('refuses a radius over sixty kilometres before any round trip', async () => {
    const app = buildApp({ uid: 'rider-1', role: 'rider', script: [] });
    const response = await call(app, '/onboarding/rider', {
      method: 'PUT',
      body: { vehicle: 'motorbike', radiusKm: 90 },
    });
    expect(response.status).toBe(400);
    expect(requests.filter((entry) => /rpc\//.test(entry.url))).toHaveLength(0);
  });
});

describe('POST /admin/applications/:id/decide', () => {
  it('approves, and returns the sentence the rider sees', async () => {
    const app = buildApp({
      uid: 'staff-1',
      role: 'admin',
      script: [
        {
          method: 'POST',
          match: /rpc\/decide_rider_application/,
          body: {
            applicationId: APPLICATION,
            approved: true,
            status: 'approved',
            line: 'Approved. Finish onboarding to start taking orders.',
          },
        },
      ],
    });

    const response = await call(app, `/admin/applications/${APPLICATION}/decide`, {
      method: 'POST',
      body: { approve: true },
    });
    expect(response.status).toBe(200);
    expect(((await response.json()) as { line: string }).line).toContain('Finish onboarding');
  });

  it('refuses a rejection with no reason, before the round trip', async () => {
    const app = buildApp({ uid: 'staff-1', role: 'admin', script: [] });
    const response = await call(app, `/admin/applications/${APPLICATION}/decide`, {
      method: 'POST',
      body: { approve: false, reason: 'no' },
    });
    expect(response.status).toBe(400);
    expect(await response.text()).toContain('a reason the rider can act on');
    expect(requests.filter((entry) => /rpc\//.test(entry.url))).toHaveLength(0);
  });

  it('is not reachable by a customer', async () => {
    const app = buildApp({ uid: 'cust-1', role: 'customer', script: [] });
    const response = await call(app, `/admin/applications/${APPLICATION}/decide`, {
      method: 'POST',
      body: { approve: true },
    });
    expect(response.status).toBe(403);
  });
});

describe('GET /admin/kyc/queue', () => {
  it('reports how many have waited more than two days', async () => {
    const app = buildApp({
      uid: 'staff-1',
      role: 'admin',
      script: [
        {
          method: 'POST',
          match: /rpc\/kyc_queue/,
          body: [
            {
              submission_id: 's1',
              uid: 'rider-1',
              kind: 'rider_motorbike',
              status: 'pending',
              documents: 4,
              vehicle: 'motorbike',
              application_id: APPLICATION,
              days_waiting: 11,
              slow: true,
              submitted_at: '2026-11-23T09:00:00.000Z',
            },
            {
              submission_id: 's2',
              uid: 'vend-1',
              kind: 'vendor_restaurant',
              status: 'pending',
              documents: 4,
              vehicle: null,
              application_id: null,
              days_waiting: 0,
              slow: false,
              submitted_at: '2026-12-04T08:00:00.000Z',
            },
          ],
        },
      ],
    });

    const response = await call(app, '/admin/kyc/queue');
    expect(response.status).toBe(200);
    const payload = (await response.json()) as {
      count: number;
      slow: number;
      oldestDays: number;
      line: string;
      rows: Array<{ daysWaiting: number; applicationId: string | null }>;
    };
    expect(payload.count).toBe(2);
    expect(payload.slow).toBe(1);
    expect(payload.oldestDays).toBe(11);
    expect(payload.line).toContain('more than two days');
    expect(payload.rows[0]!.applicationId).toBe(APPLICATION);
  });

  it('says nothing is waiting rather than nothing at all', async () => {
    const app = buildApp({ uid: 'staff-1', role: 'admin', script: [] });
    const response = await call(app, '/admin/kyc/queue');
    const payload = (await response.json()) as { count: number; line: string };
    expect(payload.count).toBe(0);
    expect(payload.line).toContain('Nothing is waiting');
  });
});

describe('POST /onboarding/onboard', () => {
  it('refuses an application that has not been approved, in the SQL’s words', async () => {
    const app = buildApp({
      uid: 'rider-1',
      role: 'rider',
      script: [failure('this application has not been approved yet', 'P0001')],
    });

    const response = await call(app, '/onboarding/onboard', {
      method: 'POST',
      body: { applicationId: APPLICATION },
    });
    // P0001 is a conflict, not a bad request: the state is wrong, the input was fine.
    expect(response.status).toBe(409);
    expect(await response.text()).toContain('not been approved');
  });
});
