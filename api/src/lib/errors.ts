/**
 * RFC 9457 Problem Details. Services throw `HttpError`s; the global error handler serialises them.
 * Anything that is not an HttpError becomes a generic 500 — internals never reach the client.
 */
export const PROBLEM_BASE_URI = 'https://guardvault.dev/problems';

export interface FieldError {
  path: string;
  message: string;
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly slug: string,
    readonly title: string,
    detail?: string,
    readonly extras: { errors?: FieldError[]; headers?: Record<string, string> } = {},
  ) {
    super(detail ?? title);
    this.name = 'HttpError';
  }

  get type(): string {
    return `${PROBLEM_BASE_URI}/${this.slug}`;
  }
}

export const badRequest = (detail: string, errors?: FieldError[]) =>
  new HttpError(400, 'bad-request', 'Bad Request', detail, { errors });

export const unauthorized = (detail = 'Authentication required') =>
  new HttpError(401, 'unauthorized', 'Unauthorized', detail, {
    headers: { 'WWW-Authenticate': 'Bearer realm="guardvault"' },
  });

export const forbidden = (detail = 'You do not have permission to perform this action') =>
  new HttpError(403, 'forbidden', 'Forbidden', detail);

export const notFound = (detail = 'Resource not found') => new HttpError(404, 'not-found', 'Not Found', detail);

export const conflict = (detail: string) => new HttpError(409, 'conflict', 'Conflict', detail);

export const unprocessable = (errors: FieldError[]) =>
  new HttpError(422, 'validation-error', 'Unprocessable Content', 'Request validation failed', { errors });

export const tooManyRequests = (retryAfterSeconds: number) =>
  new HttpError(429, 'rate-limited', 'Too Many Requests', `Rate limit exceeded, retry in ${retryAfterSeconds}s`, {
    headers: { 'Retry-After': String(retryAfterSeconds) },
  });
