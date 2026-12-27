import { z } from 'zod';

export const AUDIT_OUTCOMES = ['success', 'failure', 'denied'] as const;

const filters = {
  action: z.string().regex(/^[a-z_]+(\.[a-z_]+)+$/, 'e.g. auth.login').max(100).optional(),
  actorId: z.uuid().optional(),
  outcome: z.enum(AUDIT_OUTCOMES).optional(),
  from: z.iso.datetime({ offset: true }).optional().describe('inclusive lower bound (ISO-8601)'),
  to: z.iso.datetime({ offset: true }).optional().describe('exclusive upper bound (ISO-8601)'),
};

export const AuditListQuery = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().max(512).optional().describe('opaque value from page.nextCursor'),
  ...filters,
});
export type AuditListQuery = z.infer<typeof AuditListQuery>;

export const AuditExportQuery = z.object(filters);
export type AuditFilters = z.infer<typeof AuditExportQuery>;

export const AuditSummaryQuery = z.object({
  hours: z.coerce.number().int().min(1).max(168).default(24),
});

export const AuditLogEntry = z.object({
  id: z.uuid(),
  chainSeq: z.number().int(),
  actorType: z.enum(['user', 'api_key', 'system', 'anonymous']),
  actorId: z.uuid().nullable(),
  actorLabel: z.string().nullable(),
  action: z.string(),
  resourceType: z.string().nullable(),
  resourceId: z.string().nullable(),
  outcome: z.enum(AUDIT_OUTCOMES),
  ip: z.string().nullable(),
  userAgent: z.string().nullable(),
  requestId: z.string().nullable(),
  metadata: z.record(z.string(), z.unknown()),
  prevHash: z.string().nullable(),
  hash: z.string(),
  createdAt: z.string().describe('ISO-8601 UTC, microsecond precision'),
});
export type AuditLogEntry = z.infer<typeof AuditLogEntry>;

export const AuditLogPage = z.object({
  data: z.array(AuditLogEntry),
  page: z.object({ limit: z.number(), hasMore: z.boolean(), nextCursor: z.string().nullable() }),
});
