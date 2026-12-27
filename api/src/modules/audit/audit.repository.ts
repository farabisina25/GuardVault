/**
 * Audit log persistence. All queries are parameterised; dynamic filters only ever append
 * placeholders ($n) produced by `bind`, never values.
 */
import { db, sqlIsoTimestamp, type Queryable } from '../../db/index.js';
import type { Cursor } from '../../lib/cursor.js';
import type { AuditFilters, AuditLogEntry } from './audit.schemas.js';

export interface AuditInsert {
  tenantId: string;
  actorType: AuditLogEntry['actorType'];
  actorId: string | null;
  actorLabel: string | null;
  action: string;
  resourceType: string | null;
  resourceId: string | null;
  outcome: AuditLogEntry['outcome'];
  ip: string | null;
  userAgent: string | null;
  requestId: string | null;
  metadata: Record<string, unknown>;
}

const COLUMNS = `
  id, chain_seq::float8 AS "chainSeq", actor_type AS "actorType", actor_id AS "actorId",
  actor_label AS "actorLabel", action, resource_type AS "resourceType", resource_id AS "resourceId",
  outcome, host(ip) AS ip, user_agent AS "userAgent", request_id AS "requestId", metadata,
  prev_hash AS "prevHash", hash, ${sqlIsoTimestamp('created_at')} AS "createdAt"`;

export async function insertAuditLog(q: Queryable, e: AuditInsert): Promise<void> {
  // chain_seq, prev_hash, hash and created_at are assigned by the audit_logs_chain trigger.
  await q.query(
    `INSERT INTO audit_logs (tenant_id, actor_type, actor_id, actor_label, action, resource_type, resource_id,
                             outcome, ip, user_agent, request_id, metadata)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::inet, $10, $11, $12::jsonb)`,
    [
      e.tenantId, e.actorType, e.actorId, e.actorLabel, e.action, e.resourceType, e.resourceId,
      e.outcome, e.ip, e.userAgent, e.requestId, JSON.stringify(e.metadata),
    ],
  );
}

function whereClause(tenantId: string, f: AuditFilters) {
  const params: unknown[] = [tenantId];
  const where = ['tenant_id = $1'];
  const bind = (value: unknown) => {
    params.push(value);
    return `$${params.length}`;
  };
  if (f.action) where.push(`action = ${bind(f.action)}`);
  if (f.actorId) where.push(`actor_id = ${bind(f.actorId)}::uuid`);
  if (f.outcome) where.push(`outcome = ${bind(f.outcome)}`);
  if (f.from) where.push(`created_at >= ${bind(f.from)}::timestamptz`);
  if (f.to) where.push(`created_at < ${bind(f.to)}::timestamptz`);
  return { params, where, bind };
}

/** Newest-first page. Fetches limit+1 rows to know whether another page exists without COUNT(*). */
export async function findPage(tenantId: string, f: AuditFilters, cursor: Cursor | null, limit: number) {
  const { params, where, bind } = whereClause(tenantId, f);
  if (cursor) where.push(`(created_at, id) < (${bind(cursor.t)}::timestamptz, ${bind(cursor.id)}::uuid)`);
  const { rows } = await db.query<AuditLogEntry>(
    `SELECT ${COLUMNS} FROM audit_logs
     WHERE ${where.join(' AND ')}
     ORDER BY created_at DESC, id DESC
     LIMIT ${bind(limit + 1)}`,
    params,
  );
  return rows;
}

/** Oldest-first batch for streaming export, bounded above by a fixed snapshot timestamp. */
export async function findExportBatch(
  tenantId: string,
  f: AuditFilters,
  upperBound: string,
  after: Cursor | null,
  batchSize: number,
) {
  const { params, where, bind } = whereClause(tenantId, f);
  where.push(`created_at <= ${bind(upperBound)}::timestamptz`);
  if (after) where.push(`(created_at, id) > (${bind(after.t)}::timestamptz, ${bind(after.id)}::uuid)`);
  const { rows } = await db.query<AuditLogEntry>(
    `SELECT ${COLUMNS} FROM audit_logs
     WHERE ${where.join(' AND ')}
     ORDER BY created_at ASC, id ASC
     LIMIT ${bind(batchSize)}`,
    params,
  );
  return rows;
}

export async function databaseNow(): Promise<string> {
  const { rows } = await db.query<{ now: string }>(`SELECT ${sqlIsoTimestamp('clock_timestamp()')} AS now`);
  return rows[0]!.now;
}

export interface SummaryTotals {
  total: number;
  success: number;
  failure: number;
  denied: number;
  distinctActors: number;
  distinctIps: number;
}

export async function summaryTotals(tenantId: string, hours: number): Promise<SummaryTotals> {
  const { rows } = await db.query<SummaryTotals>(
    `SELECT COUNT(*)::int                                      AS total,
            COUNT(*) FILTER (WHERE outcome = 'success')::int   AS success,
            COUNT(*) FILTER (WHERE outcome = 'failure')::int   AS failure,
            COUNT(*) FILTER (WHERE outcome = 'denied')::int    AS denied,
            COUNT(DISTINCT actor_id)::int                      AS "distinctActors",
            COUNT(DISTINCT ip)::int                            AS "distinctIps"
     FROM audit_logs
     WHERE tenant_id = $1 AND created_at >= now() - make_interval(hours => $2)`,
    [tenantId, hours],
  );
  return rows[0]!;
}

export interface SuspiciousActor {
  rank: number;
  actorType: string;
  actorKey: string;
  actorLabel: string | null;
  total: number;
  failures: number;
  denied: number;
  distinctIps: number;
  errorRatePct: number;
  lastSeenAt: string;
}

/** Actors ranked by failed + denied events (anonymous actors are grouped by source IP). */
export async function topSuspiciousActors(tenantId: string, hours: number, limit = 10): Promise<SuspiciousActor[]> {
  const { rows } = await db.query<SuspiciousActor>(
    `WITH scoped AS (
       SELECT actor_type, actor_id, actor_label, ip, outcome, created_at
       FROM audit_logs
       WHERE tenant_id = $1 AND created_at >= now() - make_interval(hours => $2)
     ),
     per_actor AS (
       SELECT actor_type,
              coalesce(actor_id::text, 'ip:' || host(ip), 'unknown')  AS actor_key,
              max(actor_label)                                        AS actor_label,
              COUNT(*)::int                                           AS total,
              COUNT(*) FILTER (WHERE outcome = 'failure')::int        AS failures,
              COUNT(*) FILTER (WHERE outcome = 'denied')::int         AS denied,
              COUNT(DISTINCT ip)::int                                 AS distinct_ips,
              max(created_at)                                         AS last_seen_at
       FROM scoped
       GROUP BY 1, 2
     ),
     ranked AS (
       SELECT *,
              ROW_NUMBER() OVER (ORDER BY failures + denied DESC, total DESC, actor_key) AS rank,
              round(100.0 * (failures + denied) / total, 1)::float8               AS error_rate_pct
       FROM per_actor
     )
     SELECT rank::int, actor_type AS "actorType", actor_key AS "actorKey", actor_label AS "actorLabel",
            total, failures, denied, distinct_ips AS "distinctIps", error_rate_pct AS "errorRatePct",
            ${sqlIsoTimestamp('last_seen_at')} AS "lastSeenAt"
     FROM ranked
     WHERE rank <= $3 AND failures + denied > 0
     ORDER BY rank`,
    [tenantId, hours, limit],
  );
  return rows;
}

export interface HourlyBucket {
  bucket: string;
  total: number;
  errors: number;
  baselineAvg: number;
  isAnomaly: boolean;
  topAction: string | null;
}

/**
 * Hourly timeline with a rolling baseline: an hour is anomalous when its error count exceeds the
 * mean of the previous 24 hours by more than 3 standard deviations (and is not trivially small).
 */
export async function hourlyTimeline(tenantId: string, hours: number): Promise<HourlyBucket[]> {
  const { rows } = await db.query<HourlyBucket>(
    `WITH hours AS (
       SELECT generate_series(date_trunc('hour', now() - make_interval(hours => $2 - 1)),
                              date_trunc('hour', now()), interval '1 hour') AS bucket
     ),
     scoped AS (
       SELECT date_trunc('hour', created_at) AS bucket, action, outcome
       FROM audit_logs
       WHERE tenant_id = $1
         AND created_at >= date_trunc('hour', now() - make_interval(hours => $2 + 24 - 1))
     ),
     counts AS (
       SELECT bucket, COUNT(*)::int AS total, COUNT(*) FILTER (WHERE outcome <> 'success')::int AS errors
       FROM scoped GROUP BY bucket
     ),
     baseline AS (
       -- the window looks back 24h, so stats are computed over a wider range than is returned
       SELECT bucket, total, errors,
              avg(errors)         OVER w AS baseline_avg,
              stddev_samp(errors) OVER w AS baseline_stddev
       FROM counts
       WINDOW w AS (ORDER BY bucket RANGE BETWEEN interval '24 hours' PRECEDING AND interval '1 hour' PRECEDING)
     ),
     top_action AS (
       SELECT bucket, action
       FROM (
         SELECT bucket, action, ROW_NUMBER() OVER (PARTITION BY bucket ORDER BY COUNT(*) DESC, action) AS rn
         FROM scoped GROUP BY bucket, action
       ) ranked
       WHERE rn = 1
     )
     SELECT ${sqlIsoTimestamp('h.bucket')}                         AS bucket,
            coalesce(b.total, 0)                                    AS total,
            coalesce(b.errors, 0)                                   AS errors,
            round(coalesce(b.baseline_avg, 0), 2)::float8           AS "baselineAvg",
            coalesce(b.errors >= 10
                     AND b.errors > coalesce(b.baseline_avg, 0) + 3 * coalesce(b.baseline_stddev, 0), false)
                                                                    AS "isAnomaly",
            t.action                                                AS "topAction"
     FROM hours h
     LEFT JOIN baseline b ON b.bucket = h.bucket
     LEFT JOIN top_action t ON t.bucket = h.bucket
     ORDER BY h.bucket`,
    [tenantId, hours],
  );
  return rows;
}

export interface ChainVerification {
  checked: number;
  headHash: string | null;
  brokenSeq: number | null;
  brokenId: string | null;
  reason: 'hash_mismatch' | 'broken_link' | 'sequence_gap' | null;
}

/** Recomputes every hash and checks each link against LAG(hash) in chain order. */
export async function verifyChain(tenantId: string): Promise<ChainVerification> {
  const { rows } = await db.query<ChainVerification>(
    `WITH chain AS (
       SELECT id, chain_seq, prev_hash, hash,
              LAG(hash)      OVER (ORDER BY chain_seq) AS expected_prev_hash,
              LAG(chain_seq) OVER (ORDER BY chain_seq) AS prev_seq,
              audit_log_hash(prev_hash, tenant_id, chain_seq, actor_type, actor_id, action,
                             resource_type, resource_id, outcome, metadata, created_at) AS recomputed
       FROM audit_logs
       WHERE tenant_id = $1
     ),
     checked AS (
       SELECT id, chain_seq,
              CASE
                WHEN chain_seq <> coalesce(prev_seq, 0) + 1          THEN 'sequence_gap'
                WHEN prev_hash IS DISTINCT FROM expected_prev_hash   THEN 'broken_link'
                WHEN hash <> recomputed                              THEN 'hash_mismatch'
              END AS reason
       FROM chain
     ),
     first_broken AS (
       SELECT id, chain_seq, reason FROM checked WHERE reason IS NOT NULL ORDER BY chain_seq LIMIT 1
     )
     SELECT (SELECT COUNT(*)::int FROM chain)                              AS checked,
            (SELECT hash FROM chain ORDER BY chain_seq DESC LIMIT 1)       AS "headHash",
            fb.chain_seq::float8 AS "brokenSeq", fb.id AS "brokenId", fb.reason
     FROM (SELECT 1) AS one
     LEFT JOIN first_broken fb ON true`,
    [tenantId],
  );
  return rows[0]!;
}
