import { z } from 'zod';
import { OverviewSchema, RbacSchema, StaffSchema, TowerSchema } from './contracts';

export class ApiError extends Error {
  constructor(readonly kind: 'config' | 'credentials' | 'denied' | 'expired' | 'unavailable' | 'invalid' | 'mfa' | 'code') { super(kind); }
}
const FirebaseResult = z.object({ idToken: z.string().min(1), expiresIn: z.string().regex(/^\d+$/) });
interface Identity { token: string; expiresAt: number; name: string; role: string; }
export interface PendingSession extends Identity { stage: 'pending'; }
export interface Session extends Identity { stage: 'authenticated'; }

/** The Firebase API key identifies a public project; no service secret belongs in this app. */
export async function signIn(key: string, email: string, password: string, signal?: AbortSignal): Promise<{ token: string; expiresAt: number }> {
  if (!key || key.includes('__')) throw new ApiError('config');
  let res: Response;
  try {
    res = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(key)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store', credentials: 'omit', signal,
      body: JSON.stringify({ email: email.trim(), password, returnSecureToken: true }),
    });
  } catch (e) { if (signal?.aborted) throw e; throw new ApiError('unavailable'); }
  if (!res.ok) throw new ApiError(res.status === 400 || res.status === 401 ? 'credentials' : 'unavailable');
  try {
    const result = FirebaseResult.parse(await res.json());
    const seconds = Number(result.expiresIn);
    if (!Number.isSafeInteger(seconds) || seconds < 1) throw new Error('expiry');
    return { token: result.idToken, expiresAt: Date.now() + Math.min(seconds, 3600) * 1000 };
  } catch { throw new ApiError('invalid'); }
}

async function read<T extends z.ZodTypeAny>(path: string, token: string, schema: T, signal?: AbortSignal): Promise<z.output<T>> {
  let response: Response;
  try { response = await fetch(`/api/admin/${path}`, { headers: { Accept: 'application/json', Authorization: `Bearer ${token}` }, cache: 'no-store', credentials: 'omit', signal }); }
  catch (e) { if (signal?.aborted) throw e; throw new ApiError('unavailable'); }
  if (response.status === 401) throw new ApiError('expired');
  if (response.status === 403) throw new ApiError('denied');
  if (!response.ok) throw new ApiError('unavailable');
  try { return schema.parse(await response.json()); } catch { throw new ApiError('invalid'); }
}

/** UI checks fail closed; authorization is still the Worker's responsibility. */
export async function openSession(token: string, expiresAt: number, signal?: AbortSignal): Promise<PendingSession> {
  const rbac = await read('rbac', token, RbacSchema, signal);
  if (rbac.role !== 'admin' || !rbac.capabilities.includes('overview.read') || !rbac.capabilities.includes('tower.read')) throw new ApiError('denied');
  const staff = await read('me', token, StaffSchema, signal);
  if (staff.staff.uid !== rbac.uid || staff.staff.sessionExpired || staff.can !== 'all' || !staff.staff.scopes.includes('*')) throw new ApiError('denied');
  if (!staff.staff.totpIssued) throw new ApiError('mfa');
  return { token, expiresAt, name: staff.staff.displayName || staff.staff.uid, role: staff.staff.role, stage: 'pending' };
}
export const fetchOverview = (token: string, signal?: AbortSignal) => read('overview', token, OverviewSchema, signal);
export const fetchTower = (token: string, signal?: AbortSignal) => read('tower', token, TowerSchema, signal);

/** A successful response proves this UI asked the Worker to check this code now.
 * It does not change the fact that the Worker does not bind MFA to a session. */
export async function verifyMfa(pending: PendingSession, code: string, signal?: AbortSignal): Promise<Session> {
  if (!/^\d{6}$/.test(code)) throw new ApiError('code');
  let response: Response;
  try {
    response = await fetch('/api/admin/mfa/verify', { method: 'POST', credentials: 'omit', cache: 'no-store', signal,
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${pending.token}` },
      body: JSON.stringify({ code }) });
  } catch (error) { if (signal?.aborted) throw error; throw new ApiError('unavailable'); }
  if (response.status === 401) throw new ApiError('expired');
  if (response.status === 400 || response.status === 403) throw new ApiError('code');
  if (!response.ok) throw new ApiError('unavailable');
  try { z.object({ confirmed: z.literal(true) }).parse(await response.json()); }
  catch { throw new ApiError('invalid'); }
  return { token: pending.token, expiresAt: pending.expiresAt, name: pending.name, role: pending.role, stage: 'authenticated' };
}
