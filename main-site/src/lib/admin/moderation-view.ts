import type { ModerationActionKind, QueuedReport } from './admin-types';

export type ModerationScope = 'all' | 'mine';
export type ModerationDecisionProblem = 'chooseAction' | 'reasonTooShort' | 'reasonTooLong';

export const MIN_DECISION_INFORMATION = 300;
export const MAX_DECISION_INFORMATION = 500;

/** Count Unicode characters like PostgreSQL char_length, with an information count that excludes whitespace. */
export function moderationReasonCounts(reason: string): {
  characters: number;
  information: number;
} {
  const characters = Array.from(reason.trim());
  return {
    characters: characters.length,
    information: characters.filter((character) => !/\s/u.test(character)).length,
  };
}

/** Match the public-record contract that the database enforces for every outcome. */
export function moderationDecisionProblem(
  action: ModerationActionKind | null,
  reason: string,
): ModerationDecisionProblem | null {
  if (action === null) return 'chooseAction';
  const { characters, information } = moderationReasonCounts(reason);
  if (characters > MAX_DECISION_INFORMATION) return 'reasonTooLong';
  if (information < MIN_DECISION_INFORMATION) return 'reasonTooShort';
  return null;
}

/** Local, case-insensitive search over the report data already loaded for the selected status. */
export function searchModerationReports(
  reports: readonly QueuedReport[],
  query: string,
  uid: string,
  scope: ModerationScope = 'all',
): QueuedReport[] {
  const needle = query.trim().toLocaleLowerCase();
  return reports.filter((report) => {
    if (scope === 'mine' && report.assignedTo !== uid) return false;
    if (needle.length === 0) return true;
    return [
      report.subjectType,
      report.subjectId,
      report.reason,
      report.details,
      report.reporterUid,
      report.assignedTo,
      report.resolution,
    ]
      .filter((value): value is string => value !== null)
      .some((value) => value.toLocaleLowerCase().includes(needle));
  });
}

export interface ModerationQueueSummary {
  open: number;
  claimed: number;
  mine: number;
  repeated: number;
  oldestMinutes: number;
}

/** Small shift-level indicators derived only from the current queue response. */
export function summarizeModerationQueue(
  reports: readonly QueuedReport[],
  uid: string,
  now = new Date(),
): ModerationQueueSummary {
  const open = reports.filter((report) => report.status === 'open');
  const openTimes = open
    .map((report) => new Date(report.createdAt).getTime())
    .filter(Number.isFinite);
  const oldest = openTimes.length > 0 ? Math.min(...openTimes) : null;
  return {
    open: open.length,
    claimed: open.filter((report) => report.assignedTo !== null).length,
    mine: open.filter((report) => report.assignedTo === uid).length,
    repeated: open.filter((report) => report.reportCount > 1).length,
    oldestMinutes: oldest === null ? 0 : Math.max(0, Math.floor((now.getTime() - oldest) / 60_000)),
  };
}
