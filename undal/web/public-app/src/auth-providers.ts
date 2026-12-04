/**
 * Multi-Provider Firebase Auth (Zero SMS OTP / Zero Email Verification Gates)
 * Supports Email+Password, Phone+Password, Google, GitHub & Yahoo OAuth.
 */

const FIREBASE_API_KEY = import.meta.env.VITE_FIREBASE_WEB_API_KEY || '';
const IDENTITY_BASE = 'https://identitytoolkit.googleapis.com/v1/accounts';

export function phoneToSyntheticEmail(phone: string): string {
  const digits = phone.replace(/[^\d+]/g, '');
  return `${digits}@phone.undal.bsdc.info.bd`;
}

export interface AuthSession {
  idToken: string;
  refreshToken: string;
  localId: string;
  email: string;
}

export async function signUpWithPassword(
  identifier: string,
  password: string,
  mode: 'email' | 'phone'
): Promise<AuthSession> {
  const email = mode === 'phone' ? phoneToSyntheticEmail(identifier) : identifier.trim();
  const res = await fetch(`${IDENTITY_BASE}:signUp?key=${FIREBASE_API_KEY}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true })
  });
  const data = (await res.json()) as AuthSession & { error?: { message: string } };
  if (!res.ok) throw new Error(data.error?.message || 'Sign-up failed');
  return data;
}

export async function signInWithPassword(
  identifier: string,
  password: string,
  mode: 'email' | 'phone'
): Promise<AuthSession> {
  const email = mode === 'phone' ? phoneToSyntheticEmail(identifier) : identifier.trim();
  const res = await fetch(`${IDENTITY_BASE}:signInWithPassword?key=${FIREBASE_API_KEY}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true })
  });
  const data = (await res.json()) as AuthSession & { error?: { message: string } };
  if (!res.ok) throw new Error(data.error?.message || 'Sign-in failed');
  return data;
}

export const SUPPORTED_OAUTH_PROVIDERS = ['google.com', 'github.com', 'yahoo.com'] as const;
