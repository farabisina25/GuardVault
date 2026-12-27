/**
 * Opaque keyset cursor: base64url(JSON {t, id}) where t is the row's created_at with microsecond
 * precision (as produced by Postgres, not by JS Date) and id is the tie-breaker.
 */
import { z } from 'zod';
import { badRequest } from './errors.js';

const CursorSchema = z.object({
  t: z.iso.datetime({ offset: false }),
  id: z.uuid(),
});
export type Cursor = z.infer<typeof CursorSchema>;

export const encodeCursor = (cursor: Cursor): string => Buffer.from(JSON.stringify(cursor)).toString('base64url');

export function decodeCursor(raw: string): Cursor {
  let json: unknown;
  try {
    json = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
  } catch {
    throw badRequest('Malformed cursor');
  }
  const parsed = CursorSchema.safeParse(json);
  if (!parsed.success) throw badRequest('Malformed cursor');
  return parsed.data;
}
