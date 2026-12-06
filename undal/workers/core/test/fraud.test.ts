import { describe, expect, it } from 'vitest';
import { buildApp, call, requests } from './vendor-harness.js';

/**
 * The fraud queue over HTTP — R44h, `0200`.
 *
 * `prove-fraud.sql` pins the SQL; this pins the seam. The assertions worth reading:
 *
 *   * the queue is ordered by severity and carries each finding's **age**, because a queue whose
 *     rows do not say how long they have waited is a queue nobody triages;
 *   * a decision needs a note in **both** directions, and the refusal is the operator's sentence;
 *   * the sweep is a **cron's** route, and a caller without the secret is refused;
 *   * the history call reports how many times the same shape was **dismissed**, which is the
 *     cheapest signal that a detector is wrong;
 *   * a customer cannot reach any of it.
 */

const FINDING = '99999999-9999-4999-8999-999999999999';

function row(overrides: Record<string, unknown> = {}) {
  return {
    finding_id: FINDING,
    kind: 'cod_shortfall',
    subject: 'rider-9',
    severity: 'urgent',
    summary: '৳1,850 of cash collected over 4 shift(s), three days after closing, with no remittance approved.',
    evidence: { riderUid: 'rider-9', shifts: 4, collectedPoisha: 185000 },
    age_hours: 30,
    detected_at: '2026-12-03T06:00:00.000Z',
    ...overrides,
  };
}

describe('GET /admin/fraud', () => {
  it('returns the queue with the headline an operator needs', async () => {
    const app = buildApp({
      uid: 'staff-1',
      role: 'admin',
      script: [
        {
          method: 'POST',
          match: /rpc\/fraud_queue/,
          body: [
            row(),
            row({
              finding_id: '99999999-9999-4999-8999-999999999998',
              kind: 'shared_device',
              subject: 'device-abc',
              severity: 'watch',
              summary: '5 accounts on one device, ৳500 of invitee credit promised.',
              age_hours: 240,
            }),
          ],
        },
      ],
    });

    const response = await call(app, '/admin/fraud');
    expect(response.status).toBe(200);
    const payload = (await response.json()) as {
      count: number;
      urgent: number;
      oldestHours: number;
      line: string;
      findings: Array<{ kind: string; ageHours: number; evidence: Record<string, unknown> }>;
    };
    expect(payload.count).toBe(2);
    expect(payload.urgent).toBe(1);
    expect(payload.oldestHours).toBe(240);
    expect(payload.line).toContain('need a decision today');
    expect(payload.line).toContain('10 days');
    expect(payload.findings[0]!.evidence['collectedPoisha']).toBe(185000);
    // The queue names customers and riders; it may not be cached by anything shared.
    expect(response.headers.get('cache-control')).toContain('no-store');
  });

  it('narrows an unexpected severity to watch, so it never jumps the queue', async () => {
    const app = buildApp({
      uid: 'staff-1',
      role: 'admin',
      script: [
        { method: 'POST', match: /rpc\/fraud_queue/, body: [row({ severity: 'catastrophic' })] },
      ],
    });

    const payload = (await (await call(app, '/admin/fraud')).json()) as {
      findings: Array<{ severity: string }>;
    };
    expect(payload.findings[0]!.severity).toBe('watch');
  });

  it('says nothing has been flagged, because that is the normal answer', async () => {
    const app = buildApp({ uid: 'staff-1', role: 'admin', script: [] });
    const payload = (await (await call(app, '/admin/fraud')).json()) as { count: number; line: string };
    expect(payload.count).toBe(0);
    expect(payload.line).toContain('normal answer');
  });

  it('is not reachable by a customer', async () => {
    const app = buildApp({ uid: 'cust-1', role: 'customer', script: [] });
    expect((await call(app, '/admin/fraud')).status).toBe(403);
  });
});

describe('POST /admin/fraud/sweep', () => {
  it('refuses a caller without the internal secret', async () => {
    const app = buildApp({ uid: 'staff-1', role: 'admin', script: [] });
    const response = await call(app, '/admin/fraud/sweep', { method: 'POST' });
    expect(response.status).toBe(403);
  });

  it('reports which detector fired, not only a total', async () => {
    const app = buildApp({
      uid: 'staff-1',
      role: 'admin',
      script: [
        {
          method: 'POST',
          match: /rpc\/run_fraud_sweep/,
          body: {
            sharedDevice: 2,
            sharedAddress: 1,
            voucherFarming: 0,
            codShortfall: 3,
            penaltyCluster: 1,
            searchScraping: 0,
            total: 7,
          },
        },
      ],
    });

    const response = await call(app, '/admin/fraud/sweep', {
      method: 'POST',
      headers: { 'X-Internal-Secret': 'secret' },
    });
    expect(response.status).toBe(200);
    const payload = (await response.json()) as {
      total: number;
      codShortfall: number;
      sharedDevice: number;
    };
    expect(payload.total).toBe(7);
    expect(payload.codShortfall).toBe(3);
    expect(payload.sharedDevice).toBe(2);
  });
});

describe('POST /admin/fraud/:id/decide', () => {
  it('actions a finding with the operator’s note', async () => {
    const app = buildApp({
      uid: 'staff-1',
      role: 'admin',
      script: [
        {
          method: 'POST',
          match: /rpc\/decide_finding/,
          body: { findingId: FINDING, status: 'actioned', line: 'Actioned: shift locked, rider called.' },
        },
      ],
    });

    const response = await call(app, `/admin/fraud/${FINDING}/decide`, {
      method: 'POST',
      body: { actioned: true, note: 'shift locked, rider called.' },
    });
    expect(response.status).toBe(200);
    expect(((await response.json()) as { status: string }).status).toBe('actioned');

    const sent = requests.find((entry) => /decide_finding/.test(entry.url));
    expect((sent?.body as { p_actioned: boolean }).p_actioned).toBe(true);
  });

  it('refuses a note shorter than eight characters before the round trip, in both directions', async () => {
    const app = buildApp({ uid: 'staff-1', role: 'admin', script: [] });
    for (const actioned of [true, false]) {
      const response = await call(app, `/admin/fraud/${FINDING}/decide`, {
        method: 'POST',
        body: { actioned, note: 'fine' },
      });
      expect(response.status).toBe(400);
    }
    expect(requests.filter((entry) => /rpc\//.test(entry.url))).toHaveLength(0);
  });

  it('passes the SQL’s “already decided” refusal through as a conflict', async () => {
    const app = buildApp({
      uid: 'staff-1',
      role: 'admin',
      script: [
        {
          method: 'POST',
          match: /rpc\/decide_finding/,
          status: 400,
          body: { code: '23505', message: 'this finding is already actioned' },
        },
      ],
    });

    const response = await call(app, `/admin/fraud/${FINDING}/decide`, {
      method: 'POST',
      body: { actioned: false, note: 'someone else handled it' },
    });
    expect(response.status).toBe(409);
    expect(await response.text()).toContain('already actioned');
  });
});

describe('GET /admin/fraud/history', () => {
  it('reports the dismissals, because a shape dismissed every time is a wrong detector', async () => {
    const app = buildApp({
      uid: 'staff-1',
      role: 'admin',
      script: [
        {
          method: 'POST',
          match: /rpc\/fraud_history/,
          body: {
            subject: 'device-abc',
            findings: [
              {
                id: FINDING,
                kind: 'shared_device',
                severity: 'watch',
                status: 'dismissed',
                summary: '5 accounts on one device.',
                detectedAt: '2026-11-20T06:00:00.000Z',
                decidedAt: '2026-11-21T06:00:00.000Z',
                decidedBy: 'staff-1',
                decision: 'a family sharing a phone',
              },
            ],
            count: 1,
            dismissed: 1,
            actioned: 0,
            line: '1 finding(s), every one dismissed. The detector may be wrong here.',
          },
        },
      ],
    });

    const response = await call(app, '/admin/fraud/history?subject=device-abc');
    expect(response.status).toBe(200);
    const payload = (await response.json()) as {
      count: number;
      dismissed: number;
      line: string;
      findings: Array<{ decision: string }>;
    };
    expect(payload.dismissed).toBe(1);
    expect(payload.line).toContain('may be wrong');
    expect(payload.findings[0]!.decision).toContain('family');
  });

  it('needs a subject, and says so without a round trip', async () => {
    const app = buildApp({ uid: 'staff-1', role: 'admin', script: [] });
    const response = await call(app, '/admin/fraud/history');
    expect(response.status).toBe(400);
    expect(requests.filter((entry) => /rpc\//.test(entry.url))).toHaveLength(0);
  });

  it('is not reachable by a customer', async () => {
    const app = buildApp({ uid: 'cust-1', role: 'customer', script: [] });
    expect((await call(app, '/admin/fraud/history?subject=rider-9')).status).toBe(403);
  });
});
