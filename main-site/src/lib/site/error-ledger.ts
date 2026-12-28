/**
 * Where route errors are "recorded".
 *
 * The error screen tells the visitor the error has been recorded, so something
 * really has to record it. There is no error-collector backend to ship a
 * payload to, so the record lives where support can actually ask for it: a
 * console line, a small localStorage ring buffer keyed by time and path, and a
 * `window.BSDC_LAST_ROUTE_ERROR` snapshot the support conversation can read.
 * Nothing member-identifying is written — the path and the message only.
 */

const STORAGE_KEY = 'bsdc.screenErrors';
const RING_LIMIT = 10;

declare global {
  interface Window {
    BSDC_LAST_ROUTE_ERROR?: ScreenErrorRecord;
  }
}

export interface ScreenErrorRecord {
  readonly at: number;
  readonly path: string;
  readonly message: string;
}

function readRing(): ScreenErrorRecord[] {
  if (typeof window === 'undefined' || window.localStorage === undefined) return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ScreenErrorRecord[]) : [];
  } catch {
    return [];
  }
}

function writeRing(records: readonly ScreenErrorRecord[]): void {
  if (typeof window === 'undefined' || window.localStorage === undefined) return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(records.slice(-RING_LIMIT)));
  } catch {
    // A full or blocked localStorage still leaves the console and window records.
  }
}

/** Record one screen failure in the console, the ring buffer, and `window`. */
export function recordScreenError(path: string, error: unknown, at: number = Date.now()): void {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : typeof error === 'object' && error !== null && 'message' in error
          ? String(error.message)
          : 'Unknown rendering error';
  const record: ScreenErrorRecord = { at, path, message: message.slice(0, 500) };

  // The console keeps the full error, including its stack, in dev builds.
  if (error instanceof Error) {
    // eslint-disable-next-line no-console
    console.error('[BSDC] screen error recorded', path, error);
  }

  const ring = readRing();
  writeRing([...ring.slice(-(RING_LIMIT - 1)), record]);

  if (typeof window !== 'undefined') {
    (window as unknown as { BSDC_LAST_ROUTE_ERROR?: ScreenErrorRecord }).BSDC_LAST_ROUTE_ERROR =
      record;
  }
}

/** Read the recorded failures, newest last. */
export function readScreenErrors(): readonly ScreenErrorRecord[] {
  return readRing();
}

/** Test helper: forget every recorded failure. */
export function resetScreenErrorsForTests(): void {
  if (typeof window === 'undefined' || window.localStorage === undefined) return;
  try {
    window.localStorage.removeItem(STORAGE_KEY);
    delete (window as unknown as { BSDC_LAST_ROUTE_ERROR?: unknown }).BSDC_LAST_ROUTE_ERROR;
  } catch {
    // Storage failures leave nothing to clean.
  }
}

let ringInstalled = false;

/**
 * Listen for uncaught errors (React renders its minified error and the full
 * stack as one) and store the stack beside the path so the ring buffer answer
 * "which component looped?" without a support conversation. Installed once
 * from the app entry; a listener must never throw.
 */
export function installGlobalErrorRecorder(pathOf: () => string): void {
  if (ringInstalled || typeof window === 'undefined') return;
  ringInstalled = true;
  window.addEventListener('error', (event) => {
    try {
      const message = event.message || 'Unknown uncaught error';
      const stack = event.error instanceof Error ? (event.error.stack ?? '') : '';
      const record: ScreenErrorRecord & { stack?: string } = {
        at: Date.now(),
        path: pathOf(),
        message: message.slice(0, 500),
        stack: stack.slice(0, 2000),
      };
      writeRing([...readRing(), record]);
      window.BSDC_LAST_ROUTE_ERROR = record;
    } catch {
      // Never let the recorder break the app.
    }
  });
}
