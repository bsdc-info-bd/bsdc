import { describe, it, expect } from 'vitest';
import { ALLOWED_ORDER_TRANSITIONS } from '@undal/shared-types';
import { buildDataOnlyAlarmPayload } from '../../workers/04-notifications-api/src/index';
import { buildUndalInvoicePdfBytes } from '../../workers/10-hybrid-api/src/pdf-builder';

describe('Undal Worker Contracts: FCM v1 Data-Only, PDF < 1MB & Order FSM', () => {
  it('FCM v1 alarm payload strictly omits notification block and enforces HIGH priority', () => {
    const payload = buildDataOnlyAlarmPayload('fcm-device-token-123', {
      event_type: 'INCOMING_ORDER_ALARM',
      order_code: 'UND-2026-0001'
    });
    expect(payload.message.android.priority).toBe('HIGH');
    expect(payload.message.data.event_type).toBe('INCOMING_ORDER_ALARM');
    expect('notification' in payload.message).toBe(false);
  });

  it('Weekly invoice PDF synthesizer outputs valid PDF 1.4 strictly under 1 MB', () => {
    const pdfBytes = buildUndalInvoicePdfBytes({
      settlementPeriodKey: '2026-W49-RIDER',
      recipientType: 'RIDER',
      recipientName: 'Verified Rider',
      recipientId: 'rider-001',
      grossPaisa: 125000,
      commissionPaisa: 0,
      taxPaisa: 0,
      bonusPaisa: 3750,
      promoDeductionPaisa: 0,
      penaltyPaisa: 0,
      netPayoutPaisa: 128750,
      generatedIso: '2026-12-04T00:00:00.000Z'
    });
    const text = new TextDecoder().decode(pdfBytes);
    expect(text.startsWith('%PDF-1.4')).toBe(true);
    expect(text.includes('%%EOF')).toBe(true);
    expect(text.includes('2026-W49-RIDER')).toBe(true);
    expect(pdfBytes.byteLength).toBeLessThan(1_000_000);
  });

  it('Order FSM enforces valid transitions and blocks mutations from terminal states', () => {
    expect(ALLOWED_ORDER_TRANSITIONS.PENDING).toContain('ACCEPTED');
    expect(ALLOWED_ORDER_TRANSITIONS.RIDER_ASSIGNED).toContain('PICKED_UP');
    expect(ALLOWED_ORDER_TRANSITIONS.DELIVERED).toHaveLength(0);
    expect(ALLOWED_ORDER_TRANSITIONS.CANCELLED).toHaveLength(0);
  });
});
