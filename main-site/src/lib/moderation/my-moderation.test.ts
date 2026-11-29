import { describe, expect, it } from 'vitest';
import type { MyModerationHistoryRow } from '@/lib/supabase/types';
import {
  isModerationCaseAddress,
  mapMyModerationRows,
  moderationCasePath,
  summarizeMyModeration,
} from './my-moderation';

const id = 'a1000000-0000-4000-8000-000000000001';

function row(patch: Partial<MyModerationHistoryRow> = {}): MyModerationHistoryRow {
  return {
    id,
    created_at: '2026-11-23T23:30:00.000Z',
    subject_type: 'post',
    subject_id: 'post-123',
    event_type: 'reporter',
    reason: 'spam',
    details: 'A detailed report from this account.',
    status: 'actioned',
    action: 'warn',
    resolution: 'The public decision explanation.',
    handled_at: '2026-11-24T00:00:00.000Z',
    ...patch,
  };
}

describe('private moderation history model', () => {
  it('maps the database row without adding reporter or moderator identity', () => {
    expect(mapMyModerationRows([row()])[0]).toEqual({
      id,
      createdAt: '2026-11-23T23:30:00.000Z',
      subjectType: 'post',
      subjectId: 'post-123',
      eventType: 'reporter',
      reason: 'spam',
      details: 'A detailed report from this account.',
      status: 'actioned',
      action: 'warn',
      resolution: 'The public decision explanation.',
      handledAt: '2026-11-24T00:00:00.000Z',
    });
  });

  it('builds a stable UTC date/id permalink and validates exact dates and UUIDs', () => {
    const item = mapMyModerationRows([row()])[0];
    expect(item).toBeDefined();
    expect(moderationCasePath(item!)).toBe(`/u/moderation/2026-11-23/${id}`);
    expect(isModerationCaseAddress('2026-11-23', id)).toBe(true);
    expect(isModerationCaseAddress('2026-02-31', id)).toBe(false);
    expect(isModerationCaseAddress('2026-11-23', 'not-a-uuid')).toBe(false);
  });

  it('summarizes pending, decided, and subject-facing cases separately', () => {
    const cases = mapMyModerationRows([
      row(),
      row({
        id: 'a1000000-0000-4000-8000-000000000002',
        status: 'open',
        action: null,
        resolution: '',
        handled_at: null,
      }),
      row({
        id: 'a1000000-0000-4000-8000-000000000003',
        event_type: 'subject',
        reason: '',
        details: '',
      }),
      row({ id: 'a1000000-0000-4000-8000-000000000004', status: 'dismissed' }),
    ]);
    expect(summarizeMyModeration(cases)).toEqual({ total: 4, pending: 1, decided: 3, aboutMe: 1 });
  });
});
