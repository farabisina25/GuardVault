/**
 * Global RFC 9457 error handler. Known errors map to precise statuses; everything else is a 500
 * with a generic message. Stack traces and SQL details are logged, never returned.
 */
import type { NextFunction, Request, Response } from 'express';
import { pgErrorCode } from '../db/index.js';
import { HttpError, badRequest, conflict, notFound } from '../lib/errors.js';

function toHttpError(err: unknown): HttpError {
  if (err instanceof HttpError) return err;

  // body-parser errors carry a `type` and `status`.
  const type = typeof err === 'object' && err !== null && 'type' in err ? String(err.type) : undefined;
  if (type === 'entity.parse.failed') return badRequest('Malformed JSON body');
  if (type === 'entity.too.large') return new HttpError(413, 'payload-too-large', 'Content Too Large');

  switch (pgErrorCode(err)) {
    case '23505':
      return conflict('Resource already exists');
    case '40001': // serialization_failure
    case '40P01': // deadlock_detected
      return conflict('Concurrent modification detected, please retry');
    case '22P02': // invalid_text_representation (e.g. malformed uuid that slipped through)
      return badRequest('Invalid identifier');
  }
  return new HttpError(500, 'internal', 'Internal Server Error', 'An unexpected error occurred');
}

export function notFoundHandler(req: Request, _res: Response, next: NextFunction) {
  next(notFound(`No route for ${req.method} ${req.path}`));
}

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  const problem = toHttpError(err);

  if (problem.status >= 500) {
    res.err = err instanceof Error ? err : new Error(String(err)); // picked up by pino-http
  }
  if (res.headersSent) {
    // e.g. failure mid-way through an NDJSON stream: the only honest signal left is to abort.
    req.log.error({ err }, 'error after response started');
    res.destroy();
    return;
  }

  res
    .status(problem.status)
    .set(problem.extras.headers ?? {})
    .type('application/problem+json')
    .json({
      type: problem.type,
      title: problem.title,
      status: problem.status,
      detail: problem.message,
      instance: req.originalUrl.split('?')[0],
      requestId: req.id,
      ...(problem.extras.errors ? { errors: problem.extras.errors } : {}),
    });
}
