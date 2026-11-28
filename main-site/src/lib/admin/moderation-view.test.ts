import { describe, expect, it } from 'vitest';
import type { QueuedReport } from './admin-types';
import {
  moderationDecisionProblem,
  moderationReasonCounts,
  searchModerationReports,
  summarizeModerationQueue,
} from './moderation-view';

function report(patch: Partial<QueuedReport> = {}): QueuedReport {
  return {
    id: 'report-1',
    subjectType: 'post',
    subjectId: 'post-abc',
    reason: 'spam',
    details: 'Repeated promotional links',
    status: 'open',
    reporterUid: 'reporter-1',
    assignedTo: null,
    resolution: '',
    reportCount: 1,
    createdAt: '2026-11-23T10:00:00.000Z',
    ...patch,
  };
}

describe('moderation queue view', () => {
  it('requires at least 300 substantive characters and caps a public decision at 500', () => {
    const exactly300Information = 'word '.repeat(75);
    expect(moderationDecisionProblem(null, exactly300Information)).toBe('chooseAction');
    expect(moderationDecisionProblem('warn', '')).toBe('reasonTooShort');
    expect(moderationDecisionProblem('dismiss', 'Not enough detail.')).toBe('reasonTooShort');
    expect(moderationDecisionProblem('hide_content', exactly300Information)).toBeNull();
    expect(moderationDecisionProblem('dismiss', exactly300Information)).toBeNull();
    expect(moderationDecisionProblem('warn', 'x'.repeat(501))).toBe('reasonTooLong');
    expect(moderationReasonCounts(' A😀\nব ')).toEqual({ characters: 4, information: 3 });
  });

  it('searches subject, reason, detail and identity fields without case sensitivity', () => {
    const rows = [
      report(),
      report({
        id: 'report-2',
        subjectType: 'profile',
        reason: 'scam',
        details: 'Suspicious account impersonation',
      }),
    ];
    expect(searchModerationReports(rows, 'PROMOTIONAL', 'mod-1').map((row) => row.id)).toEqual([
      'report-1',
    ]);
    expect(searchModerationReports(rows, 'SCAM', 'mod-1').map((row) => row.id)).toEqual([
      'report-2',
    ]);
  });

  it('limits the personal scope to reports claimed by the current moderator', () => {
    const rows = [report({ id: 'mine', assignedTo: 'mod-1' }), report({ id: 'other' })];
    expect(searchModerationReports(rows, '', 'mod-1', 'mine').map((row) => row.id)).toEqual([
      'mine',
    ]);
  });

  it('summarizes open, claimed, repeated and oldest work without negative ages', () => {
    const rows = [
      report({ id: 'mine', assignedTo: 'mod-1', reportCount: 3 }),
      report({ id: 'other', createdAt: '2026-11-23T09:00:00.000Z' }),
      report({ id: 'closed', status: 'actioned', assignedTo: 'mod-1' }),
    ];
    expect(summarizeModerationQueue(rows, 'mod-1', new Date('2026-11-23T10:30:00.000Z'))).toEqual({
      open: 2,
      claimed: 1,
      mine: 1,
      repeated: 1,
      oldestMinutes: 90,
    });
    expect(
      summarizeModerationQueue([report()], 'mod-1', new Date('2026-11-23T09:00:00.000Z'))
        .oldestMinutes,
    ).toBe(0);
  });
});
