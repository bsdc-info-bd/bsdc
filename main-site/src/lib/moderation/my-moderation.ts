import type { DbReportStatus, MyModerationHistoryRow } from '@/lib/supabase/types';

export type MyModerationEventType = 'reporter' | 'subject';

export interface MyModerationCase {
  id: string;
  createdAt: string;
  subjectType: string;
  subjectId: string;
  eventType: MyModerationEventType;
  reason: string;
  details: string;
  status: DbReportStatus;
  action: string | null;
  resolution: string;
  handledAt: string | null;
}

function toCase(row: MyModerationHistoryRow): MyModerationCase {
  return {
    id: row.id,
    createdAt: row.created_at,
    subjectType: row.subject_type,
    subjectId: row.subject_id,
    eventType: row.event_type,
    reason: row.reason,
    details: row.details,
    status: row.status,
    action: row.action,
    resolution: row.resolution,
    handledAt: row.handled_at,
  };
}

export function mapMyModerationRows(rows: readonly MyModerationHistoryRow[]): MyModerationCase[] {
  return rows.map(toCase);
}

/** Date is part of the stable user-facing case URL and is verified by the RPC. */
export function isModerationCaseAddress(date: string, id: string): boolean {
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
  ) {
    return false;
  }
  const parsed = new Date(`${date}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

export function moderationCasePath(item: Pick<MyModerationCase, 'id' | 'createdAt'>): string {
  const date = new Date(item.createdAt);
  if (Number.isNaN(date.getTime())) return '/u/moderation';
  return `/u/moderation/${date.toISOString().slice(0, 10)}/${encodeURIComponent(item.id)}`;
}

export interface MyModerationSummary {
  total: number;
  pending: number;
  decided: number;
  aboutMe: number;
}

export function summarizeMyModeration(cases: readonly MyModerationCase[]): MyModerationSummary {
  return {
    total: cases.length,
    pending: cases.filter((item) => item.status === 'open' || item.status === 'reviewing').length,
    decided: cases.filter((item) => item.status === 'actioned' || item.status === 'dismissed')
      .length,
    aboutMe: cases.filter((item) => item.eventType === 'subject').length,
  };
}
