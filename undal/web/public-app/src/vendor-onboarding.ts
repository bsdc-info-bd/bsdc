/**
 * Vendor Multi-Step Onboarding Validator (Track A: Restaurant | Track B: Home Kitchen)
 * Enforces >= 4 hours/day, >= 5 days/week operating schedule and required KYC proofs.
 */
import { API_ENDPOINTS } from './api';

export interface DaySchedule {
  dayOfWeek: number;
  openTime: string; // HH:MM
  closeTime: string; // HH:MM
  isClosed: boolean;
}

export function validateOperatingSchedule(days: DaySchedule[]): { valid: boolean; error?: string } {
  let activeDays = 0;
  for (const d of days) {
    if (d.isClosed) continue;
    const [oh = 0, om = 0] = d.openTime.split(':').map(Number);
    const [ch = 0, cm = 0] = d.closeTime.split(':').map(Number);
    const diffMinutes = ch * 60 + cm - (oh * 60 + om);
    if (diffMinutes < 240) {
      return { valid: false, error: 'Each open day must have at least 4 operating hours.' };
    }
    activeDays += 1;
  }
  if (activeDays < 5) {
    return { valid: false, error: 'Partners must operate at least 5 days per week.' };
  }
  return { valid: true };
}

export const REQUIRED_KYC_BY_TRACK = {
  RESTAURANT: ['TRADE_LICENSE', 'NID_OR_PASSPORT', 'TIN_CERT', 'BIN_CERT', 'PAYOUT_PROOF'],
  HOME_KITCHEN: ['NID_OR_PASSPORT', 'UTILITY_BILL', 'PAYOUT_PROOF']
} as const;

export async function submitVendorOnboarding(
  payload: Record<string, unknown>,
  idToken: string
): Promise<unknown> {
  const res = await fetch(`${API_ENDPOINTS.core}/v1/vendors/onboard`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`
    },
    body: JSON.stringify(payload)
  });
  if (!res.ok) throw new Error(`Vendor onboarding submission failed: ${res.status}`);
  return res.json();
}
