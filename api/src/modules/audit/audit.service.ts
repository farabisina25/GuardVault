import type { Request } from 'express';
import { db, type Queryable } from '../../db/index.js';
import { decodeCursor, encodeCursor, type Cursor } from '../../lib/cursor.js';
import { logger } from '../../lib/logger.js';
import { requireAuth } from '../../lib/request.js';
import type { AuthContext } from '../../types.js';
import * as repo from './audit.repository.js';
import type { AuditFilters, AuditListQuery, AuditLogEntry } from './audit.schemas.js';

export interface AuditActor {
  type: AuditLogEntry['actorType'];
  id: string | null;
  label: string | null;
}

export interface RequestMeta {
  ip: string | null;
  userAgent: string | null;
  requestId: string | null;
}

/** Who did it and from where — built once in the controller, passed down to services. */
export interface ActionContext {
  auth: AuthContext;
  actor: AuditActor;
  meta: RequestMeta;
}

export interface AuditEvent {
  action: string;
  outcome?: AuditLogEntry['outcome'];
  resourceType?: string;
  resourceId?: string;
  metadata?: Record<string, unknown>;
}

export function requestMetaOf(req: Request): RequestMeta {
  return {
    ip: req.ip ?? null,
    userAgent: req.get('user-agent')?.slice(0, 512) ?? null,
    requestId: req.id ? String(req.id) : null,
  };
}

export function actorOf(auth: AuthContext): AuditActor {
  return auth.apiKeyId
    ? { type: 'api_key', id: auth.apiKeyId, label: auth.label }
    : { type: 'user', id: auth.userId, label: auth.label };
}

export function contextOf(req: Request): ActionContext {
  const auth = requireAuth(req);
  return { auth, actor: actorOf(auth), meta: requestMetaOf(req) };
}

/**
 * Appends an audit record. Pass the transaction handle when the event describes a state change
 * so that the change and its audit record commit (or roll back) together.
 */
export async function record(
  q: Queryable,
  tenantId: string,
  actor: AuditActor,
  meta: RequestMeta,
  event: AuditEvent,
): Promise<void> {
  await repo.insertAuditLog(q, {
    tenantId,
    actorType: actor.type,
    actorId: actor.id,
    actorLabel: actor.label,
    action: event.action,
    resourceType: event.resourceType ?? null,
    resourceId: event.resourceId ?? null,
    outcome: event.outcome ?? 'success',
    ip: meta.ip,
    userAgent: meta.userAgent,
    requestId: meta.requestId,
    metadata: event.metadata ?? {},
  });
}

export const recordFor = (q: Queryable, ctx: ActionContext, event: AuditEvent) =>
  record(q, ctx.auth.tenantId, ctx.actor, ctx.meta, event);

/** For events that must not fail the request (e.g. authorization denials). */
export function recordDetached(tenantId: string, actor: AuditActor, meta: RequestMeta, event: AuditEvent): void {
  record(db, tenantId, actor, meta, event).catch((err: unknown) =>
    logger.error({ err, action: event.action }, 'failed to write audit log'),
  );
}

export async function listLogs(tenantId: string, query: AuditListQuery) {
  const cursor = query.cursor ? decodeCursor(query.cursor) : null;
  const rows = await repo.findPage(tenantId, query, cursor, query.limit);
  const hasMore = rows.length > query.limit;
  const data = hasMore ? rows.slice(0, query.limit) : rows;
  const last = data.at(-1);
  return {
    data,
    page: {
      limit: query.limit,
      hasMore,
      nextCursor: hasMore && last ? encodeCursor({ t: last.createdAt, id: last.id }) : null,
    },
  };
}

/**
 * Yields export batches oldest-first. Each batch is an independent keyset query, so no
 * connection/cursor is held open for the whole (possibly very long) download.
 */
export async function* exportBatches(tenantId: string, filters: AuditFilters, batchSize = 1000) {
  const upperBound = await repo.databaseNow();
  let after: Cursor | null = null;
  for (;;) {
    const rows = await repo.findExportBatch(tenantId, filters, upperBound, after, batchSize);
    if (rows.length === 0) return;
    yield rows;
    if (rows.length < batchSize) return;
    const last = rows.at(-1)!;
    after = { t: last.createdAt, id: last.id };
  }
}

export async function summarize(tenantId: string, hours: number) {
  const [totals, topActors, timeline] = await Promise.all([
    repo.summaryTotals(tenantId, hours),
    repo.topSuspiciousActors(tenantId, hours),
    repo.hourlyTimeline(tenantId, hours),
  ]);
  return { windowHours: hours, totals, topActors, timeline, anomalies: timeline.filter((b) => b.isAnomaly) };
}

export async function verify(tenantId: string) {
  const result = await repo.verifyChain(tenantId);
  return {
    valid: result.reason === null,
    checkedEntries: result.checked,
    headHash: result.headHash,
    firstBroken: result.reason ? { chainSeq: result.brokenSeq, id: result.brokenId, reason: result.reason } : null,
  };
}
