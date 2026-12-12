import { getSupabase } from '@/lib/supabase/client';
import { normaliseDocCode, normaliseReportReceiptId } from './doc-code';

export type VerificationState =
  | 'valid'
  | 'revoked'
  | 'expired'
  | 'withdrawn'
  | 'unknown'
  | 'invalid';

export interface TrustVerificationResult {
  readonly code: string;
  readonly kind: string;
  readonly valid: boolean;
  readonly state: VerificationState;
  readonly reason: string;
  readonly subject: string;
  readonly detail: string;
  readonly issuer: string;
  readonly issuedOn: string | null;
  readonly expiresOn: string | null;
  readonly verifications: number;
}

export interface VerifiedPerformanceReport {
  readonly receiptId: string;
  readonly app: string;
  readonly days: number;
  readonly title: string;
  readonly sections: readonly string[];
  readonly generatedAt: string;
  readonly sha256: string;
}

export interface PublicNotice {
  readonly id: string;
  readonly code: string;
  readonly title: string;
  readonly summary: string;
  readonly body: string;
  readonly category: string;
  readonly audience: string;
  readonly priority: string;
  readonly pinned: boolean;
  readonly requiresAck: boolean;
  readonly publishAt: string | null;
  readonly expiresAt: string | null;
  readonly acknowledged: boolean;
}

export interface VerificationHistoryEntry {
  readonly code: string;
  readonly kind: string;
  readonly state: string;
  readonly subject: string;
  readonly issuer: string;
  readonly detail: string;
  readonly pdfSha256: string | null;
  readonly verifiedAtMs: number;
}

const DB_NAME = 'bsdc_verify_history_v1';
const STORE_NAME = 'entries';
const MAX_HISTORY_ROWS = 40;

function openHistoryDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'code' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function recordVerificationHistory(entry: VerificationHistoryEntry): Promise<void> {
  const db = await openHistoryDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(entry);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

export async function listVerificationHistory(): Promise<VerificationHistoryEntry[]> {
  const db = await openHistoryDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        const rows = Array.isArray(req.result) ? (req.result as VerificationHistoryEntry[]) : [];
        db.close();
        resolve(rows.sort((a, b) => b.verifiedAtMs - a.verifiedAtMs).slice(0, MAX_HISTORY_ROWS));
      };
      req.onerror = () => {
        db.close();
        resolve([]);
      };
    } catch {
      db.close();
      resolve([]);
    }
  });
}

/** Clears local IndexedDB verification history (also called on sign-out). */
export async function clearVerificationHistory(): Promise<void> {
  const db = await openHistoryDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

function toState(raw: string | null | undefined, valid: boolean): VerificationState {
  const lower = (raw ?? '').toLowerCase();
  if (lower === 'valid') return 'valid';
  if (lower === 'revoked') return 'revoked';
  if (lower === 'expired') return 'expired';
  if (lower === 'withdrawn') return 'withdrawn';
  if (lower === 'invalid') return 'invalid';
  return valid ? 'valid' : 'unknown';
}

/** Calls `public.verify_code(p_code)` (shared with Android `:feature:verify`). */
export async function verifyTrustCode(rawCode: string): Promise<TrustVerificationResult | null> {
  const clean = normaliseDocCode(rawCode);
  const { data, error } = await getSupabase().rpc('verify_code', { p_code: clean });
  if (error) throw error;
  const rows = Array.isArray(data) ? data : [];
  const row = rows[0];
  if (!row) return null;
  const result: TrustVerificationResult = {
    code: row.code || clean,
    kind: row.kind ?? '',
    valid: Boolean(row.valid),
    state: toState(row.state, Boolean(row.valid)),
    reason: row.reason ?? '',
    subject: row.subject ?? '',
    detail: row.detail ?? '',
    issuer: row.issuer ?? '',
    issuedOn: row.issued_on ?? null,
    expiresOn: row.expires_on ?? null,
    verifications: Number(row.verifications ?? 0),
  };
  await recordVerificationHistory({
    code: result.code,
    kind: result.kind || 'DOC',
    state: result.state.toUpperCase(),
    subject: result.subject,
    issuer: result.issuer,
    detail: result.detail,
    pdfSha256: null,
    verifiedAtMs: Date.now(),
  });
  return result;
}

/** Calls `public.verify_performance_report(p_id)` (shared with Android `:feature:verify`). */
export async function verifyPerformanceReportReceipt(
  rawId: string,
): Promise<VerifiedPerformanceReport | null> {
  const cleanId = normaliseReportReceiptId(rawId);
  if (!cleanId) return null;
  const { data, error } = await getSupabase().rpc('verify_performance_report', { p_id: cleanId });
  if (error) throw error;
  const rows = Array.isArray(data) ? data : [];
  const row = rows[0];
  if (!row) return null;
  const report: VerifiedPerformanceReport = {
    receiptId: row.receipt_id,
    app: row.app ?? '',
    days: Number(row.days ?? 7),
    title: row.title ?? '',
    sections: Array.isArray(row.sections) ? row.sections : [],
    generatedAt: row.generated_at ?? '',
    sha256: row.sha256 ?? '',
  };
  await recordVerificationHistory({
    code: report.receiptId,
    kind: 'RP',
    state: 'VALID',
    subject: report.title || report.app,
    issuer: report.app,
    detail: report.sections.join(', '),
    pdfSha256: report.sha256,
    verifiedAtMs: Date.now(),
  });
  return report;
}

/** Calls `public.notice_feed(p_limit)` (shared with Android `:feature:verify`). */
export async function fetchNoticeFeed(limit = 50): Promise<PublicNotice[]> {
  const safeLimit = Math.max(1, Math.min(200, Math.trunc(limit)));
  const { data, error } = await getSupabase().rpc('notice_feed', { p_limit: safeLimit });
  if (error) throw error;
  const rows = Array.isArray(data) ? data : [];
  return rows.map((row) => ({
    id: row.id,
    code: row.code,
    title: row.title,
    summary: row.summary ?? '',
    body: row.body ?? '',
    category: row.category ?? 'general',
    audience: row.audience ?? 'public',
    priority: row.priority ?? 'routine',
    pinned: Boolean(row.pinned),
    requiresAck: Boolean(row.requires_ack),
    publishAt: row.publish_at ?? null,
    expiresAt: row.expires_at ?? null,
    acknowledged: Boolean(row.acknowledged),
  }));
}

/** Calls `public.acknowledge_notice(p_id)` (shared with Android `:feature:verify`). */
export async function acknowledgeNotice(noticeId: string): Promise<void> {
  const { error } = await getSupabase().rpc('acknowledge_notice', { p_id: noticeId });
  if (error) throw error;
}
