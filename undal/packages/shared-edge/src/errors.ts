/**
 * One error type, one envelope, one place that decides the status code.
 *
 * A Worker never returns a bare string, never leaks a stack trace and never
 * invents a status code at the call site. Everything thrown as an `HttpError`
 * is serialised by `errorResponse()`; everything else becomes a 500 with the
 * request id and nothing else, because an unexpected error's message can
 * contain a connection string.
 */
import type { ErrorCode } from '@undal/shared-types';

export const STATUS_BY_CODE: Readonly<Record<ErrorCode, number>> = {
  VALIDATION_FAILED: 400,
  UNAUTHENTICATED: 401,
  PROFILE_REQUIRED: 403,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  STATE_CONFLICT: 409,
  BUSINESS_RULE: 422,
  RATE_LIMITED: 429,
  UPSTREAM_DOWN: 503,
  INTERNAL: 500,
};

export interface FieldIssue {
  readonly path: string;
  readonly message: string;
}

export class HttpError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly fields: readonly FieldIssue[] | undefined;
  /** Extra headers, e.g. `Retry-After` on a 429 or a 503. */
  readonly headers: Readonly<Record<string, string>> | undefined;

  constructor(
    code: ErrorCode,
    message: string,
    options: { fields?: readonly FieldIssue[]; headers?: Record<string, string> } = {},
  ) {
    super(message);
    this.name = 'HttpError';
    this.code = code;
    this.status = STATUS_BY_CODE[code];
    this.fields = options.fields;
    this.headers = options.headers;
  }
}

export const badRequest = (message: string, fields?: readonly FieldIssue[]): HttpError =>
  new HttpError('VALIDATION_FAILED', message, fields ? { fields } : {});

export const unauthenticated = (message = 'sign in to continue'): HttpError =>
  new HttpError('UNAUTHENTICATED', message);

export const profileRequired = (message = 'finish setting up your Undal profile first'): HttpError =>
  new HttpError('PROFILE_REQUIRED', message);

export const forbidden = (message = 'you do not have access to this'): HttpError =>
  new HttpError('FORBIDDEN', message);

export const notFound = (message = 'not found'): HttpError => new HttpError('NOT_FOUND', message);

export const conflict = (message: string): HttpError => new HttpError('STATE_CONFLICT', message);

export const businessRule = (message: string): HttpError => new HttpError('BUSINESS_RULE', message);

/**
 * The body was bigger than the route accepts.
 *
 * `VALIDATION_FAILED` and 400, deliberately: `PAYLOAD_TOO_LARGE` would be a new
 * `ErrorCode`, which is a legacy-compat mapping, an API-contracts row and a client
 * branch — for a status a well-behaved client never sees. What a caller needs is the
 * reason *and* the number, so the message carries the ceiling and `fields` names the
 * top-level key that blew it.
 */
export const payloadTooLarge = (limit: number, field = 'body'): HttpError =>
  new HttpError('VALIDATION_FAILED', `request body must be at most ${limit} bytes`, {
    fields: [{ path: field, message: `larger than ${limit} bytes` }],
  });

export const rateLimited = (retryAfterSeconds: number): HttpError =>
  new HttpError('RATE_LIMITED', 'too many requests; slow down for a moment', {
    headers: { 'Retry-After': String(retryAfterSeconds) },
  });

/** The envelope, exactly as `ApiErrorSchema` in `@undal/shared-types` defines it. */
export interface ErrorEnvelope {
  readonly error: {
    readonly code: ErrorCode;
    readonly message: string;
    readonly requestId: string;
    readonly fields?: readonly FieldIssue[];
  };
}

export function envelopeFor(
  error: unknown,
  requestId: string,
): { envelope: ErrorEnvelope; status: number; headers: Record<string, string> } {
  if (error instanceof HttpError) {
    return {
      status: error.status,
      headers: error.headers ? { ...error.headers } : {},
      envelope: {
        error: {
          code: error.code,
          message: error.message,
          requestId,
          ...(error.fields ? { fields: error.fields } : {}),
        },
      },
    };
  }

  // An unexpected throw. The message is deliberately not included: it might be
  // a D1 error containing a binding name, or a fetch failure containing a URL
  // with a token in a query string.
  return {
    status: 500,
    headers: {},
    envelope: {
      error: {
        code: 'INTERNAL',
        message: 'something went wrong on our side; quote the request id to support',
        requestId,
      },
    },
  };
}
