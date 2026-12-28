/**
 * Presentation cadence for the mobile billboard bottom sheet.
 *
 * The sheet must appear "at the right moment without spamming": a reader who
 * closed the sheet gets a cooldown before the next presentation, and any one
 * page session presents at most a fixed number of sheets. Both the web and the
 * Android app enforce the same numbers, so the two platforms present the same
 * inventory on the same rhythm. Closing remains a presentation action only —
 * nothing here ever suppresses the unit itself.
 */

/** Presentations allowed per browser/app session. */
export const BILLBOARD_SHEET_MAX_PER_SESSION = 2;

/** Minimum time between the close of one sheet and the open of the next. */
export const BILLBOARD_SHEET_COOLDOWN_MS = 30 * 60 * 1000;

const SESSION_SHOWS_KEY = 'bsdc:billboard-sheet:shows';
const LAST_CLOSE_KEY = 'bsdc:billboard-sheet:last-close';

function sessionShows(): number {
  try {
    const raw = window.sessionStorage.getItem(SESSION_SHOWS_KEY);
    const parsed = raw === null ? 0 : Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
  } catch {
    return 0;
  }
}

function lastCloseAt(): number {
  try {
    const raw = window.localStorage.getItem(LAST_CLOSE_KEY);
    const parsed = raw === null ? 0 : Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

/**
 * Whether the sheet may present now: the session still has presentations
 * left and the cooldown since the last close has elapsed. Storage failures
 * degrade to "allowed" — a broken storage must never hide billboards.
 */
export function billboardSheetMayOpen(now = Date.now()): boolean {
  try {
    if (sessionShows() >= BILLBOARD_SHEET_MAX_PER_SESSION) return false;
    const elapsed = now - lastCloseAt();
    return elapsed >= BILLBOARD_SHEET_COOLDOWN_MS;
  } catch {
    return true;
  }
}

/** Count one presentation against the session budget. */
export function billboardSheetRecordShow(): void {
  try {
    window.sessionStorage.setItem(SESSION_SHOWS_KEY, String(sessionShows() + 1));
  } catch {
    // Sessionless environments (storage blocked) simply lose the budget.
  }
}

/** Stamp the cooldown the moment the reader closes the sheet. */
export function billboardSheetRecordClose(now = Date.now()): void {
  try {
    window.localStorage.setItem(LAST_CLOSE_KEY, String(now));
  } catch {
    // Nothing to stamp into; the session budget still applies.
  }
}
