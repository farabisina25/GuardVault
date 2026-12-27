import type { z } from 'zod';
import { badRequest, unprocessable, type FieldError } from './errors.js';

function toFieldErrors(error: z.ZodError): FieldError[] {
  return error.issues.map((issue) => ({ path: issue.path.join('.') || '(root)', message: issue.message }));
}

/** Request bodies: a well-formed but invalid payload is 422. */
export function parseBody<T extends z.ZodType>(schema: T, data: unknown): z.infer<T> {
  const result = schema.safeParse(data ?? {});
  if (!result.success) throw unprocessable(toFieldErrors(result.error));
  return result.data;
}

/** Path/query parameters: an invalid URL is a malformed request (400). */
export function parseParams<T extends z.ZodType>(schema: T, data: unknown): z.infer<T> {
  const result = schema.safeParse(data ?? {});
  if (!result.success) throw badRequest('Invalid request parameters', toFieldErrors(result.error));
  return result.data;
}
